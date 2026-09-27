-- deploy/nettoyage-test.sql
-- Removes the TEST data someone created on the live CRM, selected by supplier name, and
-- nothing else. Run by deploy/nettoyage-test.sh only: it sets the psql variables below and
-- wraps the whole file in ONE transaction (psql --single-transaction).
--
--   fournisseur  supplier name as typed, matched on lower(btrim(nom)); exactly one must match
--   commandes    comma separated order ids the operator expects (empty = not checked);
--                when given, the supplier's orders must be exactly this set
--   receptions   comma separated parcel ids the operator expects; the parcels linked to
--                those orders must be exactly this set
--   refs         comma separated product references the operator expects to go as used
--                only by the test (block $cible$, v_refs_test); must be exactly this set
--   mode         the runner's mode. 'executer': receptions and refs are always compared,
--                empty meaning "none expected", on both passes, so a refusal comes before
--                any backup. Otherwise they are compared only when given, like commandes.
--   executer     false: inventory only, in a READ ONLY transaction (nothing can be written)
--                true:  inventory again under lock, then every write in block $ecriture$
--   attendu      executer: number of rows the inventory pass counted (must match again)
--   empreinte    executer: md5 fingerprint of the inventory pass (must match again)
--
-- What is targeted (block $cible$): explicit ownership rules, then the real foreign key
-- graph read from pg_constraint as a fail-closed check.
--   commande        every order of the supplier                     (commande.fournisseur_id)
--   reception       every parcel linked to one of those orders      (reception.cmd_id);
--                   the executer refuses unless the operator names exactly these (receptions)
--   ligne, avoir    every line and credit note of those orders      (cmd_id)
--   echantillon     every sample row of those parcels               (reception_id)
--   fiche_produit   the product sheet of each targeted line         (ligne_id)
--   sachet          bags of those lines, line-less bags carrying one of their batches, and
--                   the special small bud / trim bags of a product reference only the test uses
--   mouvement       stock pipeline v10 ledger rows (0725) of those lines (Réception), of those
--                   bags, or of a product reference only the test uses (inverse rows go with
--                   the rows they cancel: same line or bag). The ledger is append-only; the
--                   write block sets app.purge = 'on' for this transaction, its only bypass
--   mouvement_v58   the frozen v2-58 ledger: rows of those bags, and bag-less rows of their
--                   batches or of a product reference only the test uses
--   fin_de_sachet   same, by bag, batch or test-only reference
--   reference       stock state of a product reference only targeted lines or bags carry
--                   (never one a kept line, bag, sale, box or box plan mentions). That
--                   is decided by absence, so the executer refuses unless the operator
--                   names exactly these references (refs)
--   nom_propose     names created for a test line ('proposé par LUMECAV'); a name from
--                   Gauthier's list attached to a test batch is FREED (batch back to null)
--   tache           Mon poste tasks of those orders, parcels, lines or test-only references,
--                   and the label tasks of targeted special bags
--   notification    outbox rows of those orders, parcels or lines
--   journal         rows of those orders, parcels or lines, 'Sachet <id>' rows of the
--                   targeted bags, 'Stock <ref>' rows of test-only references, and
--                   'Fournisseur <nom>' rows when the supplier itself goes
--   action_log      undo rows whose (scope_type, scope_id) is a targeted row
--   fournisseur     the supplier row, only when no kept row references it any more
--   storage         objects under commande/<id>/, reception/<id>/ and ligne/<id>/ of the
--                   targeted rows, objects a targeted row names (a quote is uploaded under
--                   commande/nouvelle-<uuid>/ before its order exists) and the rest of such
--                   a draft folder; never an object a kept row names
-- NOT targeted, listed for a human: parcels not linked to any order (the supplier's
-- included), storage objects nobody points at, every other business row (AUTRES DONNEES).
--
-- Conflicts make the executer refuse: a kept row referencing a targeted row through ANY
-- foreign key (one a later migration adds included), a kept line or bag carrying a test
-- batch, a box plan naming a targeted bag.
--
-- Counters, only when no commande, reception or ligne remains at all: back to what
-- mise-en-service.sql set (commande_<year> rows deleted, reception_seq emptied, fournisseur
-- 0 when no supplier remains either). mise-en-service left batch at its go-live value; it
-- goes back to one below the first batch issued to the test, and only on complete
-- evidence: the test received every number from there up to the counter, no kept row
-- carries a higher one, and no label of a targeted bag was printed.
--
-- Deletes run as postgres, which has BYPASSRLS (FORCE ROW LEVEL SECURITY binds owners, not
-- BYPASSRLS roles); row_security = off makes any RLS filtering raise instead of silently
-- deleting nothing. DELETE, not TRUNCATE: children go first so no ON DELETE CASCADE fires,
-- and each statement's row count must equal the inventory. The one delete trigger in public
-- is the ledger's append-only guard (0725), passed with a transaction-local app.purge = 'on';
-- the verification proves the trigger and RLS flags are unchanged.
--
-- Never an em dash.

\set ON_ERROR_STOP on

\if :{?executer}
\else
do $$ begin raise exception 'nettoyage-test.sql: run it through deploy/nettoyage-test.sh, which sets its variables'; end $$;
\endif

\if :executer
set local lock_timeout = '15s';
\else
set transaction read only;
\endif
set local row_security = off;
set local nettoyage.fournisseur = :'fournisseur';
set local nettoyage.commandes = :'commandes';
set local nettoyage.receptions = :'receptions';
set local nettoyage.refs = :'refs';
set local nettoyage.mode = :'mode';
set local nettoyage.attendu = :'attendu';
set local nettoyage.empreinte = :'empreinte';

-- Executer: nobody else writes to public or app until the commit, so the inventory below is
-- the state the deletes apply to, and the before/after comparison sees only this
-- transaction. Reads (the app's screens) go on; writes wait the second or so this takes.
\if :executer
do $verrou$
declare
  v_tables text;
begin
  select string_agg(format('%I.%I', n.nspname, c.relname), ', ' order by n.nspname, c.relname)
    into v_tables
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where c.relkind in ('r', 'p') and n.nspname in ('public', 'app');
  execute 'lock table ' || v_tables || ' in share row exclusive mode';
end
$verrou$;
\endif

-- ---------------------------------------------------------------------------
-- 1. Target. Reads only. The result goes to the transaction-local setting nettoyage.cible:
--    a READ ONLY transaction cannot create even a temp table, but it can set a GUC.
-- ---------------------------------------------------------------------------

do $cible$
declare
  v_nom         text := btrim(current_setting('nettoyage.fournisseur'));
  v_attendues   text[];
  v_rec_att     text[];      -- parcels the operator named
  v_refs_att    text[];      -- test-only references the operator named
  v_strict      boolean := current_setting('nettoyage.mode') = 'executer';
  v_colis       jsonb;
  v_f           public.fournisseur;
  v_n           bigint;
  v_t           text;
  v_j           jsonb;
  r             record;
  v_pk          jsonb;       -- public table -> its primary key as a text expression over alias t
  v_cible       jsonb;       -- public table -> sorted primary keys of the rows to delete
  t_commande    text[];
  t_reception   text[];
  t_ligne       text[];
  t_avoir       text[];
  t_echantillon text[];
  t_fiche       text[];
  t_sachet      text[];
  t_mouvement   text[];
  t_mv58        text[];
  t_fin         text[];
  t_reference   text[];
  t_nom         text[];
  t_tache       text[];
  t_notif       text[];
  t_journal     text[];
  t_action      text[];
  l_nom         text[];      -- nom_propose rows to free
  v_batches     text[];
  v_refs        text[];      -- product references of the targeted lines and bags
  v_refs_test   text[];      -- those no kept row uses
  v_f_supprime  boolean := true;
  v_f_refs      text[] := '{}';
  v_conflits    text[] := '{}';
  v_aretes      jsonb := '[]';
  v_keys_p      text[];
  v_keys_e      text[];
  v_hors        text[];
  v_dans        bigint;
  v_col_e       text;
  v_col_p       text;
  v_expr        text;
  v_prefixes    text[];
  v_texte       text := '';
  v_candidats   text[];
  v_gardes      jsonb := '[]';
  v_fichiers    jsonb;
  v_autres_f    jsonb;
  v_reste_cmd   bigint;
  v_reste_rec   bigint;
  v_reste_lig   bigint;
  v_reste_f     bigint;
  v_remise      boolean;
  v_alloues     int[];
  v_b_actuel    int;
  v_b0          int;
  v_b_remise    boolean := false;
  v_b_raison    text;
  v_exclus      jsonb;
  v_compteurs   jsonb;
  v_total       jsonb := '{}';
  v_autres      jsonb := '{}';
  v_autres_txt  text[] := '{}';
  v_orphelines  jsonb;
  v_n_cible     bigint;
  v_empreinte   text;
begin
  -- Refusals that need nothing else.
  if v_nom = '' then
    raise exception 'nettoyage: --fournisseur is empty; refusing';
  end if;
  v_attendues := array(select distinct btrim(x) from unnest(string_to_array(current_setting('nettoyage.commandes'), ',')) x
                        where btrim(x) <> '' order by 1);
  v_rec_att   := array(select distinct btrim(x) from unnest(string_to_array(current_setting('nettoyage.receptions'), ',')) x
                        where btrim(x) <> '' order by 1);
  v_refs_att  := array(select distinct btrim(x) from unnest(string_to_array(current_setting('nettoyage.refs'), ',')) x
                        where btrim(x) <> '' order by 1);

  select count(*) into v_n from public.fournisseur where lower(btrim(nom)) = lower(v_nom);
  if v_n = 0 then
    raise exception 'nettoyage: no supplier named "%" (matched on lower(btrim(nom))); nothing to do', v_nom;
  end if;
  if v_n > 1 then
    select string_agg(id || ' "' || nom || '"', ', ' order by id) into v_t
      from public.fournisseur where lower(btrim(nom)) = lower(v_nom);
    raise exception 'nettoyage: % suppliers match "%": %; refusing, the name must designate exactly one', v_n, v_nom, v_t;
  end if;
  select * into v_f from public.fournisseur where lower(btrim(nom)) = lower(v_nom);

  -- Primary key of every public table, as a text expression over alias t.
  select jsonb_object_agg(c.relname, (
           select string_agg(format('t.%I::text', a.attname), ' || ''|'' || ' order by k.ord)
             from unnest(p.conkey) with ordinality k(attnum, ord)
             join pg_attribute a on a.attrelid = c.oid and a.attnum = k.attnum))
    into v_pk
    from pg_class c
    join pg_constraint p on p.conrelid = c.oid and p.contype = 'p'
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p');

  -- Ownership walk.
  t_commande := array(select id from public.commande where fournisseur_id = v_f.id order by id);
  if cardinality(v_attendues) > 0 and t_commande is distinct from v_attendues then
    raise exception 'nettoyage: supplier % "%" owns orders {%}, the operator expected {%}; refusing',
      v_f.id, v_f.nom, array_to_string(t_commande, ', '), array_to_string(v_attendues, ', ');
  end if;
  t_reception   := array(select id from public.reception where cmd_id = any(t_commande) order by id);
  -- The test order may be the only open one, so a real parcel can be linked to it by
  -- mistake; linking copies the order's supplier onto the parcel (0300 relier()), so only
  -- the operator can tell. The executer needs every targeted parcel named.
  if (v_strict or cardinality(v_rec_att) > 0) and t_reception is distinct from v_rec_att then
    raise exception 'nettoyage: the orders {%} have parcels {%}, the operator expected {%} (--receptions); refusing',
      array_to_string(t_commande, ', '), array_to_string(t_reception, ', '), array_to_string(v_rec_att, ', ');
  end if;
  v_colis := (select coalesce(jsonb_agg(format('%s (fournisseur %s, reçu le %s, expéditeur %s, transporteur %s, saisi par %s le %s)',
                                               r2.id, coalesce(r2.fournisseur_id, '?'), r2.date_reception,
                                               coalesce(r2.expediteur, '?'), coalesce(r2.transporteur, '?'),
                                               coalesce(r2.cree_par::text, '?'), to_char(r2.created_at, 'YYYY-MM-DD HH24:MI'))
                                        order by r2.id), '[]')
                from public.reception r2 where r2.id = any(t_reception));
  t_ligne       := array(select id::text from public.ligne where cmd_id = any(t_commande) order by 1);
  t_avoir       := array(select id::text from public.avoir where cmd_id = any(t_commande) order by 1);
  t_echantillon := array(select id::text from public.echantillon where reception_id = any(t_reception) order by 1);
  t_fiche       := array(select ligne_id::text from public.fiche_produit where ligne_id::text = any(t_ligne) order by 1);
  v_batches     := array(select distinct batch from public.ligne
                          where id::text = any(t_ligne) and coalesce(btrim(batch), '') <> '' order by 1);
  t_sachet      := array(select id from public.sachet
                          where ligne_id::text = any(t_ligne) or (ligne_id is null and batch = any(v_batches))
                          order by id);

  v_refs := array(select distinct x from (
              select ref_cbdoo as x from public.ligne where id::text = any(t_ligne)
              union all
              select ref_cbdoo from public.sachet where id = any(t_sachet)) s
             where coalesce(btrim(x), '') <> '' and x <> 'Nom à proposer' order by 1);
  v_refs_test := array(
    select x from unnest(v_refs) x
     where not exists (select 1 from public.ligne l where l.ref_cbdoo = x and not (l.id::text = any(t_ligne)))
       -- a special bag (small bud / trim of the variety) is the variety's, not a kept product
       and not exists (select 1 from public.sachet s where s.ref_cbdoo = x and s.special is null
                          and not (s.id = any(t_sachet)))
       and not exists (select 1 from public.vente_v58 v where v.ref_cbdoo = x)
       and not exists (select 1 from public.vente_exportee v where v.ref_cbdoo = x)
       -- a sale, a SAV case, a customer return or an inventory is not test data
       and not exists (select 1 from public.mouvement m where m.ref_cbdoo = x
                          and (m.source in ('Site', 'SAV', 'Inventaire') or m.type = 'Retour'))
       and not exists (select 1 from public.box_composition b where strpos(b.lignes::text, to_jsonb(x)::text) > 0)
       and not exists (select 1 from public.plan_box p where strpos(to_jsonb(p)::text, to_jsonb(x)::text) > 0)
     order by 1);
  -- "Test-only" is decided by absence: a real product whose bags, lines and sales are all
  -- gone would qualify and lose its reference row, stock history and Journal. The executer
  -- needs every such reference named.
  if (v_strict or cardinality(v_refs_att) > 0) and v_refs_test is distinct from v_refs_att then
    raise exception 'nettoyage: references {%} would go as used only by the test (no kept line, bag, sale, box or box plan names them), the operator expected {%} (--references); refusing',
      array_to_string(v_refs_test, ', '), array_to_string(v_refs_att, ', ');
  end if;
  t_reference := array(select ref_cbdoo from public.reference where ref_cbdoo = any(v_refs_test) order by 1);
  -- The special bags of a test-only variety go with it (they have no line and no batch).
  t_sachet := array(select id from public.sachet
                     where id = any(t_sachet) or (special is not null and ref_cbdoo = any(v_refs_test))
                     order by id);
  t_mouvement := array(select n::text from public.mouvement
                        where ligne_id::text = any(t_ligne) or sachet_id = any(t_sachet)
                           or (source = 'Scan' and reference = any(t_sachet))
                           or ref_cbdoo = any(v_refs_test)
                        order by n);
  t_mv58 := array(select id::text from public.mouvement_v58
                   where sachet_id = any(t_sachet)
                      or (sachet_id is null and (batch = any(v_batches) or ref_cbdoo = any(v_refs_test)))
                   order by 1);
  t_fin := array(select id::text from public.fin_de_sachet
                  where sachet_id = any(t_sachet) or batch = any(v_batches) or ref_cbdoo = any(v_refs_test)
                  order by 1);
  t_nom := array(select n.id from public.nom_propose n
                  where (n.batch = any(v_batches)
                         or n.id in (select nom_propose_id from public.ligne where id::text = any(t_ligne)))
                    and n.origine = 'proposé par LUMECAV'
                  order by 1);
  l_nom := array(select n.id from public.nom_propose n
                  where n.batch = any(v_batches) and n.origine is distinct from 'proposé par LUMECAV'
                  order by 1);
  t_tache := array(select id::text from public.tache
                    where cmd_id = any(t_commande) or reception_id = any(t_reception)
                       or ligne_id::text = any(t_ligne) or ref = any(v_refs_test)
                       -- 0728: the label task of a special bag carries the bag id
                       or (type = 'etiquette_speciale' and ref = any(t_sachet))
                    order by 1);
  t_notif := array(select id::text from public.notification
                    where cmd_id = any(t_commande) or reception_id = any(t_reception) or ligne_id::text = any(t_ligne)
                    order by 1);

  v_cible := jsonb_build_object(
    'fournisseur',   to_jsonb(array[v_f.id]),
    'commande',      to_jsonb(t_commande),
    'reception',     to_jsonb(t_reception),
    'ligne',         to_jsonb(t_ligne),
    'avoir',         to_jsonb(t_avoir),
    'echantillon',   to_jsonb(t_echantillon),
    'fiche_produit', to_jsonb(t_fiche),
    'sachet',        to_jsonb(t_sachet),
    'mouvement',     to_jsonb(t_mouvement),
    'mouvement_v58', to_jsonb(t_mv58),
    'fin_de_sachet', to_jsonb(t_fin),
    'reference',     to_jsonb(t_reference),
    'nom_propose',   to_jsonb(t_nom),
    'tache',         to_jsonb(t_tache),
    'notification',  to_jsonb(t_notif));

  -- The real foreign key graph. For every key whose parent is a public table: how many
  -- targeted children point at targeted parents, and which KEPT rows do. A kept row
  -- pointing at a targeted one is a conflict, except for the supplier, which is then kept.
  for r in
    select k.conname, k.conkey, k.confkey, k.conrelid, k.confrelid,
           ne.nspname as schema_e, ce.relname as enfant, cp.relname as parent
      from pg_constraint k
      join pg_class ce on ce.oid = k.conrelid
      join pg_namespace ne on ne.oid = ce.relnamespace
      join pg_class cp on cp.oid = k.confrelid
     where k.contype = 'f' and cp.relnamespace = 'public'::regnamespace
     order by cp.relname, ce.relname, k.conname
  loop
    if cardinality(r.conkey) <> 1 then
      raise exception 'nettoyage: foreign key % has several columns; extend deploy/nettoyage-test.sql before running it', r.conname;
    end if;
    select attname into v_col_e from pg_attribute where attrelid = r.conrelid and attnum = r.conkey[1];
    select attname into v_col_p from pg_attribute where attrelid = r.confrelid and attnum = r.confkey[1];
    v_keys_p := array(select jsonb_array_elements_text(v_cible -> r.parent));
    v_keys_e := array(select jsonb_array_elements_text(v_cible -> r.enfant));
    v_expr := case when r.schema_e = 'public' then v_pk ->> r.enfant end;
    -- Inside the sub-select the inner alias t (the parent) shadows the outer t (the child).
    execute format(
      'select coalesce(array_agg(%1$s order by %1$s) filter (where not (%2$s)), ''{}''), count(*) filter (where %2$s)
         from %3$I.%4$I t
        where t.%5$I::text = any(array(select t.%6$I::text from public.%7$I t where %8$s = any($1)))',
      coalesce(v_expr, 't.ctid::text'),
      case when v_expr is null then 'false' else v_expr || ' = any($2)' end,
      r.schema_e, r.enfant, v_col_e, v_col_p, r.parent, coalesce(v_pk ->> r.parent, 'null::text'))
      into v_hors, v_dans
      using v_keys_p, v_keys_e;
    v_aretes := v_aretes || jsonb_build_object(
      'fk', r.conname,
      'enfant', r.schema_e || '.' || r.enfant || '.' || v_col_e,
      'parent', 'public.' || r.parent || '.' || v_col_p,
      'cibles', v_dans,
      'hors_cible', cardinality(v_hors),
      'ids_hors_cible', array_to_string(v_hors[1:10], ' '));
    if cardinality(v_hors) > 0 then
      if r.parent = 'fournisseur' then
        v_f_supprime := false;
        v_f_refs := v_f_refs || (r.enfant || ' ' || array_to_string(v_hors[1:10], ', '));
      else
        v_conflits := v_conflits || format('%s: %s kept public.%s row(s) point at targeted public.%s rows: %s',
                        r.conname, cardinality(v_hors), r.enfant, r.parent, array_to_string(v_hors[1:10], ', '));
      end if;
    end if;
  end loop;
  if not v_f_supprime then
    v_cible := v_cible || jsonb_build_object('fournisseur', '[]'::jsonb);
  end if;

  -- Text references the foreign keys cannot see.
  select string_agg(txt, '; ' order by txt) into v_t
    from (select format('%s kept %s row(s) carry test batch %s: %s%s', count(*), tab, batch,
                        array_to_string((array_agg(id order by id))[1:10], ', '),
                        case when count(*) > 10 then ' ...' else '' end) as txt
            from (select 'ligne' tab, id::text id, batch from public.ligne
                   where batch = any(v_batches) and not (id::text = any(t_ligne))
                  union all
                  select 'sachet', id, batch from public.sachet
                   where batch = any(v_batches) and not (id = any(t_sachet))) s
           group by tab, batch) g;
  if v_t is not null then v_conflits := v_conflits || v_t; end if;
  select string_agg(format('plan_box %s names a targeted bag', p.id), '; ') into v_t
    from public.plan_box p
   where exists (select 1 from unnest(t_sachet) s where strpos(to_jsonb(p)::text, to_jsonb(s)::text) > 0);
  if v_t is not null then v_conflits := v_conflits || v_t; end if;

  -- Journal and undo log, now that the supplier's fate is known.
  t_journal := array(
    select j.id::text from public.journal j
     where j.cmd_id = any(t_commande) or j.reception_id = any(t_reception) or j.ligne_id::text = any(t_ligne)
        or j.objet = any(array(select 'Sachet ' || s from unnest(t_sachet) s))
        or j.objet = any(array(select 'Stock ' || x from unnest(v_refs_test) x))
        or (v_f_supprime and j.objet = 'Fournisseur ' || v_f.nom)
     order by j.id);
  v_cible := v_cible || jsonb_build_object('journal', to_jsonb(t_journal));
  t_action := array(
    select a.id::text from public.action_log a
     where coalesce((v_cible -> a.scope_type) ? a.scope_id, false)
        or (a.scope_type = 'fiche_produit' and a.scope_id = any(t_ligne))
     order by a.id);
  v_cible := v_cible || jsonb_build_object('action_log', to_jsonb(t_action));
  -- Keep only the tables something goes from: the fingerprint and the printout carry those.
  v_cible := (select coalesce(jsonb_object_agg(key, value), '{}') from jsonb_each(v_cible)
               where jsonb_array_length(value) > 0);

  -- Storage. Folders first: src/adapters/storage.ts cheminFichier sanitises each piece with
  -- /[^\w.-]+/g -> '_' then trims '_'. Then objects a targeted row names.
  v_prefixes := array(
    select e || '/' || regexp_replace(regexp_replace(id, '[^A-Za-z0-9_.-]+', '_', 'g'), '^_+|_+$', '', 'g') || '/'
      from (select 'commande' e, unnest(t_commande) id
            union all select 'reception', unnest(t_reception)
            union all select 'ligne', unnest(t_ligne)) s
     order by 1);
  for r in select key as tab, value from jsonb_each(v_cible) loop
    execute format('select coalesce(string_agg(to_jsonb(t)::text, '' ''), '''') from public.%I t where %s = any($1)',
                   r.tab, v_pk ->> r.tab)
      into v_t using array(select jsonb_array_elements_text(r.value));
    v_texte := v_texte || ' ' || v_t;
  end loop;
  -- A quote read before its order existed sits in commande/nouvelle-<uuid>/ (NouvelleCommande
  -- brouillonId); the whole draft folder of a targeted order goes with it.
  v_prefixes := v_prefixes || array(
    select distinct substring(o.name from '^(commande/nouvelle-[^/]+/)')
      from storage.objects o
     where o.bucket_id = 'fichiers' and o.name ~ '^commande/nouvelle-[^/]+/' and strpos(v_texte, o.name) > 0);
  v_candidats := array(
    select o.name from storage.objects o
     where o.bucket_id = 'fichiers'
       and (exists (select 1 from unnest(v_prefixes) p where left(o.name, length(p)) = p)
            or strpos(v_texte, o.name) > 0)
     order by 1);
  -- Never an object a kept row names (every table of public and app is read).
  for r in
    select n.nspname, c.relname
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where c.relkind in ('r', 'p') and n.nspname in ('public', 'app')
     order by 1, 2
  loop
    v_expr := case when r.nspname = 'public' then v_pk ->> r.relname end;
    execute format(
      'select coalesce(jsonb_agg(jsonb_build_object(''nom'', o, ''par'', %L)), ''[]'')
         from unnest($1) o
        where exists (select 1 from %I.%I t where strpos(to_jsonb(t)::text, o) > 0 and %s)',
      r.nspname || '.' || r.relname, r.nspname, r.relname,
      case when v_expr is null then 'true' else format('not (%s = any($2))', v_expr) end)
      into v_j using v_candidats, array(select jsonb_array_elements_text(v_cible -> r.relname));
    v_gardes := v_gardes || v_j;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object(
           'nom', o.name,
           'taille', coalesce(o.metadata ->> 'size', '?'),
           'raison', case when exists (select 1 from unnest(v_prefixes) p where left(o.name, length(p)) = p)
                          then 'dossier ' || split_part(o.name, '/', 1) || '/' || split_part(o.name, '/', 2)
                          else 'nommé par une ligne ciblée' end,
           'ts', (extract(epoch from o.updated_at) * 1000000)::bigint,
           'enc', (select string_agg(case when ch ~ '^[A-Za-z0-9._~/-]$' then ch
                                          else upper(regexp_replace(encode(convert_to(ch, 'UTF8'), 'hex'), '(..)', '%\1', 'g'))
                                     end, '' order by i)
                     from regexp_split_to_table(o.name, '') with ordinality s(ch, i)))
           order by o.name), '[]')
    into v_fichiers
    from storage.objects o
   where o.bucket_id = 'fichiers' and o.name = any(v_candidats)
     and not exists (select 1 from jsonb_array_elements(v_gardes) g where g ->> 'nom' = o.name);
  select coalesce(jsonb_agg(jsonb_build_object(
           'nom', o.name,
           'taille', coalesce(o.metadata ->> 'size', '?'),
           'classe', case split_part(o.name, '/', 1)
                       when 'commande' then case when exists (select 1 from public.commande c
                                                               where regexp_replace(regexp_replace(c.id, '[^A-Za-z0-9_.-]+', '_', 'g'), '^_+|_+$', '', 'g') = split_part(o.name, '/', 2))
                                                 then 'dossier de la commande gardée ' || split_part(o.name, '/', 2)
                                                 else 'dossier sans commande en base' end
                       when 'reception' then case when exists (select 1 from public.reception c
                                                                where regexp_replace(regexp_replace(c.id, '[^A-Za-z0-9_.-]+', '_', 'g'), '^_+|_+$', '', 'g') = split_part(o.name, '/', 2))
                                                  then 'dossier de la réception gardée ' || split_part(o.name, '/', 2)
                                                  else 'dossier sans réception en base' end
                       when 'ligne' then case when exists (select 1 from public.ligne c where c.id::text = split_part(o.name, '/', 2))
                                              then 'dossier de la ligne gardée ' || split_part(o.name, '/', 2)
                                              else 'dossier sans ligne en base' end
                       else 'autre dossier' end)
           order by o.name), '[]')
    into v_autres_f
    from storage.objects o
   where o.bucket_id = 'fichiers' and not (o.name = any(v_candidats));

  -- Counters.
  v_reste_cmd := (select count(*) from public.commande) - cardinality(t_commande);
  v_reste_rec := (select count(*) from public.reception) - cardinality(t_reception);
  v_reste_lig := (select count(*) from public.ligne) - cardinality(t_ligne);
  v_reste_f   := (select count(*) from public.fournisseur) - case when v_f_supprime then 1 else 0 end;
  v_remise    := v_reste_cmd = 0 and v_reste_rec = 0 and v_reste_lig = 0;
  v_b_actuel  := (select valeur from public._compteur where cle = 'batch');
  -- Every number next_batch() gave the test: the journal records each one (c_payer,
  -- 'Batch et Réf. CBDOO générés', nouvelle '<batch> / <ref>'), undone payments included,
  -- whose number stays spent; the lines' own batch completes it.
  v_alloues := array(
    select distinct x::int from (
      select (regexp_match(j.nouvelle, '^(\d{1,9}) / '))[1] as x from public.journal j
       where j.id::text = any(t_journal) and j.quoi = 'Batch et Réf. CBDOO générés'
      union all
      select (regexp_match(l.batch, '^(\d{1,9})$'))[1] from public.ligne l where l.id::text = any(t_ligne)) s
     where x is not null order by 1);
  if not v_remise then
    v_b_raison := 'inchangé : il reste des commandes, réceptions ou lignes';
  elsif cardinality(v_alloues) = 0 then
    v_b_raison := 'inchangé : aucun batch n''a été attribué aux données de test';
  elsif v_b_actuel is null then
    v_b_raison := 'inchangé : pas de compteur batch';
  else
    v_b0 := v_alloues[1] - 1;
    if v_alloues[cardinality(v_alloues)] <> v_b_actuel then
      v_b_raison := format('inchangé : le compteur est à %s, le dernier batch du test est %s',
                           v_b_actuel, v_alloues[cardinality(v_alloues)]);
    elsif cardinality(v_alloues) <> v_b_actuel - v_b0 then
      v_b_raison := format('inchangé : les numéros %s à %s ne sont pas tous allés au test', v_b0 + 1, v_b_actuel);
    elsif exists (select 1 from public.sachet where id = any(t_sachet) and imprime_le is not null) then
      v_b_raison := 'inchangé : des étiquettes de ces batchs ont été imprimées';
    else
      v_exclus := v_cible || jsonb_build_object('nom_propose', coalesce(v_cible -> 'nom_propose', '[]') || to_jsonb(l_nom));
      for r in
        select c.relname from pg_attribute a join pg_class c on c.oid = a.attrelid
         where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
           and a.attname = 'batch' and not a.attisdropped
         order by 1
      loop
        execute format('select count(*) from public.%I t where (regexp_match(t.batch, ''^(\d{1,9})''))[1]::int > $1 and not (%s = any($2))',
                       r.relname, v_pk ->> r.relname)
          into v_n using v_b0, array(select jsonb_array_elements_text(v_exclus -> r.relname));
        if v_n > 0 then
          v_b_raison := format('inchangé : %s ligne(s) gardée(s) de %s portent un batch au-dessus de %s', v_n, r.relname, v_b0);
          exit;
        end if;
      end loop;
      if v_b_raison is null then
        select count(*) into v_n from public.journal j
         where j.quoi = 'Batch et Réf. CBDOO générés' and not (j.id::text = any(t_journal))
           and (regexp_match(j.nouvelle, '^(\d{1,9}) / '))[1]::int > v_b0;
        if v_n > 0 then
          v_b_raison := format('inchangé : le journal gardé attribue %s batch(s) au-dessus de %s', v_n, v_b0);
        else
          v_b_remise := true;
          v_b_raison := format('remis à %s (prochain batch %s), sa valeur avant le premier batch du test', v_b0, v_b0 + 1);
        end if;
      end if;
    end if;
  end if;
  v_compteurs := jsonb_build_object(
    'annee', to_char(app.aujourd_hui(), 'YYYY'),
    'remise', v_remise,
    'raison', case when v_remise then 'plus aucune commande, réception ni ligne après le nettoyage'
                   else format('il resterait %s commande(s), %s réception(s), %s ligne(s)', v_reste_cmd, v_reste_rec, v_reste_lig) end,
    'actuels', (select coalesce(jsonb_object_agg(cle, valeur), '{}') from public._compteur),
    'reception_seq', (select coalesce(jsonb_object_agg(annee::text, n), '{}') from public.reception_seq),
    'fournisseur_remis', v_remise and v_reste_f = 0,
    'batch_remis', v_b_remise,
    'batch_b0', case when v_b_remise then v_b0 end,
    'batch_raison', v_b_raison);

  -- Totals, and every business row that stays.
  for r in
    select n.nspname, c.relname
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where c.relkind in ('r', 'p') and n.nspname in ('public', 'app')
     order by 1, 2
  loop
    execute format('select count(*) from %I.%I', r.nspname, r.relname) into v_n;
    v_total := v_total || jsonb_build_object(case when r.nspname = 'public' then r.relname else r.nspname || '.' || r.relname end, v_n);
    continue when r.nspname <> 'public' or r.relname in ('profil', 'acces', '_compteur', 'reception_seq');
    execute format('select count(*), coalesce(string_agg(k, '' '' order by k) filter (where rn <= 10), '''')
                      from (select %1$s as k, row_number() over (order by %1$s) rn from public.%2$I t
                             where not (%1$s = any($1))) s',
                   v_pk ->> r.relname, r.relname)
      into v_n, v_t using array(select jsonb_array_elements_text(v_cible -> r.relname));
    v_autres := v_autres || jsonb_build_object(r.relname, jsonb_build_object('n', v_n, 'ids', v_t));
    if v_n > 0 and r.relname not in ('journal', 'action_log') then
      v_autres_txt := v_autres_txt || format('%s %s (%s%s)', r.relname, v_n, v_t, case when v_n > 10 then ' ...' else '' end);
    end if;
  end loop;
  v_orphelines := (select coalesce(jsonb_agg(jsonb_build_object(
                     'id', r2.id, 'fournisseur_id', r2.fournisseur_id, 'date_reception', r2.date_reception,
                     'expediteur', r2.expediteur, 'du_fournisseur', r2.fournisseur_id = v_f.id) order by r2.id), '[]')
                     from public.reception r2 where r2.cmd_id is null);
  select format('journal %s ligne(s) hors cible (%s)', coalesce(sum(n), 0),
                coalesce(string_agg(objet || ' ' || n, ', ' order by n desc, objet), 'aucune'))
    into v_t
    from (select objet, count(*) n from public.journal j where not (j.id::text = any(t_journal)) group by objet) s;
  v_t := case when cardinality(v_autres_txt) = 0 then 'aucune donnée métier hors cible'
              else array_to_string(v_autres_txt, ', ') end
         || '; ' || v_t
         || format('; action_log %s ligne(s) hors cible', (v_autres -> 'action_log' ->> 'n'))
         || format('; réceptions sans commande %s', jsonb_array_length(v_orphelines))
         || format('; fichiers hors cible %s', jsonb_array_length(v_autres_f));

  v_n_cible := (select coalesce(sum(jsonb_array_length(value)), 0) from jsonb_each(v_cible));
  v_empreinte := md5(jsonb_build_object(
    'cible', v_cible,
    'liberer', to_jsonb(l_nom),
    'fichiers', (select coalesce(jsonb_agg(f -> 'nom' order by f ->> 'nom'), '[]') from jsonb_array_elements(v_fichiers) f),
    'compteurs', v_compteurs)::text);

  perform set_config('nettoyage.cible', jsonb_build_object(
    'fournisseur', jsonb_build_object(
      'id', v_f.id, 'nom', v_f.nom, 'supprime', v_f_supprime,
      'raison', case when v_f_supprime then 'supprimé : plus aucune ligne gardée ne le référence'
                     else 'gardé : encore référencé par ' || array_to_string(v_f_refs, '; ') end),
    'cible', v_cible,
    'liberer', to_jsonb(l_nom),
    'colis', v_colis,
    'batches', to_jsonb(v_batches),
    'refs_test', to_jsonb(v_refs_test),
    'aretes', v_aretes,
    'conflits', to_jsonb(v_conflits),
    'fichiers', v_fichiers,
    'fichiers_gardes', v_gardes,
    'fichiers_autres', v_autres_f,
    'orphelines', v_orphelines,
    'total', v_total,
    'autres', v_autres,
    'autres_ligne', v_t,
    'compteurs', v_compteurs,
    'n', v_n_cible,
    'empreinte', v_empreinte)::text, true);
end
$cible$;

-- ---------------------------------------------------------------------------
-- 2. Inventory printout.
-- ---------------------------------------------------------------------------

\echo ''
\echo '== Target'
\pset expanded on
select g #>> '{fournisseur,id}' as fournisseur_id,
       g #>> '{fournisseur,nom}' as fournisseur_nom,
       g #>> '{fournisseur,raison}' as ligne_fournisseur,
       coalesce((select string_agg(x, ', ') from jsonb_array_elements_text(g #> '{cible,commande}') x), '(aucune)') as commandes,
       coalesce((select string_agg(x, '; ') from jsonb_array_elements_text(g -> 'colis') x), '(aucune)') as receptions,
       coalesce((select string_agg(x, ', ') from jsonb_array_elements_text(g -> 'batches') x), '(aucun)') as batches,
       coalesce((select string_agg(x, ', ') from jsonb_array_elements_text(g -> 'refs_test') x), '(aucune)') as references_du_test
  from (select current_setting('nettoyage.cible')::jsonb as g) s;
\pset expanded off

\echo ''
\echo '== Rows per table: total now, targeted (to delete), first targeted ids'
select k as "table",
       (g -> 'total' ->> k)::bigint as total,
       coalesce(jsonb_array_length(g -> 'cible' -> k), 0) as ciblees,
       coalesce((select string_agg(x, ' ') from jsonb_array_elements_text(g -> 'cible' -> k) with ordinality e(x, i)
                  where i <= 3), '')
       || case when jsonb_array_length(coalesce(g -> 'cible' -> k, '[]')) > 3 then ' ...' else '' end as premiers_ids
  from (select current_setting('nettoyage.cible')::jsonb as g) s, jsonb_object_keys(g -> 'total') k
 order by k;

\echo ''
\echo '== Targeted ids, complete (table: ids)'
\pset format unaligned
\pset tuples_only on
select k || ' (' || jsonb_array_length(v) || '): ' || (select string_agg(x, ' ') from jsonb_array_elements_text(v) x)
  from (select current_setting('nettoyage.cible')::jsonb as g) s, jsonb_each(g -> 'cible') c(k, v)
 order by k;
\pset tuples_only off
\pset format aligned

\echo ''
\echo '== nom_propose rows freed (batch back to null, the name returns to the list)'
select x as nom_propose_id
  from (select current_setting('nettoyage.cible')::jsonb as g) s, jsonb_array_elements_text(g -> 'liberer') x;

\echo ''
\echo '== Foreign key graph (pg_constraint): children of targeted parents, targeted and kept'
select e ->> 'fk' as fk, e ->> 'enfant' as enfant, e ->> 'parent' as parent,
       (e ->> 'cibles')::bigint as ciblees, (e ->> 'hors_cible')::bigint as gardees, e ->> 'ids_hors_cible' as ids_gardees
  from (select current_setting('nettoyage.cible')::jsonb as g) s, jsonb_array_elements(g -> 'aretes') e
 order by 3, 2;

\echo ''
\echo '== Storage objects to delete (bucket fichiers, through the Storage API)'
select f ->> 'nom' as objet, f ->> 'taille' as octets, f ->> 'raison' as raison
  from (select current_setting('nettoyage.cible')::jsonb as g) s, jsonb_array_elements(g -> 'fichiers') f
 order by 1;

\echo ''
\echo '== Storage objects KEPT although targeted (a kept row names them)'
select f ->> 'nom' as objet, f ->> 'par' as nomme_par
  from (select current_setting('nettoyage.cible')::jsonb as g) s, jsonb_array_elements(g -> 'fichiers_gardes') f
 order by 1;

\echo ''
\echo '== Other storage objects, not targeted (a human decides)'
select f ->> 'nom' as objet, f ->> 'taille' as octets, f ->> 'classe' as classe
  from (select current_setting('nettoyage.cible')::jsonb as g) s, jsonb_array_elements(g -> 'fichiers_autres') f
 order by 1;

\echo ''
\echo '== Parcels linked to no order, never targeted (a human decides)'
select o ->> 'id' as reception, o ->> 'fournisseur_id' as fournisseur_id, o ->> 'date_reception' as date_reception,
       o ->> 'expediteur' as expediteur, o ->> 'du_fournisseur' as du_fournisseur_cible
  from (select current_setting('nettoyage.cible')::jsonb as g) s, jsonb_array_elements(g -> 'orphelines') o
 order by 1;

\echo ''
\echo '== Conflicts (any conflict makes --executer refuse)'
select x as conflit
  from (select current_setting('nettoyage.cible')::jsonb as g) s, jsonb_array_elements_text(g -> 'conflits') x;

\echo ''
\echo '== Counters'
\pset expanded on
select g #>> '{compteurs,actuels}' as compteurs_actuels,
       g #>> '{compteurs,reception_seq}' as reception_seq_actuel,
       case when (g #>> '{compteurs,remise}')::boolean
            then format('remis : prochaine commande CMD-%s-001, prochaine réception REC-%s-001%s',
                        g #>> '{compteurs,annee}', g #>> '{compteurs,annee}',
                        case when (g #>> '{compteurs,fournisseur_remis}')::boolean then ', prochain fournisseur f1' else '' end)
            else 'inchangés : ' || (g #>> '{compteurs,raison}') end as apres,
       g #>> '{compteurs,batch_raison}' as batch
  from (select current_setting('nettoyage.cible')::jsonb as g) s;
\pset expanded off

\echo ''
\pset format unaligned
\pset tuples_only on
select 'AUTRES DONNEES: ' || (g ->> 'autres_ligne') from (select current_setting('nettoyage.cible')::jsonb as g) s;
select format('RESUME|%s|%s|%s|%s', g ->> 'n', g ->> 'empreinte',
              jsonb_array_length(g -> 'fichiers'), jsonb_array_length(g -> 'conflits'))
  from (select current_setting('nettoyage.cible')::jsonb as g) s;
\pset tuples_only off
\pset format aligned

-- ---------------------------------------------------------------------------
-- 3. Executer only: every write, in ONE statement, then its own verification.
-- ---------------------------------------------------------------------------

\if :executer
do $ecriture$
declare
  g           jsonb := current_setting('nettoyage.cible')::jsonb;
  v_c         jsonb := current_setting('nettoyage.cible')::jsonb -> 'compteurs';
  v_pk        jsonb;
  v_exclus    jsonb;
  v_apres_ex  jsonb;
  v_avant     jsonb := '{}';
  v_ordre     text[] := '{}';
  v_reste     text[];
  v_keys      text[];
  v_liberer   text[];
  v_t         text;
  v_n         bigint;
  v_h         text;
  v_expr      text;
  v_detail    text;
  v_cpt       text;
  v_jid       bigint;
  v_annee     text;
  v_lib_avant text;
  v_meta      text;
  r           record;
begin
  -- Proof this runs inside the runner's transaction, which holds the locks taken above:
  -- run by hand without --single-transaction, the locks are gone and nothing is written.
  if not exists (select 1 from pg_locks l
                  where l.pid = pg_backend_pid() and l.locktype = 'relation' and l.granted
                    and l.relation = 'public.commande'::regclass and l.mode = 'ShareRowExclusiveLock') then
    raise exception 'nettoyage: not inside the locked transaction of deploy/nettoyage-test.sh; nothing was changed';
  end if;
  if current_setting('nettoyage.empreinte') = '' or g ->> 'empreinte' <> current_setting('nettoyage.empreinte') then
    raise exception 'nettoyage: the data changed since this run''s inventory pass (fingerprint % now, % then); nothing was changed, run it again',
      g ->> 'empreinte', current_setting('nettoyage.empreinte');
  end if;
  if g ->> 'n' <> current_setting('nettoyage.attendu') then
    raise exception 'nettoyage: % row(s) targeted now, % expected; nothing was changed', g ->> 'n', current_setting('nettoyage.attendu');
  end if;
  if jsonb_array_length(g -> 'conflits') > 0 then
    raise exception 'nettoyage: % conflict(s), see the inventory; nothing was changed', jsonb_array_length(g -> 'conflits');
  end if;
  if (g ->> 'n')::bigint = 0 then
    raise exception 'nettoyage: nothing targeted; nothing was changed';
  end if;

  select jsonb_object_agg(c.relname, (
           select string_agg(format('t.%I::text', a.attname), ' || ''|'' || ' order by k.ord)
             from unnest(p.conkey) with ordinality k(attnum, ord)
             join pg_attribute a on a.attrelid = c.oid and a.attnum = k.attnum))
    into v_pk
    from pg_class c
    join pg_constraint p on p.conrelid = c.oid and p.contype = 'p'
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p');

  -- Rows the unchanged check leaves out: the targets, the freed names, the counters reset.
  v_liberer := array(select jsonb_array_elements_text(g -> 'liberer'));
  v_exclus := (g -> 'cible')
    || jsonb_build_object('nom_propose', coalesce(g #> '{cible,nom_propose}', '[]') || to_jsonb(v_liberer));
  if (v_c ->> 'remise')::boolean then
    v_exclus := v_exclus || jsonb_build_object(
      '_compteur', (select coalesce(jsonb_agg(cle), '[]') from public._compteur
                     where cle like 'commande\_%'
                        or (cle = 'fournisseur' and (v_c ->> 'fournisseur_remis')::boolean)
                        or (cle = 'batch' and (v_c ->> 'batch_remis')::boolean)),
      'reception_seq', (select coalesce(jsonb_agg(annee::text), '[]') from public.reception_seq));
  end if;

  -- Baseline: count and md5 of every kept row of every table in public and app, plus what
  -- lives outside them and must not move.
  for r in
    select n.nspname, c.relname
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where c.relkind in ('r', 'p') and n.nspname in ('public', 'app')
     order by 1, 2
  loop
    v_expr := case when r.nspname = 'public' then v_pk ->> r.relname end;
    execute format('select count(*), md5(coalesce(string_agg(to_jsonb(t)::text, %L order by to_jsonb(t)::text), %L)) from %I.%I t where %s',
                   ',', '', r.nspname, r.relname,
                   case when v_expr is null then 'true' else format('not (%s = any($1))', v_expr) end)
      into v_n, v_h using array(select jsonb_array_elements_text(v_exclus -> r.relname));
    v_avant := v_avant || jsonb_build_object(r.nspname || '.' || r.relname, jsonb_build_array(v_n, v_h));
  end loop;
  select md5(coalesce(string_agg((to_jsonb(t) - 'batch')::text, ',' order by t.id), ''))
    into v_lib_avant from public.nom_propose t where t.id = any(v_liberer);
  select concat_ws('|',
           (select count(*) from auth.users),
           (select md5(coalesce(string_agg(o.name || '@' || o.updated_at::text, ',' order by o.name), ''))
              from storage.objects o where o.bucket_id = 'fichiers'),
           (select md5(coalesce(string_agg(t.tgrelid::regclass::text || '|' || t.tgname || '|' || t.tgenabled::text,
                                           ',' order by t.tgrelid::regclass::text, t.tgname), ''))
              from pg_trigger t join pg_class c on c.oid = t.tgrelid
             where not t.tgisinternal and c.relnamespace in ('public'::regnamespace, 'app'::regnamespace)),
           (select md5(coalesce(string_agg(c.oid::regclass::text || '|' || c.relrowsecurity::text || '|' || c.relforcerowsecurity::text,
                                           ',' order by c.oid::regclass::text), ''))
              from pg_class c where c.relkind in ('r', 'p')
               and c.relnamespace in ('public'::regnamespace, 'app'::regnamespace)))
    into v_meta;

  -- Delete order from pg_constraint: a table goes once no other remaining table of the set
  -- references it, so children always go before their parents.
  v_reste := array(select jsonb_object_keys(g -> 'cible') order by 1);
  while cardinality(v_reste) > 0 loop
    select x into v_t
      from unnest(v_reste) x
     where not exists (
             select 1 from pg_constraint k
               join pg_class ce on ce.oid = k.conrelid
               join pg_class cp on cp.oid = k.confrelid
              where k.contype = 'f'
                and cp.relnamespace = 'public'::regnamespace and cp.relname = x
                and ce.relnamespace = 'public'::regnamespace and ce.relname = any(v_reste) and ce.relname <> x)
     order by x limit 1;
    if v_t is null then
      raise exception 'nettoyage: foreign key cycle among %; nothing was changed', v_reste;
    end if;
    v_ordre := v_ordre || v_t;
    v_reste := array_remove(v_reste, v_t);
  end loop;
  raise notice 'delete order: %', array_to_string(v_ordre, ' > ');

  -- The ledger is append-only (0725); its trigger lets a DELETE through only when this
  -- transaction set app.purge = 'on'. Set local, reset right after the deletes.
  perform set_config('app.purge', 'on', true);
  foreach v_t in array v_ordre loop
    v_keys := array(select jsonb_array_elements_text(g -> 'cible' -> v_t));
    execute format('delete from public.%I t where %s = any($1)', v_t, v_pk ->> v_t) using v_keys;
    get diagnostics v_n = row_count;
    if v_n <> cardinality(v_keys) then
      raise exception 'nettoyage: public.% deleted % row(s), the inventory counted %; rolled back', v_t, v_n, cardinality(v_keys);
    end if;
    raise notice 'deleted % row(s) from public.%', v_n, v_t;
    v_detail := concat_ws(', ', v_detail, v_t || ' ' || v_n);
  end loop;
  perform set_config('app.purge', '', true);

  if cardinality(v_liberer) > 0 then
    update public.nom_propose set batch = null
     where id = any(v_liberer) and batch = any(array(select jsonb_array_elements_text(g -> 'batches')));
    get diagnostics v_n = row_count;
    if v_n <> cardinality(v_liberer) then
      raise exception 'nettoyage: freed % nom_propose row(s), the inventory counted %; rolled back', v_n, cardinality(v_liberer);
    end if;
    raise notice 'freed % nom_propose row(s) (batch back to null)', v_n;
  end if;

  -- Counters, exactly as the inventory planned them.
  v_annee := v_c ->> 'annee';
  if (v_c ->> 'remise')::boolean then
    if exists (select 1 from public.commande) or exists (select 1 from public.reception) or exists (select 1 from public.ligne) then
      raise exception 'nettoyage: commande, reception or ligne rows remain although the inventory planned the counter reset; rolled back';
    end if;
    delete from public._compteur where cle like 'commande\_%';
    delete from public.reception_seq;
    if (v_c ->> 'fournisseur_remis')::boolean then
      if exists (select 1 from public.fournisseur) then
        raise exception 'nettoyage: a supplier remains although the inventory planned the fournisseur counter reset; rolled back';
      end if;
      insert into public._compteur (cle, valeur) values ('fournisseur', 0)
        on conflict (cle) do update set valeur = 0;
    end if;
    if (v_c ->> 'batch_remis')::boolean then
      update public._compteur set valeur = (v_c ->> 'batch_b0')::int where cle = 'batch';
      get diagnostics v_n = row_count;
      if v_n <> 1 then raise exception 'nettoyage: counter batch not found; rolled back'; end if;
    end if;
    v_cpt := format('Compteurs remis comme à la mise en service : prochaine commande CMD-%s-001, prochaine réception REC-%s-001%s ; batch %s',
                    v_annee, v_annee,
                    case when (v_c ->> 'fournisseur_remis')::boolean then ', prochain fournisseur f1' else '' end,
                    v_c ->> 'batch_raison');
  else
    v_cpt := 'Compteurs inchangés : ' || (v_c ->> 'raison');
  end if;
  raise notice '%', v_cpt;

  -- The one journal row. Same columns as app.jl(); heure in Paris time, like quand.
  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (
    'Admin'::public.acteur,
    app.aujourd_hui(),
    date_trunc('second', now() at time zone 'Europe/Paris')::time,
    'Nettoyage des données de test',
    format('Fournisseur %s (%s) %s ; commandes %s ; réceptions %s ; %s ligne(s) supprimée(s) ; %s fichier(s) retirés du stockage ensuite',
           g #>> '{fournisseur,nom}', g #>> '{fournisseur,id}',
           case when (g #>> '{fournisseur,supprime}')::boolean then 'supprimé' else 'gardé' end,
           coalesce((select string_agg(x, ', ') from jsonb_array_elements_text(g #> '{cible,commande}') x), 'aucune'),
           coalesce((select string_agg(x, ', ') from jsonb_array_elements_text(g #> '{cible,reception}') x), 'aucune'),
           g ->> 'n', jsonb_array_length(g -> 'fichiers')),
    v_detail,
    v_cpt,
    '')
  returning id into v_jid;

  -- Verification. Any mismatch raises and the whole transaction rolls back.
  v_apres_ex := v_exclus || jsonb_build_object('journal', coalesce(v_exclus -> 'journal', '[]') || to_jsonb(v_jid::text));
  for r in
    select n.nspname, c.relname
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where c.relkind in ('r', 'p') and n.nspname in ('public', 'app')
     order by 1, 2
  loop
    v_expr := case when r.nspname = 'public' then v_pk ->> r.relname end;
    execute format('select count(*), md5(coalesce(string_agg(to_jsonb(t)::text, %L order by to_jsonb(t)::text), %L)) from %I.%I t where %s',
                   ',', '', r.nspname, r.relname,
                   case when v_expr is null then 'true' else format('not (%s = any($1))', v_expr) end)
      into v_n, v_h using array(select jsonb_array_elements_text(v_apres_ex -> r.relname));
    if jsonb_build_array(v_n, v_h) <> v_avant -> (r.nspname || '.' || r.relname) then
      raise exception 'nettoyage: kept rows of %.% changed (% before, % after, md5 % then %); rolled back',
        r.nspname, r.relname, v_avant -> (r.nspname || '.' || r.relname) -> 0, v_n,
        v_avant -> (r.nspname || '.' || r.relname) ->> 1, v_h;
    end if;
    if v_expr is not null and g -> 'cible' ? r.relname then
      execute format('select count(*) from public.%I t where %s = any($1)', r.relname, v_expr)
        into v_n using array(select jsonb_array_elements_text(g -> 'cible' -> r.relname));
      if v_n <> 0 then
        raise exception 'nettoyage: % targeted row(s) still in public.%; rolled back', v_n, r.relname;
      end if;
    end if;
  end loop;
  if (select count(*) from public.journal where id = v_jid and objet = 'Nettoyage des données de test') <> 1 then
    raise exception 'nettoyage: the journal row is missing; rolled back';
  end if;
  if cardinality(v_liberer) > 0 then
    if exists (select 1 from public.nom_propose where id = any(v_liberer) and batch is not null)
       or (select md5(coalesce(string_agg((to_jsonb(t) - 'batch')::text, ',' order by t.id), ''))
             from public.nom_propose t where t.id = any(v_liberer)) <> v_lib_avant then
      raise exception 'nettoyage: the freed nom_propose rows are not exactly freed; rolled back';
    end if;
  end if;
  if (v_c ->> 'remise')::boolean then
    if exists (select 1 from public._compteur where cle like 'commande\_%') or exists (select 1 from public.reception_seq) then
      raise exception 'nettoyage: order or parcel counters not reset; rolled back';
    end if;
    if (v_c ->> 'fournisseur_remis')::boolean
       and (select valeur from public._compteur where cle = 'fournisseur') is distinct from 0 then
      raise exception 'nettoyage: counter fournisseur is not 0; rolled back';
    end if;
    if (v_c ->> 'batch_remis')::boolean
       and (select valeur from public._compteur where cle = 'batch') is distinct from (v_c ->> 'batch_b0')::int then
      raise exception 'nettoyage: counter batch is not %; rolled back', v_c ->> 'batch_b0';
    end if;
  end if;
  if concat_ws('|',
       (select count(*) from auth.users),
       (select md5(coalesce(string_agg(o.name || '@' || o.updated_at::text, ',' order by o.name), ''))
          from storage.objects o where o.bucket_id = 'fichiers'),
       (select md5(coalesce(string_agg(t.tgrelid::regclass::text || '|' || t.tgname || '|' || t.tgenabled::text,
                                       ',' order by t.tgrelid::regclass::text, t.tgname), ''))
          from pg_trigger t join pg_class c on c.oid = t.tgrelid
         where not t.tgisinternal and c.relnamespace in ('public'::regnamespace, 'app'::regnamespace)),
       (select md5(coalesce(string_agg(c.oid::regclass::text || '|' || c.relrowsecurity::text || '|' || c.relforcerowsecurity::text,
                                       ',' order by c.oid::regclass::text), ''))
          from pg_class c where c.relkind in ('r', 'p')
           and c.relnamespace in ('public'::regnamespace, 'app'::regnamespace))) <> v_meta then
    raise exception 'nettoyage: accounts, storage rows, triggers or RLS flags changed; rolled back';
  end if;

  perform set_config('nettoyage.resultat', jsonb_build_object(
    'journal_id', v_jid, 'ordre', to_jsonb(v_ordre), 'detail', v_detail, 'compteurs', v_cpt)::text, true);
  raise notice 'nettoyage OK: % row(s) deleted in the order %, journal row %, all kept rows unchanged',
    g ->> 'n', array_to_string(v_ordre, ' > '), v_jid;
end
$ecriture$;

\echo ''
\echo '== Written (commits when psql ends)'
\pset expanded on
select r ->> 'journal_id' as ligne_journal, r ->> 'detail' as supprime, r ->> 'compteurs' as compteurs
  from (select current_setting('nettoyage.resultat')::jsonb as r) s;
\pset expanded off
\pset format unaligned
\pset tuples_only on
select 'FICHIER|' || (f ->> 'ts') || '|' || (f ->> 'enc') || '|' || (f ->> 'nom')
  from (select current_setting('nettoyage.cible')::jsonb as g) s, jsonb_array_elements(g -> 'fichiers') f
 order by f ->> 'nom';
\pset tuples_only off
\pset format aligned
\endif
