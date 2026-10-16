-- deploy/rehearsal-0745.sql
-- Dry run of migration 0745 (history of the bags brought back from the box, and its cancel
-- behind a code) against the LIVE database, inside one transaction that is rolled back:
-- nothing is kept, whatever happens. See docs/wave15/lukasz-retours.md.
--
-- Run from the laptop (Git Bash), output kept next to this file:
--   ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 "docker exec -i supabase-db psql -U postgres -P pager=off -v ON_ERROR_STOP=1" < deploy/rehearsal-0745.sql > deploy/rehearsal-0745.out 2>&1
-- Expected: one "OK ..." notice per check, no "FAIL", the final ROLLBACK, and the last query
-- answering 0 (0745 left nothing behind). ON_ERROR_STOP ends the run at the first FAIL; the
-- connection then closes without a commit, so a failed run keeps nothing either.
--
-- What it does, on real rows, as the real accounts (request.jwt.claims set the way PostgREST
-- sets them, as supabase/tests do):
--   1. applies 0745 (the block between the two markers is the migration file, verbatim:
--      tests/retours-box.test.ts checks it);
--   2. takes the first bag Au box that was never scanned to local, and a second one;
--   3. LUMECAV scans the first bag to local (public.m_scan_local, unchanged);
--   4. the history (m_retours_box) as Lukasz and as LUMECAV: the row, its box slot, newest first;
--   5. the refusals: wrong code, a bag never scanned, Gauthier (when the matrix gives him
--      neither Stock nor Scan), a second cancel, a bag emptied since;
--   6. Lukasz cancels with 123: bag back Au box with its slot, local_le and one more version,
--      scan marked annulé, Journal row, history row says so;
--   7. LUMECAV scans it again and cancels it himself, and his Retour then refuses to undo that.
-- Never an em dash.

begin;

-- ======================= 0745_retours_box.sql, verbatim, start =======================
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
-- ======================= 0745_retours_box.sql, verbatim, end =========================

/* ---------- helpers, temporary ---------- */

-- One expression as that account, the way PostgREST runs it: its text, 'ok' for a void, or
-- '<sqlstate>:<message>' on an error. Back to postgres afterwards, so the checks read
-- every row whatever RLS says.
create function pg_temp.comme(p_role text, p_sql text) returns text language plpgsql as $$
declare v_id uuid; v_res text;
begin
  select id into v_id from public.profil where role::text = p_role;
  if v_id is null then raise exception 'FAIL pas de compte % dans public.profil', p_role; end if;
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_id, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute 'select ' || p_sql into v_res;
  exception when others then
    v_res := sqlstate || ':' || sqlerrm;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return coalesce(nullif(v_res, ''), 'ok');
end $$;

create function pg_temp.verifier(p_ok boolean, p_quoi text) returns void language plpgsql as $$
begin
  if p_ok is distinct from true then raise exception 'FAIL %', p_quoi; end if;
  raise notice 'OK %', p_quoi;
end $$;

create function pg_temp.egal(p_obtenu text, p_attendu text, p_quoi text) returns void language plpgsql as $$
begin
  if p_obtenu is distinct from p_attendu then
    raise exception 'FAIL % : obtenu [%], attendu [%]', p_quoi, p_obtenu, p_attendu;
  end if;
  raise notice 'OK % [%]', p_quoi, p_obtenu;
end $$;

-- The newest history row of a bag as seen by that account, as one line.
create function pg_temp.ligne(p_role text, p_sachet text) returns text language sql as $$
  select pg_temp.comme(p_role, format(
    $f$(select concat_ws('|', qui, coalesce(ref_cbdoo, '-'), coalesce(batch, '-'), coalesce(emplacement_box, '-'),
                         lieu, coalesce(annule_qui, '-'), (annule_le is not null)::text)
          from public.m_retours_box() where sachet_id = %L order by id desc limit 1)$f$, p_sachet))
$$;

/* ---------- the rows used, read before anything moves ---------- */

-- The two first bags Au box (not special) that have no scan to local in action_log.
create temp table r_sacs as
select row_number() over (order by s.id) as n, s.id, s.ref_cbdoo, s.batch, s.emplacement, s.local_le, s.version
  from public.sachet s
 where s.lieu = 'Au box' and s.special is null
   and not exists (select 1 from public.action_log a
                    where a.action = 'm_scan_local' and a.scope_type = 'sachet' and a.scope_id = s.id)
 order by s.id
 limit 2;

select pg_temp.verifier((select count(*) = 2 from r_sacs), 'deux sachets Au box jamais ramenés : '
  || (select string_agg(id || ' (' || coalesce(ref_cbdoo, 'sans Réf. CBDOO') || ', emplacement '
                        || coalesce(emplacement, 'aucun') || ')', ', ' order by n) from r_sacs));
select pg_temp.verifier(app.peut_modifier_role('LUMECAV', 'M'), 'la matrice donne Scan (M) modifier à LUMECAV');
select pg_temp.verifier(app.peut_modifier_role('Lukasz', 'L'), 'la matrice donne Stock (L) modifier à Lukasz');
select pg_temp.verifier((select count(*) = 1 from app.reglage_retour_box
                          where code_hash = extensions.crypt('123', code_hash) and code_hash <> '123'),
  'le code 123 est en place, haché (bcrypt)');

/* ---------- 3. LUMECAV brings the first bag back ---------- */

select pg_temp.egal(pg_temp.comme('LUMECAV', format($$public.m_scan_local(%L) ->> 'refus'$$, (select id from r_sacs where n = 1))),
  'false', 'LUMECAV ramène le sachet 1 au local');
select pg_temp.egal((select s.lieu from public.sachet s join r_sacs r on r.id = s.id and r.n = 1),
  'En stock local', 'le sachet 1 est En stock local');

/* ---------- 4. the history ---------- */

select pg_temp.egal(pg_temp.ligne('Lukasz', (select id from r_sacs where n = 1)),
  (select concat_ws('|', 'LUMECAV', coalesce(ref_cbdoo, '-'), coalesce(batch, '-'), coalesce(emplacement, '-'),
                    'En stock local', '-', 'false') from r_sacs where n = 1),
  'Lukasz lit la ligne du sachet 1 : qui, Réf. CBDOO, batch, emplacement au box, lieu, pas annulé');
select pg_temp.egal(pg_temp.comme('LUMECAV', $$(select (array_agg(id) = array_agg(id order by id desc))::text
                                                  from public.m_retours_box())$$),
  'true', 'LUMECAV lit l historique, le plus récent d abord');
select pg_temp.egal(pg_temp.comme('LUMECAV', format(
    $$(select (le = (now() at time zone 'Europe/Paris')::date and heure ~ '^\d\d:\d\d$')::text
         from public.m_retours_box() where sachet_id = %L)$$, (select id from r_sacs where n = 1))),
  'true', 'date du jour et heure HH:MI de Paris');

/* ---------- 5. refusals ---------- */

select pg_temp.egal(pg_temp.comme('Lukasz', format($$public.m_annuler_retour(%L, '999')::text$$, (select id from r_sacs where n = 1))),
  '28P01:Code incorrect', 'mauvais code refusé');
select pg_temp.egal(pg_temp.comme('Lukasz', format($$public.m_annuler_retour(%L, '123')::text$$, (select id from r_sacs where n = 2))),
  'P0002:Aucun retour du box à annuler pour ce sachet', 'sachet 2, jamais ramené : refusé');
-- Gauthier holds neither Stock nor Scan in the seeded matrix; skipped if Admin gave him one.
create temp table r_gauthier as
select exists (select 1 from public.acces where role = 'Gauthier' and ecran in ('L', 'M') and niveau <> 'rien') as a_l_ou_m;
select pg_temp.egal(
  case when (select a_l_ou_m from r_gauthier) then 'sauté'
       else pg_temp.comme('Gauthier', format($$public.m_annuler_retour(%L, '123')::text$$, (select id from r_sacs where n = 1)))
            || ' / ' || pg_temp.comme('Gauthier', $$(select count(*) from public.m_retours_box())::text$$) end,
  case when (select a_l_ou_m from r_gauthier) then 'sauté'
       else '42501:Réservé à Scan (M) ou Stock (L) / 42501:Réservé à Stock (L) ou Scan (M)' end,
  'Gauthier (ni Stock ni Scan) : annulation et historique refusés');
select pg_temp.egal((select lieu from public.sachet where id = (select id from r_sacs where n = 1)),
  'En stock local', 'les refus n ont pas touché au sachet 1');

/* ---------- 6. Lukasz cancels with 123 ---------- */

select pg_temp.egal(pg_temp.comme('Lukasz', format($$public.m_annuler_retour(%L, '123')::text$$, (select id from r_sacs where n = 1))),
  'ok', 'Lukasz annule le retour du sachet 1 avec 123');
select pg_temp.egal((select concat_ws('|', s.lieu, coalesce(s.emplacement, '-'), coalesce(s.local_le::text, '-'), s.version::text)
                       from public.sachet s where s.id = (select id from r_sacs where n = 1)),
  (select concat_ws('|', 'Au box', coalesce(emplacement, '-'), coalesce(local_le::text, '-'), (version + 2)::text) from r_sacs where n = 1),
  'sachet 1 remis Au box, même emplacement, même local_le, version + 2 (le scan puis l annulation)');
select pg_temp.verifier((select annule_le is not null and annule_par = (select id from public.profil where role = 'Lukasz')
                           from public.action_log
                          where action = 'm_scan_local' and scope_id = (select id from r_sacs where n = 1)
                          order by id desc limit 1),
  'le scan est marqué annulé par Lukasz dans action_log');
select pg_temp.verifier((select count(*) = 1 from public.journal
                          where objet = 'Sachet ' || (select id from r_sacs where n = 1)
                            and quoi = 'Retour du box annulé' and qui = 'Lukasz'),
  'une ligne Journal "Retour du box annulé" par Lukasz');
select pg_temp.egal(pg_temp.ligne('LUMECAV', (select id from r_sacs where n = 1)),
  (select concat_ws('|', 'LUMECAV', coalesce(ref_cbdoo, '-'), coalesce(batch, '-'), coalesce(emplacement, '-'),
                    'Au box', 'Lukasz', 'true') from r_sacs where n = 1),
  'l historique dit annulé, par Lukasz, et le sachet Au box');
select pg_temp.egal(pg_temp.comme('Lukasz', format($$public.m_annuler_retour(%L, '123')::text$$, (select id from r_sacs where n = 1))),
  '55000:Ce retour du box est déjà annulé', 'deuxième annulation refusée');

/* ---------- 7. LUMECAV again: scan, cancel himself, Retour refuses ---------- */

select pg_temp.egal(pg_temp.comme('LUMECAV', format($$public.m_scan_local(%L) ->> 'refus'$$, (select id from r_sacs where n = 1))),
  'false', 'LUMECAV ramène de nouveau le sachet 1');
select pg_temp.egal(pg_temp.comme('LUMECAV', format($$public.m_annuler_retour(%L, '123')::text$$, (select id from r_sacs where n = 1))),
  'ok', 'LUMECAV annule lui-même avec 123');
select pg_temp.egal(pg_temp.comme('LUMECAV', $$public.retour()$$),
  'P0001:Impossible: un retour annulé se refait en scannant le sachet de nouveau',
  'le Retour de LUMECAV ne défait pas l annulation');
select pg_temp.egal(pg_temp.comme('LUMECAV', format($$(select string_agg((annule_le is not null)::text, ',' order by id desc)
                                                       from public.m_retours_box() where sachet_id = %L)$$, (select id from r_sacs where n = 1))),
  'true,true', 'deux lignes pour le sachet 1, toutes deux annulées');

-- Emptied since: scanned once more, then marked Vide by hand (rolled back like everything).
select pg_temp.egal(pg_temp.comme('LUMECAV', format($$public.m_scan_local(%L) ->> 'refus'$$, (select id from r_sacs where n = 1))),
  'false', 'LUMECAV ramène le sachet 1 une troisième fois');
update public.sachet set lieu = 'Vide' where id = (select id from r_sacs where n = 1);
select pg_temp.egal(pg_temp.comme('Lukasz', format($$public.m_annuler_retour(%L, '123')::text$$, (select id from r_sacs where n = 1))),
  '55000:Impossible : ce sachet n''est plus En stock local (maintenant Vide)', 'sachet vidé depuis : refusé');

select 'Répétition 0745 : toutes les vérifications OK, ROLLBACK' as resultat;
rollback;

-- Nothing kept: answers 0.
select count(*) as objets_0745_restants
  from pg_proc where proname in ('m_retours_box', 'm_annuler_retour');
