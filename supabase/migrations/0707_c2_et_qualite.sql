-- 0707_c2_et_qualite.sql
-- Wave 8, item 6 of HANDOFF.md: the C2 and quality pass. docs/review-wave6.md NEW-5, NEW-6,
-- NEW-9 and NEW-10, the eleven role literals of 0401_rpc_produits.sql, and the carried
-- "drop p_aujourdhui from the 0200 RPC signatures".
--
-- Four sections, each idempotent, so the file re-applies cleanly against a live stack
-- (HANDOFF rule 1: no db reset):
--
--   1. Screen K RPCs (0401, two of them re-authored by 0701): every role literal in a
--      guard becomes a matrix read, and every `current_date` becomes app.aujourd_hui().
--   2. The 0200 RPCs keep `p_aujourdhui` in their signature, now `default null`, and
--      overwrite it with app.aujourd_hui() before anything reads it.
--   3. public.peut_voir_ecran(), so the Edge Function asks the matrix instead of testing
--      a role name (NEW-9).
--   4. The EXECUTE sweep: nothing in `public` stays executable by PUBLIC or anon (NEW-10).
--
-- Sections 1 and 2 are the live definitions (pg_get_functiondef at the time of writing),
-- changed only where a `0707:` comment or the table below says so. Copying the live text
-- rather than the 0401/0200 source is deliberate: 0701 and 0702 already re-authored some of
-- these bodies, and replaying an older body would silently undo them.
--
-- The one role literal left in a server side permission check is decision C1 (PLAN.md
-- section 9): `o_choisir` and `o_proposer` in 0300_rpc_reception.sql assert
-- `app.role() not in ('LUMECAV', 'Admin')`, because only LUMECAV commits a product name.
-- That exception is documented where it lives and is not touched here.
--
-- Forward only: no existing migration is edited. Never an em dash.


-- ---------------------------------------------------------------------------
-- 1. Screen K. Decision C2: no role literal in a permission check.
--
-- Every K RPC already asserts `app.peut_modifier('K')`, which against the seeded matrix is
-- Lukasz, Karol, Gauthier and Admin. Eleven of them then narrowed that to the step's own
-- actors with a role list. Each narrowing is now a second screen of the matrix, chosen so
-- that it resolves, against the seeded matrix, to exactly the set the literal named:
--
--   step                          was                       now (and K modifier)       resolves to
--   74  k_nom_valide              Gauthier, Lukasz          peut_modifier('O')         Lukasz, Gauthier, Admin
--   84  k_fiche_redigee           Gauthier, Lukasz          peut_modifier('O')         Lukasz, Gauthier, Admin
--   84  k_lien_modifier           Gauthier, Lukasz          peut_modifier('O')         Lukasz, Gauthier, Admin
--   --  k_corriger_fiche          Gauthier, Karol, Lukasz   (K alone, already exact)   Lukasz, Karol, Gauthier, Admin
--   86  k_photos_ok               Karol, Lukasz             peut_modifier('A')         Lukasz, Karol, Admin
--   87  k_proposer_prix           Karol                     peut_modifier('A') and     Karol, Admin
--                                                           niveau('S') <> 'voir'
--   87  k_corriger_prix_proposes  Karol, Lukasz             peut_modifier('A')         Lukasz, Karol, Admin
--   88  k_valider_prix            Lukasz                    peut_voir('S')             Lukasz, Admin
--   88  k_corriger_prix_valides   Lukasz                    peut_voir('S')             Lukasz, Admin
--   89  k_en_ligne                Karol, Lukasz             peut_modifier('A')         Lukasz, Karol, Admin
--   91  k_termine                 Karol, Lukasz             peut_modifier('A')         Lukasz, Karol, Admin
--
-- Why those screens:
--   O (Noms proposés) is the naming desk. Steps 74 and 84 are the name and the copy.
--   A (Commandes) is the buying side, the people who see purchase prices (the lisible views
--     redact prix_achat_g on peut_voir('A')), which is what pricing and publishing need.
--   S (Accès) read-only is the owner: the one who reads the matrix without being its
--     administrator. Approving a price is his decision (step 88), and the mockup keeps the
--     proposer (87) apart from the approver, which is the `niveau('S') <> 'voir'` term.
--     Admin passes both, as before, because peut_* short-circuit on Admin and Admin's own
--     S cell is `modifier`, never `voir` (app.acces_admin_immuable).
--
-- The price probe was run for the six seeded roles against all thirteen K RPCs, before and
-- after this file, and gave the same allow/deny table (docs/fix-laneC-wave8.md).
--
-- Also changed in this section, each marked in place or listed here:
--   - `current_date` becomes app.aujourd_hui() in all thirteen: these were the last
--     functions in public or app stamping the host wall clock (NEW-5's server side twin).
--   - k_proposer_prix also requires statut = 'Photos OK'. `prix_etat` defaults to
--     'à proposer' from the sheet's creation, so without it a price could be proposed on a
--     sheet that had no photos yet. src/domain/prix.ts `transitionsFiche` carries the same
--     guard, and the K nav badge depends on it.
--   - k_valider_prix stamps its journal rows with the caller (app.role()) instead of the
--     literal 'Lukasz', which mislabelled every validation made by Admin.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.k_controle2(p_ligne_id uuid, p_points text[], p_date date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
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
  values ('Automatique', app.aujourd_hui(), current_time,
          'Fiche produit ' || coalesce(v_ligne.ref_cbdoo, v_thread),
          'Second contrôle IA de la fiche', '',
          case when v_liste = '' then 'OK' else v_liste end, '92', v_ligne.cmd_id, p_ligne_id);

  if coalesce(array_length(p_points, 1), 0) = 0 then
    update public.tache
       set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Contrôle relancé OK'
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
            app.aujourd_hui(), current_time, true)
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
$function$;

CREATE OR REPLACE FUNCTION public.k_corriger_fiche(p_ligne_id uuid, p_cible statut_fiche)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_ligne   public.ligne%rowtype;
  v_fiche   public.fiche_produit%rowtype;
  v_avant   public.statut_fiche;
  v_col     text;
  v_type    text;
  v_raison  text;
  v_aussi   jsonb := '[]'::jsonb;
  v_rouvrir jsonb;
begin
  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K';
  end if;
  -- 0707: peut_modifier('K') above already is the step's actor set.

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

  select coalesce(jsonb_agg(jsonb_build_object('pour', t.pour, 'type', t.type, 'ligne_id', p_ligne_id)), '[]'::jsonb)
    into v_rouvrir
    from (select distinct pour, type from public.tache
           where ouverte and ligne_id = p_ligne_id and type = v_type) t;

  if v_avant = 'Nom validé' then
    -- kCorrigerNom also frees the Réf. CBDOO the batch had claimed.
    v_aussi := jsonb_build_array(jsonb_build_object(
      'table', 'ligne', 'id', p_ligne_id,
      'set', jsonb_build_object('ref_cbdoo', v_ligne.ref_cbdoo)));
    update public.ligne set ref_cbdoo = 'Nom à proposer', version = version + 1 where id = p_ligne_id;
  end if;

  update public.fiche_produit
     set statut = p_cible,
         statut_depuis = app.aujourd_hui(),
         prix = case when v_avant = 'Photos OK' then null else prix end,
         prix_etat = case when v_avant = 'Photos OK' then 'à proposer' else prix_etat end,
         version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values (app.role()::text::public.acteur, app.aujourd_hui(), current_time,
          'Fiche produit ' || coalesce(nullif(v_ligne.ref_cbdoo, ''), v_ligne.batch, v_ligne.ref_fournisseur),
          'Statut fiche produit corrigé', v_avant::text, p_cible::text, v_col, v_ligne.cmd_id, p_ligne_id);

  update public.tache
     set ouverte = false, retiree_le = app.aujourd_hui(), raison = v_raison
   where ouverte and ligne_id = p_ligne_id and type = v_type;

  -- Corrections never queue a notification: PLAN.md section 4.2, "externe for corrections".
  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse)
  values (auth.uid(), app.role(), 'k_corriger_fiche', 'fiche_produit', p_ligne_id::text, v_fiche.version,
          jsonb_build_object(
            'table', 'fiche_produit', 'id', p_ligne_id,
            'set', jsonb_build_object(
              'statut', v_avant, 'statut_depuis', v_fiche.statut_depuis,
              'prix', v_fiche.prix, 'prix_etat', v_fiche.prix_etat),
            'aussi', v_aussi,
            'taches_rouvrir', v_rouvrir
          ));
end;
$function$;

CREATE OR REPLACE FUNCTION public.k_corriger_prix_proposes(p_ligne_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_ligne public.ligne%rowtype;
  v_fiche public.fiche_produit%rowtype;
begin
  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K';
  end if;
  if not app.peut_modifier('A') then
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
  values (app.role()::text::public.acteur, app.aujourd_hui(), current_time,
          'Fiche produit ' || coalesce(v_ligne.ref_cbdoo, v_ligne.ref_fournisseur),
          'Prix proposés corrigé', 'en attente', 'à saisir de nouveau', '87', v_ligne.cmd_id, p_ligne_id);

  update public.tache
     set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Prix corrigés'
   where ouverte and ligne_id = p_ligne_id and type = 'prix_valider';

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse)
  values (auth.uid(), app.role(), 'k_corriger_prix_proposes', 'fiche_produit', p_ligne_id::text, v_fiche.version,
          jsonb_build_object(
            'table', 'fiche_produit', 'id', p_ligne_id,
            'set', jsonb_build_object('prix_etat', 'proposé'),
            'taches_rouvrir', jsonb_build_array(jsonb_build_object('type', 'prix_valider', 'ligne_id', p_ligne_id))
          ));
end;
$function$;

CREATE OR REPLACE FUNCTION public.k_corriger_prix_valides(p_ligne_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_ligne   public.ligne%rowtype;
  v_fiche   public.fiche_produit%rowtype;
  v_rouvrir jsonb;
  v_fermer  jsonb := '[]'::jsonb;
  v_valider_ouvert boolean;
begin
  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K';
  end if;
  if not app.peut_voir('S') then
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

  select coalesce(jsonb_agg(jsonb_build_object('pour', t.pour, 'type', t.type, 'ligne_id', p_ligne_id)), '[]'::jsonb)
    into v_rouvrir
    from (select distinct pour, type from public.tache
           where ouverte and ligne_id = p_ligne_id and type = 'prix_valides') t;

  select exists (select 1 from public.tache where ouverte and ligne_id = p_ligne_id and type = 'prix_valider')
    into v_valider_ouvert;

  update public.fiche_produit
     set prix_etat = 'proposé', prix_valide_par = null, prix_date = null, version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values (app.role()::text::public.acteur, app.aujourd_hui(), current_time,
          'Fiche produit ' || coalesce(v_ligne.ref_cbdoo, v_ligne.ref_fournisseur),
          'Validation des prix corrigée', 'validés', 'en attente', '88', v_ligne.cmd_id, p_ligne_id);

  update public.tache
     set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Validation des prix corrigée'
   where ouverte and ligne_id = p_ligne_id and type = 'prix_valides';

  insert into public.tache (pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
  values ('Lukasz', 'Prix à valider ' || coalesce(v_ligne.ref_cbdoo, v_ligne.ref_fournisseur), 'prix_valider',
          v_ligne.cmd_id, p_ligne_id,
          jsonb_build_object('route', '/produits', 'params', jsonb_build_object('ligne', p_ligne_id)),
          app.aujourd_hui(), current_time, true)
  on conflict do nothing;

  if not v_valider_ouvert then
    v_fermer := jsonb_build_array(jsonb_build_object('type', 'prix_valider', 'ligne_id', p_ligne_id));
  end if;

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse)
  values (auth.uid(), app.role(), 'k_corriger_prix_valides', 'fiche_produit', p_ligne_id::text, v_fiche.version,
          jsonb_build_object(
            'table', 'fiche_produit', 'id', p_ligne_id,
            'set', jsonb_build_object('prix_etat', 'validé', 'prix_valide_par', v_fiche.prix_valide_par,
                                       'prix_date', v_fiche.prix_date),
            'taches_fermer', v_fermer,
            'taches_rouvrir', v_rouvrir
          ));
end;
$function$;

CREATE OR REPLACE FUNCTION public.k_en_ligne(p_ligne_id uuid)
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
begin
  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K';
  end if;
  if not app.peut_modifier('A') then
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
     set statut = 'En ligne', statut_depuis = app.aujourd_hui(), version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values (app.role()::text::public.acteur, app.aujourd_hui(), current_time,
          'Fiche produit ' || coalesce(v_ligne.ref_cbdoo, v_thread),
          'Statut fiche produit', 'Photos OK', 'En ligne', '89', v_ligne.cmd_id, p_ligne_id);

  update public.tache
     set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'En ligne'
   where ouverte and ligne_id = p_ligne_id and type in ('prix', 'prix_valides', 'relance_fiche');

  v_titre := 'Carrousel ' || coalesce(v_ligne.ref_cbdoo, v_thread);

  insert into public.notification (col, canal, mention, titre, lignes, cmd_id, ligne_id, pour, tache_titre, tache_type)
  values ('89', '#produits', array['@Karol'], 'Thread ' || v_thread,
          array['En ligne : ' || v_fiche.lien_wp || '. Karol, carrousel'],
          v_ligne.cmd_id, p_ligne_id, 'Karol', v_titre, 'carrousel');

  insert into public.tache (pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
  values ('Karol', v_titre, 'carrousel', v_ligne.cmd_id, p_ligne_id,
          jsonb_build_object('route', '/produits', 'params', jsonb_build_object('ligne', p_ligne_id)),
          app.aujourd_hui(), current_time, true)
  on conflict do nothing;

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse, externe)
  values (auth.uid(), app.role(), 'k_en_ligne', 'fiche_produit', p_ligne_id::text, v_fiche.version,
          jsonb_build_object(
            'table', 'fiche_produit', 'id', p_ligne_id,
            'set', jsonb_build_object('statut', 'Photos OK', 'statut_depuis', v_fiche.statut_depuis)
          ),
          'un message Slack est parti');
end;
$function$;

CREATE OR REPLACE FUNCTION public.k_fiche_redigee(p_ligne_id uuid, p_lien_wp text, p_id_woo text)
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
begin
  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K';
  end if;
  if not app.peut_modifier('O') then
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
         statut = 'Fiche rédigée', statut_depuis = app.aujourd_hui(),
         version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values (app.role()::text::public.acteur, app.aujourd_hui(), current_time,
          'Fiche produit ' || coalesce(v_ligne.ref_cbdoo, v_thread),
          'Lien fiche WordPress et ID produit WooCommerce', '',
          trim(p_lien_wp) || ' · ' || trim(p_id_woo), '84', v_ligne.cmd_id, p_ligne_id);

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
                                       'lien_wp', v_fiche.lien_wp, 'id_woo', v_fiche.id_woo)
          ),
          'un message Slack est parti');
end;
$function$;

CREATE OR REPLACE FUNCTION public.k_lien_modifier(p_ligne_id uuid, p_lien_wp text, p_id_woo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_ligne public.ligne%rowtype;
  v_fiche public.fiche_produit%rowtype;
  v_avant text;
begin
  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K';
  end if;
  if not app.peut_modifier('O') then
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
  values (app.role()::text::public.acteur, app.aujourd_hui(), current_time,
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
$function$;

CREATE OR REPLACE FUNCTION public.k_nom_valide(p_ligne_id uuid, p_ref_cbdoo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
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
  if not app.peut_modifier('O') then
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
     set statut = 'Nom validé', statut_depuis = app.aujourd_hui(), version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values (app.role()::text::public.acteur, app.aujourd_hui(), current_time,
          'Commande ' || v_ligne.cmd_id || ' · ligne ' || v_ligne.ref_fournisseur,
          'Réf. CBDOO écrite sur le Batch', coalesce(v_avant, ''), v_ref, '74', v_ligne.cmd_id, p_ligne_id);

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values ('Automatique', app.aujourd_hui(), current_time,
          'Fiche produit ' || v_ref, 'Statut fiche produit',
          'Caractéristiques remplies', 'Nom validé', '74', v_ligne.cmd_id, p_ligne_id);

  update public.tache
     set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Nom validé'
   where ouverte and ligne_id = p_ligne_id and type = 'nom';

  v_titre := 'Fiche à rédiger ' || v_ref;

  insert into public.notification (col, canal, mention, titre, lignes, cmd_id, ligne_id, pour, tache_titre, tache_type)
  values ('74', '#produits', array['@Gauthier'], 'Thread ' || v_thread,
          array['Nom validé : ' || v_ref || '. Gauthier, fiche à rédiger'],
          v_ligne.cmd_id, p_ligne_id, 'Gauthier', v_titre, 'fiche');

  insert into public.tache (pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
  values ('Gauthier', v_titre, 'fiche', v_ligne.cmd_id, p_ligne_id,
          jsonb_build_object('route', '/produits', 'params', jsonb_build_object('ligne', p_ligne_id)),
          app.aujourd_hui(), current_time, true)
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
$function$;

CREATE OR REPLACE FUNCTION public.k_photos_ok(p_ligne_id uuid)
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
begin
  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K';
  end if;
  if not app.peut_modifier('A') then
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
     set statut = 'Photos OK', statut_depuis = app.aujourd_hui(),
         prix = '{}'::jsonb, prix_etat = 'à proposer',
         version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values (app.role()::text::public.acteur, app.aujourd_hui(), current_time,
          'Fiche produit ' || coalesce(v_ligne.ref_cbdoo, v_thread),
          'Statut fiche produit', 'Fiche rédigée', 'Photos OK', '86', v_ligne.cmd_id, p_ligne_id);

  update public.tache
     set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Photos OK'
   where ouverte and ligne_id = p_ligne_id and type in ('photos', 'relance_fiche');

  v_titre := 'Prix et mise en ligne ' || coalesce(v_ligne.ref_cbdoo, v_thread);

  insert into public.notification (col, canal, mention, titre, lignes, cmd_id, ligne_id, pour, tache_titre, tache_type)
  values ('86', '#produits', array['@Karol'], 'Thread ' || v_thread,
          array['Photos OK. Karol, prix et mise en ligne'],
          v_ligne.cmd_id, p_ligne_id, 'Karol', v_titre, 'prix');

  insert into public.tache (pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
  values ('Karol', v_titre, 'prix', v_ligne.cmd_id, p_ligne_id,
          jsonb_build_object('route', '/produits', 'params', jsonb_build_object('ligne', p_ligne_id)),
          app.aujourd_hui(), current_time, true)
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
$function$;

CREATE OR REPLACE FUNCTION public.k_proposer_prix(p_ligne_id uuid, p_prix jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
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
  if not app.peut_modifier('A') or app.niveau('S') = 'voir' then
    raise exception 'Réservé à : Karol';
  end if;

  select * into v_ligne from public.ligne where id = p_ligne_id for update;
  if not found then
    raise exception 'Ligne introuvable';
  end if;

  select * into v_fiche from public.fiche_produit where ligne_id = p_ligne_id for update;
  if not found or v_fiche.statut <> 'Photos OK' or v_fiche.prix_etat <> 'à proposer' then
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
  values (app.role()::text::public.acteur, app.aujourd_hui(), current_time,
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
          app.aujourd_hui(), current_time, true)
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
$function$;

CREATE OR REPLACE FUNCTION public.k_termine(p_ligne_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_ligne  public.ligne%rowtype;
  v_fiche  public.fiche_produit%rowtype;
  v_thread text;
begin
  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K';
  end if;
  if not app.peut_modifier('A') then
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
     set statut = 'Terminé', statut_depuis = app.aujourd_hui(), version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values (app.role()::text::public.acteur, app.aujourd_hui(), current_time,
          'Fiche produit ' || coalesce(v_ligne.ref_cbdoo, v_thread),
          'Statut fiche produit', 'En ligne', 'Terminé', '91', v_ligne.cmd_id, p_ligne_id);

  update public.tache
     set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Terminé'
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
$function$;

CREATE OR REPLACE FUNCTION public.k_valider_prix(p_ligne_id uuid, p_prix jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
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
  if not app.peut_voir('S') then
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
      values (app.role()::text::public.acteur, app.aujourd_hui(), current_time,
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
     set prix = p_prix, prix_etat = 'validé', prix_valide_par = app.role(), prix_date = app.aujourd_hui(),
         version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values (app.role()::text::public.acteur, app.aujourd_hui(), current_time,
          'Fiche produit ' || coalesce(v_ligne.ref_cbdoo, v_thread),
          'Prix de vente validés', '', v_liste, '88', v_ligne.cmd_id, p_ligne_id);

  update public.tache
     set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Prix validés'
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
          app.aujourd_hui(), current_time, true)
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
$function$;

CREATE OR REPLACE FUNCTION public.k_verif_ia(p_ligne_id uuid, p_points text[], p_date date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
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
  values ('Automatique', app.aujourd_hui(), current_time,
          'Fiche produit ' || coalesce(v_ligne.ref_cbdoo, v_thread),
          'Vérification IA de la description', '',
          case when v_liste = '' then 'OK' else v_liste end, '85', v_ligne.cmd_id, p_ligne_id);

  if coalesce(array_length(p_points, 1), 0) = 0 then
    update public.tache
       set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Vérification relancée OK'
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
            app.aujourd_hui(), current_time, true)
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
$function$;


-- ---------------------------------------------------------------------------
-- 2. p_aujourdhui in the 0200 RPCs.
--
-- Since wave 5 the client fills `p_aujourdhui` from app.aujourd_hui() (`rpcDate()` in
-- src/hooks/commandes.ts), but the parameter still let any direct caller stamp an arbitrary
-- date into journal.quand, verifie_le, expedie_le, livraison_attendue and the
-- task dates. Removing it outright means `drop function` plus `create`, which would break
-- every caller still sending it, and those callers belong to another lane this wave. So the
-- parameter stays, gains `default null` (callers may now omit it), and its value is thrown
-- away on the first line of the body. The client can stop sending it at its own pace; the
-- server no longer cares either way.
--
-- `create or replace` may add a parameter default, never remove one, so this re-applies.
-- b1_creer_impl is left alone: only b1_creer can reach it (EXECUTE is postgres and
-- service_role), and b1_creer overwrites the date before passing it on.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.b1_creer(p_mode text, p_devis_fichier text, p_facture_fichier text, p_fournisseur_lu text, p_montant numeric, p_iban_lu text, p_date_facture date, p_illisible boolean, p_lignes jsonb, p_aujourdhui date DEFAULT NULL::date)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_id text;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  v_id := public.b1_creer_impl(p_mode, p_devis_fichier, p_facture_fichier, p_fournisseur_lu,
                               p_montant, p_iban_lu, p_date_facture, p_illisible, p_lignes, p_aujourdhui);
  perform app.tracer('b1_creer', 'commande', v_id, 0, null::jsonb,
    'une commande créée ne s''annule qu''avec Annuler la commande');
  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.b2_fournisseur(p_cmd_id text, p_fournisseur_id text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_statut public.statut_commande;
  v_version integer;
  v_avant text;
  v_avant_nom text;
  v_nom text;
  v_ligne record;
  v_qualif record;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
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
$function$;

CREATE OR REPLACE FUNCTION public.b3_valider_lignes(p_cmd_id text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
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
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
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
$function$;

CREATE OR REPLACE FUNCTION public.c_annuler(p_cmd_id text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare v_statut public.statut_commande; v_version integer; r record;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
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
$function$;

CREATE OR REPLACE FUNCTION public.c_avoir(p_cmd_id text, p_fichier text, p_montant numeric, p_motif text, p_date date, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_statut public.statut_commande; v_version integer; v_montant numeric; v_avoir_id uuid; v_net_avant numeric; v_net_apres numeric;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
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
$function$;

CREATE OR REPLACE FUNCTION public.c_cocher(p_cmd_id text, p_cle text, p_val boolean, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_statut public.statut_commande; v_version integer; v_lignes_validees boolean; v_probleme jsonb;
  v_label text;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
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
$function$;

CREATE OR REPLACE FUNCTION public.c_corriger_expedition(p_cmd_id text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_c public.commande%rowtype;
  v_rouvrir jsonb;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') or not app.role_in('Karol', 'Lukasz') then
    raise exception 'Réservé à Karol ou Lukasz' using errcode = '42501';
  end if;
  select * into v_c from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_c.statut <> 'Expédié' then raise exception 'Corrigible seulement sur Expédié'; end if;
  if exists (select 1 from public.reception where cmd_id = p_cmd_id) then
    raise exception 'Impossible : un colis est déjà relié';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('pour', t.pour, 'type', t.type, 'cmd_id', p_cmd_id)), '[]'::jsonb)
    into v_rouvrir
    from (select distinct pour, type from public.tache
           where ouverte and cmd_id = p_cmd_id and type = 'colis') t;

  update public.commande set statut = 'Payé', expedie_le = null, expedie_par = null, version = version + 1 where id = p_cmd_id;
  perform app.fermer_taches(p_cmd_id, array['colis'], 'Expédition corrigée', p_aujourdhui);
  perform app.jl('Commande ' || p_cmd_id, 'Expédition corrigée (Marquer comme expédié annulé)', 'Expédié', 'Payé', '18', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);

  perform app.tracer('c_corriger_expedition', 'commande', p_cmd_id, v_c.version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id,
      'set', jsonb_build_object('statut', v_c.statut, 'expedie_le', v_c.expedie_le, 'expedie_par', v_c.expedie_par),
      'taches_rouvrir', v_rouvrir));
end;
$function$;

CREATE OR REPLACE FUNCTION public.c_corriger_fournisseur(p_cmd_id text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_statut public.statut_commande; v_version integer; v_nom text; v_fid text;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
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
$function$;

CREATE OR REPLACE FUNCTION public.c_corriger_lignes(p_cmd_id text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare v_statut public.statut_commande; v_version integer;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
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
$function$;

CREATE OR REPLACE FUNCTION public.c_corriger_paiement(p_cmd_id text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_c public.commande%rowtype;
  v_aussi jsonb;
  v_rouvrir jsonb;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') or not app.role_in('Karol', 'Lukasz') then
    raise exception 'Réservé à Karol ou Lukasz' using errcode = '42501';
  end if;
  select * into v_c from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_c.statut <> 'Payé' then raise exception 'Corrigible seulement sur Payé'; end if;
  if exists (select 1 from public.reception where cmd_id = p_cmd_id) then
    raise exception 'Impossible : un colis est déjà relié';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'table', 'ligne', 'id', l.id,
           'set', jsonb_build_object(
             'date_creation_ligne', l.date_creation_ligne,
             'facture_presente', l.facture_presente))), '[]'::jsonb)
    into v_aussi
    from public.ligne l where l.cmd_id = p_cmd_id;

  -- Only the task types actually open right now, so the undo cannot resurrect a colis or
  -- retard task that was closed earlier for an unrelated reason.
  select coalesce(jsonb_agg(jsonb_build_object('pour', t.pour, 'type', t.type, 'cmd_id', p_cmd_id)), '[]'::jsonb)
    into v_rouvrir
    from (select distinct pour, type from public.tache
           where ouverte and cmd_id = p_cmd_id and type = any(array['colis', 'retard'])) t;

  update public.commande
     set statut = 'Vérifié', date_paiement = null, paye_par = null, preuve_virement = null, livraison_attendue = null,
         version = version + 1
   where id = p_cmd_id;

  update public.ligne set date_creation_ligne = null, facture_presente = null, version = version + 1 where cmd_id = p_cmd_id;

  perform app.fermer_taches(p_cmd_id, array['colis', 'retard'], 'Paiement corrigé', p_aujourdhui);
  perform app.jl('Commande ' || p_cmd_id, 'Paiement corrigé (Marquer comme payé annulé)', 'Payé', 'Vérifié, preuve gardée à déposer de nouveau', '13', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);

  perform app.tracer('c_corriger_paiement', 'commande', p_cmd_id, v_c.version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id,
      'set', jsonb_build_object(
        'statut', v_c.statut, 'date_paiement', v_c.date_paiement, 'paye_par', v_c.paye_par,
        'preuve_virement', v_c.preuve_virement, 'livraison_attendue', v_c.livraison_attendue),
      'aussi', v_aussi,
      'taches_rouvrir', v_rouvrir));
end;
$function$;

CREATE OR REPLACE FUNCTION public.c_corriger_verif(p_cmd_id text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_statut public.statut_commande;
  v_version integer;
  v_verifie_le date;
  v_verifie_par public.role_app;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') or not app.role_in('Karol', 'Lukasz') then
    raise exception 'Réservé à Karol ou Lukasz' using errcode = '42501';
  end if;
  select statut, version, verifie_le, verifie_par
    into v_statut, v_version, v_verifie_le, v_verifie_par
    from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut <> 'Vérifié' then raise exception 'Corrigible seulement sur Vérifié'; end if;

  update public.commande set statut = 'Devis reçu', verifie_le = null, verifie_par = null, version = version + 1 where id = p_cmd_id;
  perform app.jl('Commande ' || p_cmd_id, 'Statut commande (Passer en Vérifié corrigé)', 'Vérifié', 'Devis reçu', '9', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.tracer('c_corriger_verif', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id,
      'set', jsonb_build_object('statut', 'Vérifié', 'verifie_le', v_verifie_le, 'verifie_par', v_verifie_par)));
end;
$function$;

CREATE OR REPLACE FUNCTION public.c_date_facture_manuelle(p_cmd_id text, p_date date, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare v_version integer; v_double_check text;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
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
$function$;

CREATE OR REPLACE FUNCTION public.c_debloquer(p_cmd_id text, p_corrige text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare v_statut public.statut_commande; v_version integer; v_probleme jsonb;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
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
$function$;

CREATE OR REPLACE FUNCTION public.c_expedier(p_cmd_id text, p_tracking text, p_tracking_capture text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_statut public.statut_commande; v_version integer;
  v_fournisseur_nom text; v_livraison date;
  v_lignes text[] := '{}'; v_ligne record;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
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
$function$;

CREATE OR REPLACE FUNCTION public.c_facture(p_cmd_id text, p_variante text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_statut public.statut_commande; v_version integer; v_mode text; v_fournisseur_nom text;
  v_nom_fichier text; v_ancien text;
  v_ligne record; v_i integer := 0;
  v_ecart_trouve boolean := false;
  v_double_check text;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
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
$function$;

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
$function$;

CREATE OR REPLACE FUNCTION public.c_payer(p_cmd_id text, p_date_paiement date, p_preuve_virement text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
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
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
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
$function$;

CREATE OR REPLACE FUNCTION public.c_signaler(p_cmd_id text, p_case_en_cause text, p_commentaire text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare v_statut public.statut_commande; v_version integer; v_lignes_validees boolean; v_probleme jsonb;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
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
$function$;

CREATE OR REPLACE FUNCTION public.c_verifie(p_cmd_id text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_statut public.statut_commande; v_version integer; v_cases jsonb; v_lignes_validees boolean; v_probleme jsonb;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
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
$function$;

CREATE OR REPLACE FUNCTION public.d_creer_fournisseur(p_nom text, p_iban text, p_tel text, p_commentaire text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare v_id text;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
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
$function$;

CREATE OR REPLACE FUNCTION public.d_modifier_fournisseur(p_id text, p_nom text, p_iban text, p_tel text, p_commentaire text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare v_avant public.fournisseur%rowtype; v_inverse jsonb := '{}'::jsonb; v_change boolean := false;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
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
$function$;


-- ---------------------------------------------------------------------------
-- 3. NEW-9. The Edge Function asks the matrix, not the role name.
--
-- supabase/functions/parcours/index.ts gated screen U on `role === 'Admin' || niveau <>
-- 'rien'`, a role literal outside src/lib. It now calls this with the caller's own JWT, so
-- the answer is app.peut_voir('U') for that caller, Admin rule included, from the one
-- function every RLS policy already uses. Security invoker: it reads nothing the caller
-- could not read by asking app.peut_voir directly.
-- ---------------------------------------------------------------------------

create or replace function public.peut_voir_ecran(p_ecran text)
returns boolean
language sql
stable
security invoker
set search_path = public, pg_catalog
as $$
  select app.peut_voir(p_ecran::character)
$$;


-- ---------------------------------------------------------------------------
-- 4. NEW-10. EXECUTE on the RPC surface is the statement of intent.
--
-- Every migration granted `execute ... to authenticated` without revoking the default
-- PUBLIC grant, so anon could call every RPC and only the guard bodies stopped it. 0703
-- fixed three helpers and 0706 its own two; this finishes the sweep over the whole of
-- `public`, driven off pg_proc so it also covers anything added before it runs.
--
-- Nothing in `public` has a genuine anon caller: sign-in goes through GoTrue, not an RPC,
-- and the one unauthenticated server caller (the Edge Function's date lookup) uses the
-- service role, which keeps its grant. The `_impl` functions and the internal helpers that
-- were already postgres and service_role only are untouched: the sweep only visits what
-- anon could execute, and grants authenticated exactly what anon loses, so it never widens
-- anything. Extension-owned functions are skipped.
-- ---------------------------------------------------------------------------

do $grants$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as sig
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.prokind = 'f'
       and has_function_privilege('anon', p.oid, 'execute')
       and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('revoke execute on function %s from public, anon', r.sig);
    execute format('grant execute on function %s to authenticated, service_role', r.sig);
  end loop;
end;
$grants$;

-- peut_voir_ecran was created above with the default PUBLIC grant, so the sweep already
-- narrowed it; stated again so the grant list reads as intent.
revoke execute on function public.peut_voir_ecran(text) from public, anon;
grant execute on function public.peut_voir_ecran(text) to authenticated, service_role;

-- Proof, in the migration itself.
do $verif$
declare
  v_reste int;
begin
  select count(*) into v_reste
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.prokind = 'f'
     and has_function_privilege('anon', p.oid, 'execute')
     and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e');
  if v_reste > 0 then
    raise exception '% fonction(s) de public encore exécutable(s) par anon', v_reste;
  end if;

  select count(*) into v_reste
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'app')
     and p.prokind = 'f'
     and p.prosrc ilike '%current_date%';
  if v_reste > 0 then
    raise exception '% fonction(s) lisent encore l''horloge de l''hôte (current_date)', v_reste;
  end if;
end;
$verif$;
