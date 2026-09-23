-- 0706_scan_annuler_et_ventes.sql
-- Wave 8, fix lane B. Three things, all `create or replace`, so re-applying is a no-op.
--
-- 1. public.m_annuler_dernier(p_sachet_id): screen M's "Annuler le dernier scan" button
--    (mockup renderM, action A.mAnnulerDernier, col 102). Puts the last bag scanned empty
--    back to "En stock local" and removes the "Non" answer it may already carry.
-- 2. public.l_vente_annuler(p_vente_id): screen L's "Annulée sur le site" simulation
--    button (mockup renderL Ventes tab, action A.lVenteAnnuler, col 100). No RPC did this.
-- 3. app.verifier_fin_variete(p_ref, p_batch): the lot the 10 % trigger compares against is
--    now picked the way the mockup's dernierBatchRef() picks it, which is also how
--    src/hooks/stock.ts picks it (wave 6 NEW-8). See the comment on that function.
--
-- Guards go through app.peut_modifier('<screen>'), never a role literal (decision C2).
-- search_path pinned to `public, pg_catalog` (0704 asserts it). Never an em dash.

-- ---------------------------------------------------------------------------
-- 1. M. Annuler le dernier scan.
--
-- The mockup's A.mAnnulerDernier:
--   if (!sa || sa.fermeOui) return;
--   sa.lieu = 'En stock local'; delete sa.videLe;
--   S.fins = S.fins.filter(f => f.sachetId !== sa.id || f.reponse !== 'Non');
--   jl('Sachet ' + sa.id, 'Dernier scan vide annulé', 'Vide', 'En stock local', '102');
-- and the button is `actif: !!S.ui.mDernier`, raison "Actif tant que rien d'autre n'a été
-- scanné": the last empty-bag scan, overwritten by the next one.
--
-- Server side, the same undo rules as Retour (0601 retour()), applied to that one scan:
--   * a bag closed by a Oui is refused, like the mockup's `sa.fermeOui` return: the Oui
--     moved grams into small bud / trim and wrote the exit movement, and "Corriger la
--     réponse Oui / Non" is the path that unwinds it;
--   * the scan must be the most recent scan overall, "rien d'autre n'a été scanné";
--   * it must be the caller's own scan, and the bag's version must still be the one the
--     scan left, otherwise "quelqu'un d'autre a agi depuis".
-- Nothing on this path has left the building: a scan empty and a "Non" answer write the
-- bag, a fin_de_sachet row and the Journal, no notification, no label.
--
-- The scan's action_log row and any "Non" answer row that followed it are marked annulé,
-- so the top bar Retour does not later try to undo a scan that is no longer there. The
-- undo itself is recorded as externe: re-scanning the bag is how it is redone.
-- ---------------------------------------------------------------------------

create or replace function public.m_annuler_dernier(p_sachet_id text)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_sachet  public.sachet%rowtype;
  v_scan    public.action_log%rowtype;
  v_dernier bigint;
begin
  if not app.peut_modifier('M') then
    raise exception 'Réservé à Scan (M)' using errcode = '42501';
  end if;

  select * into v_sachet from public.sachet where id = p_sachet_id for update;
  if not found then raise exception 'Sachet introuvable' using errcode = 'P0002'; end if;

  if v_sachet.lieu <> 'Vide' then
    raise exception 'Impossible : ce sachet n''est pas vide' using errcode = '55000';
  end if;
  if v_sachet.ferme_oui is not null then
    raise exception 'Impossible : ce sachet est fermé par un Oui, passe par Corriger la réponse Oui / Non'
      using errcode = '55000';
  end if;

  select * into v_scan
    from public.action_log
   where action = 'm_scan_vide' and scope_type = 'sachet' and scope_id = p_sachet_id and annule_le is null
   order by id desc
   limit 1;
  if not found then raise exception 'Rien à annuler' using errcode = 'P0002'; end if;

  select max(id) into v_dernier
    from public.action_log
   where action in ('m_scan_vide', 'm_scan_local') and annule_le is null;
  if v_dernier is distinct from v_scan.id then
    raise exception 'Impossible : un autre sachet a été scanné depuis' using errcode = '55000';
  end if;

  if v_scan.acteur is distinct from auth.uid()
     or v_sachet.version <> coalesce(v_scan.scope_version, -1) + 1 then
    raise exception 'Impossible : quelqu''un d''autre a agi depuis' using errcode = '55000';
  end if;

  update public.sachet
     set lieu = 'En stock local', vide_le = null, version = version + 1
   where id = p_sachet_id;

  delete from public.fin_de_sachet where sachet_id = p_sachet_id and reponse = 'Non';

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Sachet ' || p_sachet_id, 'Dernier scan vide annulé', 'Vide', 'En stock local', '102');

  update public.action_log
     set annule_le = now(), annule_par = auth.uid()
   where annule_le is null
     and scope_type = 'sachet' and scope_id = p_sachet_id
     and id >= v_scan.id
     and action in ('m_scan_vide', 'm_repondre_non');

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, externe)
  values (auth.uid(), app.role(), 'm_annuler_dernier', 'sachet', p_sachet_id,
          'un scan annulé se refait en scannant le sachet de nouveau');
end;
$$;

revoke execute on function public.m_annuler_dernier(text) from public, anon;
grant execute on function public.m_annuler_dernier(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. L. Annulée sur le site.
--
-- The mockup's A.lVenteAnnuler:
--   if (!v || v.etat !== 'enregistrée') return;
--   v.etat = 'annulée';
--   jl('Stock ' + v.refCbdoo, 'Vente annulée (site)', v.grammes + ' g · commande ' + v.numSite,
--      'annulée', '100', 'Automatique');
-- No movement: a sale is not a stock movement, it only lowers "vendables", and every
-- reader of vente (app.vendable_ref, app.vitesse_vente, fermer_groupe) counts
-- etat = 'enregistrée' only, so the cancelled sale drops out of all of them.
--
-- Same guard and same undo treatment as vente_webhook (0501, 0702 3d): it simulates an
-- external WooCommerce event, which nothing in the CRM takes back.
-- ---------------------------------------------------------------------------

create or replace function public.l_vente_annuler(p_vente_id uuid)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_vente public.vente%rowtype;
begin
  if not app.peut_modifier('L') then
    raise exception 'Réservé à Stock (L)' using errcode = '42501';
  end if;

  select * into v_vente from public.vente where id = p_vente_id for update;
  if not found then raise exception 'Vente introuvable' using errcode = 'P0002'; end if;
  if v_vente.etat is distinct from 'enregistrée' then
    raise exception 'Cette vente n''est pas enregistrée' using errcode = '55000';
  end if;

  update public.vente set etat = 'annulée' where id = p_vente_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values ('Automatique', app.aujourd_hui(), (clock_timestamp())::time,
          'Stock ' || v_vente.ref_cbdoo, 'Vente annulée (site)',
          v_vente.grammes || ' g · commande ' || coalesce(v_vente.num_site, ''), 'annulée', '100');

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, externe)
  values (auth.uid(), app.role(), 'l_vente_annuler', 'vente', p_vente_id::text,
          'une annulation du site est enregistrée');
end;
$$;

revoke execute on function public.l_vente_annuler(uuid) from public, anon;
grant execute on function public.l_vente_annuler(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Steps 113, 114. Body identical to 0501 except the `v_poids_lot` query.
--
-- The mockup computes the 10 % threshold from quantiteLot(ref), which sums the bags of
-- dernierBatchRef(ref): the reference's lines that carry a batch, sorted by
-- `etiquettesImprimees || dateCreationLigne` descending. It never looks at the batch of
-- the bag just scanned (`sa.batch` only labels the derniersSachets entry).
--
-- 0501 differed twice: it ordered by `created_at desc`, and `coalesce(p_batch, ...)` used
-- the scanned bag's batch whenever one was passed, which fermer_groupe always does.
-- src/hooks/stock.ts ordered by `etiquettes_imprimees` alone. Both now use the mockup's
-- ordering, `created_at desc` breaking ties, and a reference with no batched line has a
-- lot of 0 g on both sides. p_batch stays in the signature for its callers.
-- ---------------------------------------------------------------------------

create or replace function app.verifier_fin_variete(p_ref text, p_batch text)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_ref  public.reference%rowtype;
  v_non_vides integer;
  v_vendable integer;
  v_poids_lot integer;
  v_deja boolean;
begin
  select * into v_ref from public.reference where ref_cbdoo = p_ref for update;
  if not found then
    insert into public.reference (ref_cbdoo) values (p_ref) returning * into v_ref;
  end if;

  select count(*) into v_non_vides
    from public.sachet where ref_cbdoo = p_ref and special is null and lieu <> 'Vide';

  v_vendable := app.vendable_ref(p_ref);

  select coalesce(sum(poids_g), 0) into v_poids_lot
    from public.sachet
   where special is null
     and batch = (select l.batch from public.ligne l
                   where l.ref_cbdoo = p_ref and l.batch is not null
                   order by coalesce(l.etiquettes_imprimees, l.date_creation_ligne) desc nulls last,
                            l.created_at desc
                   limit 1);

  v_deja := v_ref.derniers_sachets_le is not null;

  if not v_deja and v_non_vides > 0 then
    if v_poids_lot > 0 and v_vendable <= v_poids_lot * 0.1 then
      update public.reference set derniers_sachets_le = app.aujourd_hui(), version = version + 1 where ref_cbdoo = p_ref;
      insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
      values ('Automatique', app.aujourd_hui(), (clock_timestamp())::time,
              'Stock ' || p_ref, 'Alerte 10 % du lot', '', v_vendable || ' g vendables sur ' || v_poids_lot || ' g achetés', '113');
      insert into public.tache (pour, titre, type, ref, lien, date, heure)
      values ('Karol', 'Réassort à prévoir ' || p_ref, 'recommander', p_ref,
              jsonb_build_object('screen', 'L', 'arg', 'ref:' || p_ref), app.aujourd_hui(), (clock_timestamp())::time)
      on conflict do nothing;
      insert into public.tache (pour, titre, type, ref, lien, date, heure)
      values ('Lukasz', 'Réassort à prévoir ' || p_ref, 'recommander', p_ref,
              jsonb_build_object('screen', 'L', 'arg', 'ref:' || p_ref), app.aujourd_hui(), (clock_timestamp())::time)
      on conflict do nothing;
      insert into public.notification (col, canal, mention, titre, lignes, pour, pour2, driver, tache_titre, tache_type)
      values ('113', '#stock', array['@Karol', '@Lukasz'], 'Fin de variété proche (10 %)',
              array['Réf. CBDOO : ' || p_ref, 'Vendables : ' || v_vendable || ' g sur ' || v_poids_lot || ' g achetés'],
              'Karol', 'Lukasz', 'log', 'Réassort à prévoir ' || p_ref, 'recommander');
    elsif v_non_vides <= 2 then
      update public.reference set derniers_sachets_le = app.aujourd_hui(), version = version + 1 where ref_cbdoo = p_ref;
      insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
      values ('Automatique', app.aujourd_hui(), (clock_timestamp())::time,
              'Stock ' || p_ref, 'Derniers sachets', '', v_non_vides || ' sachet(s) non vide(s)', '113');
      insert into public.tache (pour, titre, type, ref, lien, date, heure)
      values ('Karol', 'Réassort à prévoir ' || p_ref, 'recommander', p_ref,
              jsonb_build_object('screen', 'L', 'arg', 'ref:' || p_ref), app.aujourd_hui(), (clock_timestamp())::time)
      on conflict do nothing;
      insert into public.tache (pour, titre, type, ref, lien, date, heure)
      values ('Lukasz', 'Réassort à prévoir ' || p_ref, 'recommander', p_ref,
              jsonb_build_object('screen', 'L', 'arg', 'ref:' || p_ref), app.aujourd_hui(), (clock_timestamp())::time)
      on conflict do nothing;
      insert into public.notification (col, canal, mention, titre, lignes, pour, pour2, driver, tache_titre, tache_type)
      values ('113', '#stock', array['@Karol', '@Lukasz'], 'Fin de variété proche (2 sachets)',
              array['Réf. CBDOO : ' || p_ref, 'Sachets non vides : ' || v_non_vides],
              'Karol', 'Lukasz', 'log', 'Réassort à prévoir ' || p_ref, 'recommander');
    end if;
  end if;

  if v_non_vides = 0 then
    perform app.declencher_rupture(p_ref, 'dernier sachet scanné vide');
  elsif v_vendable <= 0 then
    perform app.declencher_rupture(p_ref, 'grammes vendables à 0');
  end if;
end;
$$;
