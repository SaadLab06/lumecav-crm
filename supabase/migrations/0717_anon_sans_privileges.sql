-- 0717_anon_sans_privileges.sql
-- SECURITY_AUDIT.md L-2 (and the public half of L-1).
--
-- anon held SELECT, INSERT, UPDATE, DELETE and TRUNCATE on most public tables, and
-- pg_default_acl handed anon ALL on every new table, sequence and function in public.
-- RLS was the only barrier: a future table created without it would have been
-- world-writable with the anon key the bundle ships. The CRM has no public page, so anon
-- needs nothing at all, and every function execute now has to be granted explicitly.
--
-- The explicit anon grants of 0002 (app.role, niveau, peut_voir, peut_modifier), 0501
-- (app.aujourd_hui, public.aujourd_hui) and 0006 (app.signe_mouvement) are covered by
-- 0716 for app and by the function revoke below for public.
--
-- authenticated keeps what 0712 left it; no function in public relies on the PUBLIC
-- default for authenticated (every RPC carries its own grant), so revoking PUBLIC is safe.

revoke all on all tables    in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke all on all functions in schema public from anon;
revoke execute on all functions in schema public from public;

alter default privileges for role postgres in schema public revoke all on tables    from anon;
alter default privileges for role postgres in schema public revoke all on sequences from anon;
alter default privileges for role postgres in schema public revoke all on functions from anon;
-- Review F9: a table added by a later migration must not be born writable (or truncatable,
-- which ignores RLS) by authenticated either; writes go through RPCs (0712).
alter default privileges for role postgres in schema public
  revoke insert, update, delete, truncate, references, trigger on tables from authenticated;
-- EXECUTE for PUBLIC is a global default (every function, every schema). A per-schema
-- ALTER DEFAULT PRIVILEGES cannot take it away, so it is revoked globally for postgres:
-- a new function in public or app is callable by nobody until a migration grants it,
-- which is already the convention (every RPC carries its own grant).
alter default privileges for role postgres revoke execute on functions from public;

-- supabase_admin's defaults in public say the same thing, but only a member of
-- supabase_admin may change them. Migrations run as postgres, which is not, so this is
-- attempted and skipped with a notice where it is not permitted.
do $$
begin
  execute 'alter default privileges for role supabase_admin in schema public revoke all on tables from anon';
  execute 'alter default privileges for role supabase_admin in schema public revoke all on sequences from anon';
  execute 'alter default privileges for role supabase_admin in schema public revoke all on functions from anon';
exception when insufficient_privilege then
  raise notice '0717: default privileges of supabase_admin left unchanged (not permitted as %)', current_user;
end;
$$;
