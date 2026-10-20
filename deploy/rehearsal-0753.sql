-- deploy/rehearsal-0753.sql
-- Dry run of 0753 on the LIVE database, one transaction rolled back.
--   ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 "docker exec -i supabase-db psql -U postgres -P pager=off -v ON_ERROR_STOP=1" < deploy/rehearsal-0753.sql > deploy/rehearsal-0753.out 2>&1

begin;
set local lock_timeout = '5s';
-- ======================= 0753 verbatim, start =======================
-- 0753_batch_en_reception.sql
-- Lukasz, 2026-10-20, on CMD-2026-001: "it's still the wrong batch". The order was paid
-- before batches started at 5000 (0749), so its lines got 143 to 146, and in reception the
-- batch could not be changed (c_ligne_corriger allowed it on Payé or Expédié only).
--
-- In reception the Batch is corrected like the Réf. CBDOO (0751): its bags, its fin de
-- sachet rows and its name proposal follow; a number typed above the counter moves the
-- counter past it (0752), so no later order is proposed it; two lines may share it.
--
-- Labels printed under another name or batch are reprinted (col 75), even after an earlier
-- reprint: the line is re-armed (etiquettes_recoller back to false) and the open "Recoller"
-- task closed, so j_reimprimer prints the new label and opens a fresh task with it. A write
-- that changes nothing does nothing.
--
-- Retour restores the line, its bags, its name proposal and the closed task; not the
-- counter (a number is never handed out twice) nor fin_de_sachet (history, and a bag of a
-- line still in reception is not finished).
--
-- Redefines public.c_ligne_corriger (body of 0751). Never an em dash.

CREATE OR REPLACE FUNCTION public.c_ligne_corriger(p_ligne_id uuid, p_champ text, p_valeur text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_l public.ligne%rowtype;
  v_statut public.statut_commande;
  v_avant text;
  v_rearme boolean;
  v_tache boolean;
  v_aussi jsonb;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') then  -- 0708: role_in('Lukasz', 'Karol', 'LUMECAV') dropped, C alone is exact
    raise exception 'Réservé à Lukasz, Karol ou LUMECAV' using errcode = '42501';
  end if;
  if p_champ not in ('batch', 'ref_cbdoo') then raise exception 'Champ inconnu'; end if;
  p_valeur := btrim(p_valeur);

  select * into v_l from public.ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  select statut into v_statut from public.commande where id = v_l.cmd_id;
  -- 0748 to 0753: while the order is being received, the Réf. CBDOO and the Batch can be
  -- given or corrected.
  if v_statut not in ('Payé', 'Expédié', 'Réception en cours') then
    raise exception 'Corrigible seulement sur Payé, Expédié ou Réception en cours'; end if;
  if v_statut = 'Réception en cours' then
    if coalesce(p_valeur, '') = '' then
      raise exception '% obligatoire', case when p_champ = 'batch' then 'Batch' else 'Réf. CBDOO' end;
    end if;
    if p_champ = 'ref_cbdoo'
       and exists (select 1 from public.fiche_produit where ligne_id = p_ligne_id and statut <> 'Caractéristiques remplies') then
      raise exception 'Nom déjà validé sur la fiche produit : corrige-le depuis la fiche';
    end if;
  end if;

  v_avant := case when p_champ = 'batch' then v_l.batch else v_l.ref_cbdoo end;
  if v_avant is not distinct from p_valeur then return; end if;

  if p_champ = 'batch' then
    update public.ligne set batch = p_valeur, version = version + 1 where id = p_ligne_id;
    update public.sachet set batch = p_valeur, version = version + 1
     where ligne_id = p_ligne_id and batch is distinct from p_valeur;
    update public.fin_de_sachet set batch = p_valeur
     where sachet_id in (select id from public.sachet where ligne_id = p_ligne_id) and batch is distinct from p_valeur;
    update public.nom_propose set batch = p_valeur where id = v_l.nom_propose_id;
    -- 0752: a number typed above the counter is taken; the next proposals start after it.
    if p_valeur ~ '^\d{1,9}$' then
      update public._compteur set valeur = greatest(valeur, p_valeur::integer) where cle = 'batch';
    end if;
  else
    update public.ligne set ref_cbdoo = p_valeur, version = version + 1 where id = p_ligne_id;
    -- 0751: the bags carry the line's name, so every print of them shows it.
    update public.sachet set ref_cbdoo = p_valeur, version = version + 1
     where ligne_id = p_ligne_id and ref_cbdoo is distinct from p_valeur;
  end if;

  -- 0749 to 0753: labels already printed are reprinted with the new name or batch (col 75).
  v_rearme := v_l.etiquettes_imprimees is not null;
  v_tache := false;
  if v_rearme then
    update public.ligne set etiquettes_sans_ref = true, etiquettes_recoller = false, etiquettes_recollees = null
     where id = p_ligne_id;
    update public.tache set ouverte = false, retiree_le = p_aujourdhui, raison = 'Nom ou Batch corrigé'
     where ouverte and ligne_id = p_ligne_id and type = 'recoller';
    v_tache := found;
  end if;

  perform app.jl('Commande ' || v_l.cmd_id || ' · ligne ' || v_l.ref_fournisseur, case when p_champ = 'batch' then 'Batch corrigé' else 'Réf. CBDOO corrigé' end,
    coalesce(v_avant, ''), coalesce(p_valeur, ''), '16', p_aujourdhui, app.role()::text::public.acteur, v_l.cmd_id, null, p_ligne_id);

  v_aussi := jsonb_build_array(jsonb_build_object('table', 'sachet', 'where', jsonb_build_object('ligne_id', p_ligne_id::text),
    'set', jsonb_build_object(p_champ, v_avant)));
  if p_champ = 'batch' and v_l.nom_propose_id is not null then
    v_aussi := v_aussi || jsonb_build_array(jsonb_build_object('table', 'nom_propose', 'id', v_l.nom_propose_id,
      'set', jsonb_build_object('batch', v_avant)));
  end if;

  perform app.tracer('c_ligne_corriger', 'ligne', p_ligne_id::text, v_l.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id::text,
      'set', jsonb_build_object(p_champ, v_avant, 'etiquettes_sans_ref', v_l.etiquettes_sans_ref,
        'etiquettes_recoller', v_l.etiquettes_recoller, 'etiquettes_recollees', v_l.etiquettes_recollees),
      'aussi', v_aussi,
      'taches_rouvrir', case when v_tache
        then jsonb_build_array(jsonb_build_object('type', 'recoller', 'ligne_id', p_ligne_id::text))
        else '[]'::jsonb end));
end;
$function$
;
-- ======================= 0753 verbatim, end =========================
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
create temp table ids as select
  (select id from public.ligne where cmd_id = 'CMD-2026-001' and batch = '143') as l143,
  (select id from public.ligne where cmd_id = 'CMD-2026-001' and batch = '144') as l144,
  (select id from public.ligne where cmd_id = 'CMD-2026-001' and batch = '145') as l145;
select pg_temp.verifier((select l143 is not null and l144 is not null and l145 is not null from ids), 'lignes 143, 144, 145 trouvées');

/* 1. a line not printed yet (Teriyaki Small, 145): batch changed, then Retour */
select pg_temp.verifier(pg_temp.comme('Lukasz', format($$public.c_ligne_corriger(%L, 'batch', '5001')$$, (select l145 from ids))) = 'ok', 'réception : Batch 145 -> 5001');
select pg_temp.verifier((select batch from public.ligne where id = (select l145 from ids)) = '5001', '145 porte 5001');
select pg_temp.verifier(not (select etiquettes_sans_ref from public.ligne where id = (select l145 from ids)), 'pas imprimée : rien à réimprimer');
select 'Retour : ' || pg_temp.comme('Lukasz', 'public.retour()::text') as retour;
select pg_temp.verifier((select batch from public.ligne where id = (select l145 from ids)) = '145', 'Retour : 145 revient');

/* 2. the two Solero lines, printed and already reprinted once: both to 5000 */
select pg_temp.verifier(pg_temp.comme('Lukasz', format($$public.c_ligne_corriger(%L, 'batch', ' 5000 ')$$, (select l143 from ids))) = 'ok', 'Small Solero (143) -> 5000');
select pg_temp.verifier(pg_temp.comme('Lukasz', format($$public.c_ligne_corriger(%L, 'batch', '5000')$$, (select l144 from ids))) = 'ok', 'Solero (144) -> 5000, même batch');
select pg_temp.verifier(not exists (select 1 from public.sachet s join ids on s.ligne_id in (ids.l143, ids.l144) where s.batch <> '5000'), 'les 5 sachets portent 5000');
select pg_temp.verifier((select bool_and(etiquettes_sans_ref and not etiquettes_recoller and etiquettes_recollees is null)
  from public.ligne where id in ((select l143 from ids), (select l144 from ids))), 'réimpression réarmée sur les deux lignes');
select pg_temp.verifier(not exists (select 1 from public.tache where ouverte and type = 'recoller' and ligne_id in ((select l143 from ids), (select l144 from ids))),
  'anciennes tâches Recoller (Batch 143, 144) fermées');
select pg_temp.verifier((select valeur from public._compteur where cle = 'batch') >= 5000, 'compteur passé à 5000 : prochaine proposition 5001');
select pg_temp.verifier(pg_temp.comme('Lukasz', format($$public.j_reimprimer(null, %L)$$, (select l143 from ids))) = 'ok', 'Lukasz réimprime 143 (col 75)');
select pg_temp.verifier(pg_temp.comme('LUMECAV', format($$public.j_reimprimer(null, %L)$$, (select l144 from ids))) = 'ok', 'LUMECAV réimprime 144 (col 75)');
select titre from public.tache where ouverte and type = 'recoller' and ligne_id in ((select l143 from ids), (select l144 from ids)) order by titre;
select pg_temp.verifier((select count(*) from public.tache where ouverte and type = 'recoller' and titre like '%Batch 5000'
  and ligne_id in ((select l143 from ids), (select l144 from ids))) = 2, 'deux tâches Recoller, Batch 5000');

/* 3. refusals and no-ops */
create temp table journal_avant as select count(*) n from public.journal where ligne_id = (select l143 from ids);
select pg_temp.verifier(pg_temp.comme('Lukasz', format($$public.c_ligne_corriger(%L, 'batch', '5000')$$, (select l143 from ids))) = 'ok', 'même batch : accepté');
select pg_temp.verifier((select count(*) from public.journal where ligne_id = (select l143 from ids)) = (select n from journal_avant), 'même batch : rien écrit');
select pg_temp.verifier(pg_temp.comme('Lukasz', format($$public.c_ligne_corriger(%L, 'batch', '  ')$$, (select l143 from ids))) like '%Batch obligatoire%', 'batch vide refusé');
select pg_temp.verifier(pg_temp.comme('Gauthier', format($$public.c_ligne_corriger(%L, 'batch', 'X')$$, (select l143 from ids))) like '42501%', 'Gauthier (sans C) refusé');

select 'Répétition 0753 : toutes les vérifications OK, ROLLBACK' as resultat;
rollback;
