-- deploy/rehearsal-0751.sql
-- Dry run of 0751 on the LIVE database, one transaction rolled back.
--   ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 "docker exec -i supabase-db psql -U postgres -P pager=off -v ON_ERROR_STOP=1" < deploy/rehearsal-0751.sql > deploy/rehearsal-0751.out 2>&1

begin;
set local lock_timeout = '5s';
create temp table ids as select
  (select id from public.ligne where cmd_id = 'CMD-2026-001' and batch = '143') as l143,
  (select id from public.ligne where cmd_id = 'CMD-2026-001' and batch = '144') as l144,
  (select id from public.ligne where cmd_id = 'CMD-2026-001' and batch = '145') as l145,
  (select id from public.ligne where cmd_id = 'CMD-2026-001' and batch = '146') as l146;
-- ======================= 0751 verbatim, start =======================
-- 0751_acces_lukasz_noms_sachets.sql
-- Lukasz, 2026-10-20, on CMD-2026-001 in reception:
--
-- 1. "I must have all access. I can't print it, but Lumecav can": Lukasz gets Admin's level
--    on every screen of the Accès matrix (Scan and Accès were "rien" and "voir"), one Journal
--    row per cell. The buttons reserved to another actor let him through too
--    (src/domain/parcours.ts peutAgir, src/components/Btn.tsx). The server already let him
--    through every role_in() check.
-- 2. "It didn't take in account the new name": naming a line after its labels were printed
--    left its bags without the name (only the col 75 reprint copied it), so "Relancer
--    l'impression" and a bag's "Réimprimer" printed "Réf. CBDOO à venir". The bags now take
--    the line's name as soon as it is given, and the bags already left without one take it
--    here (S-1448, batch 143).
-- 3. "I forgot to add Small before name for small buds": in reception the Réf. CBDOO of a
--    line can be corrected, not only given (0750). Its bags follow; labels printed under
--    another name get the col 75 reprint; the stock Réception moves to the new name through
--    app.ligne_stock_reception (inverse row, new row). Refused when empty, and for a new
--    product whose sheet already validated a name (that one is corrected from the sheet).
--
-- Redefines public.c_ligne_corriger (body of 0750). Never an em dash.

do $$
declare
  v record;
begin
  for v in
    select l.ecran, l.niveau as avant, a.niveau as apres
      from public.acces l join public.acces a on a.ecran = l.ecran and a.role = 'Admin'
     where l.role = 'Lukasz' and l.niveau is distinct from a.niveau
  loop
    update public.acces set niveau = v.apres where role = 'Lukasz' and ecran = v.ecran;
    perform app.jl('Accès', 'Lukasz · écran ' || v.ecran, v.avant::text, v.apres::text, '',
      app.aujourd_hui(), 'Automatique'::public.acteur);
  end loop;

  for v in
    select s.id, l.id as ligne_id, l.cmd_id, l.ref_fournisseur, l.ref_cbdoo
      from public.sachet s join public.ligne l on l.id = s.ligne_id
     where s.ref_cbdoo is null and coalesce(btrim(l.ref_cbdoo), '') <> ''
  loop
    update public.sachet set ref_cbdoo = v.ref_cbdoo, version = version + 1 where id = v.id;
    perform app.jl('Commande ' || v.cmd_id || ' · ligne ' || v.ref_fournisseur, 'Sachet ' || v.id || ' : Réf. CBDOO de la ligne',
      '', v.ref_cbdoo, '75', app.aujourd_hui(), 'Automatique'::public.acteur, v.cmd_id, null, v.ligne_id);
  end loop;
end;
$$;

CREATE OR REPLACE FUNCTION public.c_ligne_corriger(p_ligne_id uuid, p_champ text, p_valeur text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare v_cmd_id text; v_statut public.statut_commande; v_ref text; v_avant text; v_version integer; v_sans_ref boolean;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') then  -- 0708: role_in('Lukasz', 'Karol', 'LUMECAV') dropped, C alone is exact
    raise exception 'Réservé à Lukasz, Karol ou LUMECAV' using errcode = '42501';
  end if;
  if p_champ not in ('batch', 'ref_cbdoo') then raise exception 'Champ inconnu'; end if;

  select l.cmd_id, l.ref_fournisseur, l.version, l.etiquettes_sans_ref into v_cmd_id, v_ref, v_version, v_sans_ref
    from public.ligne l where l.id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  select statut into v_statut from public.commande where id = v_cmd_id;
  -- 0748 to 0751: while the order is being received, the Réf. CBDOO can be given or corrected.
  if v_statut not in ('Payé', 'Expédié')
     and not (v_statut = 'Réception en cours' and p_champ = 'ref_cbdoo') then
    raise exception 'Corrigible seulement sur Payé ou Expédié'; end if;
  if v_statut = 'Réception en cours' then
    if coalesce(btrim(p_valeur), '') = '' then raise exception 'Réf. CBDOO obligatoire'; end if;
    if exists (select 1 from public.fiche_produit where ligne_id = p_ligne_id and statut <> 'Caractéristiques remplies') then
      raise exception 'Nom déjà validé sur la fiche produit : corrige-le depuis la fiche';
    end if;
  end if;

  if p_champ = 'batch' then
    select batch into v_avant from public.ligne where id = p_ligne_id;
    update public.ligne set batch = p_valeur, version = version + 1 where id = p_ligne_id;
  else
    select ref_cbdoo into v_avant from public.ligne where id = p_ligne_id;
    -- 0749: labels already printed without a name are reprinted with it (col 75, j_reimprimer).
    -- 0751: printed under another name too.
    update public.ligne
       set ref_cbdoo = p_valeur,
           etiquettes_sans_ref = etiquettes_sans_ref or (etiquettes_imprimees is not null and v_avant is distinct from p_valeur),
           version = version + 1
     where id = p_ligne_id;
    -- 0751: the bags carry the line's name, so every print of them shows it.
    update public.sachet set ref_cbdoo = p_valeur, version = version + 1
     where ligne_id = p_ligne_id and ref_cbdoo is distinct from p_valeur;
  end if;

  perform app.jl('Commande ' || v_cmd_id || ' · ligne ' || v_ref, case when p_champ = 'batch' then 'Batch corrigé' else 'Réf. CBDOO corrigé' end,
    coalesce(v_avant, ''), coalesce(p_valeur, ''), '16', p_aujourdhui, app.role()::text::public.acteur, v_cmd_id, null, p_ligne_id);

  perform app.tracer('c_ligne_corriger', 'ligne', p_ligne_id::text, v_version,
    case when p_champ = 'batch'
      then jsonb_build_object('table', 'ligne', 'id', p_ligne_id::text, 'set', jsonb_build_object('batch', v_avant))
      else jsonb_build_object('table', 'ligne', 'id', p_ligne_id::text,
        'set', jsonb_build_object('ref_cbdoo', v_avant, 'etiquettes_sans_ref', v_sans_ref),
        'aussi', jsonb_build_array(jsonb_build_object('table', 'sachet', 'where', jsonb_build_object('ligne_id', p_ligne_id::text),
          'set', jsonb_build_object('ref_cbdoo', v_avant))))
    end);
end;
$function$
;
-- ======================= 0751 verbatim, end =========================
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
-- The active Réception movement of a line: its name and grams.
create function pg_temp.reception(p_ligne uuid) returns text language sql as $$
  select m.ref_cbdoo || ' ' || m.quantite_g from public.mouvement m
   where m.ligne_id = p_ligne and m.type = 'Réception' and m.inverse_de is null
     and not exists (select 1 from public.mouvement i where i.inverse_de = m.n)
   order by m.n desc limit 1
$$;

/* 1. all access */
select pg_temp.verifier(not exists (select 1 from public.acces l join public.acces a on a.ecran = l.ecran and a.role = 'Admin'
  where l.role = 'Lukasz' and l.niveau is distinct from a.niveau), 'Lukasz a le niveau d''Admin sur chaque écran');
select pg_temp.verifier((select niveau::text from public.acces where role = 'Lukasz' and ecran = 'M') = 'modifier', 'Scan (M) : modifier');
select pg_temp.verifier((select count(*) from public.journal where objet = 'Accès' and quoi like 'Lukasz · écran %') >= 2,
  'Journal : ' || (select string_agg(quoi || ' ' || ancienne || '>' || nouvelle, ', ') from public.journal where objet = 'Accès' and quoi like 'Lukasz · écran %'));
select pg_temp.verifier(pg_temp.comme('Lukasz', $$app.peut_modifier('J')::text$$) = 'true', 'Lukasz peut écrire sur J (étiquettes)');

/* 2. bags without a name take their line's */
select pg_temp.verifier((select ref_cbdoo from public.sachet where id = 'S-1448') = 'Solero Cream', 'S-1448 (batch 143) porte Solero Cream');
select pg_temp.verifier(not exists (select 1 from public.sachet s join public.ligne l on l.id = s.ligne_id
  where s.ref_cbdoo is distinct from l.ref_cbdoo and l.ref_cbdoo is not null), 'chaque sachet porte le nom de sa ligne');

/* 3. a printed line renamed, then Retour */
select pg_temp.verifier(pg_temp.reception((select l144 from ids)) = 'Solero Cream 1000', 'avant : Réception 144 sous Solero Cream, 1000 g');
select pg_temp.verifier(pg_temp.comme('Lukasz', format($$public.c_ligne_corriger(%L, 'ref_cbdoo', 'Solero Cream Essai')$$, (select l144 from ids))) = 'ok', 'Lukasz renomme le batch 144 déjà imprimé');
select pg_temp.verifier((select etiquettes_sans_ref from public.ligne where id = (select l144 from ids)), '144 : réimpression armée (étiquettes sous l''ancien nom)');
select pg_temp.verifier(not exists (select 1 from public.sachet where ligne_id = (select l144 from ids) and ref_cbdoo <> 'Solero Cream Essai'), '144 : les 4 sachets suivent');
select pg_temp.verifier(pg_temp.reception((select l144 from ids)) = 'Solero Cream Essai 1000', '144 : la Réception passe sous le nouveau nom');
select 'Retour : ' || pg_temp.comme('Lukasz', 'public.retour()::text') as retour;
select pg_temp.verifier((select ref_cbdoo = 'Solero Cream' and not etiquettes_sans_ref from public.ligne where id = (select l144 from ids)), 'Retour : 144 revient à Solero Cream, réimpression désarmée');
select pg_temp.verifier(not exists (select 1 from public.sachet where ligne_id = (select l144 from ids) and ref_cbdoo <> 'Solero Cream'), 'Retour : les sachets reviennent');
select pg_temp.verifier(pg_temp.reception((select l144 from ids)) = 'Solero Cream 1000', 'Retour : la Réception revient sous Solero Cream');

/* 4. the small buds: Small Solero Cream, reprinted by Lukasz himself */
select pg_temp.verifier(pg_temp.comme('Lukasz', format($$public.c_ligne_corriger(%L, 'ref_cbdoo', 'Small Solero Cream')$$, (select l143 from ids))) = 'ok', 'Lukasz renomme le batch 143 en Small Solero Cream');
select pg_temp.verifier((select ref_cbdoo from public.sachet where id = 'S-1448') = 'Small Solero Cream', 'S-1448 suit');
select pg_temp.verifier(pg_temp.reception((select l143 from ids)) = 'Small Solero Cream 250', '143 : Réception sous Small Solero Cream, 250 g');
select pg_temp.verifier(pg_temp.comme('Lukasz', format($$public.j_reimprimer(null, %L)$$, (select l143 from ids))) = 'ok', 'Lukasz réimprime les étiquettes du 143 (col 75)');
select pg_temp.verifier(exists (select 1 from public.tache where ligne_id = (select l143 from ids) and type = 'recoller' and ouverte and titre like '%Small Solero Cream%'), 'tâche Recoller pour LUMECAV');
select pg_temp.verifier(pg_temp.comme('Lukasz', $$public.j_reimprimer('S-1448', null)$$) = 'ok', 'Lukasz réimprime un sachet');
select pg_temp.verifier(pg_temp.comme('Lukasz', format($$public.c_ligne_corriger(%L, 'ref_cbdoo', 'Small Teriyaki Sauce')$$, (select l145 from ids))) = 'ok', 'TK/I/S (pas encore contrôlé) : Small Teriyaki Sauce');

/* 5. refusals */
select pg_temp.verifier(pg_temp.comme('Lukasz', format($$public.c_ligne_corriger(%L, 'ref_cbdoo', '  ')$$, (select l143 from ids))) like '%Réf. CBDOO obligatoire%', 'nom vide refusé');
select pg_temp.verifier(pg_temp.comme('Lukasz', format($$public.c_ligne_corriger(%L, 'batch', '9999')$$, (select l143 from ids))) like '%Corrigible seulement%', 'le Batch reste figé en réception');
insert into public.fiche_produit (ligne_id, statut, statut_depuis, version) values ((select l146 from ids), 'Nom validé', app.aujourd_hui(), 0);
select pg_temp.verifier(pg_temp.comme('Lukasz', format($$public.c_ligne_corriger(%L, 'ref_cbdoo', 'Autre')$$, (select l146 from ids))) like '%fiche produit%', 'nouveau produit au nom validé : refusé, corrigé depuis la fiche');
select pg_temp.verifier(pg_temp.comme('Gauthier', format($$public.c_ligne_corriger(%L, 'ref_cbdoo', 'X')$$, (select l143 from ids))) like '42501%', 'Gauthier (sans C) refusé');

select 'Répétition 0751 : toutes les vérifications OK, ROLLBACK' as resultat;
rollback;
