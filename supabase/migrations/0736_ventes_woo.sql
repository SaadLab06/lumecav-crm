-- 0736_ventes_woo.sql
-- Wave 14, lane woo: docs/wave14/woo.md, gaps P1-1 (the CRM never invents an ID produit
-- WooCommerce) and P0-6 (the sales export can run without the service key).
--
-- Re-appliable while the stack is up: add column if not exists, create or replace, the role
-- and the one-row table created only when missing. Bodies are copied from the latest
-- definition of each function (pg_get_functiondef on the local stack, equal to the file named
-- below) and changed only where a `0736:` comment says so.
--
--   k_fiche_redigee   0707_c2_et_qualite.sql (3-argument version dropped, 4 arguments now)
--   k_lien_modifier   0707_c2_et_qualite.sql (3-argument version dropped, 4 arguments now)
--   app.refs_export   0729_stock_v10_j0_et_verrous.sql
--   vente_export      0729_stock_v10_j0_et_verrous.sql
--   app.refuser_simulation_en_production  0724_simulations_fermees.sql
--
-- 1. fiche_produit.id_woo_verifie. Until this wave the browser computed step 84's ID from a
--    hash of the link (the mockup's idWooDepuisLien), so every id_woo saved on live is
--    invented. The new column defaults to false: every existing row becomes "non vérifié"
--    without rewriting any data. An ID arrives verified only from the WooCommerce lookup
--    (supabase/functions/woo-produit through the `serveur` driver); without it the link is
--    saved with no ID ("à retrouver") instead of a made-up one. k_id_woo_retrouve lets the
--    fiche be completed later, at any status, once WooCommerce is reachable, and writes the
--    sales that were waiting on that ID.
--    Trust note: the RPCs still take p_id_woo from the browser (internal users only); the
--    flag says where the ID came from, it is not a server-side proof. The caller says so with
--    p_id_verifie (default false): the pre-wave-14 call shape (p_ligne_id, p_lien_wp, p_id_woo),
--    which a tab left open across the deploy still sends with its slug hash, resolves to the
--    same function and stores its ID non vérifié. The 3-argument versions are dropped so
--    PostgREST has exactly one candidate.
-- 2. vente_export and app.refs_export match a sale on fiche_produit.id_woo only when it is
--    verified, so an invented ID can never route a real sale to the wrong variety.
-- 3. The sales export (LU-13) runs as its own least-privilege role, `webhook_ventes`, instead
--    of the service key: the JWT n8n holds can call public.vente_export_lot and nothing else.
--    vente_export_lot sends a whole poll in one call, one savepoint per order, so one bad
--    order is reported and never blocks the others. An order already recorded line for line
--    is counted `deja` without being processed or locked again (each poll re-sends the whole
--    window). A token signed before app.webhook_ventes_jeton.iat_min is refused, which gives
--    deploy/woo-install.sh --renouveler-jeton teeth.
-- 4. k_lien_modifier also replaces an edit link (post.php?post=, ?p=) by the page's address
--    after En ligne, so the sheet's link ends up the public page (spec card 84, "lien
--    cliquable"). Any other change after En ligne is still refused.
--
-- Never an em dash.


-- ---------------------------------------------------------------------------
-- 1. The verified flag and the three step 84 RPCs.
-- ---------------------------------------------------------------------------

alter table public.fiche_produit add column if not exists id_woo_verifie boolean not null default false;

comment on column public.fiche_produit.id_woo_verifie is
  '0736: true only when id_woo came from the WooCommerce lookup (woo-produit). The IDs saved before wave 14 were computed from the link and stay false; sales never match an unverified ID.';

-- The 3-argument versions (0401, 0707) go: an old client's named call then resolves to the
-- 4-argument one below with p_id_verifie false (see the header).
drop function if exists public.k_fiche_redigee(uuid, text, text);
drop function if exists public.k_lien_modifier(uuid, text, text);

CREATE OR REPLACE FUNCTION public.k_fiche_redigee(p_ligne_id uuid, p_lien_wp text, p_id_woo text,
                                                  p_id_verifie boolean default false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_ligne  public.ligne%rowtype;
  v_fiche  public.fiche_produit%rowtype;
  v_thread text;
  v_titre  text;
  -- 0736: a blank ID is stored as NULL ("à retrouver"), never refused and never invented.
  v_id     text := nullif(btrim(coalesce(p_id_woo, '')), '');
  -- 0736: verified only when the caller says the WooCommerce lookup found it.
  v_verifie boolean := nullif(btrim(coalesce(p_id_woo, '')), '') is not null and coalesce(p_id_verifie, false);
begin
  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K';
  end if;
  if not app.peut_modifier('O') then
    raise exception 'Réservé à : Gauthier ou Lukasz';
  end if;

  -- 0736: only the link is mandatory now.
  if p_lien_wp is null or trim(p_lien_wp) = '' then
    raise exception 'Lien fiche WordPress obligatoire';
  end if;

  select * into v_ligne from public.ligne where id = p_ligne_id for update;
  if not found then
    raise exception 'Ligne introuvable';
  end if;

  select * into v_fiche from public.fiche_produit where ligne_id = p_ligne_id for update;
  if not found or v_fiche.statut <> 'Nom validé' then
    raise exception 'Fiche déjà rédigée ou introuvable';
  end if;

  select coalesce(np.nom, v_ligne.ref_fournisseur) into v_thread
    from public.nom_propose np where np.id = v_ligne.nom_propose_id;
  v_thread := coalesce(v_thread, v_ligne.ref_fournisseur);

  update public.fiche_produit
     set lien_wp = trim(p_lien_wp), id_woo = v_id, id_woo_verifie = v_verifie,  -- 0736
         statut = 'Fiche rédigée', statut_depuis = app.aujourd_hui(),
         version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values (app.role()::text::public.acteur, app.aujourd_hui(), current_time,
          'Fiche produit ' || coalesce(v_ligne.ref_cbdoo, v_thread),
          'Lien fiche WordPress et ID produit WooCommerce', '',
          trim(p_lien_wp) || ' · ' || case when v_id is null then 'ID produit WooCommerce à retrouver'  -- 0736
                                           when v_verifie then v_id
                                           else v_id || ' (non vérifié)' end, '84',
          v_ligne.cmd_id, p_ligne_id);

  update public.tache
     set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Fiche rédigée'
   where ouverte and ligne_id = p_ligne_id and type in ('fiche', 'relance_fiche');

  v_titre := 'Photos à mettre ' || coalesce(v_ligne.ref_cbdoo, v_thread);

  insert into public.notification (col, canal, mention, titre, lignes, cmd_id, ligne_id, pour, tache_titre, tache_type)
  values ('84', '#produits', array['@Karol'], 'Thread ' || v_thread,
          array['Fiche rédigée. Karol, photos à mettre'],
          v_ligne.cmd_id, p_ligne_id, 'Karol', v_titre, 'photos');

  insert into public.tache (pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
  values ('Karol', v_titre, 'photos', v_ligne.cmd_id, p_ligne_id,
          jsonb_build_object('route', '/produits', 'params', jsonb_build_object('ligne', p_ligne_id)),
          app.aujourd_hui(), current_time, true)
  on conflict do nothing;

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse, externe)
  values (auth.uid(), app.role(), 'k_fiche_redigee', 'fiche_produit', p_ligne_id::text, v_fiche.version,
          jsonb_build_object(
            'table', 'fiche_produit', 'id', p_ligne_id,
            'set', jsonb_build_object('statut', 'Nom validé', 'statut_depuis', v_fiche.statut_depuis,
                                       'lien_wp', v_fiche.lien_wp, 'id_woo', v_fiche.id_woo,
                                       'id_woo_verifie', v_fiche.id_woo_verifie)  -- 0736
          ),
          'un message Slack est parti');
end;
$function$;

CREATE OR REPLACE FUNCTION public.k_lien_modifier(p_ligne_id uuid, p_lien_wp text, p_id_woo text,
                                                  p_id_verifie boolean default false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_ligne public.ligne%rowtype;
  v_fiche public.fiche_produit%rowtype;
  v_avant text;
  v_id    text := nullif(btrim(coalesce(p_id_woo, '')), '');  -- 0736, as in k_fiche_redigee
  v_verifie boolean := nullif(btrim(coalesce(p_id_woo, '')), '') is not null and coalesce(p_id_verifie, false);
  -- 0736: an edit link (post.php?post=<ID>, ?p=<ID>), all a draft has.
  v_edition constant text := '[?&](p|post)=[0-9]+';
begin
  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K';
  end if;
  if not app.peut_modifier('O') then
    raise exception 'Réservé à : Gauthier ou Lukasz';
  end if;

  if p_lien_wp is null or trim(p_lien_wp) = '' then
    raise exception 'Lien fiche WordPress obligatoire';  -- 0736
  end if;

  select * into v_ligne from public.ligne where id = p_ligne_id for update;
  if not found then
    raise exception 'Ligne introuvable';
  end if;

  select * into v_fiche from public.fiche_produit where ligne_id = p_ligne_id for update;
  -- 0736: after En ligne, only an edit link may still be replaced, and only by the page's
  -- address (spec card 84: "Après : lien cliquable").
  if not found or v_fiche.lien_wp is null
     or (v_fiche.statut in ('En ligne', 'Terminé')
         and not (v_fiche.lien_wp ~* v_edition and trim(p_lien_wp) !~* v_edition
                  and trim(p_lien_wp) ~* '^https?://[^/?#]+/(.+/)?produit/')) then
    raise exception 'Lien non modifiable';
  end if;

  v_avant := coalesce(v_fiche.lien_wp, '') || ' · ' || coalesce(v_fiche.id_woo, '');

  update public.fiche_produit
     set lien_wp = trim(p_lien_wp), id_woo = v_id, id_woo_verifie = v_verifie,  -- 0736
         version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values (app.role()::text::public.acteur, app.aujourd_hui(), current_time,
          'Fiche produit ' || coalesce(v_ligne.ref_cbdoo, v_ligne.ref_fournisseur),
          'Lien fiche WordPress corrigé', v_avant,
          trim(p_lien_wp) || ' · ' || case when v_id is null then 'ID produit WooCommerce à retrouver'  -- 0736
                                           when v_verifie then v_id
                                           else v_id || ' (non vérifié)' end,
          '84', v_ligne.cmd_id, p_ligne_id);

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse)
  values (auth.uid(), app.role(), 'k_lien_modifier', 'fiche_produit', p_ligne_id::text, v_fiche.version,
          jsonb_build_object(
            'table', 'fiche_produit', 'id', p_ligne_id,
            'set', jsonb_build_object('lien_wp', v_fiche.lien_wp, 'id_woo', v_fiche.id_woo,
                                       'id_woo_verifie', v_fiche.id_woo_verifie)  -- 0736
          ));
end;
$function$;

-- 0736, new. "Retrouver l'ID produit WooCommerce": the ID the WooCommerce lookup found for the
-- fiche's saved link. Any status (the live fiches are mostly En ligne or Terminé already), same
-- people as step 84 (K and O modifier: Gauthier, Lukasz, Admin), no Slack, Retour allowed
-- unless a waiting sale was written. No uniqueness on the ID: a recycled page (steps 81 to 83)
-- serves two batches.
-- The export lines that waited on this ID ("Produit exporté non reconnu") are written at once
-- to the variety a sale with that ID now reaches, the way l_id_woo (0728) replays them when
-- Karol pastes the ID on the variety, and the paste-the-ID task closes.
create or replace function public.k_id_woo_retrouve(p_ligne_id uuid, p_id_woo text)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_ligne public.ligne%rowtype;
  v_fiche public.fiche_produit%rowtype;
  v_id    text := nullif(btrim(coalesce(p_id_woo, '')), '');
  v_ref   text;
  v_v     public.vente_exportee%rowtype;
  v_n     integer := 0;
begin
  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K' using errcode = '42501';
  end if;
  if not app.peut_modifier('O') then
    raise exception 'Réservé à : Gauthier ou Lukasz' using errcode = '42501';
  end if;
  if v_id is null then
    raise exception 'ID produit WooCommerce obligatoire' using errcode = '22023';
  end if;

  select * into v_ligne from public.ligne where id = p_ligne_id for update;
  if not found then
    raise exception 'Ligne introuvable';
  end if;

  select * into v_fiche from public.fiche_produit where ligne_id = p_ligne_id for update;
  if not found or v_fiche.lien_wp is null then
    raise exception 'Fiche produit sans lien WordPress';
  end if;

  -- Already verified with the same ID: nothing to write, no duplicate Journal row.
  if v_fiche.id_woo_verifie and v_fiche.id_woo = v_id then
    return;
  end if;

  update public.fiche_produit
     set id_woo = v_id, id_woo_verifie = true, version = version + 1
   where ligne_id = p_ligne_id;

  -- The variety a sale with this ID reaches now, resolved as vente_export does: a variety that
  -- carries the ID first, then the most recent verified fiche.
  select r.ref_cbdoo into v_ref from public.reference r where r.id_woo = v_id;
  if v_ref is null then
    select l.ref_cbdoo into v_ref
      from public.fiche_produit f
      join public.ligne l on l.id = f.ligne_id
     where f.id_woo = v_id and f.id_woo_verifie and l.ref_cbdoo is not null
     order by f.created_at desc
     limit 1;
  end if;

  if v_ref is not null then
    for v_v in
      select * from public.vente_exportee
       where id_woo = v_id and statut = 'en attente'
       order by created_at
       for update
    loop
      -- As l_id_woo: a line without grams keeps waiting, nothing is guessed.
      if v_v.variation_g is not null then
        perform app.ecrire_mouvement(v_v.date, v_ref,
                                     case when v_v.option = 'small bud' then 'small bud' else app.forme_produit(v_ref) end,
                                     -(v_v.variation_g * v_v.quantite), 'Vente', 'Site', v_v.commande, 'Automatique',
                                     'écrite quand l''ID produit WooCommerce de la fiche a été retrouvé');
        update public.vente_exportee set statut = 'écrite', ref_cbdoo = v_ref where id = v_v.id;
        v_n := v_n + 1;
      end if;
    end loop;

    update public.tache set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'ID produit WooCommerce retrouvé'
     where ouverte and type = 'id_woo' and ref = v_id;
  end if;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values (app.role()::text::public.acteur, app.aujourd_hui(), current_time,
          'Fiche produit ' || coalesce(v_ligne.ref_cbdoo, v_ligne.ref_fournisseur),
          'ID produit WooCommerce retrouvé',
          case when v_fiche.id_woo is null then ''
               when v_fiche.id_woo_verifie then v_fiche.id_woo
               else v_fiche.id_woo || ' (non vérifié)' end,
          v_id || case when v_n > 0 then ' · ' || v_n || ' ligne(s) Vente écrite(s)' else '' end,
          '84', v_ligne.cmd_id, p_ligne_id);

  if v_n > 0 then
    perform app.verifier_fin_variete(v_ref, null);
  end if;

  -- A written sale is corrected by an inverse stock line, never by Retour (as l_id_woo).
  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse, externe)
  values (auth.uid(), app.role(), 'k_id_woo_retrouve', 'fiche_produit', p_ligne_id::text, v_fiche.version,
          jsonb_build_object(
            'table', 'fiche_produit', 'id', p_ligne_id,
            'set', jsonb_build_object('id_woo', v_fiche.id_woo, 'id_woo_verifie', v_fiche.id_woo_verifie)
          ),
          case when v_n > 0 then 'un mouvement de stock est écrit, corrigez par une ligne inverse' end);
end;
$$;

comment on function public.k_id_woo_retrouve(uuid, text) is
  '0736: stores the ID produit WooCommerce found by the lookup for the saved link, verified, and writes the export lines that waited on it. Any status, K and O modifier, Journal col 84, Retour allowed unless a sale was written.';
comment on function public.k_fiche_redigee(uuid, text, text, boolean) is
  '0736: step 84. The ID is stored verified only with p_id_verifie (the WooCommerce lookup found it); a blank ID is stored NULL, "à retrouver".';
comment on function public.k_lien_modifier(uuid, text, text, boolean) is
  '0736: "Modifier le lien" until En ligne, then only an edit link replaced by the page address. ID verified only with p_id_verifie.';


-- ---------------------------------------------------------------------------
-- 2. Who the sales export is: the service key or the webhook_ventes role.
-- ---------------------------------------------------------------------------

-- Roles belong to the cluster and survive a db reset: created only when missing. Same shape
-- as 0730's lumecav_notif. NOLOGIN: it never opens a database session of its own (a direct
-- login would inherit what the platform grants PUBLIC outside our schemas); PostgREST
-- switches to it when a JWT signed with JWT_SECRET says role webhook_ventes, and GoTrue never
-- issues that role. It owns nothing and executes public.vente_export_lot only.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'webhook_ventes') then
    create role webhook_ventes nologin noinherit;
  end if;
  -- PostgREST switches to the role named in the JWT; the authenticator must be a member.
  if exists (select 1 from pg_roles where rolname = 'authenticator') then
    execute 'grant webhook_ventes to authenticator';
  end if;
end $$;

-- Never a login, even if someone added one by hand. PostgREST applies an impersonated role's
-- settings when it switches to it: a poll of up to 2000 orders gets a minute.
alter role webhook_ventes nologin;
alter role webhook_ventes set statement_timeout = '60s';
grant usage on schema public to webhook_ventes;

comment on role webhook_ventes is
  '0736: the n8n sales export (LU-13). A JWT {role: webhook_ventes} signed with the JWT secret can execute public.vente_export_lot and nothing else. Disable with: revoke webhook_ventes from authenticator.';

-- The rotation floor. A webhook_ventes JWT is signed with the stack's JWT_SECRET and valid five
-- years; deleting the file on the VPS revokes nothing. deploy/woo-install.sh
-- --renouveler-jeton signs a new one, imports it into n8n, then raises iat_min to its iat:
-- every token issued before it is refused from then on. One row, read only by app.est_webhook.
create table if not exists app.webhook_ventes_jeton (
  id      boolean primary key default true,
  iat_min bigint not null default 0,
  constraint webhook_ventes_jeton_une_ligne check (id)
);
insert into app.webhook_ventes_jeton (id) values (true) on conflict (id) do nothing;
revoke all on table app.webhook_ventes_jeton from public, anon, authenticated, service_role;

comment on table app.webhook_ventes_jeton is
  '0736: rotation floor of the webhook_ventes JWT. A token whose iat is below iat_min is refused (app.est_webhook). Raised by deploy/woo-install.sh --renouveler-jeton.';

create or replace function app.est_webhook()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $$
  select case coalesce(auth.jwt() ->> 'role', '')
           when 'service_role' then true
           when 'webhook_ventes' then
             (case when (auth.jwt() ->> 'iat') ~ '^[0-9]{1,12}$' then (auth.jwt() ->> 'iat')::bigint else 0 end)
               >= coalesce((select j.iat_min from app.webhook_ventes_jeton j where j.id), 0)
           else false
         end
$$;

comment on function app.est_webhook() is
  '0736: true for the two server-side callers of the sales RPCs, the service key and a webhook_ventes JWT issued at or after app.webhook_ventes_jeton.iat_min. Called only inside SECURITY DEFINER functions.';

revoke all on function app.est_webhook() from public, anon, authenticated;
grant execute on function app.est_webhook() to service_role;

CREATE OR REPLACE FUNCTION app.refuser_simulation_en_production()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
begin
  -- 0736: the webhook_ventes role passes too (app.est_webhook), not only the service key.
  if public.horloge_reelle() and not app.est_webhook() then
    raise exception 'Simulation désactivée en production'
      using errcode = '42501',
            hint = 'Sur l''horloge réelle, seul le webhook (clé service) enregistre une vente ou un mouvement SAV.';
  end if;
end;
$function$;


-- ---------------------------------------------------------------------------
-- 3. Sales match only a verified fiche ID.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.refs_export(p_lignes jsonb)
 RETURNS text[]
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  select coalesce(array_agg(distinct y.ref order by y.ref), '{}'::text[])
    from (
      select coalesce(
               (select r.ref_cbdoo from public.reference r where r.id_woo = btrim(l ->> 'id_woo')),
               (select li.ref_cbdoo from public.fiche_produit f join public.ligne li on li.id = f.ligne_id
                 where f.id_woo = btrim(l ->> 'id_woo') and f.id_woo_verifie  -- 0736
                   and li.ref_cbdoo is not null
                 order by f.created_at desc limit 1)) as ref
        from jsonb_array_elements(p_lignes) l
      union all
      select c ->> 'ref_cbdoo'
        from jsonb_array_elements(p_lignes) l
        join public.box_produit b on b.id_woo = btrim(l ->> 'id_woo')
        cross join lateral jsonb_array_elements(
          coalesce((select bc.lignes from public.box_composition bc where bc.id = app.derniere_composition(b.id)), '[]'::jsonb)) c
    ) y
   where coalesce(btrim(y.ref), '') <> ''
$function$;

CREATE OR REPLACE FUNCTION public.vente_export(p_commande text, p_lignes jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_cmd     text := nullif(btrim(p_commande), '');
  v_auj     date := app.aujourd_hui();
  v_l       jsonb;
  v_c       jsonb;
  v_id_woo  text;
  v_var     integer;
  v_q       integer;
  v_opt     text;
  v_ref     text;
  v_box     public.box_produit%rowtype;
  v_ve      uuid;
  v_ecrites integer := 0;
  v_attente integer := 0;
  v_deja    integer := 0;
  v_refs    text[] := '{}';
  v_cref    text;
  v_verrou  text[];
begin
  perform app.refuser_simulation_en_production();

  -- 0736: app.est_webhook() (service key or webhook_ventes) instead of the service key alone.
  if not app.est_webhook() and not app.peut_modifier('L') then
    raise exception 'Réservé à Stock (L)' using errcode = '42501';
  end if;
  if v_cmd is null then
    raise exception 'Numéro de commande obligatoire' using errcode = '22023';
  end if;
  if jsonb_typeof(p_lignes) is distinct from 'array' or jsonb_array_length(p_lignes) = 0 then
    raise exception 'Au moins une ligne' using errcode = '22023';
  end if;

  -- 0729 (L7): every variety this export may write to, locked up front in one sorted pass,
  -- so two exports touching the same varieties in another order cannot deadlock.
  v_verrou := app.refs_export(p_lignes);
  insert into public.reference (ref_cbdoo) select x from unnest(v_verrou) x order by x on conflict (ref_cbdoo) do nothing;
  perform 1 from public.reference where ref_cbdoo = any(v_verrou) order by ref_cbdoo for update;

  for v_l in select value from jsonb_array_elements(p_lignes) loop
    v_id_woo := nullif(btrim(v_l ->> 'id_woo'), '');
    v_var := (v_l ->> 'variation_g')::integer;
    v_q := coalesce((v_l ->> 'quantite')::integer, 1);
    v_opt := nullif(btrim(v_l ->> 'option'), '');
    if v_id_woo is null then
      raise exception 'Ligne sans ID produit WooCommerce' using errcode = '22023';
    end if;
    if v_q <= 0 then
      raise exception 'Quantité : plus de 0' using errcode = '22023';
    end if;
    if v_opt is not null and v_opt <> 'small bud' then
      raise exception 'Option : small bud ou rien' using errcode = '22023';
    end if;
    if v_var is not null and v_var <= 0 then
      raise exception 'Grammes de la variation : plus de 0' using errcode = '22023';
    end if;

    v_ref := null;
    v_box := null;
    select r.ref_cbdoo into v_ref from public.reference r where r.id_woo = v_id_woo;
    if v_ref is null then
      select l.ref_cbdoo into v_ref
        from public.fiche_produit f
        join public.ligne l on l.id = f.ligne_id
       where f.id_woo = v_id_woo and f.id_woo_verifie  -- 0736: never an unverified (invented) ID
         and l.ref_cbdoo is not null
       order by f.created_at desc
       limit 1;
    end if;
    if v_ref is null then
      select * into v_box from public.box_produit b where b.id_woo = v_id_woo order by b.created_at limit 1;
    end if;

    -- Box produit (column 5): one row per contained variety, composition of the export day.
    if v_ref is null and v_box.id is not null then
      insert into public.vente_exportee (date, commande, id_woo, variation_g, quantite, option, box_produit_id, statut)
      values (v_auj, v_cmd, v_id_woo, v_var, v_q, v_opt, v_box.id, 'écrite')
      on conflict do nothing
      returning id into v_ve;
      if v_ve is null then v_deja := v_deja + 1; continue; end if;

      for v_c in
        select value from jsonb_array_elements(
          coalesce((select bc.lignes from public.box_composition bc where bc.id = app.derniere_composition(v_box.id)), '[]'::jsonb))
      loop
        v_cref := v_c ->> 'ref_cbdoo';
        perform app.ecrire_mouvement(v_auj, v_cref, app.forme_produit(v_cref), -((v_c ->> 'grammes')::integer * v_q),
                                     'Vente Box produit', 'Site', v_cmd || ' · ' || v_box.nom, 'Automatique');
        v_refs := v_refs || v_cref;
      end loop;
      v_ecrites := v_ecrites + 1;
      continue;
    end if;

    -- Unknown product (column 4): the line waits for its ID produit WooCommerce.
    if v_ref is null then
      insert into public.vente_exportee (date, commande, id_woo, variation_g, quantite, option, statut)
      values (v_auj, v_cmd, v_id_woo, v_var, v_q, v_opt, 'en attente')
      on conflict do nothing
      returning id into v_ve;
      if v_ve is null then v_deja := v_deja + 1; continue; end if;

      v_attente := v_attente + 1;
      perform app.notifier('100', '#stock', array['@Karol', '@Lukasz'], 'Produit exporté non reconnu',
        array['Commande : ' || v_cmd, 'ID produit WooCommerce : ' || v_id_woo,
              'Karol, colle l''ID produit WooCommerce sur la variété : la ligne Vente s''écrit alors'],
        'Karol', 'Lukasz', 'Coller l''ID produit WooCommerce ' || v_id_woo || ' sur sa variété', 'id_woo',
        null, null, null, v_id_woo, jsonb_build_object('screen', 'L'), v_auj);
      insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
      values ('Automatique', v_auj, (clock_timestamp())::time, 'Commande client ' || v_cmd,
              'Produit exporté non reconnu, ligne en attente', '', 'ID produit WooCommerce ' || v_id_woo, '100');
      continue;
    end if;

    -- A variety (column 4), or its small bud option (column 8).
    if v_var is null then
      raise exception 'Grammes de la variation obligatoires (ID produit WooCommerce %)', v_id_woo using errcode = '22023';
    end if;
    insert into public.vente_exportee (date, commande, id_woo, variation_g, quantite, option, ref_cbdoo, statut)
    values (v_auj, v_cmd, v_id_woo, v_var, v_q, v_opt, v_ref, 'écrite')
    on conflict do nothing
    returning id into v_ve;
    if v_ve is null then v_deja := v_deja + 1; continue; end if;

    perform app.ecrire_mouvement(v_auj, v_ref,
                                 case when v_opt = 'small bud' then 'small bud' else app.forme_produit(v_ref) end,
                                 -(v_var * v_q), 'Vente', 'Site', v_cmd, 'Automatique');
    v_refs := v_refs || v_ref;
    v_ecrites := v_ecrites + 1;
  end loop;

  if v_ecrites > 0 then
    insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
    values ('Automatique', v_auj, (clock_timestamp())::time, 'Commande client ' || v_cmd,
            'Commande exportée : lignes Vente écrites', '', v_ecrites || ' ligne(s)', '100');
  end if;

  foreach v_cref in array coalesce((select array_agg(distinct x) from unnest(v_refs) x), '{}'::text[]) loop
    perform app.verifier_fin_variete(v_cref, null);
  end loop;

  if v_ecrites + v_attente > 0 then
    insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, externe)
    values (auth.uid(), app.role(), 'vente_export', null, v_cmd,
            'un mouvement de stock est écrit, corrigez par une ligne inverse');
  end if;

  return jsonb_build_object('ecrites', v_ecrites, 'en_attente', v_attente, 'deja', v_deja);
end;
$function$;


-- ---------------------------------------------------------------------------
-- 4. vente_export_lot: one n8n poll, one call.
-- ---------------------------------------------------------------------------

-- p_commandes: [{ commande, lignes: [{ id_woo, variation_g, quantite, option }] }], the shape
-- the n8n workflow's "Normaliser" node builds (deploy/n8n/workflows/ventes-export.json). Each
-- order runs vente_export in its own savepoint: an order that fails is rolled back alone and
-- listed in `erreurs`, the others are written. Every poll re-sends the whole window, so an
-- order whose every line is already in vente_exportee (the unique key of 0728: commande,
-- id_woo, grams, option) is counted in `deja` and skipped before anything is locked: the lock
-- and the work follow the new orders, not the window. That also keeps a recorded line from
-- being re-validated (a line that waited without grams, whose ID has since become a known
-- variety, would otherwise fail its order on every poll). Every variety of the new orders is
-- locked first, in one sorted pass, for the same reason as vente_export's own lock (0729 L7).
create or replace function public.vente_export_lot(p_commandes jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_c       jsonb;
  v_r       jsonb;
  v_lignes  jsonb;
  v_verrou  text[];
  v_ok      integer := 0;
  v_ecrites integer := 0;
  v_attente integer := 0;
  v_deja    integer := 0;
  v_erreurs jsonb := '[]'::jsonb;
  v_nouv    jsonb;
begin
  perform app.refuser_simulation_en_production();
  if not app.est_webhook() and not app.peut_modifier('L') then
    raise exception 'Réservé à Stock (L)' using errcode = '42501';
  end if;
  if jsonb_typeof(p_commandes) is distinct from 'array' then
    raise exception 'Liste de commandes attendue' using errcode = '22023';
  end if;
  if jsonb_array_length(p_commandes) > 2000 then
    raise exception 'Au plus 2000 commandes par envoi' using errcode = '22023';
  end if;

  -- Orders already recorded line for line: counted, never processed again. Only well formed
  -- lines can match (grams absent or a plain integer); anything else goes to vente_export,
  -- which reports it.
  select coalesce(jsonb_agg(c.value order by c.ord) filter (where not c.fait), '[]'::jsonb),
         coalesce(sum(case when c.fait then jsonb_array_length(c.value -> 'lignes') end), 0),
         count(*) filter (where c.fait)
    into v_nouv, v_deja, v_ok
    from (
      select e.value, e.ord,
             case
               when jsonb_typeof(e.value -> 'lignes') is distinct from 'array' then false
               when jsonb_array_length(e.value -> 'lignes') = 0 then false
               when nullif(btrim(e.value ->> 'commande'), '') is null then false
               else not exists (
                 select 1
                   from jsonb_array_elements(e.value -> 'lignes') l
                  where case
                          when jsonb_typeof(l.value) is distinct from 'object' then true
                          when (l.value ->> 'variation_g') !~ '^[0-9]{1,9}$' then true
                          else not exists (
                            select 1 from public.vente_exportee v
                             where v.commande = btrim(e.value ->> 'commande')
                               and v.id_woo = btrim(l.value ->> 'id_woo')
                               and coalesce(v.variation_g, 0) = coalesce((l.value ->> 'variation_g')::integer, 0)
                               and coalesce(v.option, '') = coalesce(nullif(btrim(l.value ->> 'option'), ''), ''))
                        end)
             end as fait
        from jsonb_array_elements(p_commandes) with ordinality e(value, ord)
    ) c;

  select coalesce(jsonb_agg(l.value), '[]'::jsonb) into v_lignes
    from jsonb_array_elements(v_nouv) c
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(c.value -> 'lignes') = 'array' then c.value -> 'lignes' else '[]'::jsonb end) l
   where jsonb_typeof(l.value) = 'object';
  v_verrou := app.refs_export(v_lignes);
  insert into public.reference (ref_cbdoo) select x from unnest(v_verrou) x order by x on conflict (ref_cbdoo) do nothing;
  perform 1 from public.reference where ref_cbdoo = any(v_verrou) order by ref_cbdoo for update;

  for v_c in select value from jsonb_array_elements(v_nouv) loop
    begin
      v_r := public.vente_export(v_c ->> 'commande', v_c -> 'lignes');
      v_ok := v_ok + 1;
      v_ecrites := v_ecrites + coalesce((v_r ->> 'ecrites')::integer, 0);
      v_attente := v_attente + coalesce((v_r ->> 'en_attente')::integer, 0);
      v_deja := v_deja + coalesce((v_r ->> 'deja')::integer, 0);
    exception when others then
      v_erreurs := v_erreurs || jsonb_build_array(jsonb_build_object(
        'commande', v_c ->> 'commande', 'code', sqlstate, 'message', sqlerrm));
    end;
  end loop;

  return jsonb_build_object('commandes', v_ok, 'ecrites', v_ecrites, 'en_attente', v_attente,
                            'deja', v_deja, 'erreurs', v_erreurs);
end;
$$;

comment on function public.vente_export_lot(jsonb) is
  '0736: the n8n sales export (LU-13) in one call per poll: orders already recorded line for line counted in deja and skipped, then vente_export per new order, one savepoint each, failures listed in erreurs. Service key or webhook_ventes on the real clock.';


-- ---------------------------------------------------------------------------
-- 5. Grants. vente_export keeps its 0729 grants (authenticated for the simulation buttons,
--    service_role); the new functions follow 0717: never PUBLIC or anon. The two step 84
--    functions are re-created with a fourth argument: re-granted as 0401 granted them.
-- ---------------------------------------------------------------------------

revoke all on function public.k_fiche_redigee(uuid, text, text, boolean) from public, anon;
grant execute on function public.k_fiche_redigee(uuid, text, text, boolean) to authenticated, service_role;
revoke all on function public.k_lien_modifier(uuid, text, text, boolean) from public, anon;
grant execute on function public.k_lien_modifier(uuid, text, text, boolean) to authenticated, service_role;

revoke all on function public.k_id_woo_retrouve(uuid, text) from public, anon;
grant execute on function public.k_id_woo_retrouve(uuid, text) to authenticated, service_role;

revoke all on function public.vente_export_lot(jsonb) from public, anon, authenticated;
grant execute on function public.vente_export_lot(jsonb) to service_role, webhook_ventes;
