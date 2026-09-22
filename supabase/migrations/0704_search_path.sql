-- 0704_search_path.sql
-- Wave 5, finding 10 of docs/review-wave4.md.
--
-- 0200, 0401, 0501 and 0601 pin `search_path` to `public, pg_catalog`. 0300 pinned it to
-- `public` alone on all 38 of its functions, and its three internal helpers pinned nothing
-- at all. Harmless today, because Postgres searches pg_catalog first whatever the setting
-- says, but naming pg_catalog is what makes that guarantee explicit rather than implicit,
-- and an implicit guarantee is the one somebody reorders.
--
-- Done with `alter function` rather than by retyping 38 bodies, for the same reason 0702
-- wraps rather than copies: the smallest statement that states the intent. The sweep is
-- driven off pg_proc, so it catches whatever is still divergent at the moment it runs,
-- including the handful 0701 and 0702 already replaced (those are no-ops here).
--
-- app.aujourd_hui() is deliberately left alone: it pins `app, pg_catalog`, which is the
-- same convention applied to the schema it actually reads.
--
-- Forward only: no existing migration is edited. Never an em dash.

do $sweep$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as sig
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'app')
       and p.prokind = 'f'
       and (
         p.proconfig is null
         or exists (
           select 1 from unnest(p.proconfig) c
            where c like 'search_path=%' and c <> 'search_path=public, pg_catalog'
              and c <> 'search_path=app, pg_catalog'
         )
       )
  loop
    execute format('alter function %s set search_path = public, pg_catalog', r.sig);
  end loop;
end;
$sweep$;

-- Proof, in the migration itself: nothing in public or app is left unpinned or pinned to
-- a search path that omits pg_catalog.
do $verif$
declare
  v_reste int;
begin
  select count(*) into v_reste
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'app')
     and p.prokind = 'f'
     and not exists (
       select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) c
        where c in ('search_path=public, pg_catalog', 'search_path=app, pg_catalog')
     );
  if v_reste > 0 then
    raise exception '% fonction(s) sans search_path épinglé', v_reste;
  end if;
end;
$verif$;
