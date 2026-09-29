-- 0732_relances.sql
-- Wave 14, P1-3 and the step 93 threshold of P3-7: the three automatic reminders.
--
-- Nothing ever created them. The task types retard (step 24), facture_manquante (step 25)
-- and relance_fiche (step 93) were only ever closed (c_corriger_paiement, c_facture, the
-- OCR path, the k_* RPCs), and the client already maps each of them to its step
-- (src/domain/parcours.ts KIND_PAR_TYPE_TACHE). The reference is the mockup's A.nextDay
-- (crm-lumecav-maquette-31.html lines 676 to 713) and the spec cards:
--   24  "Message Slack #achats @Karol @Lukasz le lendemain de Livraison attendue, puis tous
--       les 2 jours. Une tâche Livraison en retard chez Karol et chez Lukasz."
--       "Réception en cours : badge retiré, relances stoppées. Annulée : rien."
--   25  "Colis reçu et toujours pas de Facture (fichier) à J+1 : rappel à Karol et Lukasz,
--       puis tous les 2 jours tant qu'elle manque."
--   93  "Relance 1 jour" (Saad lane; the automatic card's "12 h" cannot be represented on a
--       date column, and the kanban already turns orange at 1 day): the day after the
--       status stopped moving, then every 2 days, to the person the spec lists per status.
--
-- 1. app.relance_due(depuis, jour): the one cadence rule, the day after then every 2 days.
--    src/domain/delais.ts relanceDue() is the same rule and tests/relances.test.ts holds
--    the two to the same answers.
-- 2. app.job_relances(): the daily check. Same-day idempotent: each reminder first looks
--    for its own Journal row of the day, so a second run the same day writes nothing.
--    Tasks go through app.notifier's on conflict do nothing (decision C5, "jamais deux
--    tâches identiques ouvertes"): while a reminder task is open a new reminder day only
--    queues the Slack row; after Fait, the next reminder day opens a new task.
--    Step 93 reminds every sheet not Terminé, a new product ruled Retour fournisseur
--    included: spec card 74 opens its "Fiche à rédiger" task like any other (review fix,
--    see 0733), and the mockup's A.nextDay walks every sheet.
--    Each loop locks the row it reminds about (FOR UPDATE ... SKIP LOCKED): a relier, a
--    cancellation or a sheet status change in flight is skipped rather than reminded on a
--    state it is about to leave (its trigger could not close a task created after it ran);
--    one that commits first is re-checked against the loop's WHERE by the lock itself. A
--    skipped row is reminded on its next reminder day if its reason still holds.
-- 3. Two triggers close a reminder as soon as its reason goes away:
--    commande leaving Payé / Expédié for Réception en cours, Clôturée or Annulée closes
--    retard (relier closes only 'colis'); Annulée also closes facture_manquante;
--    a product sheet changing status closes its relance_fiche (k_nom_valide closed only
--    'nom', k_corriger_fiche nothing).
-- 4. app.jobs_quotidiens() (the pg_cron job, real clock) and public.jour_suivant_impl()
--    (the simulated clock) run it. Bodies copied from 0720; only the call is new. The cron
--    schedule does not change. In jobs_quotidiens the call runs in its own block: a failing
--    reminder is rolled back alone, raised as a warning and written to the Journal, and
--    the stock alerts of steps 107, 108 and 110 of that morning still commit. Jour suivant
--    lets an error through: the person who clicked sees it and the day does not move.
-- 5. Step 29: reception.transporteur accepts DPD, UPS, DHL and MONDIAL RELAY besides the
--    three carriers of 0004 (owner default, wave 14).
--
-- A reminder is a notification row plus a Mon poste task. Nothing reaches Slack until the
-- Slack drain is switched on (wave 14 P0-1), and that drain skips the backlog queued before
-- activation.
--
-- Idempotent: create or replace keeps grants and owners; triggers and the check are dropped
-- then created.
-- No function body contains the host date keyword (0707 / 0720 scan prosrc for it).

/* ---------- 1. the cadence ---------- */

create or replace function app.relance_due(p_depuis date, p_jour date)
  returns boolean
  language sql
  immutable
  set search_path = pg_catalog
as $$
  select p_depuis is not null and p_jour is not null
     and p_jour - p_depuis >= 1 and (p_jour - p_depuis - 1) % 2 = 0
$$;

comment on function app.relance_due(date, date) is
  'Steps 24, 25, 93: true on the day after p_depuis, then every 2 days. Same rule as '
  'src/domain/delais.ts relanceDue() (0732).';

revoke execute on function app.relance_due(date, date) from public, anon, authenticated;
grant execute on function app.relance_due(date, date) to service_role;

/* ---------- 2. the daily check ---------- */

create or replace function app.job_relances()
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_j     date := app.aujourd_hui();
  r       record;
  v_qui   public.role_app;
  v_jours integer;
  v_nom   text;
begin
  /* Step 24: paid, not received, past Livraison attendue. */
  for r in
    select c.id, c.date_paiement, c.livraison_attendue, c.tracking, c.tracking_capture, f.nom as fournisseur
      from public.commande c
      left join public.fournisseur f on f.id = c.fournisseur_id
     where c.statut in ('Payé', 'Expédié')
       and app.relance_due(c.livraison_attendue, v_j)
     order by c.id
       for update of c skip locked
  loop
    continue when exists (
      select 1 from public.journal j
       where j.cmd_id = r.id and j.col = '24' and j.quand = v_j and j.quoi = 'Relance livraison en retard');

    perform app.notifier(
      '24', '#achats', array['@Karol', '@Lukasz'], 'Livraison en retard',
      array[
        'Fournisseur : ' || coalesce(r.fournisseur, ''),
        'Payée le : ' || coalesce(to_char(r.date_paiement, 'DD/MM/YYYY'), '')
          || ', Livraison attendue : ' || to_char(r.livraison_attendue, 'DD/MM/YYYY'),
        'Tracking : ' || coalesce(nullif(r.tracking, ''), case when r.tracking_capture is not null then 'capture jointe' end, ''),
        'N° commande : ' || r.id
      ],
      'Karol', 'Lukasz', 'Livraison en retard ' || r.id, 'retard',
      r.id, null, null, null, jsonb_build_object('screen', 'C', 'arg', r.id), v_j);

    perform app.jl('Commande ' || r.id, 'Relance livraison en retard', '',
      (v_j - r.livraison_attendue) || ' j de retard', '24', v_j, 'Automatique'::public.acteur, r.id);
  end loop;

  /* Step 25: received, no invoice file, a line still marked without invoice. */
  for r in
    select c.id, c.montant, c.date_reception, f.nom as fournisseur
      from public.commande c
      left join public.fournisseur f on f.id = c.fournisseur_id
     where c.statut <> 'Annulée'
       and c.facture_fichier is null
       and app.relance_due(c.date_reception, v_j)
       and exists (select 1 from public.ligne l where l.cmd_id = c.id and l.facture_presente = 'Non')
     order by c.id
       for update of c skip locked
  loop
    continue when exists (
      select 1 from public.journal j
       where j.cmd_id = r.id and j.col = '25' and j.quand = v_j and j.quoi = 'Rappel facture manquante');

    perform app.notifier(
      '25', '#achats', array['@Karol', '@Lukasz'], 'Facture manquante',
      array[
        'Fournisseur : ' || coalesce(r.fournisseur, ''),
        'Montant : ' || coalesce(replace(to_char(r.montant, 'FM999999990.00'), '.', ',') || ' €', 'non lu'),
        'Date réception : ' || to_char(r.date_reception, 'DD/MM/YYYY'),
        'N° commande : ' || r.id
      ],
      'Karol', 'Lukasz', 'Facture manquante ' || r.id, 'facture_manquante',
      r.id, null, null, null, jsonb_build_object('screen', 'C', 'arg', r.id), v_j);

    perform app.jl('Commande ' || r.id, 'Rappel facture manquante', '',
      (v_j - r.date_reception) || ' j après réception', '25', v_j, 'Automatique'::public.acteur, r.id);
  end loop;

  /* Step 93: a product sheet whose status has not moved. */
  for r in
    select fp.ligne_id, fp.statut, fp.statut_depuis, l.cmd_id, l.ref_cbdoo, l.batch, l.ref_fournisseur,
           np.nom as nom_propose
      from public.fiche_produit fp
      join public.ligne l on l.id = fp.ligne_id
      join public.commande c on c.id = l.cmd_id
      left join public.nom_propose np on np.id = l.nom_propose_id
     where fp.statut <> 'Terminé'
       and c.statut <> 'Annulée'
       and app.relance_due(fp.statut_depuis, v_j)
     order by l.cmd_id, fp.ligne_id
       for update of fp skip locked
  loop
    continue when exists (
      select 1 from public.journal j
       where j.ligne_id = r.ligne_id and j.col = '93' and j.quand = v_j and j.quoi = 'Relance fiche produit');

    -- "Personne relancée selon le statut" (column 93). src/domain/constants.ts RELANCE_FICHE.
    v_qui := case when r.statut in ('Caractéristiques remplies', 'Nom validé') then 'Gauthier' else 'Karol' end;
    v_jours := v_j - r.statut_depuis;
    v_nom := coalesce(r.nom_propose, r.ref_fournisseur);

    perform app.notifier(
      '93', '#produits', array['@' || v_qui::text], 'Thread ' || v_nom,
      array['Relance : statut ' || r.statut::text || ' depuis ' || v_jours || ' jour'
            || case when v_jours > 1 then 's' else '' end || ', ' || v_qui::text || ' à toi'],
      v_qui, null, 'Relance fiche ' || v_nom || ' : ' || r.statut::text, 'relance_fiche',
      r.cmd_id, r.ligne_id, null, null,
      jsonb_build_object('route', '/produits', 'params', jsonb_build_object('ligne', r.ligne_id)), v_j);

    perform app.jl('Fiche produit ' || coalesce(r.ref_cbdoo, r.batch, r.ref_fournisseur), 'Relance fiche produit', '',
      r.statut::text || ' depuis ' || v_jours || ' j, ' || v_qui::text, '93', v_j, 'Automatique'::public.acteur,
      r.cmd_id, null, r.ligne_id);
  end loop;
end;
$$;

comment on function app.job_relances() is
  'Steps 24, 25 and 93, the daily reminders (0732). Run by app.jobs_quotidiens() (real clock) '
  'and public.jour_suivant_impl() (simulated clock). Same-day idempotent through its own '
  'Journal rows; tasks deduped by tache_ouverte_unique (C5).';

-- 0716 convention: an app function no policy or view calls.
revoke execute on function app.job_relances() from public, anon, authenticated;
grant execute on function app.job_relances() to service_role;

/* ---------- 3. a reminder closes when its reason goes away ---------- */

-- Step 24, "Réception en cours : badge retiré, relances stoppées". relier moves the order to
-- Réception en cours and closes only 'colis'. c_corriger_paiement (Payé back to Vérifié)
-- closes retard itself and records the tasks for its own Retour, so that transition is left
-- to it. Annulée also ends the invoice reminder.
create or replace function app.commande_relances_fin()
  returns trigger
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
begin
  if old.statut in ('Payé', 'Expédié') and new.statut in ('Réception en cours', 'Clôturée', 'Annulée') then
    perform app.fermer_taches(new.id, array['retard'],
      case when new.statut = 'Réception en cours' then 'Colis reçu' else 'Commande ' || new.statut::text end,
      app.aujourd_hui());
  end if;
  if new.statut = 'Annulée' then
    perform app.fermer_taches(new.id, array['facture_manquante'], 'Commande Annulée', app.aujourd_hui());
  end if;
  return null;
end;
$$;

revoke execute on function app.commande_relances_fin() from public, anon, authenticated;

drop trigger if exists commande_relances_fin on public.commande;
create trigger commande_relances_fin
  after update of statut on public.commande
  for each row
  when (old.statut is distinct from new.statut)
  execute function app.commande_relances_fin();

-- Step 93: the reminder is about a status that has now moved (a k_* step forward, or a
-- Corriger back). Journaled as Automatique like every task closure (PLAN.md section 5).
create or replace function app.fiche_relance_fin()
  returns trigger
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  t record;
  v_j date := app.aujourd_hui();
begin
  for t in
    update public.tache
       set ouverte = false, retiree_le = v_j, raison = 'Statut fiche produit : ' || new.statut::text
     where ouverte and type = 'relance_fiche' and ligne_id = new.ligne_id
    returning pour, titre, cmd_id, ligne_id
  loop
    perform app.jl('Mon poste de ' || t.pour::text, 'Tâche retirée : ' || t.titre, 'ouverte',
      'Statut fiche produit : ' || new.statut::text, '93', v_j, 'Automatique'::public.acteur,
      t.cmd_id, null, t.ligne_id);
  end loop;
  return null;
end;
$$;

revoke execute on function app.fiche_relance_fin() from public, anon, authenticated;

drop trigger if exists fiche_relance_fin on public.fiche_produit;
create trigger fiche_relance_fin
  after update of statut on public.fiche_produit
  for each row
  when (old.statut is distinct from new.statut)
  execute function app.fiche_relance_fin();

/* ---------- 4. who runs the check ---------- */

-- Body of 0720 section 3; only the job_relances call is new.
create or replace function public.jour_suivant_impl()
  returns date
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_nouveau date;
begin
  if app.role() is null then
    raise exception 'Connexion requise' using errcode = '42501';
  end if;

  if coalesce((select reel from app.horloge limit 1), false) then
    raise exception 'Horloge réelle : la date suit le calendrier, rien à avancer' using errcode = 'P0001';
  end if;

  update app.horloge set aujourd_hui = aujourd_hui + 1 returning aujourd_hui into v_nouveau;

  perform app.job_a_ramener();
  perform app.job_a_recommander();
  perform app.job_box_produit_touche();
  perform app.job_relances();

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values ('Simulation', v_nouveau, (clock_timestamp())::time, 'Horloge', 'Jour suivant',
          (v_nouveau - 1)::text, v_nouveau::text, '');

  return v_nouveau;
end;
$$;

-- Body of 0720 section 4; only the job_relances block is new.
create or replace function app.jobs_quotidiens()
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_erreur text;
begin
  -- On the simulated clock the date only moves through jour_suivant(), which runs the jobs
  -- itself: a cron run on top would fire them twice for the same simulated day.
  if not coalesce((select reel from app.horloge limit 1), false) then
    return;
  end if;

  perform app.job_a_ramener();
  perform app.job_a_recommander();
  perform app.job_box_produit_touche();

  -- 0732: the reminders roll back alone on an error; the stock alerts above still commit.
  begin
    perform app.job_relances();
  exception when others then
    get stacked diagnostics v_erreur = message_text;
    raise warning 'lumecav_jobs_quotidiens : relances non faites : %', v_erreur;
    perform app.jl('Contrôle quotidien', 'Relances non faites', '', left(v_erreur, 200), '',
      app.aujourd_hui(), 'Automatique'::public.acteur);
  end;
end;
$$;

comment on function app.jobs_quotidiens() is
  'Steps 107, 108, 110 (0720) and the reminders of steps 24, 25, 93 (0732), once a day through '
  'pg_cron (job lumecav_jobs_quotidiens). No-op on the simulated clock. Called by pg_cron as '
  'postgres, never by a client.';

revoke execute on function app.jobs_quotidiens() from public, anon, authenticated;
grant execute on function app.jobs_quotidiens() to service_role;
revoke all on function public.jour_suivant_impl() from public, anon, authenticated;

/* ---------- 5. step 29, the carriers a label can name ---------- */

-- Step 29 "Liste des transporteurs": CHRONOPOST, COLISSIMO, GLS (Lukasz, 18/09), plus DPD,
-- UPS, DHL and MONDIAL RELAY (owner default of wave 14, reversible). The check of 0004 held
-- the first three only, so a label read as DPD could not be stored at all. Same list as
-- src/domain/constants.ts TRANSPORTEURS; the n8n label schema must offer the same values
-- (anything else, or AUTRE, reaches f_photo_etiquette as null and screen F prints
-- "non reconnu"). Replaying this drops and re-adds the same constraint.
alter table public.reception drop constraint if exists reception_transporteur_check;
alter table public.reception add constraint reception_transporteur_check
  check (transporteur in ('CHRONOPOST', 'COLISSIMO', 'GLS', 'DPD', 'UPS', 'DHL', 'MONDIAL RELAY'));
