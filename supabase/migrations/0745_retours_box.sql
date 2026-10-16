-- 0745_retours_box.sql
-- Wave 15, Lukasz's requests of 2026-10-16 (docs/wave15/lukasz-retours.md), database half.
--
-- 1. public.m_retours_box(): the history of the bags brought back from the box. Every scan
--    on screen M, tab "Au local" (public.m_scan_local, latest body 0734) already writes one
--    action_log row: who, when, the bag, and an inverse that holds the box slot the bag left.
--    This reads those rows, newest first, with the bag's Réf. CBDOO, batch and place now.
--    Readable with Stock (L) or Scan (M), the two screens that show it. The history is as
--    long as action_log keeps rows: 6 months (weekly purge, 0731); the Journal keeps every
--    scan forever for Lukasz and Admin.
-- 2. public.m_annuler_retour(p_sachet_id, p_code): "Annuler" on a row of that history, behind
--    a code. Cancels the bag's latest scan to local: the scan's own inverse is applied (bag
--    back Au box with its box slot and local_le, flags and recommander tasks the scan cleared
--    restored), then one version bump, exactly what public.retour() does (0743). The scan's
--    action_log row is marked annulé, a Journal row "Retour du box annulé" is written, and the
--    cancel is logged as externe, like m_annuler_dernier (0706): scanning the bag again is how
--    it is redone. Allowed with Scan (M) or Stock (L) modifier.
--    Refused, in this order: wrong code, unknown bag, no scan to cancel, already cancelled,
--    bag no longer En stock local, bag changed since the scan (version, as Retour checks it).
-- 3. app.reglage_retour_box: one row, the bcrypt hash of that code (pgcrypto, schema
--    extensions, as the seed and deploy/remote-install.sh use it). Default code 123. No screen
--    changes it yet; Admin changes it on the VPS with one line:
--      update app.reglage_retour_box set code_hash = extensions.crypt('<nouveau code>', extensions.gen_salt('bf'));
--
-- Re-runnable. Never an em dash.

set local lock_timeout = '5s';

/* ---------- 3. the code ---------- */

create table if not exists app.reglage_retour_box (
  id        boolean primary key default true check (id),
  code_hash text not null
);
comment on table app.reglage_retour_box is
  '0745: one row, the bcrypt hash of the code m_annuler_retour asks for (default 123). Change it with: '
  'update app.reglage_retour_box set code_hash = extensions.crypt(''<code>'', extensions.gen_salt(''bf''));';
insert into app.reglage_retour_box (id, code_hash)
values (true, extensions.crypt('123', extensions.gen_salt('bf')))
on conflict (id) do nothing;
revoke all on table app.reglage_retour_box from public, anon, authenticated;

/* ---------- 1. the history ---------- */

create or replace function public.m_retours_box()
  returns table (
    id              bigint,
    le              date,
    heure           text,
    qui             text,
    sachet_id       text,
    ref_cbdoo       text,
    batch           text,
    emplacement_box text,
    lieu            text,
    annule_le       date,
    annule_qui      text
  )
  language plpgsql
  stable
  security definer
  set search_path = public, pg_catalog
as $$
#variable_conflict use_column
begin
  if not (app.peut_voir('L') or app.peut_voir('M')) then
    raise exception 'Réservé à Stock (L) ou Scan (M)' using errcode = '42501';
  end if;

  -- Paris date and time of the click (0720: the database TimeZone is Paris, said explicitly
  -- so a session TimeZone cannot shift it). emplacement_box is the slot the inverse puts back.
  return query
    select a.id,
           (a.created_at at time zone 'Europe/Paris')::date,
           to_char(a.created_at at time zone 'Europe/Paris', 'HH24:MI'),
           a.acteur_role::text,
           a.scope_id,
           s.ref_cbdoo,
           s.batch,
           a.inverse -> 'set' ->> 'emplacement',
           s.lieu,
           (a.annule_le at time zone 'Europe/Paris')::date,
           p.role::text
      from public.action_log a
      left join public.sachet s on s.id = a.scope_id
      left join public.profil p on p.id = a.annule_par
     where a.action = 'm_scan_local' and a.scope_type = 'sachet'
     order by a.id desc;
end;
$$;

comment on function public.m_retours_box() is
  '0745: the box to local scans (m_scan_local action_log rows, 6 months), newest first: date, heure, qui, '
  'bag, Réf. CBDOO, batch, the box slot it left, where it is now, and when and by whom it was cancelled. '
  'Stock (L) or Scan (M) voir.';

revoke execute on function public.m_retours_box() from public, anon;
grant execute on function public.m_retours_box() to authenticated, service_role;

/* ---------- 2. the cancel ---------- */

create or replace function public.m_annuler_retour(p_sachet_id text, p_code text)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_sachet public.sachet%rowtype;
  v_scan   public.action_log%rowtype;
begin
  if not (app.peut_modifier('M') or app.peut_modifier('L')) then
    raise exception 'Réservé à Scan (M) ou Stock (L)' using errcode = '42501';
  end if;

  -- No rate limit, no lockout: the code stops a mistaken tap, not an attacker. Whoever gets
  -- this far can already move the bag by scanning it.
  if not exists (select 1 from app.reglage_retour_box r
                  where r.code_hash = extensions.crypt(coalesce(p_code, ''), r.code_hash)) then
    raise exception 'Code incorrect' using errcode = '28P01';
  end if;

  -- Reference first, then the bag: the lock order of every stock writer (0729).
  v_sachet := app.verrouiller_sachet(p_sachet_id);
  if v_sachet.id is null then
    raise exception 'Sachet introuvable' using errcode = 'P0002';
  end if;

  -- The bag's latest scan. An older one is always cancelled already: the only way back to
  -- the box is cancelling the scan (here or with Retour).
  select * into v_scan
    from public.action_log
   where action = 'm_scan_local' and scope_type = 'sachet' and scope_id = v_sachet.id
   order by id desc
   limit 1;
  if not found then
    raise exception 'Aucun retour du box à annuler pour ce sachet' using errcode = 'P0002';
  end if;
  if v_scan.annule_le is not null then
    raise exception 'Ce retour du box est déjà annulé' using errcode = '55000';
  end if;
  if v_sachet.lieu <> 'En stock local' then
    raise exception 'Impossible : ce sachet n''est plus En stock local (maintenant %)', v_sachet.lieu
      using errcode = '55000';
  end if;
  if v_sachet.version <> coalesce(v_scan.scope_version, -1) + 1 then
    raise exception 'Impossible : le sachet a changé depuis ce scan' using errcode = '55000';
  end if;

  -- What public.retour() does with the same row: its inverse, then one version bump.
  perform app.appliquer_inverse(v_scan.inverse);
  perform app.scope_bump('sachet', v_sachet.id);

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Sachet ' || v_sachet.id, 'Retour du box annulé',
          'En stock local' || coalesce(' · ' || v_sachet.emplacement, ''),
          'Au box' || coalesce(' · ' || (v_scan.inverse -> 'set' ->> 'emplacement'), ''), '95');

  update public.action_log
     set annule_le = now(), annule_par = auth.uid()
   where id = v_scan.id;

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, externe)
  values (auth.uid(), app.role(), 'm_annuler_retour', 'sachet', v_sachet.id,
          'un retour annulé se refait en scannant le sachet de nouveau');
end;
$$;

comment on function public.m_annuler_retour(text, text) is
  '0745: cancels the bag''s latest box to local scan behind the code of app.reglage_retour_box: the scan''s '
  'inverse, one version bump, scan marked annulé, Journal "Retour du box annulé". Scan (M) or Stock (L) modifier.';

revoke execute on function public.m_annuler_retour(text, text) from public, anon;
grant execute on function public.m_annuler_retour(text, text) to authenticated, service_role;

notify pgrst, 'reload schema';
