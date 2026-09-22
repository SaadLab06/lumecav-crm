-- ---------------------------------------------------------------------------
-- 0010_horloge.sql
--
-- The simulated clock, shared by every slice.
--
-- This started life inside 0501_rpc_stock.sql, where the stock slice needed it for
-- forecasts and the daily jobs. Reception (0300) and the cross-cutting slice (0601)
-- then adopted it, correctly: every business date in this app is a calendar date the
-- seed controls, not the host wall clock.
--
-- Migrations replay in filename order, so a helper 0300 calls cannot be defined in
-- 0501. Incremental applies hid that for a while because the objects already existed
-- in the running database. A clean `supabase db reset` fails on it immediately, which
-- is the argument for resetting from scratch rather than trusting a live database that
-- has been built up one apply at a time.
--
-- 0010 sorts after the 000x schema files and before the 02xx-06xx RPC files.
-- ---------------------------------------------------------------------------

create table app.horloge (
  id          boolean primary key default true,
  aujourd_hui date not null default '2026-09-13',
  constraint horloge_singleton check (id)
);

comment on table app.horloge is
  'One row. The simulated "today" every stock forecast and daily job reads, decoupled from '
  'the host wall clock so it matches the dates supabase/seed.sql ships. Advanced only by '
  'jour_suivant(), defined in 0501_rpc_stock.sql.';

insert into app.horloge (aujourd_hui) values ('2026-09-13');

create or replace function app.aujourd_hui()
  returns date
  language sql
  stable
  security definer
  set search_path = app, pg_catalog
as $$
  select aujourd_hui from app.horloge limit 1
$$;

comment on function app.aujourd_hui() is
  'security definer: app.horloge is an internal singleton with no per-row sensitivity '
  '(unlike mouvement/vente/sachet, which stay ordinary stable functions so RLS still '
  'applies to what they read), and authenticated has no direct grant on the app schema''s '
  'tables. Without this, every read helper that calls app.aujourd_hui() fails with '
  '"permission denied for table horloge" for anyone but postgres.';
