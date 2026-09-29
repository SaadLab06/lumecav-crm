-- 0731_retention_historique.sql
-- docs/gaps.md P3-5 (wave 14): the two technical histories stop growing forever.
--
--   public.notification  the Slack outbox. A row delivered (sent_at) or given up
--                        (abandonne_le, 0730) more than 90 days ago is deleted. A pending row
--                        never is, however old.
--   public.action_log    the "Retour" undo stack. A row older than 6 months is deleted: for
--                        that person Retour then answers "Rien à annuler" instead of trying to
--                        undo a click from half a year ago. Its readers (retour, retour_etat,
--                        m_annuler_dernier) only ever take the newest rows.
--
-- Never touched: public.journal, the spec's Journal ("chaque changement, qui, quand, quoi",
-- append-only by 0009, kept forever), and public.tache (tasks are closed, never deleted).
-- Retention periods are the owner's wave 14 defaults, reversible: change the job's arguments.
--
-- Runs as its own pg_cron job, Sunday 04:30 UTC (after the 03:30 backup and the 04:00 daily
-- jobs), not inside app.jobs_quotidiens. When it deletes something it writes one Journal row
-- as Automatique, with no order, parcel or line, so no Retour refusal ever keys on it.
--
-- security definer owned by postgres: both tables FORCE row level security with no delete
-- policy, and postgres bypasses RLS. It reads no session, so pg_cron can run it.

create or replace function app.purger_historique(
  p_jours_notif  integer default 90,
  p_jours_action integer default 180
) returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_notif  integer;
  v_action integer;
begin
  -- A mistyped argument must not empty the history: at least a week, whatever is asked.
  if coalesce(p_jours_notif, 0) < 7 or coalesce(p_jours_action, 0) < 7 then
    raise exception 'purger_historique : au moins 7 jours de conservation (demandé % et %)',
      p_jours_notif, p_jours_action using errcode = '22023';
  end if;

  delete from public.notification n
   where n.sent_at < now() - make_interval(days => p_jours_notif)
      or (n.sent_at is null and n.abandonne_le < now() - make_interval(days => p_jours_notif));
  get diagnostics v_notif = row_count;

  delete from public.action_log a
   where a.created_at < now() - make_interval(days => p_jours_action);
  get diagnostics v_action = row_count;

  if v_notif + v_action > 0 then
    perform app.jl('Historique technique', 'Purge', '',
                   v_notif || ' messages Slack, ' || v_action || ' actions Retour',
                   '', app.aujourd_hui(), 'Automatique');
  end if;

  return jsonb_build_object('notifications', v_notif, 'actions_retour', v_action);
end;
$$;

comment on function app.purger_historique(integer, integer) is
  'Weekly retention (0731): Slack outbox rows delivered or abandoned more than p_jours_notif days ago, '
  'Retour undo rows older than p_jours_action days. Never the Journal, never tasks, never a pending message. '
  'Called by pg_cron (job lumecav_purge_historique) as postgres.';

-- 0716 convention for app functions no policy or view calls.
revoke execute on function app.purger_historique(integer, integer) from public, anon, authenticated;
grant execute on function app.purger_historique(integer, integer) to service_role;

-- Same guard as 0720 section 5: a stack without pg_cron still resets, with a notice.
-- cron.schedule with a job name replaces the job of that name, so a replay keeps one.
do $cron$
begin
  begin
    create extension if not exists pg_cron;
  exception when others then
    raise notice '0731: pg_cron indisponible (% %), purge hebdomadaire non planifiée', sqlstate, sqlerrm;
    return;
  end;

  perform cron.schedule('lumecav_purge_historique', '30 4 * * 0', 'select app.purger_historique();');
end;
$cron$;
