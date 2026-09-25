-- 0716_app_execute_moindre_privilege.sql
-- SECURITY_AUDIT.md L-1.
--
-- 28 SECURITY DEFINER functions in schema app were executable by anon through the PUBLIC
-- default (app.jl as anon wrote a Journal row in the audit's local test), and anon held
-- USAGE on app. app is not an exposed schema, so this was not reachable through the API,
-- but it was one misconfiguration away.
--
-- After this file, authenticated may execute exactly the app functions that run with the
-- caller's own privileges, i.e. the ones called directly by a policy, a view or an
-- invoker function the client can reach:
--   role, niveau, peut_voir, peut_modifier   RLS policies and the *_lisible views
--   fichier_lisible                          storage.objects policies (0710)
--   aujourd_hui                              public.aujourd_hui() is SECURITY INVOKER
--   signe_mouvement                          public.v_stock_ref is security_invoker
--   sans_qui_quand                           the *_lisible views (0713, review F1)
-- (pg_policies references exactly role, peut_voir, peut_modifier, fichier_lisible;
-- niveau is kept because peut_voir / peut_modifier are its documented callers.)
-- Everything else in app is only ever called from inside SECURITY DEFINER RPCs, which
-- run as their owner and need no grant. service_role keeps what it had through PUBLIC.

revoke execute on all functions in schema app from public, anon, authenticated;
revoke usage on schema app from anon;
revoke usage on schema app from public;

grant execute on all functions in schema app to service_role;

grant execute on function app.role()                to authenticated;
grant execute on function app.niveau(char)          to authenticated;
grant execute on function app.peut_voir(char)       to authenticated;
grant execute on function app.peut_modifier(char)   to authenticated;
grant execute on function app.fichier_lisible(text) to authenticated;
grant execute on function app.aujourd_hui()         to authenticated;
grant execute on function app.signe_mouvement(text) to authenticated;
grant execute on function app.sans_qui_quand(jsonb)  to authenticated;

-- New functions are kept away from PUBLIC by 0717's global default privilege: a per-schema
-- ALTER DEFAULT PRIVILEGES can only add to the global defaults, never remove from them.
