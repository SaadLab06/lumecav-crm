-- 0734_comparaisons_scan_local.sql
-- Wave 14, P3-3 (a) and (b). Part (c) (the qui lists of screen K) is another lane's.
--
-- (a) The 3 comparisons of step 8, frozen at the click that computes them.
--     b3_valider_lignes stored {ligne_id, ref, prix, res} per line and screen C re-derived
--     "dernier Prix d'achat / g connu" from today's lines (src/hooks/commandes.ts
--     useDerniersPrix), so a later correction of an old purchase silently changed what the
--     verification had been based on. The mockup's calcComparaisons (maquette-31 line 511)
--     freezes `dernier` in the comparisons, and so does this file:
--       app.calc_comparaisons(cmd) builds the whole jsonb once, for both callers. Each prix
--       item gains `dernier`, the price of the line app.dernier_achat picks (same supplier,
--       same Réf. Fournisseur, a batch on record, another order, the most recent), and
--       `res` compares against that same price, exactly as the mockup does ('OK' when
--       equal, 'écart' otherwise, 'jamais acheté' without a previous purchase). Before, res
--       was 'OK' when any line of that batch had the price, which could print 'OK' next to a
--       different `dernier`.
--       b3_valider_lignes calls it (body of 0708, the only change is the helper).
--       c_debloquer now recomputes them too: spec step 10 "Les 3 comparaisons recalculées",
--       mockup cDebloquer (line 842), and the toast already said so. Journaled as
--       Automatique, col 10. Its inverse keeps the old comparisons and cases (it is refused
--       anyway while its Slack is out, like before).
--     No backfill: orders validated before this file keep their stored comparisons, and
--     screen C falls back to the old derivation only for them.
--
-- (b) m_scan_local cleared the variety's a_recommander_le (step 108, closing Karol's and
--     Lukasz's "recommander" tasks) and derniers_sachets_le (step 113) on any bag scanned
--     from the box to the local warehouse: "nouveau Batch scanné au local". Bringing an old
--     bag back during the "À ramener du box" routine cancelled the restock alert until a
--     later job raised it again. A flag is now cleared only by a bag of a lot printed on or
--     after the day that flag was raised (sachet.imprime_le >= flag date; a bag with no
--     print date is not a new lot). When a flag is cleared, the action_log inverse restores
--     it and reopens the tasks the scan closed, so Retour undoes the whole scan. The step
--     116 "Retour en stock" block is unchanged. Body of 0729, changes marked 0734.
--
-- Redefines public.b3_valider_lignes(text, date), public.c_debloquer(text, text, date),
-- public.m_scan_local(text). create or replace keeps their grants. Never an em dash.

/* ---------- (a) the comparisons ---------- */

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
       and l.ref_fournisseur = v_ligne.ref_fournisseur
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
                  when v_nom is not null and v_c.fournisseur_lu = v_nom then 'OK'
                  else 'écart' end),
    'iban', jsonb_build_object('lu', v_c.iban_lu, 'ref', coalesce(v_iban_ref, ''),
      'res', case when v_c.illisible then 'à définir'
                  when v_iban_ref is not null and v_c.iban_lu = v_iban_ref then 'OK'
                  else 'écart' end)
  );
end;
$$;

comment on function app.calc_comparaisons(text) is
  'Step 8, the 3 comparisons, mockup calcComparaisons: prix per line with the frozen last known '
  'price (dernier), fournisseur, IBAN. Called by b3_valider_lignes and c_debloquer (0734).';

revoke execute on function app.calc_comparaisons(text) from public, anon, authenticated;
grant execute on function app.calc_comparaisons(text) to service_role;

-- The Journal's one-line summary of a comparisons jsonb, as b3 has always written it.
create or replace function app.resume_comparaisons(p_comp jsonb)
  returns text
  language sql
  immutable
  set search_path = pg_catalog
as $$
  select 'prix : ' || coalesce((select string_agg((p ->> 'ref') || ' : ' || (p ->> 'res'), ', ' order by o)
                                  from jsonb_array_elements(p_comp -> 'prix') with ordinality e(p, o)), '')
      || ' · fournisseur : ' || coalesce(p_comp -> 'fournisseur' ->> 'res', '')
      || ' · IBAN : ' || coalesce(p_comp -> 'iban' ->> 'res', '')
$$;

revoke execute on function app.resume_comparaisons(jsonb) from public, anon, authenticated;
grant execute on function app.resume_comparaisons(jsonb) to service_role;

create or replace function public.b3_valider_lignes(p_cmd_id text, p_aujourdhui date default null::date)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_statut public.statut_commande;
  v_version integer;
  v_ligne record;
  v_resume text[] := '{}';
  v_slack_lignes text[] := '{}';
  v_comp jsonb;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') or not app.peut_modifier('B') then  -- 0708: was role_in('Lukasz')
    raise exception 'Réservé à Lukasz' using errcode = '42501';
  end if;

  select statut, version into v_statut, v_version
    from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut <> 'Devis reçu' then raise exception 'Actif seulement sur Devis reçu'; end if;

  -- 0734: one helper computes the comparisons, with the frozen `dernier`.
  v_comp := app.calc_comparaisons(p_cmd_id);

  select coalesce(array_agg((p ->> 'ref') || ' : ' || (p ->> 'res') order by o), '{}')
    into v_resume
    from jsonb_array_elements(v_comp -> 'prix') with ordinality e(p, o);

  for v_ligne in select ref_fournisseur, quantite_kg, prix_achat_g from public.ligne where cmd_id = p_cmd_id order by created_at, id loop
    v_slack_lignes := v_slack_lignes || ('  ' || v_ligne.ref_fournisseur || ' · ' || coalesce(v_ligne.quantite_kg::text, '') || ' kg · ' || coalesce(v_ligne.prix_achat_g::text, '') || ' €/g');
  end loop;

  update public.commande
     set lignes_validees = true,
         comparaisons = v_comp,
         version = version + 1
   where id = p_cmd_id;

  perform app.jl('Commande ' || p_cmd_id, 'Lignes produits validées', '', array_to_string(v_resume, ' ; '), '6', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.jl('Commande ' || p_cmd_id, '3 comparaisons calculées', '', app.resume_comparaisons(v_comp),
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

create or replace function public.c_debloquer(p_cmd_id text, p_corrige text, p_aujourdhui date default null::date)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_statut public.statut_commande; v_version integer; v_probleme jsonb;
  v_validees boolean; v_ancienne jsonb; v_cases jsonb; v_comp jsonb;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') or not app.peut_modifier('B') then  -- 0708: was role_in('Lukasz')
    raise exception 'Réservé à Lukasz' using errcode = '42501';
  end if;
  select statut, version, probleme, lignes_validees, comparaisons, cases
    into v_statut, v_version, v_probleme, v_validees, v_ancienne, v_cases
    from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if not coalesce((v_probleme ->> 'enCours')::boolean, false) then raise exception 'Actif seulement si un problème est signalé'; end if;

  -- 0734: step 10, "Les 3 comparaisons recalculées" (only once there are validated lines).
  v_comp := case when v_validees then app.calc_comparaisons(p_cmd_id) else v_ancienne end;

  update public.commande
     set probleme = v_probleme || jsonb_build_object('enCours', false, 'resolu', p_aujourdhui, 'corrige', coalesce(p_corrige, '')),
         cases = '{}'::jsonb,
         comparaisons = v_comp,
         version = version + 1
   where id = p_cmd_id;

  perform app.jl('Commande ' || p_cmd_id, 'Problème résolu (Débloquer)', 'en cours', 'résolu le ' || p_aujourdhui::text, '10', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  if v_validees then
    perform app.jl('Commande ' || p_cmd_id, '3 comparaisons calculées', '', app.resume_comparaisons(v_comp),
      '10', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id);
  end if;
  perform app.jl('Commande ' || p_cmd_id, '4 cases décochées', '', '', '10', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id);
  perform app.fermer_taches(p_cmd_id, array['probleme'], 'Débloquer', p_aujourdhui);

  perform app.notifier(
    '10', '#achats', array['@Karol'], 'Commande à re-vérifier',
    array['Ce qui a été corrigé : ' || coalesce(nullif(p_corrige, ''), '(vide)')],
    'Karol', null, 'Commande ' || p_cmd_id || ' à re-vérifier', 'a_reverifier', p_cmd_id, null, null, null,
    jsonb_build_object('screen', 'C', 'arg', p_cmd_id), p_aujourdhui
  );

  perform app.tracer('c_debloquer', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id,
      'set', jsonb_build_object('probleme', v_probleme, 'comparaisons', v_ancienne, 'cases', v_cases)),
    'un message Slack est parti'
  );
end;
$$;

/* ---------- (b) the scan to local, new lot only ---------- */

create or replace function public.m_scan_local(p_sachet_id text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_sachet   public.sachet%rowtype;
  v_ref      public.reference%rowtype;
  v_emplacement text;
  v_plafond  integer;
  v_categorie text;
  v_local_g  integer;
  v_avertissement text;
  v_efface_rec boolean := false;
  v_efface_der boolean := false;
  v_fermees  public.role_app[] := '{}';
  v_inverse  jsonb;
begin
  if not app.peut_modifier('M') then
    raise exception 'Réservé à Scan (M)' using errcode = '42501';
  end if;

  v_sachet := app.verrouiller_sachet(p_sachet_id);
  if v_sachet.id is null then
    return jsonb_build_object('refus', true, 'message', 'Étiquette inconnue');
  end if;
  p_sachet_id := v_sachet.id;

  if v_sachet.lieu = 'Vide' then
    return jsonb_build_object('refus', true, 'message', 'Sachet vide : refusé');
  end if;
  if v_sachet.lieu = 'En stock local' then
    return jsonb_build_object('refus', true, 'message', 'déjà au local');
  end if;

  if v_sachet.ref_cbdoo is not null then
    select * into v_ref from public.reference where ref_cbdoo = v_sachet.ref_cbdoo;
    v_emplacement := v_ref.emplacement;
  end if;

  update public.sachet
     set lieu = 'En stock local',
         emplacement = v_emplacement,
         local_le = app.aujourd_hui(),
         version = version + 1
   where id = p_sachet_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Sachet ' || p_sachet_id, 'Scan au local : Au box vers En stock local',
          'Au box', 'En stock local' || coalesce(' · ' || v_emplacement, ''), '95');

  if v_sachet.ref_cbdoo is not null then
    -- 0734: only a bag of a lot printed on or after the day the flag was raised is a new lot.
    v_efface_rec := v_ref.a_recommander_le is not null
                    and v_sachet.imprime_le is not null and v_sachet.imprime_le >= v_ref.a_recommander_le;
    v_efface_der := v_ref.derniers_sachets_le is not null
                    and v_sachet.imprime_le is not null and v_sachet.imprime_le >= v_ref.derniers_sachets_le;

    if v_efface_rec then
      update public.reference set a_recommander_le = null, version = version + 1 where ref_cbdoo = v_sachet.ref_cbdoo;
      insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
      values ('Automatique', app.aujourd_hui(), (clock_timestamp())::time,
              'Stock ' || v_sachet.ref_cbdoo, 'Retirée de la liste à recommander', '', 'nouveau Batch scanné au local', '108');
      with fermees as (
        update public.tache set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Nouveau Batch scanné'
         where ouverte and ref = v_sachet.ref_cbdoo and type = 'recommander'
        returning pour
      )
      select coalesce(array_agg(pour), '{}') into v_fermees from fermees;
    end if;

    if v_efface_der then
      update public.reference set derniers_sachets_le = null, version = version + 1 where ref_cbdoo = v_sachet.ref_cbdoo;
      insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
      values ('Automatique', app.aujourd_hui(), (clock_timestamp())::time,
              'Stock ' || v_sachet.ref_cbdoo, 'Bandeau derniers sachets retiré', '', 'nouveau lot', '113');
    end if;

    -- Step 116: this reference was cut from the site and a fresh lot just landed local.
    if v_ref.coupee_le is not null and v_ref.remise_en_ligne_le is null then
      perform app.notifier('116', '#stock', array['@Karol', '@Lukasz'], 'Retour en stock',
        array['Réf. CBDOO : ' || v_sachet.ref_cbdoo, 'Nouveau lot : Batch ' || coalesce(v_sachet.batch, ''), 'Karol, remets la variété en ligne'],
        'Karol', 'Lukasz', 'Remettre ' || v_sachet.ref_cbdoo || ' en ligne', 'remettre', null, null, null, v_sachet.ref_cbdoo,
        jsonb_build_object('screen', 'L', 'arg', 'ref:' || v_sachet.ref_cbdoo), app.aujourd_hui());
    end if;

    select coalesce(local_g, 0) into v_local_g from app.stock_ref(v_sachet.ref_cbdoo);
    select categorie into v_categorie
      from public.ligne
     where ref_cbdoo = v_sachet.ref_cbdoo and batch is not null
     order by coalesce(etiquettes_imprimees, date_creation_ligne) desc nulls last, created_at desc
     limit 1;
    v_plafond := app.plein_sachet(coalesce(v_categorie, 'Cher')) * 2;
    if v_local_g > v_plafond then
      v_avertissement := 'plus de sachets au local que le maximum (' || v_plafond || ' g)';
    end if;
  end if;

  v_inverse := jsonb_build_object('table', 'sachet', 'id', p_sachet_id,
    'set', jsonb_build_object('lieu', 'Au box', 'emplacement', v_sachet.emplacement, 'local_le', v_sachet.local_le));
  -- 0734: Retour undoes the whole scan, flags and tasks included.
  if v_efface_rec or v_efface_der then
    v_inverse := v_inverse || jsonb_build_object(
      'aussi', jsonb_build_array(jsonb_build_object(
        'table', 'reference', 'where', jsonb_build_object('ref_cbdoo', v_sachet.ref_cbdoo),
        'set', jsonb_build_object('a_recommander_le', v_ref.a_recommander_le, 'derniers_sachets_le', v_ref.derniers_sachets_le))),
      'taches_rouvrir', coalesce((select jsonb_agg(jsonb_build_object('type', 'recommander', 'ref', v_sachet.ref_cbdoo, 'pour', f))
                                    from unnest(v_fermees) f), '[]'::jsonb));
  end if;

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse)
  values (auth.uid(), app.role(), 'm_scan_local', 'sachet', p_sachet_id, v_sachet.version, v_inverse);

  return jsonb_build_object('refus', false, 'message', 'passé En stock local', 'avertissement', v_avertissement, 'emplacement', v_emplacement);
end;
$$;
