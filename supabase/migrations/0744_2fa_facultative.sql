-- 0744: mandatory two-factor at sign-in becomes a switch, OFF by default (user decision
-- 2026-09-29). 0740 made every account that can reach an aal2-gated RPC (Lukasz, Admin)
-- enrol a TOTP factor before using the CRM. With the switch off nobody is forced at sign-in;
-- the aal2 gates themselves are unchanged (0715: Accès, order cancellation; 0740: the Admin
-- account actions), so a sensitive action still asks for the code, and enrols the phone the
-- first time, as before wave 14.
--
-- Turn it back on:  update app.reglage_2fa set obligatoire = true;
set local lock_timeout = '5s';

create table if not exists app.reglage_2fa (
  id          boolean primary key default true check (id),
  obligatoire boolean not null default false
);
comment on table app.reglage_2fa is
  '0744: one row. obligatoire = true brings back 0740''s mandatory TOTP enrolment at sign-in for the roles app.mfa_obligatoire names.';
insert into app.reglage_2fa (id, obligatoire) values (true, false) on conflict (id) do nothing;
revoke all on table app.reglage_2fa from public, anon, authenticated;

create or replace function app.mfa_obligatoire(p_role public.role_app)
returns boolean
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select coalesce((select r.obligatoire from app.reglage_2fa r), false)
     and coalesce(
           app.peut_modifier_role(p_role, 'S')
             or (app.peut_modifier_role(p_role, 'B') and app.peut_modifier_role(p_role, 'C')),
           false)
$$;

comment on function app.mfa_obligatoire(public.role_app) is
  'True when the switch app.reglage_2fa.obligatoire is on (0744, off by default) and the role can reach an aal2-gated RPC (S modifier, or B and C modifier). Such an account must then enrol a TOTP factor and pass it at sign-in.';

revoke all on function app.mfa_obligatoire(public.role_app) from public, anon, authenticated;
grant execute on function app.mfa_obligatoire(public.role_app) to service_role;
