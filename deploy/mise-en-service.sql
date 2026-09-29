-- deploy/mise-en-service.sql
-- One-off go-live: takes the CRM out of demo. Run by deploy/mise-en-service.sh on the VPS,
-- never by hand and never twice.
--
--   * purges every demo business row that supabase/seed.sql loaded (orders, lines,
--     suppliers, receptions, bags, movements, sales, bundles, names, tasks, outbox,
--     undo log, journal),
--   * keeps the accounts (auth.*, public.profil), the access matrix (public.acces), the
--     storage bucket definition and the lumecav_deploy migration ledger,
--   * restarts the CMD- and REC- counters, so the first real order is CMD-<year>-001 and
--     the first real parcel REC-<year>-001,
--   * switches app.horloge from the demo date to the real Paris date (reel = true, the
--     column migration 0720 adds),
--   * writes one journal row recording the go-live,
--   * then verifies all of it and raises, rolling everything back, on any mismatch.
--
-- No BEGIN/COMMIT here: the runner wraps the file in one transaction
-- (psql --single-transaction). Run unwrapped by hand, it still changes nothing: psql stops
-- at the first error because the file turns ON_ERROR_STOP on itself, and every write sits
-- in the one statement ($ecriture$) that first checks it is inside a transaction, so even
-- a client that carries on after an error has nothing left to write. A client that sends
-- the whole file as one query cannot parse the \set line and runs none of it.
--
-- Table classification (evidence: supabase/seed.sql and migrations 0002 to 0743):
--   purged   public.action_log, avoir, box_composition, box_produit, commande, echantillon,
--            fiche_produit, fin_de_sachet, fournisseur, instruction_expedition, journal,
--            ligne, mouvement, mouvement_v58, nom_propose, notification, plan_box, reception,
--            reception_seq, reference, retour_attendu, retour_client, sachet, tache,
--            vente_exportee, vente_v58 (0725 renamed mouvement and vente to *_v58 and added
--            the stock pipeline v10 tables), app.slack_fil (0730: Slack threads of demo lines)
--   reset    public._compteur: commande_<year> rows deleted (next_cmd_id re-creates them
--            at 1), fournisseur set to 0 (next id f1), batch and sachet (0738, the S- bag
--            IDs) left as they are (see below)
--   kept     public.profil, public.acces, app.horloge (updated), the configuration of wave 14
--            (app.slack_reglage, slack_canal, slack_membre from 0730, app.webhook_ventes_jeton
--            from 0736), account and server state (app.mdp_a_changer from 0740, app.veille
--            from 0741), and every table outside public and app (auth, storage,
--            lumecav_deploy, cron, realtime, vault, net, ...)
--
-- TRUNCATE rather than DELETE: every public table has FORCE ROW LEVEL SECURITY, so a
-- DELETE by a role that does not bypass RLS would silently remove nothing. TRUNCATE is not
-- subject to RLS and fires no row trigger. The one TRUNCATE trigger among them is the
-- ledger's (0725: public.mouvement is append-only, UPDATE, DELETE and TRUNCATE refused),
-- whose only bypass is a transaction-local app.purge = 'on', set in the write block below.
-- No trigger is dropped or disabled (acces_admin_immuable on acces, ligne_ref_a_proposer and
-- ligne_stock_reception on ligne, the ledger's own): the verification below proves the set
-- of triggers and the RLS flags are byte for byte what they were.
-- No CASCADE: every table a foreign key points to is in the list together with the tables
-- pointing to it, so RESTRICT succeeds, and a future foreign key from a kept table into a
-- purged one makes this fail loudly instead of emptying the kept table.
--
-- Never an em dash.

-- psql keeps going after an error by default, so a hand run without -v ON_ERROR_STOP=1
-- would print the guards' refusals and carry on. This makes every psql invocation stop at
-- the first error, whatever flags it was given. The runner sets it too.
\set ON_ERROR_STOP on

-- Anything that would be filtered by RLS raises instead, for the whole transaction. The
-- migration role (postgres) bypasses RLS on the stacks we know; if it ever did not, every
-- count below would read 0 and the checks would pass on a table that is not empty.
set local row_security = off;

-- TRUNCATE waits for an exclusive lock, and every app query on those tables queues behind
-- it while it waits. Give up after a few seconds instead of freezing the live app.
set local lock_timeout = '15s';

-- ---------------------------------------------------------------------------
-- 1. Refuse to start: wrong schema, already live, files still in storage.
--    Read only, and before anything else, so a second run stops here.
-- ---------------------------------------------------------------------------

do $garde$
declare
  v_n    bigint;
  v_reel boolean;
begin
  select count(*) into v_n from app.horloge;
  if v_n <> 1 then
    raise exception 'mise-en-service: app.horloge must hold exactly one row, found %', v_n;
  end if;

  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'app' and table_name = 'horloge' and column_name = 'reel'
  ) then
    raise exception 'mise-en-service: column app.horloge.reel is missing. Apply migration 0720 first (deploy.sh), then run this again.';
  end if;

  -- Planned only now, after the column check above has passed. The order count tells a
  -- real second run (0 or real orders) from a clock flipped by hand over the demo rows.
  select reel into v_reel from app.horloge;
  if v_reel then
    select count(*) into v_n from public.commande;
    raise exception 'mise-en-service: already done (app.horloge.reel is true, public.commande holds % row(s)). This script is one-off; nothing was changed.', v_n;
  end if;

  -- Deleting the rows would not delete the files: the storage API has to remove them.
  select count(*) into v_n from storage.objects where bucket_id = 'fichiers';
  if v_n > 0 then
    raise exception 'mise-en-service: bucket fichiers still holds % file(s). Remove them through the Storage API first (deleting rows from storage.objects leaves the files on disk); nothing was changed.', v_n;
  end if;
end
$garde$;

-- ---------------------------------------------------------------------------
-- 2. Baseline of everything that must survive, and proof of the transaction.
--    ON COMMIT DROP: outside a transaction block the table is gone by the next statement,
--    which is exactly what the write block below checks before its first write.
-- ---------------------------------------------------------------------------

create temp table _mes_avant on commit drop as
select
  (select count(*) from auth.users)    as n_users,
  (select count(*) from public.profil) as n_profil,
  (select md5(coalesce(string_agg(p.id::text || '|' || p.role::text || '|' || coalesce(p.nom, ''),
                                  ',' order by p.id), ''))
     from public.profil p)             as h_profil,
  (select count(*) from public.acces)  as n_acces,
  (select md5(coalesce(string_agg(a.ecran || '|' || a.role::text || '|' || a.niveau::text,
                                  ',' order by a.ecran, a.role), ''))
     from public.acces a)              as h_acces,
  (select valeur from public._compteur where cle = 'batch') as batch,
  (select valeur from public._compteur where cle = 'sachet') as sachet,
  (select aujourd_hui from app.horloge) as ancienne_date,
  -- Every non-internal trigger in public and app, with its enabled flag.
  (select md5(coalesce(string_agg(t.tgrelid::regclass::text || '|' || t.tgname || '|' || t.tgenabled::text,
                                  ',' order by t.tgrelid::regclass::text, t.tgname), ''))
     from pg_trigger t
     join pg_class c on c.oid = t.tgrelid
    where not t.tgisinternal
      and c.relnamespace in ('public'::regnamespace, 'app'::regnamespace)) as h_triggers,
  -- RLS enabled and forced flags of every table in public and app.
  (select md5(coalesce(string_agg(c.oid::regclass::text || '|' || c.relrowsecurity::text || '|' || c.relforcerowsecurity::text,
                                  ',' order by c.oid::regclass::text), ''))
     from pg_class c
    where c.relkind in ('r', 'p')
      and c.relnamespace in ('public'::regnamespace, 'app'::regnamespace)) as h_rls;

-- ---------------------------------------------------------------------------
-- 3 to 5. Every write of the file, in ONE statement that checks the transaction first.
--    A separate guard statement is not enough: a client that carries on after an error
--    (psql without ON_ERROR_STOP, a GUI running statement by statement) would run the
--    writes that follow it, each committing on its own. Here the check and the writes are
--    the same statement, so an unwrapped run raises before its first write, and nothing
--    else in the file writes.
-- ---------------------------------------------------------------------------

do $ecriture$
begin
  if to_regclass('pg_temp._mes_avant') is null then
    raise exception 'mise-en-service: not inside a single transaction. Run it through deploy/mise-en-service.sh (psql --single-transaction); nothing was changed.';
  end if;

  -- 3. Purge. One table per line. The ledger refuses TRUNCATE unless app.purge is on for
  --    this transaction (0725); set_config(..., true) ends with it.
  perform set_config('app.purge', 'on', true);
  truncate table
    public.action_log,
    public.avoir,
    public.box_composition,
    public.box_produit,
    public.commande,
    public.echantillon,
    public.fiche_produit,
    public.fin_de_sachet,
    public.fournisseur,
    public.instruction_expedition,
    public.journal,
    public.ligne,
    public.mouvement,
    public.mouvement_v58,
    public.nom_propose,
    public.notification,
    public.plan_box,
    public.reception,
    public.reception_seq,
    public.reference,
    public.retour_attendu,
    public.retour_client,
    public.sachet,
    public.tache,
    public.vente_exportee,
    public.vente_v58,
    app.slack_fil
  restart identity;
  perform set_config('app.purge', '', true);

  -- Counters. next_cmd_id() upserts commande_<year> starting at 1, so deleting the rows
  -- is the restart. next_fournisseur_id() and next_batch() only UPDATE their row:
  -- deleting either would make them return null, so fournisseur is reset in place (first
  -- id f1). batch is deliberately left alone: a batch number is printed on the physical
  -- bags, and restarting at 1 could reissue a number real stock already carries. To
  -- restart it anyway, add: update public._compteur set valeur = 0 where cle = 'batch';
  -- sachet (0738) is left alone for the same reason: its S- numbers are on the bag labels.
  delete from public._compteur where cle like 'commande\_%';
  insert into public._compteur (cle, valeur) values ('fournisseur', 0)
    on conflict (cle) do update set valeur = 0;

  -- 4. The real clock.
  update app.horloge set reel = true, aujourd_hui = (now() at time zone 'Europe/Paris')::date;

  -- 5. The one journal row of the new era. Same columns as app.jl(); heure in Paris time,
  --    like quand, so the row names one coherent local instant.
  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  select
    'Admin'::public.acteur,
    h.aujourd_hui,
    date_trunc('second', now() at time zone 'Europe/Paris')::time,
    'Mise en service',
    'Données de démo supprimées, horloge passée de la date simulée à la date réelle',
    m.ancienne_date::text,
    h.aujourd_hui::text,
    ''
  from app.horloge h
  cross join _mes_avant m;
end
$ecriture$;

-- ---------------------------------------------------------------------------
-- 6. Verification. Any mismatch raises, and the runner rolls the whole file back.
-- ---------------------------------------------------------------------------

do $verif$
declare
  m   record;
  r   record;
  v_n bigint;
  v_t text;
  v_b integer;
  v_h record;
begin
  select * into m from _mes_avant;

  -- Fail closed: every table in public and app outside the keep list must be empty,
  -- including a table a later migration adds and nobody classified yet.
  for r in
    select n.nspname, c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname in ('public', 'app')
       and c.relkind in ('r', 'p')
       and (n.nspname, c.relname) not in (
             ('public', 'profil'), ('public', 'acces'), ('public', '_compteur'),
             ('public', 'journal'), ('app', 'horloge'),
             ('app', 'slack_reglage'), ('app', 'slack_canal'), ('app', 'slack_membre'),
             ('app', 'webhook_ventes_jeton'), ('app', 'mdp_a_changer'), ('app', 'veille'))
     order by 1, 2
  loop
    execute format('select count(*) from %I.%I', r.nspname, r.relname) into v_n;
    if v_n <> 0 then
      raise exception 'mise-en-service: %.% still holds % row(s) after the purge. Add it to the TRUNCATE list if it is demo data, or to the keep list if it is configuration.',
        r.nspname, r.relname, v_n;
    end if;
  end loop;

  -- The journal holds the go-live row and nothing else, numbered 1.
  select count(*) into v_n from public.journal;
  if v_n <> 1 then
    raise exception 'mise-en-service: public.journal holds % row(s), expected only the go-live row', v_n;
  end if;
  if not exists (select 1 from public.journal where id = 1 and objet = 'Mise en service') then
    raise exception 'mise-en-service: the journal row is not the go-live row numbered 1 (identity not restarted?)';
  end if;
  if exists (select 1 from pg_sequences
              where schemaname = 'public' and sequencename = 'action_log_id_seq'
                and last_value is not null) then
    raise exception 'mise-en-service: public.action_log_id_seq was not restarted';
  end if;

  -- Counters: no order counter left, suppliers from f1, batch and sachet untouched, nothing else.
  select string_agg(cle, ', ' order by cle) into v_t
    from public._compteur where cle not in ('batch', 'fournisseur', 'sachet');
  if v_t is not null then
    raise exception 'mise-en-service: unexpected counter(s) left in public._compteur: %', v_t;
  end if;
  if (select valeur from public._compteur where cle = 'fournisseur') is distinct from 0 then
    raise exception 'mise-en-service: counter fournisseur is not 0';
  end if;
  select valeur into v_b from public._compteur where cle = 'batch';
  if v_b is distinct from m.batch then
    raise exception 'mise-en-service: counter batch changed (% before, % after)', m.batch, v_b;
  end if;
  select valeur into v_b from public._compteur where cle = 'sachet';
  if v_b is distinct from m.sachet then
    raise exception 'mise-en-service: counter sachet changed (% before, % after)', m.sachet, v_b;
  end if;

  -- What had to survive, survived, unchanged.
  select count(*) into v_n from auth.users;
  if v_n <> m.n_users then
    raise exception 'mise-en-service: auth.users went from % to % rows', m.n_users, v_n;
  end if;
  select count(*) into v_n from public.profil;
  if v_n <> m.n_profil
     or (select md5(coalesce(string_agg(p.id::text || '|' || p.role::text || '|' || coalesce(p.nom, ''),
                                        ',' order by p.id), ''))
           from public.profil p) <> m.h_profil then
    raise exception 'mise-en-service: public.profil changed (% rows before, % after)', m.n_profil, v_n;
  end if;
  select count(*) into v_n from public.acces;
  if v_n <> m.n_acces
     or (select md5(coalesce(string_agg(a.ecran || '|' || a.role::text || '|' || a.niveau::text,
                                        ',' order by a.ecran, a.role), ''))
           from public.acces a) <> m.h_acces then
    raise exception 'mise-en-service: public.acces changed (% rows before, % after)', m.n_acces, v_n;
  end if;

  -- Nothing weakened: same triggers, same enabled flags, same RLS flags.
  if (select md5(coalesce(string_agg(t.tgrelid::regclass::text || '|' || t.tgname || '|' || t.tgenabled::text,
                                     ',' order by t.tgrelid::regclass::text, t.tgname), ''))
        from pg_trigger t
        join pg_class c on c.oid = t.tgrelid
       where not t.tgisinternal
         and c.relnamespace in ('public'::regnamespace, 'app'::regnamespace)) <> m.h_triggers then
    raise exception 'mise-en-service: the triggers of public or app changed';
  end if;
  if (select md5(coalesce(string_agg(c.oid::regclass::text || '|' || c.relrowsecurity::text || '|' || c.relforcerowsecurity::text,
                                     ',' order by c.oid::regclass::text), ''))
        from pg_class c
       where c.relkind in ('r', 'p')
         and c.relnamespace in ('public'::regnamespace, 'app'::regnamespace)) <> m.h_rls then
    raise exception 'mise-en-service: row level security flags of public or app changed';
  end if;

  -- The clock is real and reads today in Paris.
  select * into v_h from app.horloge;
  if v_h.reel is distinct from true
     or v_h.aujourd_hui is distinct from (now() at time zone 'Europe/Paris')::date then
    raise exception 'mise-en-service: app.horloge is not on the real date (reel %, aujourd_hui %)',
      v_h.reel, v_h.aujourd_hui;
  end if;

  raise notice 'mise-en-service OK: demo purged, % account(s) and % access cell(s) kept, clock % -> % (reel), next order CMD-%-001',
    m.n_users, m.n_acces, m.ancienne_date, v_h.aujourd_hui, to_char(v_h.aujourd_hui, 'YYYY');
end
$verif$;
