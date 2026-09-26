-- 0723_acces_ferme_par_defaut.sql
-- docs/gaps.md P1-13.
--
-- app.peut_voir and app.peut_modifier returned NULL, not false, when the caller has no
-- profil row (app.role() is NULL) or no acces row for the screen (app.niveau() is NULL).
-- Every RPC guard is written `if not app.peut_modifier(...) then raise`, and `not NULL`
-- is NULL, so the guard did not fire: access failed open. RLS policies were not affected
-- (a NULL policy result already hides the row). Signup is closed, so this was reachable
-- only through an auth user created without a profil, or a missing acces row.
--
-- Proof, as `authenticated` with a sub that has no profil: both returned NULL before this
-- migration and return false after it. `create or replace` keeps the grants from 0716.

create or replace function app.peut_voir(ecran character)
returns boolean language sql stable security definer
set search_path = public, pg_catalog as $$
  select coalesce(
    app.role() = 'Admin'::public.role_app
      or app.niveau($1) in ('voir'::public.niveau_acces, 'modifier'::public.niveau_acces),
    false)
$$;

create or replace function app.peut_modifier(ecran character)
returns boolean language sql stable security definer
set search_path = public, pg_catalog as $$
  select coalesce(
    app.role() = 'Admin'::public.role_app
      or app.niveau($1) = 'modifier'::public.niveau_acces,
    false)
$$;
