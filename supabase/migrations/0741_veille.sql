-- 0741_veille.sql
-- Wave 14, docs/gaps.md P1-7: the server watchdog's database half.
--
-- deploy/veille/lumecav-veille.sh runs every 10 minutes on the VPS (cron, as root) and
-- checks the disk, the nightly backups, the containers, the site, the certificate, the
-- daily pg_cron job, the OCR webhook, two-factor enrolment and the weekly restore drill.
-- It always writes a local state file and syslog; when the database answers it also records
-- every check here, through app.veille_noter(), so Admin sees the open alerts in the CRM.
--
-- Owner default for wave 14: server alerts go to Admin in the CRM, and to Slack only once the
-- watchdog's own incoming webhook (VEILLE_SLACK_WEBHOOK in /etc/lumecav/veille.env) is set:
-- the CRM's Slack bot (0730, through n8n) does not carry them. Admin is a technical account and never owns a task (src/domain/constants.ts),
-- so the alerts are not tasks and stay out of Mon poste: public.veille_alertes() feeds a
-- banner under the top bar (src/components/AlertesServeur.tsx) for whoever may modify screen
-- S (Accès), which the seeded matrix gives to Admin alone. The gate is the matrix, never a
-- role name (decision C2).
--
-- Transitions are not written to public.journal: the Journal is the business audit trail
-- and Lukasz reads it, while the default sends server alerts to Admin only. Their history
-- is in syslog on the VPS (journalctl -t lumecav-veille) and in the Slack channel once the
-- webhook is set.
--
-- 1. app.veille: one row per check, its current state and since when.
-- 2. app.veille_noter(): the only writer. Upsert, keeps `depuis` while the state holds,
--    returns whether the state changed, and drops rows no run has refreshed for a day (a
--    check that was removed or switched off must not leave a ghost alert).
-- 3. public.veille_alertes(): the open alerts for screen S modifiers in a session that passed
--    its second factor (aal2, as every S-gated RPC since 0715 and 0740: the rows name backup
--    files, containers and the accounts without 2FA), plus one synthetic row 'veille' when no
--    run has reported for 30 minutes (cron or the script died), or when none ever reported on
--    the real clock (the cron file was never installed, or every write fails). A row is shown
--    only while a run refreshed it within the hour, so a dead watchdog shows its own alert,
--    not stale ones. The simulated clock (local dev, no watchdog) stays quiet.
--
-- Idempotent: re-applied by psql while iterating. `create or replace` keeps grants, which
-- are re-stated anyway the way 0717 expects (no PUBLIC, no anon, one grant per caller).
-- Never an em dash.

/* ---------- 1. the table ---------- */

create table if not exists app.veille (
  cle    text primary key,
  etat   text not null,
  titre  text not null,
  detail text not null default '',
  depuis timestamptz not null default now(),
  maj_le timestamptz not null default now(),
  constraint veille_cle_format check (cle ~ '^[a-z][a-z0-9_]{0,39}$'),
  constraint veille_etat_valeur check (etat in ('ok', 'alerte', 'critique'))
);

comment on table app.veille is
  'Server watchdog (deploy/veille/lumecav-veille.sh, 0741): one row per check with its current '
  'state. Written only through app.veille_noter(), read by clients only through '
  'public.veille_alertes(). Not business data: nettoyage-test and the Journal ignore it.';
comment on column app.veille.depuis is
  'When the current etat started. Kept while the same etat is reported again.';
comment on column app.veille.maj_le is
  'Last run that reported this check. A row not refreshed for a day is dropped.';

revoke all on table app.veille from public, anon, authenticated;

/* ---------- 2. the writer ---------- */

create or replace function app.veille_noter(p_cle text, p_etat text, p_titre text, p_detail text default '')
  returns boolean
  language plpgsql
  security definer
  set search_path = app, pg_catalog
as $$
declare
  v_avant text;
begin
  if p_cle is null or p_cle !~ '^[a-z][a-z0-9_]{0,39}$' then
    raise exception 'veille : clé invalide' using errcode = '22023';
  end if;
  if p_etat is null or p_etat not in ('ok', 'alerte', 'critique') then
    raise exception 'veille : état invalide (ok, alerte ou critique)' using errcode = '22023';
  end if;

  select v.etat into v_avant from app.veille v where v.cle = p_cle for update;

  insert into app.veille as v (cle, etat, titre, detail, depuis, maj_le)
  values (p_cle, p_etat, left(coalesce(nullif(btrim(p_titre), ''), p_cle), 200),
          left(coalesce(p_detail, ''), 1000), now(), now())
  on conflict (cle) do update
     set etat   = excluded.etat,
         titre  = excluded.titre,
         detail = excluded.detail,
         depuis = case when v.etat = excluded.etat then v.depuis else excluded.depuis end,
         maj_le = excluded.maj_le;

  delete from app.veille v where v.maj_le < now() - interval '1 day';

  return v_avant is distinct from p_etat;
end;
$$;

comment on function app.veille_noter(text, text, text, text) is
  'Records one watchdog check (0741). Returns true when the state changed (first report '
  'included). Called by deploy/veille/lumecav-veille.sh as postgres through docker exec; '
  'never by a client.';

-- 0716 / 0719 convention for app functions no policy or view calls.
revoke execute on function app.veille_noter(text, text, text, text) from public, anon, authenticated;
grant execute on function app.veille_noter(text, text, text, text) to service_role;

/* ---------- 3. the reader ---------- */

create or replace function public.veille_alertes()
  returns table (cle text, etat text, titre text, detail text, depuis timestamptz, maj_le timestamptz)
  language plpgsql
  stable
  security definer
  set search_path = app, pg_catalog
as $$
#variable_conflict use_column
declare
  v_dernier timestamptz;
  v_reel    boolean;
begin
  if not coalesce(app.peut_modifier('S'), false) then
    raise exception 'Non autorisé sur l''écran S' using errcode = '42501';
  end if;
  -- After the screen check, as in 0715: a role without S keeps its usual refusal.
  perform app.exiger_aal2();

  select max(v.maj_le) into v_dernier from app.veille v;
  v_reel := coalesce((select h.reel from app.horloge h limit 1), false);

  return query
    select a.cle, a.etat, a.titre, a.detail, a.depuis, a.maj_le
      from (
        select 0 as rang, 'veille'::text as cle, 'alerte'::text as etat,
               'La veille du serveur ne répond plus'::text as titre,
               ('Dernier passage le '
                 || to_char(v_dernier at time zone 'Europe/Paris', 'DD/MM/YYYY à HH24:MI')
                 || '. Vérifier le cron lumecav-veille sur le serveur.')::text as detail,
               v_dernier as depuis, v_dernier as maj_le
         where v_dernier is not null and v_dernier < now() - interval '30 minutes'
        union all
        select 0, 'veille', 'alerte',
               'La veille du serveur n''a jamais rendu compte',
               'Aucun passage enregistré. Vérifier /etc/cron.d/lumecav-veille et lancer '
                 || '/opt/lumecav/bin/lumecav-veille.sh --verbeux sur le serveur.',
               null::timestamptz, null::timestamptz
         where v_dernier is null and v_reel
        union all
        select case v.etat when 'critique' then 1 else 2 end, v.cle, v.etat, v.titre, v.detail, v.depuis, v.maj_le
          from app.veille v
         where v.etat <> 'ok' and v.maj_le > now() - interval '1 hour'
      ) a
     order by a.rang, a.depuis, a.cle;
end;
$$;

comment on function public.veille_alertes() is
  'Open server alerts (0741) for the banner under the top bar. Refused unless the caller may '
  'modify screen S (Accès), which the seeded matrix gives to Admin only, and then unless the '
  'session is aal2 (MFA requise). The synthetic ''veille'' row (no run for 30 minutes, or none '
  'ever on the real clock) comes first, then critique, then alerte, oldest first.';

revoke execute on function public.veille_alertes() from public, anon;
grant execute on function public.veille_alertes() to authenticated, service_role;
