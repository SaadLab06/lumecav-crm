-- 0702_action_log_couverture.sql
-- Wave 5, finding 6 of docs/review-wave4.md (and finding 9, which lands on the same
-- function so it is fixed in the same statement).
--
-- retour() takes the newest un-annulled action_log row for the connected user, whatever
-- its scope. An untraced mutation is therefore not "not undoable": it is invisible, and
-- the next Retour silently undoes an older action on a different aggregate. Paying an
-- order, adding a Box produit and pressing Retour rolled the order back from Payé to
-- Vérifié with no warning.
--
-- The rule this migration enforces: every mutating RPC granted to `authenticated` writes
-- exactly one action_log row. When a narrow inverse patch genuinely restores the write, it
-- carries one. When it does not, it carries `externe`, the reason string, so retour()
-- refuses with that sentence instead of walking past it. Silent wrong-target undo is the
-- failure being eliminated; a refusal the user can read is the acceptable outcome.
--
-- How, and why it reads this way. Most of the functions below need nothing changed except
-- one row appended, and retyping four hundred lines of business logic to append it is how
-- a fix wave introduces the bug it was sent to remove. So each one is renamed to
-- `<name>_impl`, execute is revoked from every API role on the impl, and a wrapper of the
-- original name and signature calls it and writes the row. The wrapper is the only thing
-- this migration authors, so the diff is exactly the behaviour change and nothing else.
-- Three functions do need before-state (the reference lifecycle trio), and the wrapper
-- reads it before calling the impl, which is equally faithful. One, n_ajouter_mouvement,
-- already wrote a row and had to have it changed rather than added, so it is replaced in
-- full.
--
-- Forward only: no existing migration is edited. Never an em dash. PLAN.md decision C2:
-- no role literal in a permission check.

-- ---------------------------------------------------------------------------
-- 0. One more aggregate in the scope registry, exactly as 0601 anticipated
--    ("a ninth aggregate is one row in a case expression"). box_produit carries no
--    `version` column, so scope_versionne() sends it down the journal-check path.
-- ---------------------------------------------------------------------------

create or replace function app.scope_table(p_type text)
  returns text
  language sql
  immutable
as $$
  select case p_type
    when 'commande'      then 'commande'
    when 'ligne'         then 'ligne'
    when 'reception'     then 'reception'
    when 'fiche_produit' then 'fiche_produit'
    when 'sachet'        then 'sachet'
    when 'reference'     then 'reference'
    when 'nom_propose'   then 'nom_propose'
    when 'fournisseur'   then 'fournisseur'
    when 'avoir'         then 'avoir'
    when 'box_produit'   then 'box_produit'
  end
$$;

-- ---------------------------------------------------------------------------
-- 1. 0200. b1_creer was the one untraced writer in the orders slice.
--    PLAN.md section 3 gives order creation no reverse ("cancel and recreate only"), so
--    the row carries externe rather than a delete patch: Annuler la commande is the door.
-- ---------------------------------------------------------------------------

alter function public.b1_creer(text, text, text, text, numeric, text, date, boolean, jsonb, date)
  rename to b1_creer_impl;
revoke all on function public.b1_creer_impl(text, text, text, text, numeric, text, date, boolean, jsonb, date)
  from public, anon, authenticated;

create function public.b1_creer(
  p_mode            text,
  p_devis_fichier   text,
  p_facture_fichier text,
  p_fournisseur_lu  text,
  p_montant         numeric,
  p_iban_lu         text,
  p_date_facture    date,
  p_illisible       boolean,
  p_lignes          jsonb,
  p_aujourdhui      date
) returns text
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_id text;
begin
  v_id := public.b1_creer_impl(p_mode, p_devis_fichier, p_facture_fichier, p_fournisseur_lu,
                               p_montant, p_iban_lu, p_date_facture, p_illisible, p_lignes, p_aujourdhui);
  perform app.tracer('b1_creer', 'commande', v_id, 0, null::jsonb,
    'une commande créée ne s''annule qu''avec Annuler la commande');
  return v_id;
end;
$$;

grant execute on function public.b1_creer(text, text, text, text, numeric, text, date, boolean, jsonb, date) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. 0300. verifier_cloture: finding 9 (no permission assertion, the only writing
--    security definer function without one) and finding 6 in one statement.
--
--    The assertion is its siblings': the closure is the reception pipeline's own act, so
--    it is gated on the reception screens through the access matrix, never on a role name.
--    Lukasz, Karol, LUMECAV and Admin hold G and H; Gauthier and Jay hold neither, which
--    is exactly the set the review wanted shut out.
--
--    The row carries externe because PLAN.md section 3 gives Réception en cours to
--    Clôturée no reverse RPC, and it is written only when the closure actually happened,
--    so the many no-op calls this function receives leave the undo stack alone.
-- ---------------------------------------------------------------------------

alter function public.verifier_cloture(text) rename to verifier_cloture_impl;
revoke all on function public.verifier_cloture_impl(text) from public, anon, authenticated;

create function public.verifier_cloture(p_cmd_id text) returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_avant public.statut_commande;
  v_apres public.statut_commande;
  v_version integer;
begin
  if not (app.peut_modifier('G') or app.peut_modifier('H')) then
    raise exception 'Réservé à la réception de commande' using errcode = '42501';
  end if;

  select statut, version into v_avant, v_version from public.commande where id = p_cmd_id;
  perform public.verifier_cloture_impl(p_cmd_id);
  select statut into v_apres from public.commande where id = p_cmd_id;

  if v_avant is distinct from v_apres then
    perform app.tracer('verifier_cloture', 'commande', p_cmd_id, v_version, null::jsonb,
      'la commande est clôturée automatiquement');
  end if;
end;
$$;

grant execute on function public.verifier_cloture(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. 0501. Thirteen of the eighteen public RPCs wrote nothing.
-- ---------------------------------------------------------------------------

-- 3a. Scan, screen M. The bag close writes movements, reopens or creates the small bud and
--     trim pouches and closes a whole group; the spec gives it its own correction path
--     ("Corriger cette étape" on the last Oui/Non), which is what the reason names. The
--     correction itself deletes fin_de_sachet rows and movements, which no narrow patch
--     restores, so it is irreversible in turn.

alter function public.m_repondre_oui(text, integer, integer) rename to m_repondre_oui_impl;
revoke all on function public.m_repondre_oui_impl(text, integer, integer) from public, anon, authenticated;

create function public.m_repondre_oui(p_sachet_id text, p_small integer, p_trim integer)
  returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
begin
  perform public.m_repondre_oui_impl(p_sachet_id, p_small, p_trim);
  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, externe)
  values (auth.uid(), app.role(), 'm_repondre_oui', 'sachet', p_sachet_id,
          'la fin de sachet se corrige avec Corriger cette étape');
end;
$$;

grant execute on function public.m_repondre_oui(text, integer, integer) to authenticated;

alter function public.m_repondre_non(text) rename to m_repondre_non_impl;
revoke all on function public.m_repondre_non_impl(text) from public, anon, authenticated;

create function public.m_repondre_non(p_sachet_id text)
  returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
begin
  perform public.m_repondre_non_impl(p_sachet_id);
  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, externe)
  values (auth.uid(), app.role(), 'm_repondre_non', 'sachet', p_sachet_id,
          'la fin de sachet se corrige avec Corriger cette étape');
end;
$$;

grant execute on function public.m_repondre_non(text) to authenticated;

alter function public.m_corriger_dernier_oui(text) rename to m_corriger_dernier_oui_impl;
revoke all on function public.m_corriger_dernier_oui_impl(text) from public, anon, authenticated;

create function public.m_corriger_dernier_oui(p_sachet_id text)
  returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
begin
  perform public.m_corriger_dernier_oui_impl(p_sachet_id);
  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, externe)
  values (auth.uid(), app.role(), 'm_corriger_dernier_oui', 'sachet', p_sachet_id,
          'une correction de fin de sachet ne se réannule pas');
end;
$$;

grant execute on function public.m_corriger_dernier_oui(text) to authenticated;

-- 3b. Mouvements, screen N. n_ajouter_mouvement did write a row, but its inverse was a
--     jsonb object carrying only a `note` key: app.appliquer_patch() reads no `table`
--     there and returns immediately, so retour() reported success, marked the row annulé
--     and changed nothing. A no-op undo that claims to have worked is worse than a
--     refusal, so the note becomes the externe string it always was. This is the one
--     function in this migration replaced in full rather than wrapped.

create or replace function public.n_ajouter_mouvement(
  p_ref text, p_type text, p_grammes integer, p_commentaire text
)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
begin
  if not app.peut_modifier('N') then
    raise exception 'Réservé à Mouvements (N)' using errcode = '42501';
  end if;
  if p_ref is null or p_type is null or coalesce(btrim(p_commentaire), '') = ''
     or (p_grammes is null and p_type <> 'reconditionnement small bud / trim') then
    raise exception 'Type, Réf. CBDOO, grammes et commentaire obligatoires' using errcode = '22023';
  end if;

  insert into public.mouvement (date, ref_cbdoo, type, lieu, grammes, qui, commentaire, col)
  values (app.aujourd_hui(), p_ref, p_type, 'local',
          case when p_type = 'reconditionnement small bud / trim' then 0 else p_grammes end,
          app.role()::text::public.acteur, p_commentaire, '104');

  if p_type = 'reconditionnement small bud / trim' then
    update public.reference set promo = true, version = version + 1 where ref_cbdoo = p_ref;
  end if;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Stock ' || p_ref, 'Mouvement ajouté : ' || p_type, '',
          coalesce(p_grammes || ' g · ', '') || p_commentaire, '104');

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, externe)
  values (auth.uid(), app.role(), 'n_ajouter_mouvement', 'reference', p_ref,
          'un mouvement de stock est écrit, ajoutez un mouvement compensatoire');
end;
$$;

alter function public.n_sav(text, text, integer, text) rename to n_sav_impl;
revoke all on function public.n_sav_impl(text, text, integer, text) from public, anon, authenticated;

create function public.n_sav(
  p_ref text, p_type text, p_grammes integer, p_reference_client text
)
  returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
begin
  perform public.n_sav_impl(p_ref, p_type, p_grammes, p_reference_client);
  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, externe)
  values (auth.uid(), app.role(), 'n_sav', 'reference', p_ref,
          'un mouvement de stock est écrit, ajoutez un mouvement compensatoire');
end;
$$;

grant execute on function public.n_sav(text, text, integer, text) to authenticated;

-- 3c. Box produit, screen P. This is the review's own worked example, so it gets a real
--     inverse rather than a refusal: the composition rows first, then the box itself,
--     which is the order the foreign key needs.

alter function public.p_creer_box(text, text) rename to p_creer_box_impl;
revoke all on function public.p_creer_box_impl(text, text) from public, anon, authenticated;

create function public.p_creer_box(p_id_woo text, p_nom text)
  returns text
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_id text;
begin
  v_id := public.p_creer_box_impl(p_id_woo, p_nom);
  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, inverse)
  values (auth.uid(), app.role(), 'p_creer_box', 'box_produit', v_id,
          jsonb_build_object(
            'table', 'box_composition', 'where', jsonb_build_object('box_produit_id', v_id), 'delete', true,
            'aussi', jsonb_build_array(jsonb_build_object('table', 'box_produit', 'id', v_id, 'delete', true))));
  return v_id;
end;
$$;

grant execute on function public.p_creer_box(text, text) to authenticated;

alter function public.p_composition(text, jsonb) rename to p_composition_impl;
revoke all on function public.p_composition_impl(text, jsonb) from public, anon, authenticated;

create function public.p_composition(p_box_id text, p_lignes jsonb)
  returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_avant uuid[];
  v_neuve uuid;
begin
  -- The composition table is an append-only history, so the undo is a delete of the row
  -- this call added. Identified by difference rather than by created_at, which ties inside
  -- one transaction.
  select coalesce(array_agg(id), '{}'::uuid[]) into v_avant
    from public.box_composition where box_produit_id = p_box_id;

  perform public.p_composition_impl(p_box_id, p_lignes);

  select id into v_neuve from public.box_composition
   where box_produit_id = p_box_id and not (id = any(v_avant)) limit 1;

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, inverse)
  values (auth.uid(), app.role(), 'p_composition', 'box_produit', p_box_id,
          jsonb_build_object('table', 'box_composition', 'id', v_neuve, 'delete', true));
end;
$$;

grant execute on function public.p_composition(text, jsonb) to authenticated;

-- 3d. Sales ingestion. A sale is external data arriving from WooCommerce; nothing in the
--     CRM authored it and nothing in the CRM takes it back. When the real webhook calls
--     this as service_role, auth.uid() is null and retour() never sees the row at all, so
--     the row only matters for the dev "Vente site" button, which is exactly the case that
--     must not shift somebody's undo target.

alter function public.vente_webhook(text, text, integer, text, text, text) rename to vente_webhook_impl;
revoke all on function public.vente_webhook_impl(text, text, integer, text, text, text) from public, anon, authenticated;

create function public.vente_webhook(
  p_num_site text, p_ref_cbdoo text, p_grammes integer,
  p_id_woo text default null, p_option_vente text default null, p_box_produit_id text default null
)
  returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
begin
  perform public.vente_webhook_impl(p_num_site, p_ref_cbdoo, p_grammes, p_id_woo, p_option_vente, p_box_produit_id);
  insert into public.action_log (acteur, acteur_role, action, externe)
  values (auth.uid(), app.role(), 'vente_webhook', 'une vente du site est enregistrée');
end;
$$;

grant execute on function public.vente_webhook(text, text, integer, text, text, text) to authenticated, service_role;

-- 3e. The reference lifecycle trio, screens L and Q. All three are one small update plus
--     one task closure, so all three get a real inverse. The wrapper reads the before
--     state and the open task list before calling, which is what the function body would
--     have done, and records only the task types that were genuinely open, so an undo can
--     never resurrect a task closed earlier for another reason.

alter function public.l_option_small_bud_creee(text) rename to l_option_small_bud_creee_impl;
revoke all on function public.l_option_small_bud_creee_impl(text) from public, anon, authenticated;

create function public.l_option_small_bud_creee(p_ref text)
  returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_avant public.reference%rowtype;
  v_rouvrir jsonb;
begin
  select * into v_avant from public.reference where ref_cbdoo = p_ref;
  select coalesce(jsonb_agg(jsonb_build_object('pour', t.pour, 'type', t.type, 'ref', p_ref)), '[]'::jsonb)
    into v_rouvrir
    from (select distinct pour, type from public.tache
           where ouverte and ref = p_ref and type = 'option_sb') t;

  perform public.l_option_small_bud_creee_impl(p_ref);

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse)
  values (auth.uid(), app.role(), 'l_option_small_bud_creee', 'reference', p_ref, v_avant.version,
          jsonb_build_object(
            'table', 'reference', 'id', p_ref,
            'set', jsonb_build_object('option_small_bud', v_avant.option_small_bud),
            'taches_rouvrir', v_rouvrir));
end;
$$;

grant execute on function public.l_option_small_bud_creee(text) to authenticated;

alter function public.l_couper_variete(text) rename to l_couper_variete_impl;
revoke all on function public.l_couper_variete_impl(text) from public, anon, authenticated;

create function public.l_couper_variete(p_ref text)
  returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_avant public.reference%rowtype;
  v_rouvrir jsonb;
begin
  select * into v_avant from public.reference where ref_cbdoo = p_ref;
  select coalesce(jsonb_agg(jsonb_build_object('pour', t.pour, 'type', t.type, 'ref', p_ref)), '[]'::jsonb)
    into v_rouvrir
    from (select distinct pour, type from public.tache
           where ouverte and ref = p_ref and type = 'couper') t;

  perform public.l_couper_variete_impl(p_ref);

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse)
  values (auth.uid(), app.role(), 'l_couper_variete', 'reference', p_ref, v_avant.version,
          jsonb_build_object(
            'table', 'reference', 'id', p_ref,
            'set', jsonb_build_object('coupee_le', v_avant.coupee_le),
            'taches_rouvrir', v_rouvrir));
end;
$$;

grant execute on function public.l_couper_variete(text) to authenticated;

alter function public.l_remettre_en_ligne(text) rename to l_remettre_en_ligne_impl;
revoke all on function public.l_remettre_en_ligne_impl(text) from public, anon, authenticated;

create function public.l_remettre_en_ligne(p_ref text)
  returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_avant public.reference%rowtype;
  v_rouvrir jsonb;
begin
  select * into v_avant from public.reference where ref_cbdoo = p_ref;
  select coalesce(jsonb_agg(jsonb_build_object('pour', t.pour, 'type', t.type, 'ref', p_ref)), '[]'::jsonb)
    into v_rouvrir
    from (select distinct pour, type from public.tache
           where ouverte and ref = p_ref and type = 'remettre') t;

  perform public.l_remettre_en_ligne_impl(p_ref);

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse)
  values (auth.uid(), app.role(), 'l_remettre_en_ligne', 'reference', p_ref, v_avant.version,
          jsonb_build_object(
            'table', 'reference', 'id', p_ref,
            'set', jsonb_build_object(
              'remise_en_ligne_le', v_avant.remise_en_ligne_le, 'rupture_le', v_avant.rupture_le,
              'coupee_le', v_avant.coupee_le, 'derniers_sachets_le', v_avant.derniers_sachets_le),
            'taches_rouvrir', v_rouvrir));
end;
$$;

grant execute on function public.l_remettre_en_ligne(text) to authenticated;

-- 3f. The box pick sheet leaves the building the moment it prints, which is the same test
--     "des étiquettes sont imprimées" already applies in 0300.

alter function public.l_plan_box() rename to l_plan_box_impl;
revoke all on function public.l_plan_box_impl() from public, anon, authenticated;

create function public.l_plan_box()
  returns uuid
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_id uuid;
begin
  v_id := public.l_plan_box_impl();
  insert into public.action_log (acteur, acteur_role, action, externe)
  values (auth.uid(), app.role(), 'l_plan_box', 'la feuille du box est imprimée');
  return v_id;
end;
$$;

grant execute on function public.l_plan_box() to authenticated;

-- 3g. The simulated clock. Advancing it runs the three daily jobs, which queue Slack
--     messages and tasks, so it is irreversible for the same reason every notifier is.

alter function public.jour_suivant() rename to jour_suivant_impl;
revoke all on function public.jour_suivant_impl() from public, anon, authenticated;

create function public.jour_suivant()
  returns date
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_nouveau date;
begin
  v_nouveau := public.jour_suivant_impl();
  insert into public.action_log (acteur, acteur_role, action, externe)
  values (auth.uid(), app.role(), 'jour_suivant', 'l''horloge de simulation a avancé');
  return v_nouveau;
end;
$$;

grant execute on function public.jour_suivant() to authenticated;

-- ---------------------------------------------------------------------------
-- 4. 0601. Neither of the two writers in the cross-cutting slice wrote a row, which is the
--    slice that owns retour() itself.
--
--    q_tache_fait dispatches j_recolle_faite, l_couper_variete or l_remettre_en_ligne for
--    three task types, and those now write rows of their own. Undoing only the task
--    closure would leave the dispatched write standing, and undoing only the dispatched
--    write would leave the task closed, so "Fait" is marked irreversible rather than half
--    reversible. The task is not lost: it is closed, with its retiree_le and its raison.
--
--    s_acces is the access matrix. Its inverse would have to name public.acces in a patch,
--    and app.appliquer_inverse() applies whatever table and column the patch names under
--    security definer; the review is explicit that keeping the permission table out of
--    that reach is what stops an arbitrary-inverse escalation. Screen S is the door.
-- ---------------------------------------------------------------------------

alter function public.q_tache_fait(uuid) rename to q_tache_fait_impl;
revoke all on function public.q_tache_fait_impl(uuid) from public, anon, authenticated;

create function public.q_tache_fait(p_tache_id uuid)
  returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
begin
  perform public.q_tache_fait_impl(p_tache_id);
  insert into public.action_log (acteur, acteur_role, action, externe)
  values (auth.uid(), app.role(), 'q_tache_fait', 'une tâche a été marquée faite');
end;
$$;

grant execute on function public.q_tache_fait(uuid) to authenticated;

alter function public.s_acces(text, public.role_app, public.niveau_acces) rename to s_acces_impl;
revoke all on function public.s_acces_impl(text, public.role_app, public.niveau_acces) from public, anon, authenticated;

create function public.s_acces(
  p_ecran  text,
  p_role   public.role_app,
  p_niveau public.niveau_acces
) returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
begin
  perform public.s_acces_impl(p_ecran, p_role, p_niveau);
  insert into public.action_log (acteur, acteur_role, action, externe)
  values (auth.uid(), app.role(), 's_acces', 'la matrice des accès se modifie sur l''écran S');
end;
$$;

grant execute on function public.s_acces(text, public.role_app, public.niveau_acces) to authenticated;
