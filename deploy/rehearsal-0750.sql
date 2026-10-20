-- deploy/rehearsal-0750.sql
-- Dry run of 0750 on the LIVE database, one transaction rolled back.
--   ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 "docker exec -i supabase-db psql -U postgres -P pager=off -v ON_ERROR_STOP=1" < deploy/rehearsal-0750.sql > deploy/rehearsal-0750.out 2>&1

begin;
set local lock_timeout = '5s';
create temp table avant as select id, ref_fournisseur, app.ref_cle(ref_fournisseur) as cle from public.ligne;
select id, cmd_id, ref_fournisseur, nouveau, ref_cbdoo, batch from public.ligne order by cmd_id, batch;
-- ======================= 0750 verbatim, start =======================
-- 0750_ref_courte_nom_reception.sql
-- Lukasz, 2026-10-20, on CMD-2026-001 in reception:
--
-- 1. "Name of supplier should only take first info. No need of dried biomass etc": a quote
--    line's Réf. Fournisseur is kept up to its first " - " (src/adapters/ai.ts refCourte,
--    for every quote and invoice read from now on). The lines already stored are shortened
--    the same way here, one Journal row each. The supplier's bracketed code stays at the
--    front, so app.ref_cle and every match on it (0748) are unchanged.
-- 2. "Is it possible to also change name of new product?": in reception, a line without a
--    Réf. CBDOO can be named whatever its Nouveau produit (0748 allowed "non" only). A new
--    product keeps its sheet: k_nom_valide accepts the name already given (0749), and
--    labels printed without a name are reprinted with it (col 75, as for a "non" line).
--
-- Redefines public.c_ligne_corriger (body of 0749). Never an em dash.

do $$
declare
  v record;
  -- A hyphen, en dash (8211) or em dash (8212) between spaces.
  v_tiret text := '\s+[-' || chr(8211) || chr(8212) || ']\s+';
begin
  for v in
    select l.id, l.cmd_id, l.ref_fournisseur as avant,
           btrim(regexp_replace(l.ref_fournisseur, v_tiret || '.*$', '')) as apres
      from public.ligne l
     where l.ref_fournisseur ~ v_tiret
  loop
    continue when v.apres = '' or v.apres = v.avant;
    update public.ligne set ref_fournisseur = v.apres where id = v.id;
    perform app.jl('Commande ' || v.cmd_id || ' · ligne ' || v.apres, 'Réf. Fournisseur raccourcie',
      v.avant, v.apres, '6', app.aujourd_hui(), 'Automatique'::public.acteur, v.cmd_id, null, v.id);
  end loop;
end;
$$;

CREATE OR REPLACE FUNCTION public.c_ligne_corriger(p_ligne_id uuid, p_champ text, p_valeur text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare v_cmd_id text; v_statut public.statut_commande; v_ref text; v_avant text; v_version integer;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') then  -- 0708: role_in('Lukasz', 'Karol', 'LUMECAV') dropped, C alone is exact
    raise exception 'Réservé à Lukasz, Karol ou LUMECAV' using errcode = '42501';
  end if;
  if p_champ not in ('batch', 'ref_cbdoo') then raise exception 'Champ inconnu'; end if;

  select l.cmd_id, l.ref_fournisseur, l.version into v_cmd_id, v_ref, v_version from public.ligne l where l.id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  select statut into v_statut from public.commande where id = v_cmd_id;
  -- 0748: a line whose Réf. CBDOO nobody gave can still be named while it is being
  -- received. 0750: a new product too, not only Nouveau produit = non.
  if v_statut not in ('Payé', 'Expédié')
     and not (v_statut = 'Réception en cours' and p_champ = 'ref_cbdoo'
              and exists (select 1 from public.ligne where id = p_ligne_id and ref_cbdoo is null)) then
    raise exception 'Corrigible seulement sur Payé ou Expédié'; end if;

  if p_champ = 'batch' then
    select batch into v_avant from public.ligne where id = p_ligne_id;
    update public.ligne set batch = p_valeur, version = version + 1 where id = p_ligne_id;
  else
    select ref_cbdoo into v_avant from public.ligne where id = p_ligne_id;
    -- 0749: labels already printed without a name are reprinted with it (col 75, j_reimprimer),
    -- for a "non" line too, not only a new product.
    update public.ligne
       set ref_cbdoo = p_valeur,
           etiquettes_sans_ref = etiquettes_sans_ref or (v_avant is null and etiquettes_imprimees is not null),
           version = version + 1
     where id = p_ligne_id;
  end if;

  perform app.jl('Commande ' || v_cmd_id || ' · ligne ' || v_ref, case when p_champ = 'batch' then 'Batch corrigé' else 'Réf. CBDOO corrigé' end,
    coalesce(v_avant, ''), coalesce(p_valeur, ''), '16', p_aujourdhui, app.role()::text::public.acteur, v_cmd_id, null, p_ligne_id);

  perform app.tracer('c_ligne_corriger', 'ligne', p_ligne_id::text, v_version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id::text, 'set', jsonb_build_object(p_champ, v_avant)));
end;
$function$
;
-- ======================= 0750 verbatim, end =========================
create function pg_temp.verifier(p_ok boolean, p_quoi text) returns void language plpgsql as $$
begin
  if p_ok is distinct from true then raise exception 'FAIL %', p_quoi; end if;
  raise notice 'OK %', p_quoi;
end $$;
create function pg_temp.comme(p_role text, p_sql text) returns text language plpgsql as $$
declare v_id uuid; v_res text;
begin
  select id into v_id from public.profil where role::text = p_role;
  perform set_config('request.jwt.claims', json_build_object('sub', v_id, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  perform set_config('role', 'authenticated', true);
  begin execute 'select ' || p_sql into v_res; exception when others then v_res := sqlstate || ':' || sqlerrm; end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return coalesce(nullif(v_res, ''), 'ok');
end $$;

select l.cmd_id, a.ref_fournisseur as avant, l.ref_fournisseur as apres from public.ligne l join avant a using (id) where a.ref_fournisseur <> l.ref_fournisseur order by 1, 3;

/* 1. short supplier reference */
select pg_temp.verifier(exists (select 1 from public.ligne where ref_fournisseur = '[TK/I/S] Teriyaki Sauce Small'), 'TK/I/S : [TK/I/S] Teriyaki Sauce Small');
select pg_temp.verifier(exists (select 1 from public.ligne where ref_fournisseur = '[SC/I] Solero Cream'), 'SC/I : [SC/I] Solero Cream');
select pg_temp.verifier(not exists (select 1 from public.ligne where ref_fournisseur ~ ('\s+[-' || chr(8211) || chr(8212) || ']\s+')),'plus aucune Réf. Fournisseur avec " - "');
select pg_temp.verifier(not exists (select 1 from public.ligne l join avant a using (id) where a.cle is distinct from app.ref_cle(l.ref_fournisseur)), 'code fournisseur (app.ref_cle) inchangé sur chaque ligne');
select pg_temp.verifier((select count(*) from public.journal where quoi = 'Réf. Fournisseur raccourcie')
  = (select count(*) from public.ligne l join avant a using (id) where a.ref_fournisseur <> l.ref_fournisseur),
  'une ligne de Journal par Réf. raccourcie : ' || (select count(*) from public.journal where quoi = 'Réf. Fournisseur raccourcie'));

/* 2. a new product named in reception */
create temp table cible as
select l.id, l.etiquettes_imprimees is not null as imprimee
  from public.ligne l join public.commande c on c.id = l.cmd_id
 where c.statut = 'Réception en cours' and l.nouveau = 'oui' and l.ref_cbdoo is null
 order by l.batch limit 1;
select pg_temp.verifier((select count(*) from cible) = 1, 'un nouveau produit sans nom en réception : ' || coalesce((select ref_fournisseur from public.ligne where id = (select id from cible)), 'aucun'));
select pg_temp.verifier(pg_temp.comme('Lukasz', format($$public.c_ligne_corriger(%L, 'ref_cbdoo', 'Teriyaki Sauce Test')$$, (select id from cible))) = 'ok', 'Lukasz nomme le nouveau produit en réception');
select pg_temp.verifier((select ref_cbdoo = 'Teriyaki Sauce Test' from public.ligne where id = (select id from cible)), 'Réf. CBDOO écrite');
select pg_temp.verifier((select not imprimee from cible) or (select etiquettes_sans_ref from public.ligne where id = (select id from cible)), 'étiquettes déjà imprimées : réimpression armée');
select pg_temp.verifier(pg_temp.comme('Lukasz', format($$public.c_ligne_corriger(%L, 'ref_cbdoo', 'Autre nom')$$, (select id from cible))) like '%Corrigible seulement%', 'une fois nommé, la réception ne le renomme plus');
select pg_temp.verifier(pg_temp.comme('Lukasz', format($$public.c_ligne_corriger(%L, 'batch', '9999')$$, (select id from cible))) like '%Corrigible seulement%', 'le Batch reste figé en réception');
select pg_temp.verifier(case when exists (select 1 from public.fiche_produit where ligne_id = (select id from cible) and statut = 'Caractéristiques remplies')
  then pg_temp.comme('Gauthier', format($$public.k_nom_valide(%L, 'teriyaki sauce test')$$, (select id from cible))) = 'ok' else true end,
  'la fiche garde son parcours : Nom validé accepte le nom donné');

select 'Répétition 0750 : toutes les vérifications OK, ROLLBACK' as resultat;
rollback;
