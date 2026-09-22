-- 0200_rpc_commandes.sql
-- Orders and suppliers: phase A, spec steps 1 to 25 (screens A, B, C, D).
--
-- One Postgres function per user-visible action, security definer, following the recipe
-- of PLAN.md section 3: lock the aggregate row, assert the guard (screen permission plus
-- the step's own actor list, never a bare role literal), write the fields, bump version,
-- journal at the spec step number, queue notifications and tasks, and record one
-- action_log row with a narrow inverse patch. The client never UPDATEs commande.statut or
-- ligne.pret_a_produire directly: RLS grants that column no direct write path, this file
-- is the only door.
--
-- Beyond the 16 RPCs named in the executor brief (b1_creer ... c_corriger_expedition), this
-- file adds a small number of RPCs the brief's screens deliverable still needs so every
-- mutating control is journaled through the one door: c_cocher (step 8 checkboxes),
-- c_ligne_corriger (step 16 batch/Réf. CBDOO hand correction), c_date_facture_manuelle
-- (step 21 fallback when the invoice is unreadable), and d_creer_fournisseur /
-- d_modifier_fournisseur (screen D). These are called out in the executor's final report.
--
-- Dates: the app pins a simulated "today" (DATE_DEMO in src/domain/constants.ts, already
-- shown by wave 1's TopBar as "Date simulee") rather than the server clock, exactly as the
-- mockup pins S.date. Every RPC that stamps a business date therefore takes that date as a
-- parameter from the client; only the journal's `heure` uses the real wall clock, matching
-- the mockup's hhmm().

-- ---------------------------------------------------------------------------
-- 0. Counters. Internal to the RPC layer: RLS is forced with zero policies, so only a
--    security definer function owned by the migration role (postgres, a superuser in
--    local dev, therefore exempt from RLS regardless of FORCE) can reach it.
-- ---------------------------------------------------------------------------

create table public._compteur (
  cle    text primary key,
  valeur integer not null default 0
);

comment on table public._compteur is
  'Named counters for id generation: commande_<annee> (N deg commande), batch (global Batch sequence), fournisseur (global fournisseur id). Never exposed through PostgREST: no policy grants it to authenticated or anon.';

alter table public._compteur enable row level security;
alter table public._compteur force row level security;

-- Seeded to match supabase/seed.sql (CMD-2026-009 to 013, batches up to 142x, suppliers
-- f1/f2), so the first order created after a fresh db reset is CMD-2026-014 exactly as the
-- phase A doc's own examples assume.
insert into public._compteur (cle, valeur) values
  ('commande_2026', 13),
  ('batch', 142),
  ('fournisseur', 2)
on conflict (cle) do nothing;

create function app.next_cmd_id(p_aujourdhui date)
  returns text
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_annee text := to_char(p_aujourdhui, 'YYYY');
  v_cle   text := 'commande_' || v_annee;
  v_n     integer;
begin
  insert into public._compteur (cle, valeur) values (v_cle, 1)
    on conflict (cle) do update set valeur = public._compteur.valeur + 1
    returning valeur into v_n;
  return 'CMD-' || v_annee || '-' || lpad(v_n::text, 3, '0');
end;
$$;

create function app.next_batch()
  returns text
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_n integer;
begin
  update public._compteur set valeur = valeur + 1 where cle = 'batch' returning valeur into v_n;
  return v_n::text;
end;
$$;

create function app.next_fournisseur_id()
  returns text
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_n integer;
begin
  update public._compteur set valeur = valeur + 1 where cle = 'fournisseur' returning valeur into v_n;
  return 'f' || v_n::text;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1. Small helpers shared by every RPC below.
-- ---------------------------------------------------------------------------

-- The step's own actor list. Membership in a data-carried array, never a single
-- `role = 'Literal'` comparison: decision C2. Admin always passes, matching every other
-- app.* guard.
create function app.role_in(variadic p_roles public.role_app[])
  returns boolean
  language sql
  stable
  security definer
  set search_path = public, pg_catalog
as $$
  select app.role() = 'Admin'::public.role_app or app.role() = any(p_roles)
$$;

-- Port of jl(): one journal row, `quand` pinned to the simulated "today", `heure` the real
-- wall clock. qui defaults to the caller's own role.
create function app.jl(
  p_objet       text,
  p_quoi        text,
  p_ancienne    text,
  p_nouvelle    text,
  p_col         text,
  p_aujourdhui  date,
  p_qui         public.acteur default null,
  p_cmd_id      text default null,
  p_reception_id text default null,
  p_ligne_id    uuid default null
) returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
begin
  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, reception_id, ligne_id)
  values (
    coalesce(p_qui, app.role()::text::public.acteur),
    p_aujourdhui,
    localtime,
    p_objet,
    p_quoi,
    coalesce(p_ancienne, ''),
    coalesce(p_nouvelle, ''),
    coalesce(p_col, ''),
    p_cmd_id,
    p_reception_id,
    p_ligne_id
  );
end;
$$;

-- Port of slack(): one notification row, plus a tache for `pour` and, when present,
-- `pour2`, deduped through the partial unique index so "never two identical open tasks"
-- is an invariant and never a convention. Returns true when a task was actually queued
-- (pour is not null), which callers use to decide whether to set action_log.externe.
create function app.notifier(
  p_col          text,
  p_canal        text,
  p_mention      text[],
  p_titre        text,
  p_lignes       text[],
  p_pour         public.role_app,
  p_pour2        public.role_app,
  p_tache_titre  text,
  p_tache_type   text,
  p_cmd_id       text,
  p_ligne_id     uuid,
  p_reception_id text,
  p_ref          text,
  p_lien         jsonb,
  p_aujourdhui   date
) returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
begin
  insert into public.notification (col, canal, mention, titre, lignes, cmd_id, ligne_id, reception_id, pour, pour2, tache_titre, tache_type)
  values (p_col, p_canal, p_mention, p_titre, p_lignes, p_cmd_id, p_ligne_id, p_reception_id, p_pour, p_pour2, p_tache_titre, p_tache_type);

  if p_pour is not null then
    insert into public.tache (pour, titre, type, cmd_id, ligne_id, reception_id, ref, lien, date, heure)
    values (p_pour, p_tache_titre, p_tache_type, p_cmd_id, p_ligne_id, p_reception_id, p_ref, p_lien, p_aujourdhui, localtime)
    on conflict (pour, type, (coalesce(cmd_id, '')), (coalesce(ligne_id::text, '')), (coalesce(reception_id, '')), (coalesce(ref, '')))
      where ouverte
      do nothing;

    if p_pour2 is not null then
      insert into public.tache (pour, titre, type, cmd_id, ligne_id, reception_id, ref, lien, date, heure)
      values (p_pour2, p_tache_titre, p_tache_type, p_cmd_id, p_ligne_id, p_reception_id, p_ref, p_lien, p_aujourdhui, localtime)
      on conflict (pour, type, (coalesce(cmd_id, '')), (coalesce(ligne_id::text, '')), (coalesce(reception_id, '')), (coalesce(ref, '')))
        where ouverte
        do nothing;
    end if;
  end if;
end;
$$;

-- Closes every open task of the listed types for one order, journaling each closure as
-- Automatique. Port of retirerTaches/fermerTaches.
create function app.fermer_taches(
  p_cmd_id     text,
  p_types      text[],
  p_raison     text,
  p_aujourdhui date
) returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  r record;
begin
  for r in
    select * from public.tache
     where ouverte and cmd_id = p_cmd_id and type = any(p_types)
  loop
    update public.tache set ouverte = false, retiree_le = p_aujourdhui, raison = p_raison where id = r.id;
    perform app.jl(
      'Mon poste de ' || r.pour::text, 'Tâche retirée : ' || r.titre, 'ouverte', p_raison, '',
      p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id
    );
  end loop;
end;
$$;

-- One action_log row. externe is the reason a mutation cannot be undone: set whenever the
-- caller queued a notification (a Slack "left the building"), independent of whether that
-- notification carried a task.
create function app.tracer(
  p_action        text,
  p_scope_type    text,
  p_scope_id      text,
  p_scope_version integer,
  p_inverse       jsonb,
  p_externe       text default null
) returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
begin
  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse, externe)
  values (auth.uid(), app.role(), p_action, p_scope_type, p_scope_id, p_scope_version, p_inverse, p_externe);
end;
$$;

-- dernierAchat(fournId, ref, saufCmdId): the most recent prior line for the same supplier
-- and Réf. Fournisseur, excluding the order being created/requalified.
create function app.dernier_achat(
  p_fournisseur_id text,
  p_ref_fournisseur text,
  p_sauf_cmd_id text
) returns table (batch text, ref_cbdoo text, type_produit text)
  language sql
  stable
  security definer
  set search_path = public, pg_catalog
as $$
  select l.batch, l.ref_cbdoo, l.type_produit
    from public.ligne l
    join public.commande c on c.id = l.cmd_id
   where p_fournisseur_id is not null
     and c.fournisseur_id = p_fournisseur_id
     and l.ref_fournisseur = p_ref_fournisseur
     and l.batch is not null
     and l.cmd_id <> coalesce(p_sauf_cmd_id, '')
   order by c.date_creation desc, c.id desc
   limit 1
$$;

-- qualifierLigne: type produit, nouveau, trouve. categorie is always defaulted to 'Cher'
-- by the caller, matching the mockup's own unconditional reset.
create function app.qualifier_ligne(
  p_fournisseur_id text,
  p_ref_fournisseur text,
  p_sauf_cmd_id text
) returns table (type_produit text, nouveau text, trouve jsonb)
  language plpgsql
  stable
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_batch text;
  v_ref_cbdoo text;
  v_type text;
begin
  select d.batch, d.ref_cbdoo, d.type_produit into v_batch, v_ref_cbdoo, v_type
    from app.dernier_achat(p_fournisseur_id, p_ref_fournisseur, p_sauf_cmd_id) d;

  if v_batch is not null then
    return query select v_type, 'non'::text, jsonb_build_object('batch', v_batch, 'ref_cbdoo', v_ref_cbdoo);
  else
    return query select 'Fleur'::text, 'oui'::text, null::jsonb;
  end if;
end;
$$;

grant execute on function app.role_in(public.role_app[])            to authenticated, service_role;
grant execute on function app.next_cmd_id(date)                      to service_role;
grant execute on function app.next_batch()                           to service_role;
grant execute on function app.next_fournisseur_id()                  to service_role;
grant execute on function app.jl(text, text, text, text, text, date, public.acteur, text, text, uuid) to service_role;
grant execute on function app.notifier(text, text, text[], text, text[], public.role_app, public.role_app, text, text, text, uuid, text, text, jsonb, date) to service_role;
grant execute on function app.fermer_taches(text, text[], text, date) to service_role;
grant execute on function app.tracer(text, text, text, integer, jsonb, text) to service_role;
grant execute on function app.dernier_achat(text, text, text)        to service_role;
grant execute on function app.qualifier_ligne(text, text, text)      to service_role;

-- ---------------------------------------------------------------------------
-- 2. B1: quote intake. Steps 1-3 (alt 4). No reverse RPC (PLAN.md section 3: cancel and
--    recreate only), so no action_log row: there is nothing for Retour to undo yet, and the
--    phase A doc's own open questions say so ("not specified for anything after Creer").
-- ---------------------------------------------------------------------------

create function public.b1_creer(
  p_mode            text,             -- 'Devis' | 'Facture'
  p_devis_fichier   text,
  p_facture_fichier text,
  p_fournisseur_lu  text,
  p_montant         numeric,
  p_iban_lu         text,
  p_date_facture    date,
  p_illisible       boolean,
  p_lignes          jsonb,            -- [{ref_fournisseur, quantite_kg, prix_achat_g}]
  p_aujourdhui      date
) returns text
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_id           text;
  v_fournisseur_id text;
  v_ligne        jsonb;
  v_qualif       record;
begin
  if not app.peut_modifier('C') or not app.role_in('Lukasz') then
    raise exception 'Réservé à Lukasz' using errcode = '42501';
  end if;
  if p_mode not in ('Devis', 'Facture') then
    raise exception 'Mode invalide';
  end if;

  v_id := app.next_cmd_id(p_aujourdhui);

  if not p_illisible then
    select id into v_fournisseur_id from public.fournisseur where nom = p_fournisseur_lu limit 1;
  end if;

  insert into public.commande (
    id, date_creation, cree_par, mode, statut,
    fournisseur_id, fournisseur_lu, fournisseur_valide, lignes_validees, illisible,
    montant, iban_lu, devis_fichier, facture_fichier, date_facture,
    facture_presente, cases, comparaisons, probleme,
    double_check, version
  ) values (
    v_id, p_aujourdhui, app.role(), p_mode, 'Devis reçu',
    v_fournisseur_id, case when p_illisible then '' else p_fournisseur_lu end, false, false, coalesce(p_illisible, false),
    p_montant, case when p_illisible then '' else p_iban_lu end,
    case when p_mode = 'Facture' then null else p_devis_fichier end,
    case when p_mode = 'Facture' then p_facture_fichier else null end,
    case when p_mode = 'Facture' then p_date_facture else null end,
    case when p_mode = 'Facture' then 'Oui' else null end,
    '{}'::jsonb, null, null,
    case when p_mode = 'Facture' then 'sans devis' else null end, 0
  );

  for v_ligne in select * from jsonb_array_elements(coalesce(p_lignes, '[]'::jsonb))
  loop
    select * into v_qualif
      from app.qualifier_ligne(v_fournisseur_id, v_ligne ->> 'ref_fournisseur', null);

    insert into public.ligne (
      cmd_id, ref_fournisseur, quantite_kg, prix_achat_g, categorie, type_produit, nouveau,
      facture_presente, trouve, version
    ) values (
      v_id,
      coalesce(v_ligne ->> 'ref_fournisseur', ''),
      nullif(v_ligne ->> 'quantite_kg', '')::numeric,
      nullif(v_ligne ->> 'prix_achat_g', '')::numeric,
      'Cher', v_qualif.type_produit, v_qualif.nouveau,
      case when p_mode = 'Facture' then 'Oui' else null end,
      v_qualif.trouve, 0
    );
  end loop;

  perform app.jl(
    'Commande ' || v_id,
    'Commande créée' || case when p_mode = 'Facture' then ' avec la facture, sans devis' else '' end,
    '', 'Statut commande = Devis reçu',
    case when p_mode = 'Facture' then '4' else '3' end,
    p_aujourdhui, app.role()::text::public.acteur, v_id
  );

  if p_illisible then
    perform app.jl('Commande ' || v_id, 'Lecture IA : lecture impossible', '', '', '3', p_aujourdhui, 'Automatique'::public.acteur, v_id);
  else
    perform app.jl(
      'Commande ' || v_id,
      'Lecture IA du ' || case when p_mode = 'Facture' then 'fichier facture' else 'devis' end
        || ' : fournisseur ' || case when v_fournisseur_id is not null then 'trouvé' else 'pas trouvé (' || coalesce(p_fournisseur_lu, '') || ')' end
        || ', Montant = ' || coalesce(p_montant::text, ''),
      '', '', case when p_mode = 'Facture' then '4' else '3' end,
      p_aujourdhui, 'Automatique'::public.acteur, v_id
    );
  end if;

  return v_id;
end;
$$;

comment on function public.b1_creer is
  'Step 2-3 (alt 4): create the order from an AI-read devis or facture. No reverse RPC by design.';

-- ---------------------------------------------------------------------------
-- 3. B2: supplier validation. Step 5.
-- ---------------------------------------------------------------------------

create function public.b2_fournisseur(
  p_cmd_id         text,
  p_fournisseur_id text,
  p_aujourdhui     date
) returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_statut public.statut_commande;
  v_version integer;
  v_avant text;
  v_avant_nom text;
  v_nom text;
  v_ligne record;
  v_qualif record;
begin
  if not app.peut_modifier('C') or not app.role_in('Lukasz') then
    raise exception 'Réservé à Lukasz' using errcode = '42501';
  end if;
  if p_fournisseur_id is null then
    raise exception 'Fournisseur obligatoire';
  end if;

  select statut, version, fournisseur_id into v_statut, v_version, v_avant
    from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut <> 'Devis reçu' then
    raise exception 'Actif seulement si Statut commande = Devis reçu';
  end if;

  select nom into v_avant_nom from public.fournisseur where id = v_avant;
  select nom into v_nom from public.fournisseur where id = p_fournisseur_id;
  if v_nom is null then raise exception 'Fournisseur introuvable'; end if;

  update public.commande
     set fournisseur_id = p_fournisseur_id, fournisseur_valide = true, version = version + 1
   where id = p_cmd_id;

  perform app.jl(
    'Commande ' || p_cmd_id, 'Fournisseur validé',
    coalesce(v_avant_nom, '(aucun)'), v_nom, '5', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id
  );

  if v_avant is distinct from p_fournisseur_id then
    for v_ligne in select id, ref_fournisseur from public.ligne where cmd_id = p_cmd_id loop
      select * into v_qualif from app.qualifier_ligne(p_fournisseur_id, v_ligne.ref_fournisseur, p_cmd_id);
      update public.ligne
         set categorie = 'Cher', type_produit = v_qualif.type_produit, nouveau = v_qualif.nouveau,
             trouve = v_qualif.trouve, version = version + 1
       where id = v_ligne.id;
    end loop;
  end if;

  perform app.tracer(
    'b2_fournisseur', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id,
      'set', jsonb_build_object('fournisseur_id', v_avant, 'fournisseur_valide', false))
  );
end;
$$;

create function public.c_corriger_fournisseur(p_cmd_id text, p_aujourdhui date) returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_statut public.statut_commande; v_version integer; v_nom text; v_fid text;
begin
  if not app.peut_modifier('C') or not app.role_in('Lukasz') then
    raise exception 'Réservé à Lukasz' using errcode = '42501';
  end if;
  select statut, version, fournisseur_id into v_statut, v_version, v_fid
    from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut <> 'Devis reçu' then raise exception 'Corrigible seulement sur Devis reçu'; end if;

  select nom into v_nom from public.fournisseur where id = v_fid;

  update public.commande set fournisseur_valide = false, version = version + 1 where id = p_cmd_id;

  perform app.jl('Commande ' || p_cmd_id, 'Fournisseur validé corrigé', coalesce(v_nom, ''), 'à choisir de nouveau', '5', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.tracer('c_corriger_fournisseur', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('fournisseur_valide', true)));
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. B3: line validation. Step 6-7.
-- ---------------------------------------------------------------------------

create function public.b3_valider_lignes(p_cmd_id text, p_aujourdhui date) returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_statut public.statut_commande;
  v_version integer;
  v_fournisseur_id text;
  v_fournisseur_lu text;
  v_iban_lu text;
  v_iban_ref text;
  v_nom text;
  v_prix jsonb := '[]'::jsonb;
  v_ligne record;
  v_dernier record;
  v_res text;
  v_resume text[] := '{}';
  v_slack_lignes text[] := '{}';
  v_fournisseur_res text;
  v_iban_res text;
  v_illisible boolean;
begin
  if not app.peut_modifier('C') or not app.role_in('Lukasz') then
    raise exception 'Réservé à Lukasz' using errcode = '42501';
  end if;

  select statut, version, fournisseur_id, fournisseur_lu, iban_lu, illisible
    into v_statut, v_version, v_fournisseur_id, v_fournisseur_lu, v_iban_lu, v_illisible
    from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut <> 'Devis reçu' then raise exception 'Actif seulement sur Devis reçu'; end if;

  select nom, iban into v_nom, v_iban_ref from public.fournisseur where id = v_fournisseur_id;

  for v_ligne in select id, ref_fournisseur, quantite_kg, prix_achat_g from public.ligne where cmd_id = p_cmd_id loop
    select * into v_dernier from app.dernier_achat(v_fournisseur_id, v_ligne.ref_fournisseur, p_cmd_id);
    v_res := case
      when v_dernier.batch is null then 'jamais acheté'
      else (
        select case when exists (
          select 1 from public.ligne l2
            join public.commande c2 on c2.id = l2.cmd_id
           where c2.fournisseur_id = v_fournisseur_id and l2.ref_fournisseur = v_ligne.ref_fournisseur
             and l2.batch = v_dernier.batch and l2.prix_achat_g = v_ligne.prix_achat_g
        ) then 'OK' else 'écart' end
      )
    end;
    v_prix := v_prix || jsonb_build_object(
      'ligne_id', v_ligne.id, 'ref', v_ligne.ref_fournisseur,
      'prix', v_ligne.prix_achat_g, 'res', v_res
    );
    v_resume := v_resume || (v_ligne.ref_fournisseur || ' : ' || v_res);
    v_slack_lignes := v_slack_lignes || ('  ' || v_ligne.ref_fournisseur || ' · ' || coalesce(v_ligne.quantite_kg::text, '') || ' kg · ' || coalesce(v_ligne.prix_achat_g::text, '') || ' €/g');
  end loop;

  v_fournisseur_res := case
    when v_illisible then 'à définir'
    when v_nom is not null and v_fournisseur_lu = v_nom then 'OK'
    else 'écart'
  end;
  v_iban_res := case
    when v_illisible then 'à définir'
    when v_iban_ref is not null and v_iban_lu = v_iban_ref then 'OK'
    else 'écart'
  end;

  update public.commande
     set lignes_validees = true,
         comparaisons = jsonb_build_object(
           'prix', v_prix,
           'fournisseur', jsonb_build_object('lu', v_fournisseur_lu, 'fiche', coalesce(v_nom, ''), 'res', v_fournisseur_res),
           'iban', jsonb_build_object('lu', v_iban_lu, 'ref', coalesce(v_iban_ref, ''), 'res', v_iban_res)
         ),
         version = version + 1
   where id = p_cmd_id;

  perform app.jl('Commande ' || p_cmd_id, 'Lignes produits validées', '', array_to_string(v_resume, ' ; '), '6', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.jl('Commande ' || p_cmd_id, '3 comparaisons calculées', '',
    'prix : ' || array_to_string(v_resume, ', ') || ' · fournisseur : ' || v_fournisseur_res || ' · IBAN : ' || v_iban_res,
    '8', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id);

  perform app.notifier(
    '7', '#achats', array['@Karol'], 'Nouvelle commande à vérifier', v_slack_lignes,
    'Karol', null, 'Commande ' || p_cmd_id || ' à vérifier', 'a_verifier',
    p_cmd_id, null, null, null, jsonb_build_object('screen', 'C', 'arg', p_cmd_id), p_aujourdhui
  );

  perform app.tracer('b3_valider_lignes', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('lignes_validees', false, 'comparaisons', null),
      'taches_fermer', jsonb_build_array(jsonb_build_object('type', 'a_verifier', 'cmd_id', p_cmd_id))),
    'un message Slack est parti'
  );
end;
$$;

create function public.c_corriger_lignes(p_cmd_id text, p_aujourdhui date) returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare v_statut public.statut_commande; v_version integer;
begin
  if not app.peut_modifier('C') or not app.role_in('Lukasz') then
    raise exception 'Réservé à Lukasz' using errcode = '42501';
  end if;
  select statut, version into v_statut, v_version from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut <> 'Devis reçu' then raise exception 'Corrigible seulement sur Devis reçu'; end if;

  update public.commande set lignes_validees = false, version = version + 1 where id = p_cmd_id;
  perform app.jl('Commande ' || p_cmd_id, 'Lignes validées corrigé', 'validées', 'à valider de nouveau', '6', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.tracer('c_corriger_lignes', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('lignes_validees', true)));
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. C1: Karol's verification loop. Steps 8-10.
-- ---------------------------------------------------------------------------

create function public.c_cocher(p_cmd_id text, p_cle text, p_val boolean, p_aujourdhui date) returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_statut public.statut_commande; v_version integer; v_lignes_validees boolean; v_probleme jsonb;
  v_label text;
begin
  if not app.peut_modifier('C') or not app.role_in('Lukasz', 'Karol') then
    raise exception 'Réservé à Lukasz ou Karol' using errcode = '42501';
  end if;
  if p_cle not in ('prix', 'tva', 'fournisseur', 'iban') then raise exception 'Case inconnue'; end if;

  select statut, version, lignes_validees, probleme into v_statut, v_version, v_lignes_validees, v_probleme
    from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut <> 'Devis reçu' or not v_lignes_validees or coalesce((v_probleme ->> 'enCours')::boolean, false) then
    raise exception 'Case non modifiable dans cet état';
  end if;

  v_label := case p_cle when 'prix' then 'Prix d''achat / g' when 'tva' then 'TVA' when 'fournisseur' then 'Fournisseur' else 'IBAN' end;

  update public.commande
     set cases = jsonb_set(cases, array[p_cle], jsonb_build_object('coche', p_val, 'qui', app.role(), 'quand', p_aujourdhui)),
         version = version + 1
   where id = p_cmd_id;

  perform app.jl('Commande ' || p_cmd_id, 'Case ' || v_label || ' ' || case when p_val then 'cochée' else 'décochée' end,
    case when p_val then 'non' else 'oui' end, case when p_val then 'oui' else 'non' end, '8', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);

  perform app.tracer('c_cocher', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('cases', jsonb_set('{}'::jsonb, array[p_cle], jsonb_build_object('coche', not p_val)))));
end;
$$;

create function public.c_verifie(p_cmd_id text, p_aujourdhui date) returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_statut public.statut_commande; v_version integer; v_cases jsonb; v_lignes_validees boolean; v_probleme jsonb;
begin
  if not app.peut_modifier('C') or not app.role_in('Lukasz', 'Karol') then
    raise exception 'Réservé à Lukasz ou Karol' using errcode = '42501';
  end if;

  select statut, version, cases, lignes_validees, probleme into v_statut, v_version, v_cases, v_lignes_validees, v_probleme
    from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut <> 'Devis reçu' then raise exception 'Actif seulement sur Devis reçu'; end if;
  if not v_lignes_validees then raise exception 'Lignes pas encore validées'; end if;
  if coalesce((v_probleme ->> 'enCours')::boolean, false) then raise exception 'Désactivé jusqu''à Débloquer'; end if;
  if not (
    coalesce((v_cases -> 'prix' ->> 'coche')::boolean, false) and
    coalesce((v_cases -> 'tva' ->> 'coche')::boolean, false) and
    coalesce((v_cases -> 'fournisseur' ->> 'coche')::boolean, false) and
    coalesce((v_cases -> 'iban' ->> 'coche')::boolean, false)
  ) then
    raise exception 'Actif seulement si les 4 cases sont cochées';
  end if;

  update public.commande
     set statut = 'Vérifié', verifie_le = p_aujourdhui, verifie_par = app.role(), version = version + 1
   where id = p_cmd_id;

  perform app.jl('Commande ' || p_cmd_id, 'Statut commande', 'Devis reçu', 'Vérifié', '9', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.fermer_taches(p_cmd_id, array['a_verifier', 'a_reverifier'], 'Passer en Vérifié', p_aujourdhui);

  perform app.tracer('c_verifie', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('statut', 'Devis reçu', 'verifie_le', null, 'verifie_par', null)));
end;
$$;

create function public.c_corriger_verif(p_cmd_id text, p_aujourdhui date) returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare v_statut public.statut_commande; v_version integer;
begin
  if not app.peut_modifier('C') or not app.role_in('Karol', 'Lukasz') then
    raise exception 'Réservé à Karol ou Lukasz' using errcode = '42501';
  end if;
  select statut, version into v_statut, v_version from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut <> 'Vérifié' then raise exception 'Corrigible seulement sur Vérifié'; end if;

  update public.commande set statut = 'Devis reçu', verifie_le = null, verifie_par = null, version = version + 1 where id = p_cmd_id;
  perform app.jl('Commande ' || p_cmd_id, 'Statut commande (Passer en Vérifié corrigé)', 'Vérifié', 'Devis reçu', '9', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.tracer('c_corriger_verif', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('statut', 'Vérifié')));
end;
$$;

create function public.c_signaler(p_cmd_id text, p_case_en_cause text, p_commentaire text, p_aujourdhui date) returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare v_statut public.statut_commande; v_version integer; v_lignes_validees boolean; v_probleme jsonb;
begin
  if not app.peut_modifier('C') or not app.role_in('Lukasz', 'Karol') then
    raise exception 'Réservé à Lukasz ou Karol' using errcode = '42501';
  end if;
  if p_commentaire is null or btrim(p_commentaire) = '' then raise exception 'Commentaire obligatoire'; end if;

  select statut, version, lignes_validees, probleme into v_statut, v_version, v_lignes_validees, v_probleme
    from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut <> 'Devis reçu' or not v_lignes_validees or coalesce((v_probleme ->> 'enCours')::boolean, false) then
    raise exception 'Signalement impossible dans cet état';
  end if;

  update public.commande
     set probleme = jsonb_build_object(
           'enCours', true, 'caseEnCause', p_case_en_cause, 'commentaire', p_commentaire,
           'date', p_aujourdhui, 'par', app.role(), 'resolu', null, 'corrige', ''
         ),
         version = version + 1
   where id = p_cmd_id;

  perform app.jl('Commande ' || p_cmd_id, 'Problème signalé', '', 'case ' || p_case_en_cause || ' : ' || p_commentaire, '9', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);

  perform app.notifier(
    '10', '#achats', array['@Lukasz'], 'Problème sur une commande',
    array['Case en cause : ' || p_case_en_cause, 'Commentaire de ' || app.role()::text || ' : ' || p_commentaire],
    'Lukasz', null, 'Problème sur ' || p_cmd_id, 'probleme', p_cmd_id, null, null, null,
    jsonb_build_object('screen', 'C', 'arg', p_cmd_id), p_aujourdhui
  );

  perform app.tracer('c_signaler', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('probleme', v_probleme)),
    'un message Slack est parti'
  );
end;
$$;

create function public.c_debloquer(p_cmd_id text, p_corrige text, p_aujourdhui date) returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare v_statut public.statut_commande; v_version integer; v_probleme jsonb;
begin
  if not app.peut_modifier('C') or not app.role_in('Lukasz') then
    raise exception 'Réservé à Lukasz' using errcode = '42501';
  end if;
  select statut, version, probleme into v_statut, v_version, v_probleme from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if not coalesce((v_probleme ->> 'enCours')::boolean, false) then raise exception 'Actif seulement si un problème est signalé'; end if;

  update public.commande
     set probleme = v_probleme || jsonb_build_object('enCours', false, 'resolu', p_aujourdhui, 'corrige', coalesce(p_corrige, '')),
         cases = '{}'::jsonb,
         version = version + 1
   where id = p_cmd_id;

  perform app.jl('Commande ' || p_cmd_id, 'Problème résolu (Débloquer)', 'en cours', 'résolu le ' || p_aujourdhui::text, '10', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.jl('Commande ' || p_cmd_id, '4 cases décochées', '', '', '10', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id);
  perform app.fermer_taches(p_cmd_id, array['probleme'], 'Débloquer', p_aujourdhui);

  perform app.notifier(
    '10', '#achats', array['@Karol'], 'Commande à re-vérifier',
    array['Ce qui a été corrigé : ' || coalesce(nullif(p_corrige, ''), '(vide)')],
    'Karol', null, 'Commande ' || p_cmd_id || ' à re-vérifier', 'a_reverifier', p_cmd_id, null, null, null,
    jsonb_build_object('screen', 'C', 'arg', p_cmd_id), p_aujourdhui
  );

  perform app.tracer('c_debloquer', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('probleme', v_probleme)),
    'un message Slack est parti'
  );
end;
$$;

create function public.c_annuler(p_cmd_id text, p_aujourdhui date) returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare v_statut public.statut_commande; v_version integer; r record;
begin
  if not app.peut_modifier('C') or not app.role_in('Lukasz') then
    raise exception 'Réservé à Lukasz' using errcode = '42501';
  end if;
  select statut, version into v_statut, v_version from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut not in ('Devis reçu', 'Vérifié') then raise exception 'Annulation impossible après Payé'; end if;

  update public.commande set statut = 'Annulée', annulee_le = p_aujourdhui, version = version + 1 where id = p_cmd_id;
  perform app.jl('Commande ' || p_cmd_id, 'Statut commande', v_statut::text, 'Annulée', '10', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);

  for r in select id, pour, titre from public.tache where ouverte and cmd_id = p_cmd_id loop
    update public.tache set ouverte = false, retiree_le = p_aujourdhui, raison = 'Commande annulée' where id = r.id;
    perform app.jl('Mon poste de ' || r.pour::text, 'Tâche retirée', r.titre, 'commande annulée', '10', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id);
  end loop;

  perform app.notifier(
    '10', '#achats', array['@Karol'], 'Commande annulée', array['Annulée par ' || app.role()::text || ' le ' || p_aujourdhui::text],
    'Karol', null, 'Commande annulée ' || p_cmd_id, 'annulee', p_cmd_id, null, null, null,
    jsonb_build_object('screen', 'C', 'arg', p_cmd_id), p_aujourdhui
  );

  perform app.tracer('c_annuler', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('statut', v_statut, 'annulee_le', null)),
    'un message Slack est parti'
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. C2: payment. Steps 13-16.
-- ---------------------------------------------------------------------------

create function public.c_payer(
  p_cmd_id          text,
  p_date_paiement   date,
  p_preuve_virement text,
  p_aujourdhui      date
) returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_statut public.statut_commande; v_version integer; v_mode text;
  v_livraison date;
  v_ligne record;
  v_gen_batch text;
  v_gen_ref_cbdoo text;
  v_dernier_batch text;
  v_dernier_ref_cbdoo text;
  v_m text[];
  v_base text;
  v_lettres text;
begin
  if not app.peut_modifier('C') or not app.role_in('Lukasz', 'Karol') then
    raise exception 'Réservé à Lukasz ou Karol' using errcode = '42501';
  end if;
  if p_preuve_virement is null or btrim(p_preuve_virement) = '' then
    raise exception 'Actif seulement si la Preuve de virement est chargée';
  end if;

  select statut, version, mode into v_statut, v_version, v_mode from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut <> 'Vérifié' then raise exception 'Actif seulement si Statut commande = Vérifié'; end if;

  v_livraison := p_date_paiement + 7;

  update public.commande
     set date_paiement = p_date_paiement, paye_par = app.role(), preuve_virement = p_preuve_virement,
         statut = 'Payé', livraison_attendue = v_livraison, version = version + 1
   where id = p_cmd_id;

  perform app.jl('Commande ' || p_cmd_id, 'Marquer comme payé : Date paiement, Preuve de virement', '', p_date_paiement::text || ', ' || p_preuve_virement, '13', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.jl('Commande ' || p_cmd_id, 'Statut commande', 'Vérifié', 'Payé', '13', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.jl('Commande ' || p_cmd_id, 'Livraison attendue = Date paiement + 7 jours', '', v_livraison::text, '14', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id);

  for v_ligne in select id, ref_fournisseur, nouveau, cmd_id from public.ligne where cmd_id = p_cmd_id loop
    v_dernier_batch := null;
    v_dernier_ref_cbdoo := null;

    if v_ligne.nouveau = 'oui' then
      v_gen_batch := app.next_batch();
      v_gen_ref_cbdoo := 'Nom à proposer';
    else
      select d.batch, d.ref_cbdoo into v_dernier_batch, v_dernier_ref_cbdoo from app.dernier_achat(
        (select fournisseur_id from public.commande where id = p_cmd_id), v_ligne.ref_fournisseur, p_cmd_id
      ) d;
      if v_dernier_batch is null then
        v_gen_batch := app.next_batch();
        v_gen_ref_cbdoo := 'Nom à proposer';
      else
        -- batchSuivant(): same numeric base, letter suffix bumped one step
        -- ("142" -> "142A", "137B" -> "137C"). Mirrors src/screens/commandes/regles.ts.
        v_m := regexp_match(v_dernier_batch, '^(\d+)([A-Z]*)$');
        if v_m is null then
          v_base := v_dernier_batch;
          v_lettres := '';
        else
          v_base := v_m[1];
          v_lettres := coalesce(v_m[2], '');
        end if;
        if v_lettres = '' then
          v_gen_batch := v_base || 'A';
        else
          v_gen_batch := v_base || left(v_lettres, length(v_lettres) - 1)
                        || chr(ascii(right(v_lettres, 1)) + 1);
        end if;
        v_gen_ref_cbdoo := v_dernier_ref_cbdoo;
      end if;
    end if;

    update public.ligne
       set date_creation_ligne = p_aujourdhui,
           facture_presente = case when v_mode <> 'Facture' then 'Non' else facture_presente end,
           batch = v_gen_batch, ref_cbdoo = v_gen_ref_cbdoo,
           version = version + 1
     where id = v_ligne.id;

    perform app.jl('Commande ' || p_cmd_id || ' · ligne ' || v_ligne.ref_fournisseur, 'Batch et Réf. CBDOO générés', '', v_gen_batch || ' / ' || v_gen_ref_cbdoo, '16', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id, null, v_ligne.id);
    perform app.jl('Commande ' || p_cmd_id || ' · ligne ' || v_ligne.ref_fournisseur, 'Date création ligne, Facture présente', '', p_aujourdhui::text, '14', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id, null, v_ligne.id);
  end loop;

  perform app.tracer('c_payer', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id,
      'set', jsonb_build_object('statut', 'Vérifié', 'date_paiement', null, 'paye_par', null, 'preuve_virement', null, 'livraison_attendue', null),
      'aussi', jsonb_build_array(jsonb_build_object('table', 'ligne', 'where', jsonb_build_object('cmd_id', p_cmd_id),
        'set', jsonb_build_object('date_creation_ligne', null, 'facture_presente', null))))
  );
end;
$$;

create function public.c_corriger_paiement(p_cmd_id text, p_aujourdhui date) returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare v_statut public.statut_commande; v_version integer;
begin
  if not app.peut_modifier('C') or not app.role_in('Karol', 'Lukasz') then
    raise exception 'Réservé à Karol ou Lukasz' using errcode = '42501';
  end if;
  select statut, version into v_statut, v_version from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut <> 'Payé' then raise exception 'Corrigible seulement sur Payé'; end if;
  if exists (select 1 from public.reception where cmd_id = p_cmd_id) then
    raise exception 'Impossible : un colis est déjà relié';
  end if;

  update public.commande
     set statut = 'Vérifié', date_paiement = null, paye_par = null, preuve_virement = null, livraison_attendue = null,
         version = version + 1
   where id = p_cmd_id;

  update public.ligne set date_creation_ligne = null, facture_presente = null, version = version + 1 where cmd_id = p_cmd_id;

  perform app.fermer_taches(p_cmd_id, array['colis', 'retard'], 'Paiement corrigé', p_aujourdhui);
  perform app.jl('Commande ' || p_cmd_id, 'Paiement corrigé (Marquer comme payé annulé)', 'Payé', 'Vérifié, preuve gardée à déposer de nouveau', '13', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);

  perform app.tracer('c_corriger_paiement', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('statut', 'Payé')));
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. C3: shipping. Step 18.
-- ---------------------------------------------------------------------------

create function public.c_expedier(
  p_cmd_id          text,
  p_tracking        text,
  p_tracking_capture text,
  p_aujourdhui      date
) returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_statut public.statut_commande; v_version integer;
  v_fournisseur_nom text; v_livraison date;
  v_lignes text[] := '{}'; v_ligne record;
begin
  if not app.peut_modifier('C') or not app.role_in('Lukasz', 'Karol') then
    raise exception 'Réservé à Lukasz ou Karol' using errcode = '42501';
  end if;
  select statut, version, livraison_attendue into v_statut, v_version, v_livraison from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut <> 'Payé' then raise exception 'Actif seulement si Statut commande = Payé'; end if;

  select f.nom into v_fournisseur_nom from public.commande c join public.fournisseur f on f.id = c.fournisseur_id where c.id = p_cmd_id;

  update public.commande
     set statut = 'Expédié', expedie_le = p_aujourdhui, expedie_par = app.role(),
         tracking = coalesce(p_tracking, tracking), tracking_capture = coalesce(p_tracking_capture, tracking_capture),
         version = version + 1
   where id = p_cmd_id;

  perform app.jl('Commande ' || p_cmd_id, 'Statut commande', 'Payé', 'Expédié', '18', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);

  for v_ligne in select ref_fournisseur, quantite_kg from public.ligne where cmd_id = p_cmd_id loop
    v_lignes := v_lignes || ('  ' || v_ligne.ref_fournisseur || ' · ' || coalesce(v_ligne.quantite_kg::text, '') || ' kg');
  end loop;

  perform app.notifier(
    '18', '#reception', array['@LUMECAV'], 'Colis en route',
    array['Fournisseur : ' || coalesce(v_fournisseur_nom, ''), 'Livraison attendue : ' || coalesce(v_livraison::text, '')] || v_lignes,
    null, null, null, null, p_cmd_id, null, null, null, null, p_aujourdhui
  );

  perform app.tracer('c_expedier', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('statut', 'Payé', 'expedie_le', null, 'expedie_par', null)),
    'un message Slack est parti'
  );
end;
$$;

create function public.c_corriger_expedition(p_cmd_id text, p_aujourdhui date) returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare v_statut public.statut_commande; v_version integer;
begin
  if not app.peut_modifier('C') or not app.role_in('Karol', 'Lukasz') then
    raise exception 'Réservé à Karol ou Lukasz' using errcode = '42501';
  end if;
  select statut, version into v_statut, v_version from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut <> 'Expédié' then raise exception 'Corrigible seulement sur Expédié'; end if;
  if exists (select 1 from public.reception where cmd_id = p_cmd_id) then
    raise exception 'Impossible : un colis est déjà relié';
  end if;

  update public.commande set statut = 'Payé', expedie_le = null, expedie_par = null, version = version + 1 where id = p_cmd_id;
  perform app.fermer_taches(p_cmd_id, array['colis'], 'Expédition corrigée', p_aujourdhui);
  perform app.jl('Commande ' || p_cmd_id, 'Expédition corrigée (Marquer comme expédié annulé)', 'Expédié', 'Payé', '18', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);

  perform app.tracer('c_corriger_expedition', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('statut', 'Expédié')));
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. C4: invoice, reconciliation, credit notes. Steps 19-23.
-- ---------------------------------------------------------------------------

create function public.c_facture(p_cmd_id text, p_variante text, p_aujourdhui date) returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_statut public.statut_commande; v_version integer; v_mode text; v_fournisseur_nom text;
  v_nom_fichier text; v_ancien text;
  v_ligne record; v_i integer := 0;
  v_ecart_trouve boolean := false;
  v_double_check text;
begin
  if not app.peut_modifier('C') or not app.role_in('Lukasz', 'Karol') then
    raise exception 'Réservé à Lukasz ou Karol' using errcode = '42501';
  end if;
  if p_variante not in ('conforme', 'ecart', 'illisible') then raise exception 'Variante inconnue'; end if;

  select statut, version, mode, facture_fichier into v_statut, v_version, v_mode, v_ancien from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut not in ('Payé', 'Expédié', 'Réception en cours', 'Clôturée') then
    raise exception 'Actif dès Statut commande = Payé, jusqu''à Clôturée';
  end if;

  select f.nom into v_fournisseur_nom from public.commande c join public.fournisseur f on f.id = c.fournisseur_id where c.id = p_cmd_id;
  v_nom_fichier := case p_variante
    when 'conforme' then 'Facture_' || regexp_replace(coalesce(v_fournisseur_nom, ''), '\s+', '', 'g') || '.pdf'
    when 'ecart'    then 'Facture_' || regexp_replace(coalesce(v_fournisseur_nom, ''), '\s+', '', 'g') || '_ecart.pdf'
    else 'facture_floue.jpg'
  end;

  update public.commande set facture_fichier = v_nom_fichier, version = version + 1 where id = p_cmd_id;

  if v_mode <> 'Facture' then
    update public.ligne set facture_presente = 'Oui', version = version + 1 where cmd_id = p_cmd_id;
  end if;

  perform app.jl('Commande ' || p_cmd_id, case when v_ancien is not null then 'Facture (fichier) remplacée' else 'Facture (fichier) uploadée, Facture présente = Oui' end,
    coalesce(v_ancien, ''), v_nom_fichier, '20', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.fermer_taches(p_cmd_id, array['facture_manquante'], 'Facture uploadée', p_aujourdhui);

  if p_variante = 'illisible' then
    update public.commande set double_check = 'illisible', date_facture = null, version = version + 1 where id = p_cmd_id;
    update public.ligne set double_check = null, version = version + 1 where cmd_id = p_cmd_id;
    perform app.jl('Commande ' || p_cmd_id, 'Lecture IA de la facture : lecture impossible', '', '', '21', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id);
    perform app.tracer('c_facture', 'commande', p_cmd_id, v_version,
      jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('facture_fichier', v_ancien, 'double_check', null, 'date_facture', null)));
    return;
  end if;

  update public.commande set date_facture = p_aujourdhui, version = version + 1 where id = p_cmd_id;

  for v_ligne in select id, ref_fournisseur, quantite_kg, prix_achat_g from public.ligne where cmd_id = p_cmd_id order by id loop
    if p_variante = 'ecart' and v_i = 0 then
      v_double_check := jsonb_build_object(
        'champ', 'Quantité commandée (kg)', 'devis', v_ligne.quantite_kg, 'facture', v_ligne.quantite_kg - 0.5
      )::text;
      update public.ligne set double_check = v_double_check, version = version + 1 where id = v_ligne.id;
      v_ecart_trouve := true;

      perform app.notifier(
        '22', '#achats', array['@Karol', '@Lukasz'], 'Écart facture / devis',
        array['Ligne : ' || v_ligne.ref_fournisseur],
        'Karol', 'Lukasz', 'Écart facture ' || coalesce(v_fournisseur_nom, ''), 'ecart', p_cmd_id, v_ligne.id, null, null,
        jsonb_build_object('screen', 'C', 'arg', p_cmd_id), p_aujourdhui
      );
    elsif p_variante = 'ecart' and v_i = 1 then
      v_double_check := jsonb_build_object(
        'champ', 'Prix d''achat / g', 'devis', v_ligne.prix_achat_g, 'facture', v_ligne.prix_achat_g + 0.02
      )::text;
      update public.ligne set double_check = v_double_check, version = version + 1 where id = v_ligne.id;
      v_ecart_trouve := true;

      perform app.notifier(
        '22', '#achats', array['@Karol', '@Lukasz'], 'Écart facture / devis',
        array['Ligne : ' || v_ligne.ref_fournisseur],
        'Karol', 'Lukasz', 'Écart facture ' || coalesce(v_fournisseur_nom, ''), 'ecart', p_cmd_id, v_ligne.id, null, null,
        jsonb_build_object('screen', 'C', 'arg', p_cmd_id), p_aujourdhui
      );
    else
      update public.ligne set double_check = 'OK', version = version + 1 where id = v_ligne.id;
    end if;

    v_i := v_i + 1;
  end loop;

  update public.commande set double_check = case when v_ecart_trouve then 'écart' else 'OK' end, version = version + 1 where id = p_cmd_id;
  perform app.jl('Commande ' || p_cmd_id, 'Lecture IA : Date facture, double check facture / devis', '', p_aujourdhui::text, '21', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id);

  if not v_ecart_trouve then
    perform app.fermer_taches(p_cmd_id, array['ecart'], 'Facture sans écart re-uploadée', p_aujourdhui);
  end if;

  perform app.tracer('c_facture', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('facture_fichier', v_ancien, 'double_check', null, 'date_facture', null)),
    case when v_ecart_trouve then 'un message Slack est parti' else null end
  );
end;
$$;

create function public.c_date_facture_manuelle(p_cmd_id text, p_date date, p_aujourdhui date) returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare v_version integer; v_double_check text;
begin
  if not app.peut_modifier('C') or not app.role_in('Lukasz', 'Karol') then
    raise exception 'Réservé à Lukasz ou Karol' using errcode = '42501';
  end if;
  if p_date is null then raise exception 'Date obligatoire'; end if;

  select version, double_check into v_version, v_double_check from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_double_check <> 'illisible' then raise exception 'Saisie manuelle réservée à une facture illisible'; end if;

  update public.commande set date_facture = p_date, version = version + 1 where id = p_cmd_id;
  perform app.jl('Commande ' || p_cmd_id, 'Date facture saisie à la main', '', p_date::text, '21', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.tracer('c_date_facture_manuelle', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('date_facture', null)));
end;
$$;

create function public.c_avoir(
  p_cmd_id  text,
  p_fichier text,
  p_montant numeric,
  p_motif   text,
  p_date    date,
  p_aujourdhui date
) returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_statut public.statut_commande; v_version integer; v_montant numeric; v_avoir_id uuid; v_net_avant numeric; v_net_apres numeric;
begin
  if not app.peut_modifier('C') or not app.role_in('Lukasz', 'Karol') then
    raise exception 'Réservé à Lukasz ou Karol' using errcode = '42501';
  end if;
  if p_fichier is null or btrim(p_fichier) = '' or p_montant is null then
    raise exception 'Fichier et montant obligatoires';
  end if;
  if p_motif not in ('écart facture', 'litige', 'retour fournisseur', 'autre') then
    raise exception 'Motif inconnu';
  end if;

  select statut, version, montant into v_statut, v_version, v_montant from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut not in ('Payé', 'Expédié', 'Réception en cours', 'Clôturée') then
    raise exception 'Actif dès Statut commande = Payé';
  end if;

  select coalesce(v_montant, 0) - coalesce(sum(montant), 0) into v_net_avant from public.avoir where cmd_id = p_cmd_id;

  insert into public.avoir (cmd_id, fichier, montant, motif, date, ajoute_par)
  values (p_cmd_id, p_fichier, p_montant, p_motif, coalesce(p_date, p_aujourdhui), app.role())
  returning id into v_avoir_id;

  v_net_apres := v_net_avant - p_montant;

  perform app.jl('Commande ' || p_cmd_id, 'Avoir (fichier) ajouté', '', p_fichier || ', ' || p_montant::text || ', ' || p_motif, '23', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.jl('Commande ' || p_cmd_id, 'Montant net recalculé', v_net_avant::text, v_net_apres::text, '23', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id);

  perform app.notifier(
    '23', '#achats', '{}'::text[], 'Avoir reçu',
    array['Avoir : ' || p_montant::text || ', motif : ' || p_motif, 'Montant net : ' || v_net_apres::text],
    null, null, null, null, p_cmd_id, null, null, null, jsonb_build_object('screen', 'C', 'arg', p_cmd_id), p_aujourdhui
  );

  perform app.tracer('c_avoir', 'avoir', v_avoir_id::text, 0,
    jsonb_build_object('table', 'avoir', 'id', v_avoir_id::text, 'delete', true),
    'un message Slack est parti'
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. Batch/Réf. CBDOO hand correction (step 16), on a Payé/Expédié line.
--    Port of A.cCorriger. Not one of the 5 statut corrections: a data fix, not a reverse.
-- ---------------------------------------------------------------------------

create function public.c_ligne_corriger(p_ligne_id uuid, p_champ text, p_valeur text, p_aujourdhui date) returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare v_cmd_id text; v_statut public.statut_commande; v_ref text; v_avant text; v_version integer;
begin
  if not app.peut_modifier('C') or not app.role_in('Lukasz', 'Karol', 'LUMECAV') then
    raise exception 'Réservé à Lukasz, Karol ou LUMECAV' using errcode = '42501';
  end if;
  if p_champ not in ('batch', 'ref_cbdoo') then raise exception 'Champ inconnu'; end if;

  select l.cmd_id, l.ref_fournisseur, l.version into v_cmd_id, v_ref, v_version from public.ligne l where l.id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  select statut into v_statut from public.commande where id = v_cmd_id;
  if v_statut not in ('Payé', 'Expédié') then raise exception 'Corrigible seulement sur Payé ou Expédié'; end if;

  if p_champ = 'batch' then
    select batch into v_avant from public.ligne where id = p_ligne_id;
    update public.ligne set batch = p_valeur, version = version + 1 where id = p_ligne_id;
  else
    select ref_cbdoo into v_avant from public.ligne where id = p_ligne_id;
    update public.ligne set ref_cbdoo = p_valeur, version = version + 1 where id = p_ligne_id;
  end if;

  perform app.jl('Commande ' || v_cmd_id || ' · ligne ' || v_ref, case when p_champ = 'batch' then 'Batch corrigé' else 'Réf. CBDOO corrigé' end,
    coalesce(v_avant, ''), coalesce(p_valeur, ''), '16', p_aujourdhui, app.role()::text::public.acteur, v_cmd_id, null, p_ligne_id);

  perform app.tracer('c_ligne_corriger', 'ligne', p_ligne_id::text, v_version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id::text, 'set', jsonb_build_object(p_champ, v_avant)));
end;
$$;

-- ---------------------------------------------------------------------------
-- 10. Screen D: suppliers. Not a state machine, but journaled through the same door so
--     "Journal records every change" holds for screen D too.
-- ---------------------------------------------------------------------------

create function public.d_creer_fournisseur(
  p_nom text, p_iban text, p_tel text, p_commentaire text, p_aujourdhui date
) returns text
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare v_id text;
begin
  if not app.peut_modifier('D') or not app.role_in('Lukasz') then
    raise exception 'Réservé à Lukasz' using errcode = '42501';
  end if;
  if p_nom is null or btrim(p_nom) = '' or p_iban is null or btrim(p_iban) = '' then
    raise exception 'Nom et IBAN de référence obligatoires';
  end if;

  v_id := app.next_fournisseur_id();
  insert into public.fournisseur (id, nom, iban, tel, commentaire, expediteurs)
  values (v_id, p_nom, p_iban, p_tel, p_commentaire, '{}');

  perform app.jl('Fournisseur ' || p_nom, 'Fiche fournisseur créée', '', p_nom || ', IBAN ' || p_iban, '5', p_aujourdhui, app.role()::text::public.acteur);

  perform app.tracer('d_creer_fournisseur', 'fournisseur', v_id, 0,
    jsonb_build_object('table', 'fournisseur', 'id', v_id, 'delete', true));

  return v_id;
end;
$$;

create function public.d_modifier_fournisseur(
  p_id text, p_nom text, p_iban text, p_tel text, p_commentaire text, p_aujourdhui date
) returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare v_avant public.fournisseur%rowtype; v_inverse jsonb := '{}'::jsonb; v_change boolean := false;
begin
  if not app.peut_modifier('D') or not app.role_in('Lukasz') then
    raise exception 'Réservé à Lukasz' using errcode = '42501';
  end if;

  select * into v_avant from public.fournisseur where id = p_id for update;
  if not found then raise exception 'Fournisseur introuvable'; end if;

  if p_nom is distinct from v_avant.nom then
    perform app.jl('Fournisseur ' || v_avant.nom, 'Nom modifié', v_avant.nom, p_nom, '10', p_aujourdhui, app.role()::text::public.acteur);
    v_inverse := v_inverse || jsonb_build_object('nom', v_avant.nom); v_change := true;
  end if;
  if p_iban is distinct from v_avant.iban then
    perform app.jl('Fournisseur ' || v_avant.nom, 'IBAN de référence modifié', coalesce(v_avant.iban, ''), coalesce(p_iban, ''), '10', p_aujourdhui, app.role()::text::public.acteur);
    v_inverse := v_inverse || jsonb_build_object('iban', v_avant.iban); v_change := true;
  end if;
  if p_tel is distinct from v_avant.tel then
    perform app.jl('Fournisseur ' || v_avant.nom, 'Téléphone WhatsApp modifié', coalesce(v_avant.tel, ''), coalesce(p_tel, ''), '10', p_aujourdhui, app.role()::text::public.acteur);
    v_inverse := v_inverse || jsonb_build_object('tel', v_avant.tel); v_change := true;
  end if;
  if p_commentaire is distinct from v_avant.commentaire then
    perform app.jl('Fournisseur ' || v_avant.nom, 'Commentaire modifié', coalesce(v_avant.commentaire, ''), coalesce(p_commentaire, ''), '10', p_aujourdhui, app.role()::text::public.acteur);
    v_inverse := v_inverse || jsonb_build_object('commentaire', v_avant.commentaire); v_change := true;
  end if;

  update public.fournisseur set nom = p_nom, iban = p_iban, tel = p_tel, commentaire = p_commentaire where id = p_id;

  if v_change then
    perform app.tracer('d_modifier_fournisseur', 'fournisseur', p_id, 0,
      jsonb_build_object('table', 'fournisseur', 'id', p_id, 'set', v_inverse));
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 11. Grants. RLS on the underlying tables still applies inside every function above via
--     the app.peut_modifier(...) guard each one asserts explicitly; the grant only makes
--     the RPC reachable over PostgREST.
-- ---------------------------------------------------------------------------

grant execute on function public.b1_creer(text, text, text, text, numeric, text, date, boolean, jsonb, date) to authenticated;
grant execute on function public.b2_fournisseur(text, text, date) to authenticated;
grant execute on function public.b3_valider_lignes(text, date) to authenticated;
grant execute on function public.c_cocher(text, text, boolean, date) to authenticated;
grant execute on function public.c_verifie(text, date) to authenticated;
grant execute on function public.c_signaler(text, text, text, date) to authenticated;
grant execute on function public.c_debloquer(text, text, date) to authenticated;
grant execute on function public.c_annuler(text, date) to authenticated;
grant execute on function public.c_payer(text, date, text, date) to authenticated;
grant execute on function public.c_expedier(text, text, text, date) to authenticated;
grant execute on function public.c_facture(text, text, date) to authenticated;
grant execute on function public.c_date_facture_manuelle(text, date, date) to authenticated;
grant execute on function public.c_avoir(text, text, numeric, text, date, date) to authenticated;
grant execute on function public.c_ligne_corriger(uuid, text, text, date) to authenticated;
grant execute on function public.c_corriger_fournisseur(text, date) to authenticated;
grant execute on function public.c_corriger_lignes(text, date) to authenticated;
grant execute on function public.c_corriger_verif(text, date) to authenticated;
grant execute on function public.c_corriger_paiement(text, date) to authenticated;
grant execute on function public.c_corriger_expedition(text, date) to authenticated;
grant execute on function public.d_creer_fournisseur(text, text, text, text, date) to authenticated;
grant execute on function public.d_modifier_fournisseur(text, text, text, text, text, date) to authenticated;
