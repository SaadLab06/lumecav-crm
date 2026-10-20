-- deploy/rehearsal-0748.sql
-- Dry run of 0748 on the LIVE database, one transaction rolled back.
--   ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 "docker exec -i supabase-db psql -U postgres -P pager=off -v ON_ERROR_STOP=1" < deploy/rehearsal-0748.sql > deploy/rehearsal-0748.out 2>&1

begin;
set local lock_timeout = '5s';
create temp table avant as select (select count(*) from public.mouvement) as mvt, (select comparaisons->'prix' from public.commande where id = 'CMD-2026-001') as prix;
-- ======================= 0748 verbatim, start =======================
-- 0748_devis_comparaisons.sql
-- Lukasz, 2026-10-20, on CMD-2026-001 (Global Trust Agriculture SA):
--
-- 1. "It's the same info there. There is no écart": the step 8 comparison printed écart for
--    "Global Trust Agriculture SA" against the fiche " GLOBAL TRUST AGRICULTURE SA", and for
--    the IBAN CH1209000000160843196 against "CH12 0900 0000 1608 4319 6". The supplier was
--    already matched with app.nom_normalise at intake (0719); the comparison now uses it too,
--    and an IBAN is compared without spaces or case (app.iban_normalise). The comparisons
--    already stored are corrected for the supplier and IBAN only (the frozen prices stay).
-- 2. "For Solero it didn't find it's not a new product": a line is recognised from the
--    supplier's earlier lines with the very same Réf. Fournisseur text. Suppliers rewrite
--    the description ("-" or a dash, extra words) but keep their product code, "[SC/I]". The
--    match is now on that code when the line has one, otherwise on the normalised text
--    (app.ref_cle), in app.dernier_achat (intake, payment) and in the price comparison.
--    CMD-2026-001 is the first order in the CRM, so nothing could be found for it; and a
--    line set to Nouveau produit = non with nothing found had no way to get its Réf. CBDOO
--    once in reception: c_ligne_corriger now allows it there, for such a line only.
-- (Shipping lines are dropped client side, src/adapters/ai.ts.)
--
-- Redefines app.dernier_achat, app.calc_comparaisons (body of 0734), public.c_ligne_corriger
-- (body of 0708). create or replace keeps their grants. Never an em dash.

create or replace function app.ref_cle(p text)
  returns text
  language sql
  immutable
  set search_path = public, pg_catalog
as $$
  select coalesce(
    nullif(upper(regexp_replace(substring(coalesce(p, '') from '^\s*\[([^]]+)\]'), '\s+', '', 'g')), ''),
    app.texte_normalise(p))
$$;
comment on function app.ref_cle(text) is
  '0748: what identifies a supplier product: its bracketed code ([SC/I] -> SC/I), else the normalised text.';

create or replace function app.iban_normalise(p text)
  returns text
  language sql
  immutable
  set search_path = public, pg_catalog
as $$
  select nullif(upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')), '')
$$;

revoke execute on function app.ref_cle(text)        from public, anon, authenticated;
revoke execute on function app.iban_normalise(text) from public, anon, authenticated;
grant execute on function app.ref_cle(text)        to service_role;
grant execute on function app.iban_normalise(text) to service_role;

create or replace function app.dernier_achat(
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
     and app.ref_cle(l.ref_fournisseur) = app.ref_cle(p_ref_fournisseur)
     and l.batch is not null
     and l.cmd_id <> coalesce(p_sauf_cmd_id, '')
   order by c.date_creation desc, c.id desc
   limit 1
$$;

create or replace function app.calc_comparaisons(p_cmd_id text)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_c        public.commande%rowtype;
  v_nom      text;
  v_iban_ref text;
  v_prix     jsonb := '[]'::jsonb;
  v_ligne    record;
  v_dernier  numeric;
  v_trouve   boolean;
  v_res      text;
begin
  select * into v_c from public.commande where id = p_cmd_id;
  if not found then
    return null;
  end if;
  select nom, iban into v_nom, v_iban_ref from public.fournisseur where id = v_c.fournisseur_id;

  for v_ligne in
    select id, ref_fournisseur, prix_achat_g from public.ligne where cmd_id = p_cmd_id order by created_at, id
  loop
    -- The line app.dernier_achat (0200) picks, with its price: same filter, same order.
    select true, l.prix_achat_g into v_trouve, v_dernier
      from public.ligne l
      join public.commande c on c.id = l.cmd_id
     where v_c.fournisseur_id is not null
       and c.fournisseur_id = v_c.fournisseur_id
       and app.ref_cle(l.ref_fournisseur) = app.ref_cle(v_ligne.ref_fournisseur)
       and l.batch is not null
       and l.cmd_id <> p_cmd_id
     order by c.date_creation desc, c.id desc, l.created_at desc, l.id desc
     limit 1;

    if not found then
      v_dernier := null;
      v_res := 'jamais acheté';
    elsif v_dernier is not distinct from v_ligne.prix_achat_g then
      v_res := 'OK';
    else
      v_res := 'écart';
    end if;

    v_prix := v_prix || jsonb_build_object(
      'ligne_id', v_ligne.id, 'ref', v_ligne.ref_fournisseur,
      'prix', v_ligne.prix_achat_g, 'dernier', v_dernier, 'res', v_res);
  end loop;

  return jsonb_build_object(
    'prix', v_prix,
    'fournisseur', jsonb_build_object('lu', v_c.fournisseur_lu, 'fiche', coalesce(v_nom, ''),
      'res', case when v_c.illisible then 'à définir'
                  when v_nom is not null and app.nom_normalise(v_c.fournisseur_lu) = app.nom_normalise(v_nom) then 'OK'
                  else 'écart' end),
    'iban', jsonb_build_object('lu', v_c.iban_lu, 'ref', coalesce(v_iban_ref, ''),
      'res', case when v_c.illisible then 'à définir'
                  when v_iban_ref is not null and app.iban_normalise(v_c.iban_lu) = app.iban_normalise(v_iban_ref) then 'OK'
                  else 'écart' end)
  );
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
  -- 0748: an existing product whose Réf. CBDOO nobody gave (Nouveau produit = non, no
  -- earlier purchase found) can still be named while it is being received.
  if v_statut not in ('Payé', 'Expédié')
     and not (v_statut = 'Réception en cours' and p_champ = 'ref_cbdoo'
              and exists (select 1 from public.ligne where id = p_ligne_id and ref_cbdoo is null and nouveau = 'non')) then
    raise exception 'Corrigible seulement sur Payé ou Expédié'; end if;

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
$function$
;


-- The stored supplier and IBAN results, recomputed with the same rule (prices untouched).
update public.commande c
   set comparaisons = jsonb_set(jsonb_set(c.comparaisons,
         '{fournisseur,res}', to_jsonb(case when app.nom_normalise(c.fournisseur_lu) = app.nom_normalise(f.nom) then 'OK' else 'écart' end)),
         '{iban,res}', to_jsonb(case when f.iban is not null and app.iban_normalise(c.iban_lu) = app.iban_normalise(f.iban) then 'OK' else 'écart' end))
  from public.fournisseur f
 where f.id = c.fournisseur_id
   and not c.illisible
   and c.comparaisons ? 'fournisseur' and c.comparaisons ? 'iban';
-- ======================= 0748 verbatim, end =========================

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

select pg_temp.verifier((select comparaisons->'fournisseur'->>'res' = 'OK' and comparaisons->'iban'->>'res' = 'OK' from public.commande where id = 'CMD-2026-001'), 'CMD-2026-001 : fournisseur et IBAN OK dans les comparaisons enregistrées');
select pg_temp.verifier((select comparaisons->'prix' = (select prix from avant) from public.commande where id = 'CMD-2026-001'), 'les prix figés ne bougent pas');
select pg_temp.verifier((app.calc_comparaisons('CMD-2026-001')->'iban'->>'res') = 'OK' and (app.calc_comparaisons('CMD-2026-001')->'fournisseur'->>'res') = 'OK', 'le calcul donne OK aussi');
select pg_temp.verifier(app.iban_normalise('CH12 0900 0000 1608 4319 6') = app.iban_normalise('ch1209000000160843196'), 'IBAN : espaces et casse ignorés');
select pg_temp.verifier(app.iban_normalise('CH12 0900 0000 1608 4319 6') <> app.iban_normalise('CH12 0900 0000 1608 4319 7'), 'IBAN : un chiffre différent reste un écart');
select pg_temp.verifier(app.ref_cle('[SC/I] Solero Cream - Dried biomass from registered genetic Carmagnola - Solero Cream') = app.ref_cle('[SC/I] Solero Cream – Dried biomass, new text'), 'même code fournisseur, texte réécrit : même produit');
select pg_temp.verifier(app.ref_cle('[SC/I] Solero Cream') <> app.ref_cle('[SC/I/S] Solero Cream Small'), 'SC/I et SC/I/S restent deux produits');
select pg_temp.verifier(app.ref_cle('Amnesia Haze 1kg') = app.ref_cle('AMNESIA  HAZE, 1KG'), 'sans code : texte normalisé');
select pg_temp.verifier(pg_temp.comme('Lukasz', $$public.c_ligne_corriger((select id from public.ligne where ref_fournisseur like '[TK/I] %'), 'ref_cbdoo', 'X')$$) like 'P0001:%Corrigible%', 'ligne Nouveau produit = oui : refusé en réception');
select pg_temp.verifier(pg_temp.comme('Lukasz', $$public.c_ligne_corriger((select id from public.ligne where ref_fournisseur like '[SC/I] %'), 'batch', 'X')$$) like 'P0001:%Corrigible%', 'batch : toujours refusé en réception');
select pg_temp.verifier(pg_temp.comme('Lukasz', $$public.c_ligne_corriger((select id from public.ligne where ref_fournisseur like '[SC/I] %'), 'ref_cbdoo', 'Solero Cream')$$) = 'ok', 'Solero (non, sans Réf. CBDOO) : nommable en réception');
select pg_temp.verifier((select ref_cbdoo = 'Solero Cream' from public.ligne where ref_fournisseur like '[SC/I] %'), 'la Réf. CBDOO est écrite');
select pg_temp.verifier(pg_temp.comme('Lukasz', $$public.c_ligne_corriger((select id from public.ligne where ref_fournisseur like '[SC/I] %'), 'ref_cbdoo', 'Autre')$$) like 'P0001:%Corrigible%', 'une fois nommée, plus modifiable en réception');
select 'mouvements ajoutés par le nommage', (select count(*) from public.mouvement) - (select mvt from avant);
select 'Répétition 0748 : toutes les vérifications OK, ROLLBACK' as resultat;
rollback;
