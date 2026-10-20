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
