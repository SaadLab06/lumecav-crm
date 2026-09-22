-- 0401_rpc_produits.sql
-- Screen K, Fiches produit: spec steps 81 to 93. PLAN.md section 3 and section 8's
-- Produits row.
--
-- Every function here is `security definer`, because `journal`, `tache`, `notification`
-- and `action_log` all revoke insert from `authenticated` (migrations 0002, 0007): the RPC
-- is the one door. Each one, in a single transaction:
--   1. `select ... for update` the row(s) it touches, reading `version`
--   2. asserts the guard: `app.peut_modifier('K')` plus, where the spec splits a step
--      between actors (87 Karol, 88 Lukasz), the step's own actor list -- never a role
--      literal in a client permission check (decision C2), but this is the RPC layer
--      answering "is this step mine", which PLAN.md section 3 explicitly asks for here
--   3. writes the fields
--   4. bumps `version`
--   5. inserts `journal` rows with `col` set to the spec step number
--   6. inserts `notification` rows, and `tache` rows via `insert ... on conflict do nothing`
--      (the partial unique index `tache_ouverte_unique`, migration 0008)
--   7. inserts one `action_log` row carrying an `inverse` patch, with `externe` set exactly
--      when step 6 queued a notification (PLAN.md section 4.1: a Slack message queued makes
--      the action irreversible by construction)
--
-- The AI checks (steps 85, 92) and the WordPress product id lookup (step 84) run through
-- the client-side adapters in `src/adapters/ai.ts` and `src/adapters/wordpress.ts`. The CRM
-- never writes to WordPress: these RPCs only ever persist a result the browser already
-- computed. `k_verif_ia` and `k_controle2` are called by the browser immediately after
-- `k_fiche_redigee` and `k_termine` succeed, which is what makes the two checks "auto-fire"
-- from the user's point of view while keeping every network call client side.
--
-- Pricing logic itself (task LU-17) is not implemented: the six `Prix de vente` fields stay
-- hand typed, exactly as `k_proposer_prix` and `k_valider_prix` below require every size to
-- be filled by hand, with no suggested value anywhere in this file. PLAN.md decision C3.
--
-- One correction is one point sharper than the mockup, not a deviation: the mockup writes
-- three separate reversers (`kCorrigerNom`, `kCorrigerFiche`, `kCorrigerPhotos`) with
-- duplicated guard logic. `k_corriger_fiche(ligne_id, cible)` below is the single generic
-- replacement PLAN.md section 3 asks for, driven by the same guard table as
-- `src/domain/prix.ts`'s `transitionsFiche`: a sixth status is a data change, not a sixth
-- function. `k_corriger_prix_proposes` and `k_corriger_prix_valides` stay separate because
-- they move a different axis (`prix_etat`, not `statut`).

-- ---------------------------------------------------------------------------
-- 74. Nom validé. Forward.
-- ---------------------------------------------------------------------------

create function public.k_nom_valide(p_ligne_id uuid, p_ref_cbdoo text)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_ligne    public.ligne%rowtype;
  v_fiche    public.fiche_produit%rowtype;
  v_ref      text := upper(trim(coalesce(p_ref_cbdoo, '')));
  v_recycle  boolean;
  v_existe   boolean;
  v_avant    text;
  v_thread   text;
  v_titre    text;
begin
  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K';
  end if;
  if app.role() <> 'Admin' and app.role() not in ('Gauthier', 'Lukasz') then
    raise exception 'Réservé à : Gauthier ou Lukasz';
  end if;

  if v_ref = '' then
    raise exception 'Réf. CBDOO obligatoire';
  end if;

  select * into v_ligne from public.ligne where id = p_ligne_id for update;
  if not found then
    raise exception 'Ligne introuvable';
  end if;

  select * into v_fiche from public.fiche_produit where ligne_id = p_ligne_id for update;
  if not found or v_fiche.statut <> 'Caractéristiques remplies' then
    raise exception 'Nom déjà validé ou fiche introuvable';
  end if;

  select exists(
    select 1 from public.nom_propose np
     where np.id = v_ligne.nom_propose_id and np.origine ilike '%recycl%'
  ) into v_recycle;

  select
      exists(select 1 from public.ligne l2 where l2.id <> p_ligne_id and l2.ref_cbdoo = v_ref)
      or exists(select 1 from public.sachet s where s.ref_cbdoo = v_ref)
      or exists(select 1 from public.mouvement m where m.ref_cbdoo = v_ref)
    into v_existe;

  if v_existe and not v_recycle then
    raise exception 'Nouveau nom déjà utilisé comme Réf. CBDOO : refusé';
  end if;

  select coalesce(np.nom, v_ligne.ref_fournisseur) into v_thread
    from public.nom_propose np where np.id = v_ligne.nom_propose_id;
  v_thread := coalesce(v_thread, v_ligne.ref_fournisseur);

  v_avant := v_ligne.ref_cbdoo;

  update public.ligne
     set ref_cbdoo = v_ref, version = version + 1
   where id = p_ligne_id;

  update public.fiche_produit
     set statut = 'Nom validé', statut_depuis = current_date, version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values (app.role()::text::public.acteur, current_date, current_time,
          'Commande ' || v_ligne.cmd_id || ' · ligne ' || v_ligne.ref_fournisseur,
          'Réf. CBDOO écrite sur le Batch', coalesce(v_avant, ''), v_ref, '74', v_ligne.cmd_id, p_ligne_id);

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values ('Automatique', current_date, current_time,
          'Fiche produit ' || v_ref, 'Statut fiche produit',
          'Caractéristiques remplies', 'Nom validé', '74', v_ligne.cmd_id, p_ligne_id);

  update public.tache
     set ouverte = false, retiree_le = current_date, raison = 'Nom validé'
   where ouverte and ligne_id = p_ligne_id and type = 'nom';

  v_titre := 'Fiche à rédiger ' || v_ref;

  insert into public.notification (col, canal, mention, titre, lignes, cmd_id, ligne_id, pour, tache_titre, tache_type)
  values ('74', '#produits', array['@Gauthier'], 'Thread ' || v_thread,
          array['Nom validé : ' || v_ref || '. Gauthier, fiche à rédiger'],
          v_ligne.cmd_id, p_ligne_id, 'Gauthier', v_titre, 'fiche');

  insert into public.tache (pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
  values ('Gauthier', v_titre, 'fiche', v_ligne.cmd_id, p_ligne_id,
          jsonb_build_object('route', '/produits', 'params', jsonb_build_object('ligne', p_ligne_id)),
          current_date, current_time, true)
  on conflict do nothing;

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse, externe)
  values (auth.uid(), app.role(), 'k_nom_valide', 'fiche_produit', p_ligne_id::text, v_fiche.version,
          jsonb_build_object(
            'table', 'fiche_produit', 'id', p_ligne_id,
            'set', jsonb_build_object('statut', 'Caractéristiques remplies', 'statut_depuis', v_fiche.statut_depuis),
            'aussi', jsonb_build_array(jsonb_build_object(
              'table', 'ligne', 'where', jsonb_build_object('id', p_ligne_id),
              'set', jsonb_build_object('ref_cbdoo', v_avant))),
            'taches_rouvrir', jsonb_build_array(jsonb_build_object('type', 'nom', 'ligne_id', p_ligne_id))
          ),
          'un message Slack est parti');
end;
$$;

-- ---------------------------------------------------------------------------
-- Generic status correction. Replaces kCorrigerNom / kCorrigerFiche / kCorrigerPhotos.
-- PLAN.md section 3 and section 4.2's `fiche` correction rows.
-- ---------------------------------------------------------------------------

create function public.k_corriger_fiche(p_ligne_id uuid, p_cible public.statut_fiche)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_ligne  public.ligne%rowtype;
  v_fiche  public.fiche_produit%rowtype;
  v_avant  public.statut_fiche;
  v_col    text;
  v_type   text;
  v_raison text;
begin
  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K';
  end if;
  if app.role() <> 'Admin' and app.role() not in ('Gauthier', 'Karol', 'Lukasz') then
    raise exception 'Réservé à : Gauthier, Karol ou Lukasz';
  end if;

  select * into v_ligne from public.ligne where id = p_ligne_id for update;
  if not found then
    raise exception 'Ligne introuvable';
  end if;

  select * into v_fiche from public.fiche_produit where ligne_id = p_ligne_id for update;
  if not found then
    raise exception 'Fiche produit introuvable';
  end if;

  v_avant := v_fiche.statut;

  -- The guard table `transitionsFiche` (src/domain/prix.ts) mirrors this exactly.
  if v_avant = 'Nom validé' and p_cible = 'Caractéristiques remplies' then
    v_col := '74'; v_type := 'fiche'; v_raison := 'Nom corrigé';
  elsif v_avant = 'Fiche rédigée' and p_cible = 'Nom validé' then
    v_col := '84'; v_type := 'photos'; v_raison := 'Fiche rédigée corrigé';
  elsif v_avant = 'Photos OK' and p_cible = 'Fiche rédigée' then
    if v_fiche.prix_etat <> 'à proposer' then
      raise exception 'Correction impossible : les prix ont déjà été proposés';
    end if;
    v_col := '86'; v_type := 'prix'; v_raison := 'Photos OK corrigé';
  else
    raise exception 'Correction impossible depuis % vers %', v_avant, p_cible;
  end if;

  if v_avant = 'Nom validé' then
    -- kCorrigerNom also frees the Réf. CBDOO the batch had claimed.
    update public.ligne set ref_cbdoo = 'Nom à proposer', version = version + 1 where id = p_ligne_id;
  end if;

  update public.fiche_produit
     set statut = p_cible,
         statut_depuis = current_date,
         prix = case when v_avant = 'Photos OK' then null else prix end,
         prix_etat = case when v_avant = 'Photos OK' then 'à proposer' else prix_etat end,
         version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values (app.role()::text::public.acteur, current_date, current_time,
          'Fiche produit ' || coalesce(nullif(v_ligne.ref_cbdoo, ''), v_ligne.batch, v_ligne.ref_fournisseur),
          'Statut fiche produit corrigé', v_avant::text, p_cible::text, v_col, v_ligne.cmd_id, p_ligne_id);

  update public.tache
     set ouverte = false, retiree_le = current_date, raison = v_raison
   where ouverte and ligne_id = p_ligne_id and type = v_type;

  -- Corrections never queue a notification: PLAN.md section 4.2, "externe for corrections".
  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse)
  values (auth.uid(), app.role(), 'k_corriger_fiche', 'fiche_produit', p_ligne_id::text, v_fiche.version,
          jsonb_build_object(
            'table', 'fiche_produit', 'id', p_ligne_id,
            'set', jsonb_build_object('statut', v_avant, 'prix', v_fiche.prix, 'prix_etat', v_fiche.prix_etat)
          ));
end;
$$;

-- ---------------------------------------------------------------------------
-- 84. Fiche rédigée. The WooCommerce id is resolved client side
-- (src/adapters/wordpress.ts); this RPC only persists it and re-checks it is present.
-- ---------------------------------------------------------------------------

create function public.k_fiche_redigee(p_ligne_id uuid, p_lien_wp text, p_id_woo text)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_ligne  public.ligne%rowtype;
  v_fiche  public.fiche_produit%rowtype;
  v_thread text;
  v_titre  text;
begin
  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K';
  end if;
  if app.role() <> 'Admin' and app.role() not in ('Gauthier', 'Lukasz') then
    raise exception 'Réservé à : Gauthier ou Lukasz';
  end if;

  if p_lien_wp is null or trim(p_lien_wp) = '' or p_id_woo is null or trim(p_id_woo) = '' then
    raise exception 'Aucun produit WooCommerce trouvé pour ce lien';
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
     set lien_wp = trim(p_lien_wp), id_woo = trim(p_id_woo),
         statut = 'Fiche rédigée', statut_depuis = current_date,
         version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values (app.role()::text::public.acteur, current_date, current_time,
          'Fiche produit ' || coalesce(v_ligne.ref_cbdoo, v_thread),
          'Lien fiche WordPress et ID produit WooCommerce', '',
          trim(p_lien_wp) || ' · ' || trim(p_id_woo), '84', v_ligne.cmd_id, p_ligne_id);

  update public.tache
     set ouverte = false, retiree_le = current_date, raison = 'Fiche rédigée'
   where ouverte and ligne_id = p_ligne_id and type in ('fiche', 'relance_fiche');

  v_titre := 'Photos à mettre ' || coalesce(v_ligne.ref_cbdoo, v_thread);

  insert into public.notification (col, canal, mention, titre, lignes, cmd_id, ligne_id, pour, tache_titre, tache_type)
  values ('84', '#produits', array['@Karol'], 'Thread ' || v_thread,
          array['Fiche rédigée. Karol, photos à mettre'],
          v_ligne.cmd_id, p_ligne_id, 'Karol', v_titre, 'photos');

  insert into public.tache (pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
  values ('Karol', v_titre, 'photos', v_ligne.cmd_id, p_ligne_id,
          jsonb_build_object('route', '/produits', 'params', jsonb_build_object('ligne', p_ligne_id)),
          current_date, current_time, true)
  on conflict do nothing;

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse, externe)
  values (auth.uid(), app.role(), 'k_fiche_redigee', 'fiche_produit', p_ligne_id::text, v_fiche.version,
          jsonb_build_object(
            'table', 'fiche_produit', 'id', p_ligne_id,
            'set', jsonb_build_object('statut', 'Nom validé', 'statut_depuis', v_fiche.statut_depuis,
                                       'lien_wp', v_fiche.lien_wp, 'id_woo', v_fiche.id_woo)
          ),
          'un message Slack est parti');
end;
$$;

-- ---------------------------------------------------------------------------
-- 84. "Modifier le lien". Not a `statut_fiche` transition: an inline edit of the same two
-- fields, offered until the page goes live, journaled but never queuing a notification.
-- Named in the deliverables' prose ("A Modifier le lien button... logged in the Journal")
-- though not in the RPC name list; grouped under step 84 like `k_fiche_redigee`.
-- ---------------------------------------------------------------------------

create function public.k_lien_modifier(p_ligne_id uuid, p_lien_wp text, p_id_woo text)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_ligne public.ligne%rowtype;
  v_fiche public.fiche_produit%rowtype;
  v_avant text;
begin
  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K';
  end if;
  if app.role() <> 'Admin' and app.role() not in ('Gauthier', 'Lukasz') then
    raise exception 'Réservé à : Gauthier ou Lukasz';
  end if;

  if p_lien_wp is null or trim(p_lien_wp) = '' or p_id_woo is null or trim(p_id_woo) = '' then
    raise exception 'Aucun produit WooCommerce trouvé pour ce lien';
  end if;

  select * into v_ligne from public.ligne where id = p_ligne_id for update;
  if not found then
    raise exception 'Ligne introuvable';
  end if;

  select * into v_fiche from public.fiche_produit where ligne_id = p_ligne_id for update;
  if not found or v_fiche.lien_wp is null or v_fiche.statut in ('En ligne', 'Terminé') then
    raise exception 'Lien non modifiable';
  end if;

  v_avant := coalesce(v_fiche.lien_wp, '') || ' · ' || coalesce(v_fiche.id_woo, '');

  update public.fiche_produit
     set lien_wp = trim(p_lien_wp), id_woo = trim(p_id_woo), version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values (app.role()::text::public.acteur, current_date, current_time,
          'Fiche produit ' || coalesce(v_ligne.ref_cbdoo, v_ligne.ref_fournisseur),
          'Lien fiche WordPress corrigé', v_avant, trim(p_lien_wp) || ' · ' || trim(p_id_woo),
          '84', v_ligne.cmd_id, p_ligne_id);

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse)
  values (auth.uid(), app.role(), 'k_lien_modifier', 'fiche_produit', p_ligne_id::text, v_fiche.version,
          jsonb_build_object(
            'table', 'fiche_produit', 'id', p_ligne_id,
            'set', jsonb_build_object('lien_wp', v_fiche.lien_wp, 'id_woo', v_fiche.id_woo)
          ));
end;
$$;

-- ---------------------------------------------------------------------------
-- 85. AI description check. Called by the browser right after k_fiche_redigee, and again
-- from "Relancer la vérification"; the AI call itself (src/adapters/ai.ts) already ran
-- client side by the time this is called, so this only persists the report.
-- ---------------------------------------------------------------------------

create function public.k_verif_ia(p_ligne_id uuid, p_points text[], p_date date)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_ligne  public.ligne%rowtype;
  v_fiche  public.fiche_produit%rowtype;
  v_thread text;
  v_liste  text;
  v_titre  text;
begin
  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K';
  end if;

  select * into v_ligne from public.ligne where id = p_ligne_id for update;
  if not found then
    raise exception 'Ligne introuvable';
  end if;

  select * into v_fiche from public.fiche_produit where ligne_id = p_ligne_id for update;
  if not found or v_fiche.lien_wp is null then
    raise exception 'Fiche produit introuvable ou pas encore rédigée';
  end if;

  select coalesce(np.nom, v_ligne.ref_fournisseur) into v_thread
    from public.nom_propose np where np.id = v_ligne.nom_propose_id;
  v_thread := coalesce(v_thread, v_ligne.ref_fournisseur);

  v_liste := array_to_string(p_points, ', ');

  update public.fiche_produit
     set verif_ia = jsonb_build_object('points', to_jsonb(coalesce(p_points, array[]::text[])), 'date', p_date),
         version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values ('Automatique', current_date, current_time,
          'Fiche produit ' || coalesce(v_ligne.ref_cbdoo, v_thread),
          'Vérification IA de la description', '',
          case when v_liste = '' then 'OK' else v_liste end, '85', v_ligne.cmd_id, p_ligne_id);

  if coalesce(array_length(p_points, 1), 0) = 0 then
    update public.tache
       set ouverte = false, retiree_le = current_date, raison = 'Vérification relancée OK'
     where ouverte and ligne_id = p_ligne_id and type = 'verif';
  else
    v_titre := 'Description à corriger ' || coalesce(v_ligne.ref_cbdoo, v_thread);

    insert into public.notification (col, canal, mention, titre, lignes, cmd_id, ligne_id, pour, tache_titre, tache_type)
    values ('85', '#produits', array['@Gauthier'], 'Thread ' || v_thread,
            array['Vérification IA : ' || v_liste || '. Gauthier, à corriger'],
            v_ligne.cmd_id, p_ligne_id, 'Gauthier', v_titre, 'verif');

    insert into public.tache (pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
    values ('Gauthier', v_titre, 'verif', v_ligne.cmd_id, p_ligne_id,
            jsonb_build_object('route', '/produits', 'params', jsonb_build_object('ligne', p_ligne_id)),
            current_date, current_time, true)
    on conflict do nothing;
  end if;

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse, externe)
  values (auth.uid(), app.role(), 'k_verif_ia', 'fiche_produit', p_ligne_id::text, v_fiche.version,
          jsonb_build_object(
            'table', 'fiche_produit', 'id', p_ligne_id,
            'set', jsonb_build_object('verif_ia', v_fiche.verif_ia)
          ),
          case when coalesce(array_length(p_points, 1), 0) = 0 then null else 'un message Slack est parti' end);
end;
$$;

-- ---------------------------------------------------------------------------
-- 86. Photos OK.
-- ---------------------------------------------------------------------------

create function public.k_photos_ok(p_ligne_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_ligne  public.ligne%rowtype;
  v_fiche  public.fiche_produit%rowtype;
  v_thread text;
  v_titre  text;
begin
  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K';
  end if;
  if app.role() <> 'Admin' and app.role() not in ('Karol', 'Lukasz') then
    raise exception 'Réservé à : Karol ou Lukasz';
  end if;

  select * into v_ligne from public.ligne where id = p_ligne_id for update;
  if not found then
    raise exception 'Ligne introuvable';
  end if;

  select * into v_fiche from public.fiche_produit where ligne_id = p_ligne_id for update;
  if not found or v_fiche.statut <> 'Fiche rédigée' then
    raise exception 'Photos déjà validées ou fiche introuvable';
  end if;

  select coalesce(np.nom, v_ligne.ref_fournisseur) into v_thread
    from public.nom_propose np where np.id = v_ligne.nom_propose_id;
  v_thread := coalesce(v_thread, v_ligne.ref_fournisseur);

  -- prixDefaut(l): six empty slots, hand typed. LU-17 stays deferred (PLAN.md decision C3).
  update public.fiche_produit
     set statut = 'Photos OK', statut_depuis = current_date,
         prix = '{}'::jsonb, prix_etat = 'à proposer',
         version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values (app.role()::text::public.acteur, current_date, current_time,
          'Fiche produit ' || coalesce(v_ligne.ref_cbdoo, v_thread),
          'Statut fiche produit', 'Fiche rédigée', 'Photos OK', '86', v_ligne.cmd_id, p_ligne_id);

  update public.tache
     set ouverte = false, retiree_le = current_date, raison = 'Photos OK'
   where ouverte and ligne_id = p_ligne_id and type in ('photos', 'relance_fiche');

  v_titre := 'Prix et mise en ligne ' || coalesce(v_ligne.ref_cbdoo, v_thread);

  insert into public.notification (col, canal, mention, titre, lignes, cmd_id, ligne_id, pour, tache_titre, tache_type)
  values ('86', '#produits', array['@Karol'], 'Thread ' || v_thread,
          array['Photos OK. Karol, prix et mise en ligne'],
          v_ligne.cmd_id, p_ligne_id, 'Karol', v_titre, 'prix');

  insert into public.tache (pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
  values ('Karol', v_titre, 'prix', v_ligne.cmd_id, p_ligne_id,
          jsonb_build_object('route', '/produits', 'params', jsonb_build_object('ligne', p_ligne_id)),
          current_date, current_time, true)
  on conflict do nothing;

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse, externe)
  values (auth.uid(), app.role(), 'k_photos_ok', 'fiche_produit', p_ligne_id::text, v_fiche.version,
          jsonb_build_object(
            'table', 'fiche_produit', 'id', p_ligne_id,
            'set', jsonb_build_object('statut', 'Fiche rédigée', 'statut_depuis', v_fiche.statut_depuis,
                                       'prix', v_fiche.prix, 'prix_etat', v_fiche.prix_etat)
          ),
          'un message Slack est parti');
end;
$$;

-- ---------------------------------------------------------------------------
-- 87. Karol proposes prices.
-- ---------------------------------------------------------------------------

create function public.k_proposer_prix(p_ligne_id uuid, p_prix jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_ligne   public.ligne%rowtype;
  v_fiche   public.fiche_produit%rowtype;
  v_thread  text;
  v_titre   text;
  v_tailles integer[] := array[1, 4, 10, 20, 50, 100];
  v_t       integer;
  v_val     numeric;
  v_liste   text := '';
  v_prix_ok boolean := true;
begin
  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K';
  end if;
  if app.role() <> 'Admin' and app.role() <> 'Karol' then
    raise exception 'Réservé à : Karol';
  end if;

  select * into v_ligne from public.ligne where id = p_ligne_id for update;
  if not found then
    raise exception 'Ligne introuvable';
  end if;

  select * into v_fiche from public.fiche_produit where ligne_id = p_ligne_id for update;
  if not found or v_fiche.prix_etat <> 'à proposer' then
    raise exception 'Prix déjà proposés ou fiche introuvable';
  end if;

  foreach v_t in array v_tailles loop
    v_val := nullif(p_prix ->> v_t::text, '')::numeric;
    if v_val is null or v_val <= 0 then
      v_prix_ok := false;
    end if;
    v_liste := v_liste || case when v_liste = '' then '' else ', ' end
             || v_t || ' g ' || trim(to_char(coalesce(v_val, 0), 'FM999999990.00')) || ' €';
  end loop;

  if not v_prix_ok then
    raise exception 'Un prix par variation';
  end if;

  select coalesce(np.nom, v_ligne.ref_fournisseur) into v_thread
    from public.nom_propose np where np.id = v_ligne.nom_propose_id;
  v_thread := coalesce(v_thread, v_ligne.ref_fournisseur);

  update public.fiche_produit
     set prix = p_prix, prix_etat = 'proposé', prix_propose_par = app.role(),
         version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values (app.role()::text::public.acteur, current_date, current_time,
          'Fiche produit ' || coalesce(v_ligne.ref_cbdoo, v_thread),
          'Prix de vente proposés', '', v_liste, '87', v_ligne.cmd_id, p_ligne_id);

  v_titre := 'Prix à valider ' || coalesce(v_ligne.ref_cbdoo, v_thread);

  insert into public.notification (col, canal, mention, titre, lignes, cmd_id, ligne_id, pour, tache_titre, tache_type)
  values ('87', '#achats', array['@Lukasz'], 'Prix à valider',
          array['Réf. CBDOO : ' || coalesce(v_ligne.ref_cbdoo, ''),
                'Batch : ' || coalesce(v_ligne.batch, '') || ', Catégorie de prix : ' || coalesce(v_ligne.categorie, ''),
                'Prix de vente proposés : ' || v_liste],
          v_ligne.cmd_id, p_ligne_id, 'Lukasz', v_titre, 'prix_valider');

  insert into public.tache (pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
  values ('Lukasz', v_titre, 'prix_valider', v_ligne.cmd_id, p_ligne_id,
          jsonb_build_object('route', '/produits', 'params', jsonb_build_object('ligne', p_ligne_id)),
          current_date, current_time, true)
  on conflict do nothing;

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse, externe)
  values (auth.uid(), app.role(), 'k_proposer_prix', 'fiche_produit', p_ligne_id::text, v_fiche.version,
          jsonb_build_object(
            'table', 'fiche_produit', 'id', p_ligne_id,
            'set', jsonb_build_object('prix', v_fiche.prix, 'prix_etat', v_fiche.prix_etat,
                                       'prix_propose_par', v_fiche.prix_propose_par),
            'taches_fermer', jsonb_build_array(jsonb_build_object('type', 'prix_valider', 'ligne_id', p_ligne_id))
          ),
          'un message Slack est parti');
end;
$$;

-- ---------------------------------------------------------------------------
-- Correction of 87: back to "à proposer".
-- ---------------------------------------------------------------------------

create function public.k_corriger_prix_proposes(p_ligne_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_ligne public.ligne%rowtype;
  v_fiche public.fiche_produit%rowtype;
begin
  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K';
  end if;
  if app.role() <> 'Admin' and app.role() not in ('Karol', 'Lukasz') then
    raise exception 'Réservé à : Karol ou Lukasz';
  end if;

  select * into v_ligne from public.ligne where id = p_ligne_id for update;
  if not found then
    raise exception 'Ligne introuvable';
  end if;

  select * into v_fiche from public.fiche_produit where ligne_id = p_ligne_id for update;
  if not found or v_fiche.prix_etat <> 'proposé' then
    raise exception 'Correction impossible : les prix ne sont plus en attente';
  end if;

  update public.fiche_produit
     set prix_etat = 'à proposer', version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values (app.role()::text::public.acteur, current_date, current_time,
          'Fiche produit ' || coalesce(v_ligne.ref_cbdoo, v_ligne.ref_fournisseur),
          'Prix proposés corrigé', 'en attente', 'à saisir de nouveau', '87', v_ligne.cmd_id, p_ligne_id);

  update public.tache
     set ouverte = false, retiree_le = current_date, raison = 'Prix corrigés'
   where ouverte and ligne_id = p_ligne_id and type = 'prix_valider';

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse)
  values (auth.uid(), app.role(), 'k_corriger_prix_proposes', 'fiche_produit', p_ligne_id::text, v_fiche.version,
          jsonb_build_object(
            'table', 'fiche_produit', 'id', p_ligne_id,
            'set', jsonb_build_object('prix_etat', 'proposé'),
            'taches_rouvrir', jsonb_build_array(jsonb_build_object('type', 'prix_valider', 'ligne_id', p_ligne_id))
          ));
end;
$$;

-- ---------------------------------------------------------------------------
-- 88. Lukasz approves prices.
-- ---------------------------------------------------------------------------

create function public.k_valider_prix(p_ligne_id uuid, p_prix jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_ligne   public.ligne%rowtype;
  v_fiche   public.fiche_produit%rowtype;
  v_thread  text;
  v_titre   text;
  v_tailles integer[] := array[1, 4, 10, 20, 50, 100];
  v_t       integer;
  v_val     numeric;
  v_avant   numeric;
  v_liste   text := '';
begin
  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K';
  end if;
  if app.role() <> 'Admin' and app.role() <> 'Lukasz' then
    raise exception 'Réservé à : Lukasz';
  end if;

  select * into v_ligne from public.ligne where id = p_ligne_id for update;
  if not found then
    raise exception 'Ligne introuvable';
  end if;

  select * into v_fiche from public.fiche_produit where ligne_id = p_ligne_id for update;
  if not found or v_fiche.prix_etat <> 'proposé' then
    raise exception 'Prix déjà validés ou fiche introuvable';
  end if;

  foreach v_t in array v_tailles loop
    v_avant := nullif(v_fiche.prix ->> v_t::text, '')::numeric;
    v_val := coalesce(nullif(p_prix ->> v_t::text, '')::numeric, v_avant);
    if v_val is distinct from v_avant then
      insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
      values ('Lukasz', current_date, current_time,
              'Fiche produit ' || coalesce(v_ligne.ref_cbdoo, v_ligne.ref_fournisseur),
              'Prix de vente ' || v_t || ' g modifié par Lukasz',
              trim(to_char(coalesce(v_avant, 0), 'FM999999990.00')) || ' €',
              trim(to_char(coalesce(v_val, 0), 'FM999999990.00')) || ' €', '88', v_ligne.cmd_id, p_ligne_id);
    end if;
    v_liste := v_liste || case when v_liste = '' then '' else ', ' end
             || v_t || ' g ' || trim(to_char(coalesce(v_val, 0), 'FM999999990.00')) || ' €';
  end loop;

  select coalesce(np.nom, v_ligne.ref_fournisseur) into v_thread
    from public.nom_propose np where np.id = v_ligne.nom_propose_id;
  v_thread := coalesce(v_thread, v_ligne.ref_fournisseur);

  update public.fiche_produit
     set prix = p_prix, prix_etat = 'validé', prix_valide_par = app.role(), prix_date = current_date,
         version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values ('Lukasz', current_date, current_time,
          'Fiche produit ' || coalesce(v_ligne.ref_cbdoo, v_thread),
          'Prix de vente validés', '', v_liste, '88', v_ligne.cmd_id, p_ligne_id);

  update public.tache
     set ouverte = false, retiree_le = current_date, raison = 'Prix validés'
   where ouverte and ligne_id = p_ligne_id and type = 'prix_valider';

  v_titre := 'Prix validés, mise en ligne ' || coalesce(v_ligne.ref_cbdoo, v_thread);

  insert into public.notification (col, canal, mention, titre, lignes, cmd_id, ligne_id, pour, tache_titre, tache_type)
  values ('88', '#achats', array['@Karol'], 'Prix validés',
          array['Réf. CBDOO : ' || coalesce(v_ligne.ref_cbdoo, ''),
                'Prix de vente validés : ' || v_liste,
                'Karol, mets-les sur WordPress et mets le produit en ligne'],
          v_ligne.cmd_id, p_ligne_id, 'Karol', v_titre, 'prix_valides');

  insert into public.tache (pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
  values ('Karol', v_titre, 'prix_valides', v_ligne.cmd_id, p_ligne_id,
          jsonb_build_object('route', '/produits', 'params', jsonb_build_object('ligne', p_ligne_id)),
          current_date, current_time, true)
  on conflict do nothing;

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse, externe)
  values (auth.uid(), app.role(), 'k_valider_prix', 'fiche_produit', p_ligne_id::text, v_fiche.version,
          jsonb_build_object(
            'table', 'fiche_produit', 'id', p_ligne_id,
            'set', jsonb_build_object('prix', v_fiche.prix, 'prix_etat', v_fiche.prix_etat,
                                       'prix_valide_par', v_fiche.prix_valide_par, 'prix_date', v_fiche.prix_date),
            'taches_fermer', jsonb_build_array(jsonb_build_object('type', 'prix_valides', 'ligne_id', p_ligne_id))
          ),
          'un message Slack est parti');
end;
$$;

-- ---------------------------------------------------------------------------
-- Correction of 88: back to "proposé". Reopens Lukasz's own "Prix à valider" task.
-- ---------------------------------------------------------------------------

create function public.k_corriger_prix_valides(p_ligne_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_ligne public.ligne%rowtype;
  v_fiche public.fiche_produit%rowtype;
begin
  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K';
  end if;
  if app.role() <> 'Admin' and app.role() <> 'Lukasz' then
    raise exception 'Réservé à : Lukasz';
  end if;

  select * into v_ligne from public.ligne where id = p_ligne_id for update;
  if not found then
    raise exception 'Ligne introuvable';
  end if;

  select * into v_fiche from public.fiche_produit where ligne_id = p_ligne_id for update;
  if not found or v_fiche.prix_etat <> 'validé' or v_fiche.statut in ('En ligne', 'Terminé') then
    raise exception 'Correction impossible : validation déjà dépassée';
  end if;

  update public.fiche_produit
     set prix_etat = 'proposé', prix_valide_par = null, prix_date = null, version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values (app.role()::text::public.acteur, current_date, current_time,
          'Fiche produit ' || coalesce(v_ligne.ref_cbdoo, v_ligne.ref_fournisseur),
          'Validation des prix corrigée', 'validés', 'en attente', '88', v_ligne.cmd_id, p_ligne_id);

  update public.tache
     set ouverte = false, retiree_le = current_date, raison = 'Validation des prix corrigée'
   where ouverte and ligne_id = p_ligne_id and type = 'prix_valides';

  insert into public.tache (pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
  values ('Lukasz', 'Prix à valider ' || coalesce(v_ligne.ref_cbdoo, v_ligne.ref_fournisseur), 'prix_valider',
          v_ligne.cmd_id, p_ligne_id,
          jsonb_build_object('route', '/produits', 'params', jsonb_build_object('ligne', p_ligne_id)),
          current_date, current_time, true)
  on conflict do nothing;

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse)
  values (auth.uid(), app.role(), 'k_corriger_prix_valides', 'fiche_produit', p_ligne_id::text, v_fiche.version,
          jsonb_build_object(
            'table', 'fiche_produit', 'id', p_ligne_id,
            'set', jsonb_build_object('prix_etat', 'validé', 'prix_valide_par', v_fiche.prix_valide_par,
                                       'prix_date', v_fiche.prix_date)
          ));
end;
$$;

-- ---------------------------------------------------------------------------
-- 89. Go live. Unblocks order closing (step 80), which the Reception agent's own closing
-- RPC reads straight off `fiche_produit.statut`: this function only has to set it.
-- ---------------------------------------------------------------------------

create function public.k_en_ligne(p_ligne_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_ligne  public.ligne%rowtype;
  v_fiche  public.fiche_produit%rowtype;
  v_thread text;
  v_titre  text;
begin
  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K';
  end if;
  if app.role() <> 'Admin' and app.role() not in ('Karol', 'Lukasz') then
    raise exception 'Réservé à : Karol ou Lukasz';
  end if;

  select * into v_ligne from public.ligne where id = p_ligne_id for update;
  if not found then
    raise exception 'Ligne introuvable';
  end if;

  select * into v_fiche from public.fiche_produit where ligne_id = p_ligne_id for update;
  if not found or v_fiche.statut <> 'Photos OK' or v_fiche.prix_etat <> 'validé' then
    raise exception 'Actif seulement si les prix sont validés';
  end if;

  select coalesce(np.nom, v_ligne.ref_fournisseur) into v_thread
    from public.nom_propose np where np.id = v_ligne.nom_propose_id;
  v_thread := coalesce(v_thread, v_ligne.ref_fournisseur);

  update public.fiche_produit
     set statut = 'En ligne', statut_depuis = current_date, version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values (app.role()::text::public.acteur, current_date, current_time,
          'Fiche produit ' || coalesce(v_ligne.ref_cbdoo, v_thread),
          'Statut fiche produit', 'Photos OK', 'En ligne', '89', v_ligne.cmd_id, p_ligne_id);

  update public.tache
     set ouverte = false, retiree_le = current_date, raison = 'En ligne'
   where ouverte and ligne_id = p_ligne_id and type in ('prix', 'prix_valides', 'relance_fiche');

  v_titre := 'Carrousel ' || coalesce(v_ligne.ref_cbdoo, v_thread);

  insert into public.notification (col, canal, mention, titre, lignes, cmd_id, ligne_id, pour, tache_titre, tache_type)
  values ('89', '#produits', array['@Karol'], 'Thread ' || v_thread,
          array['En ligne : ' || v_fiche.lien_wp || '. Karol, carrousel'],
          v_ligne.cmd_id, p_ligne_id, 'Karol', v_titre, 'carrousel');

  insert into public.tache (pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
  values ('Karol', v_titre, 'carrousel', v_ligne.cmd_id, p_ligne_id,
          jsonb_build_object('route', '/produits', 'params', jsonb_build_object('ligne', p_ligne_id)),
          current_date, current_time, true)
  on conflict do nothing;

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse, externe)
  values (auth.uid(), app.role(), 'k_en_ligne', 'fiche_produit', p_ligne_id::text, v_fiche.version,
          jsonb_build_object(
            'table', 'fiche_produit', 'id', p_ligne_id,
            'set', jsonb_build_object('statut', 'Photos OK', 'statut_depuis', v_fiche.statut_depuis)
          ),
          'un message Slack est parti');
end;
$$;

-- ---------------------------------------------------------------------------
-- 91. Terminé. Card stays listed 30 days then archives (a read-time filter, not a write
-- here). Triggers the second AI check (92), fired by the browser right after this succeeds.
-- ---------------------------------------------------------------------------

create function public.k_termine(p_ligne_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_ligne  public.ligne%rowtype;
  v_fiche  public.fiche_produit%rowtype;
  v_thread text;
begin
  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K';
  end if;
  if app.role() <> 'Admin' and app.role() not in ('Karol', 'Lukasz') then
    raise exception 'Réservé à : Karol ou Lukasz';
  end if;

  select * into v_ligne from public.ligne where id = p_ligne_id for update;
  if not found then
    raise exception 'Ligne introuvable';
  end if;

  select * into v_fiche from public.fiche_produit where ligne_id = p_ligne_id for update;
  if not found or v_fiche.statut <> 'En ligne' then
    raise exception 'Fiche déjà terminée ou pas encore en ligne';
  end if;

  select coalesce(np.nom, v_ligne.ref_fournisseur) into v_thread
    from public.nom_propose np where np.id = v_ligne.nom_propose_id;
  v_thread := coalesce(v_thread, v_ligne.ref_fournisseur);

  update public.fiche_produit
     set statut = 'Terminé', statut_depuis = current_date, version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values (app.role()::text::public.acteur, current_date, current_time,
          'Fiche produit ' || coalesce(v_ligne.ref_cbdoo, v_thread),
          'Statut fiche produit', 'En ligne', 'Terminé', '91', v_ligne.cmd_id, p_ligne_id);

  update public.tache
     set ouverte = false, retiree_le = current_date, raison = 'Terminé'
   where ouverte and ligne_id = p_ligne_id and type in ('carrousel', 'relance_fiche');

  -- "Fiche close": informational, no `pour`, so it never creates a task (PLAN.md section 5).
  insert into public.notification (col, canal, mention, titre, lignes, cmd_id, ligne_id, pour)
  values ('91', '#produits', array[]::text[], 'Thread ' || v_thread, array['Fiche close'],
          v_ligne.cmd_id, p_ligne_id, null);

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse, externe)
  values (auth.uid(), app.role(), 'k_termine', 'fiche_produit', p_ligne_id::text, v_fiche.version,
          jsonb_build_object(
            'table', 'fiche_produit', 'id', p_ligne_id,
            'set', jsonb_build_object('statut', 'En ligne', 'statut_depuis', v_fiche.statut_depuis)
          ),
          'un message Slack est parti');
end;
$$;

-- ---------------------------------------------------------------------------
-- 92. Second AI check, seven points. Status stays "Terminé" regardless of the result: the
-- reminder job of step 93 does not chase it either (a known, named gap, not a bug: the
-- step-93 owner list has no entry for "Terminé", see PLAN.md and the phase doc's section 6).
-- ---------------------------------------------------------------------------

create function public.k_controle2(p_ligne_id uuid, p_points text[], p_date date)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_ligne  public.ligne%rowtype;
  v_fiche  public.fiche_produit%rowtype;
  v_thread text;
  v_liste  text;
  v_titre  text;
begin
  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K';
  end if;

  select * into v_ligne from public.ligne where id = p_ligne_id for update;
  if not found then
    raise exception 'Ligne introuvable';
  end if;

  select * into v_fiche from public.fiche_produit where ligne_id = p_ligne_id for update;
  if not found or v_fiche.statut <> 'Terminé' then
    raise exception 'Fiche pas encore terminée';
  end if;

  select coalesce(np.nom, v_ligne.ref_fournisseur) into v_thread
    from public.nom_propose np where np.id = v_ligne.nom_propose_id;
  v_thread := coalesce(v_thread, v_ligne.ref_fournisseur);

  v_liste := array_to_string(p_points, ', ');

  update public.fiche_produit
     set controle2 = jsonb_build_object('points', to_jsonb(coalesce(p_points, array[]::text[])), 'date', p_date),
         version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values ('Automatique', current_date, current_time,
          'Fiche produit ' || coalesce(v_ligne.ref_cbdoo, v_thread),
          'Second contrôle IA de la fiche', '',
          case when v_liste = '' then 'OK' else v_liste end, '92', v_ligne.cmd_id, p_ligne_id);

  if coalesce(array_length(p_points, 1), 0) = 0 then
    update public.tache
       set ouverte = false, retiree_le = current_date, raison = 'Contrôle relancé OK'
     where ouverte and ligne_id = p_ligne_id and type = 'controle2';
  else
    v_titre := 'Fiche à corriger ' || coalesce(v_ligne.ref_cbdoo, v_thread);

    insert into public.notification (col, canal, mention, titre, lignes, cmd_id, ligne_id, pour, tache_titre, tache_type)
    values ('92', '#produits', array['@Karol'], 'Thread ' || v_thread,
            array['Second contrôle : ' || v_liste || '. Karol, à corriger'],
            v_ligne.cmd_id, p_ligne_id, 'Karol', v_titre, 'controle2');

    insert into public.tache (pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
    values ('Karol', v_titre, 'controle2', v_ligne.cmd_id, p_ligne_id,
            jsonb_build_object('route', '/produits', 'params', jsonb_build_object('ligne', p_ligne_id)),
            current_date, current_time, true)
    on conflict do nothing;
  end if;

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse, externe)
  values (auth.uid(), app.role(), 'k_controle2', 'fiche_produit', p_ligne_id::text, v_fiche.version,
          jsonb_build_object(
            'table', 'fiche_produit', 'id', p_ligne_id,
            'set', jsonb_build_object('controle2', v_fiche.controle2)
          ),
          case when coalesce(array_length(p_points, 1), 0) = 0 then null else 'un message Slack est parti' end);
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants. RLS on the underlying tables is what actually decides who can read the result;
-- these only make the functions reachable, matching migration 0002's app.* pattern.
-- ---------------------------------------------------------------------------

grant execute on function public.k_nom_valide(uuid, text)              to authenticated;
grant execute on function public.k_corriger_fiche(uuid, public.statut_fiche) to authenticated;
grant execute on function public.k_fiche_redigee(uuid, text, text)     to authenticated;
grant execute on function public.k_lien_modifier(uuid, text, text)     to authenticated;
grant execute on function public.k_verif_ia(uuid, text[], date)        to authenticated;
grant execute on function public.k_photos_ok(uuid)                     to authenticated;
grant execute on function public.k_proposer_prix(uuid, jsonb)          to authenticated;
grant execute on function public.k_corriger_prix_proposes(uuid)        to authenticated;
grant execute on function public.k_valider_prix(uuid, jsonb)           to authenticated;
grant execute on function public.k_corriger_prix_valides(uuid)         to authenticated;
grant execute on function public.k_en_ligne(uuid)                      to authenticated;
grant execute on function public.k_termine(uuid)                       to authenticated;
grant execute on function public.k_controle2(uuid, text[], date)       to authenticated;
