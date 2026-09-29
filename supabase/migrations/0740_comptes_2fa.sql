-- 0740_comptes_2fa.sql
-- Wave 14, lane comptes. docs/gaps.md P1-5 (passwords) and P1-6 (mandatory 2FA).
--
-- Database half of four things, the other halves live in supabase/functions/comptes,
-- src/hooks/comptes.ts, src/hooks/mfa.ts and the Accès screen:
--
-- 1. Who must use a second factor. The rule is the one 0715 applies to the aal2 gate
--    itself (review F6): it follows the operation, never the person's name. Whoever can
--    reach an aal2-gated RPC must enrol: S modifier (s_acces and every account RPC below)
--    or B and C modifier (c_annuler). With the seeded matrix that is Admin and Lukasz, the
--    owner's default for this wave. app.peut_modifier_role is the twin of app.peut_modifier
--    for a role other than the caller's, with the same single Admin short-circuit: the
--    existing, documented C2 exception (PLAN.md section 1.6), not a new one.
--
-- 2. public.mon_compte_etat(): what the client needs at sign-in to impose enrolment, the
--    code, or a new password. The factor state itself comes from GoTrue on the client
--    (listFactors, getAuthenticatorAssuranceLevel), so the sign-in gate never depends on
--    this role reading the auth schema. public.mfa_journal(): the Journal row for a
--    change the person makes to their own 2FA.
--
-- 3. Admin actions on another person's account, all behind S modifier AND aal2, never a
--    role name: comptes_etat (the Comptes block of the Accès screen), s_compte_cible (the
--    edge function's authorisation step, asked with the caller's JWT), s_compte_journal
--    (the Journal row, written once the edge function has done the change) and
--    s_compte_exiger_mdp (ask for a new password without resetting it). Nobody acts on
--    their own account here: that is the Mot de passe and Double authentification
--    buttons of the top bar.
--
-- 4. app.mdp_a_changer: "this person must choose a new password at next sign-in". Set by
--    an Admin reset or request, cleared by public.mot_de_passe_change() only once the
--    stored password really differs from the one it was set against (md5 of the bcrypt
--    hash, so the flag cannot be cleared by calling the RPC without changing anything).
--
-- Every write RPC here adds an action_log row with `externe`, as s_acces does, so the
-- Retour button stops on it with the reason instead of undoing the click before it.
-- Passwords never reach the database from here: GoTrue sets them, the Journal only says
-- that it happened.
--
-- Re-runnable: create or replace, if not exists. Never an em dash.

/* ---------- 1. who must use a second factor ---------- */

-- app.peut_modifier_role is also created by 0737_verif_ia.sql (the verifier-fiche edge
-- function asks it about the person it writes for). The body below is 0737's, character for
-- character, so whichever of the two files runs last leaves the same function; only the
-- comment names both users. NULL role gives false.
create or replace function app.peut_modifier_role(p_role public.role_app, p_ecran character)
returns boolean
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select coalesce(
    p_role = 'Admin'::public.role_app
      or exists (select 1 from public.acces a
                  where a.ecran = p_ecran and a.role = p_role and a.niveau = 'modifier'::public.niveau_acces),
    false)
$$;

comment on function app.peut_modifier_role(public.role_app, character) is
  'app.peut_modifier for a named role, same Admin short-circuit (C2 exception). 0737: the service key writing on behalf of a person (verifier-fiche). 0740: who must use a second factor (app.mfa_obligatoire).';

create or replace function app.mfa_obligatoire(p_role public.role_app)
returns boolean
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select coalesce(
    app.peut_modifier_role(p_role, 'S')
      or (app.peut_modifier_role(p_role, 'B') and app.peut_modifier_role(p_role, 'C')),
    false)
$$;

comment on function app.mfa_obligatoire(public.role_app) is
  'True when the role can reach an aal2-gated RPC (S modifier, or B and C modifier). Such an account must enrol a TOTP factor and pass it at sign-in.';

revoke all on function app.peut_modifier_role(public.role_app, character) from public, anon, authenticated;
revoke all on function app.mfa_obligatoire(public.role_app) from public, anon, authenticated;
grant execute on function app.peut_modifier_role(public.role_app, character) to service_role;
grant execute on function app.mfa_obligatoire(public.role_app) to service_role;

/* ---------- 4. the "choose a new password" flag ---------- */

create table if not exists app.mdp_a_changer (
  id        uuid primary key references public.profil (id) on delete cascade,
  -- md5 of auth.users.encrypted_password when the flag was set. NULL when this role could
  -- not read it: the flag then clears on the next mot_de_passe_change() call.
  empreinte text,
  depuis    timestamptz not null default now()
);

comment on table app.mdp_a_changer is
  'One row per account that must choose a new password at next sign-in (after an Admin reset or request). Read through mon_compte_etat and comptes_etat only.';

revoke all on table app.mdp_a_changer from public, anon, authenticated;

-- md5 of the account's current bcrypt hash, or NULL when this role cannot read auth.users.
create or replace function app.empreinte_mdp(p_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
declare v text;
begin
  begin
    select md5(u.encrypted_password) into v from auth.users u where u.id = p_id;
  exception when insufficient_privilege then
    v := null;
  end;
  return v;
end;
$$;

revoke all on function app.empreinte_mdp(uuid) from public, anon, authenticated;
grant execute on function app.empreinte_mdp(uuid) to service_role;

create or replace function app.exiger_nouveau_mdp(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
begin
  insert into app.mdp_a_changer (id, empreinte, depuis)
  values (p_id, app.empreinte_mdp(p_id), now())
  on conflict (id) do update set empreinte = excluded.empreinte, depuis = excluded.depuis;
end;
$$;

revoke all on function app.exiger_nouveau_mdp(uuid) from public, anon, authenticated;
grant execute on function app.exiger_nouveau_mdp(uuid) to service_role;

/* ---------- 2. the caller's own state ---------- */

create or replace function public.mon_compte_etat()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
declare v_role public.role_app := app.role();
begin
  if v_role is null then
    raise exception 'Connexion requise' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'obligatoire', app.mfa_obligatoire(v_role),
    'mdp_a_changer', exists (select 1 from app.mdp_a_changer m where m.id = auth.uid())
  );
end;
$$;

-- The person changed their own password (supabase.auth.updateUser succeeded). Journals it,
-- stops Retour on it, and clears the flag, but only if the password really changed.
create or replace function public.mot_de_passe_change()
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_role      public.role_app := app.role();
  v_empreinte text;
begin
  if v_role is null then
    raise exception 'Connexion requise' using errcode = '42501';
  end if;

  select m.empreinte into v_empreinte from app.mdp_a_changer m where m.id = auth.uid() for update;
  if found then
    if v_empreinte is not null and v_empreinte = app.empreinte_mdp(auth.uid()) then
      raise exception 'Mot de passe inchangé' using errcode = '22023';
    end if;
    delete from app.mdp_a_changer where id = auth.uid();
  end if;

  perform app.jl('Accès', 'Mot de passe changé', '', '', '', app.aujourd_hui());
  insert into public.action_log (acteur, acteur_role, action, externe)
  values (auth.uid(), v_role, 'mot_de_passe_change', 'un mot de passe a changé');
end;
$$;

-- The person changed their own 2FA from the top bar panel: a phone enrolled
-- ('inscription'), swapped ('changement') or removed ('retrait'). The spec's Journal rule
-- ("qui, quand, quoi") and the main open risk of this wave (whoever holds a password can
-- enrol first) both want that trace. The client only says which kind of change; the
-- wording and the count come from auth.mfa_factors, so a row never claims a phone GoTrue
-- does not hold. Review fix, wave 14.
create or replace function public.mfa_journal(p_quoi text)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_role   public.role_app := app.role();
  v_actifs integer;
  v_texte  text;
begin
  if v_role is null then
    raise exception 'Connexion requise' using errcode = '42501';
  end if;
  select count(*)::integer into v_actifs
    from auth.mfa_factors f
   where f.user_id = auth.uid() and f.status = 'verified';
  v_texte := case
    when p_quoi = 'inscription' and v_actifs = 1 then 'Double authentification activée'
    when p_quoi = 'inscription' and v_actifs > 1 then 'Téléphone ajouté à la double authentification'
    when p_quoi = 'changement'  and v_actifs > 0 then 'Téléphone de double authentification changé'
    when p_quoi = 'retrait'     and v_actifs = 0 then 'Double authentification désactivée'
    when p_quoi = 'retrait'                      then 'Téléphone retiré de la double authentification'
  end;
  if v_texte is null then
    raise exception 'Changement de double authentification inconnu, ou sans téléphone vérifié' using errcode = '22023';
  end if;

  perform app.jl('Accès', v_texte, '',
    v_actifs::text || case when v_actifs > 1 then ' téléphones actifs' else ' téléphone actif' end,
    '', app.aujourd_hui());
  insert into public.action_log (acteur, acteur_role, action, externe)
  values (auth.uid(), v_role, 'mfa_journal', 'la double authentification a changé');
end;
$$;

/* ---------- 3. Admin actions on another person's account ---------- */

-- The one authorisation check every account RPC shares: S modifier first (a role without
-- it keeps its usual refusal and is never sent to MFA, as in 0715), then aal2, then the
-- target. Returns the target's role.
create or replace function app.compte_cible(p_id uuid, p_action text)
returns public.role_app
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
declare v_role public.role_app;
begin
  if not app.peut_modifier('S') then
    raise exception 'Non autorisé sur l''écran S' using errcode = '42501';
  end if;
  perform app.exiger_aal2();
  if p_action is null or p_action not in ('reinitialiser_mdp', 'retirer_2fa', 'exiger_mdp') then
    raise exception 'Action inconnue' using errcode = '22023';
  end if;
  if p_id is not distinct from auth.uid() then
    raise exception 'Pas sur votre propre compte : utilisez les boutons Mot de passe et Double authentification en haut'
      using errcode = '42501';
  end if;
  select p.role into v_role from public.profil p where p.id = p_id;
  if not found then
    raise exception 'Compte introuvable' using errcode = 'P0002';
  end if;
  return v_role;
end;
$$;

revoke all on function app.compte_cible(uuid, text) from public, anon, authenticated;
grant execute on function app.compte_cible(uuid, text) to service_role;

-- Asked by the comptes edge function with the caller's own JWT, before it touches GoTrue.
create or replace function public.s_compte_cible(p_id uuid, p_action text)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
begin
  return app.compte_cible(p_id, p_action)::text;
end;
$$;

-- Called by the edge function, with the caller's JWT, once GoTrue has done the change.
-- 'retirer_2fa_partiel': GoTrue removed some of the account's factors and refused the
-- rest, so the Journal must not say the 2FA is gone (review fix, wave 14).
create or replace function public.s_compte_journal(p_id uuid, p_action text)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare v_role public.role_app;
begin
  if p_action is null or p_action not in ('reinitialiser_mdp', 'retirer_2fa', 'retirer_2fa_partiel') then
    raise exception 'Action inconnue' using errcode = '22023';
  end if;
  v_role := app.compte_cible(p_id, case when p_action = 'retirer_2fa_partiel' then 'retirer_2fa' else p_action end);

  if p_action = 'reinitialiser_mdp' then
    -- The fresh password is provisional: its holder must replace it at next sign-in.
    perform app.exiger_nouveau_mdp(p_id);
    perform app.jl('Accès', 'Mot de passe réinitialisé pour ' || v_role::text, '', '', '', app.aujourd_hui());
    insert into public.action_log (acteur, acteur_role, action, externe)
    values (auth.uid(), app.role(), 's_compte_reinitialiser_mdp', 'un mot de passe a été remis');
  else
    perform app.jl('Accès',
      case when p_action = 'retirer_2fa_partiel'
           then 'Double authentification retirée en partie pour ' || v_role::text || ' (un téléphone au moins reste actif)'
           else 'Double authentification retirée pour ' || v_role::text end,
      '', '', '', app.aujourd_hui());
    insert into public.action_log (acteur, acteur_role, action, externe)
    values (auth.uid(), app.role(), 's_compte_retirer_2fa', 'une double authentification a été retirée');
  end if;
end;
$$;

-- Ask the person to choose a new password at next sign-in, without resetting it.
create or replace function public.s_compte_exiger_mdp(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare v_role public.role_app;
begin
  v_role := app.compte_cible(p_id, 'exiger_mdp');
  perform app.exiger_nouveau_mdp(p_id);
  perform app.jl('Accès', 'Nouveau mot de passe demandé pour ' || v_role::text, '', '', '', app.aujourd_hui());
  insert into public.action_log (acteur, acteur_role, action, externe)
  values (auth.uid(), app.role(), 's_compte_exiger_mdp', 'une demande de nouveau mot de passe a été faite');
end;
$$;

-- The Comptes block of the Accès screen: every account, its last sign-in and its 2FA
-- state, so checking that Lukasz and Admin enrolled needs no SSH. Same gate as the
-- actions: account emails and sign-in times are not for a phished aal1 session.
create or replace function public.comptes_etat()
returns table (
  id                 uuid,
  role               public.role_app,
  nom                text,
  email              text,
  derniere_connexion timestamptz,
  facteurs           integer,
  dernier_facteur    timestamptz,
  obligatoire        boolean,
  mdp_a_changer      boolean
)
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
#variable_conflict use_column
begin
  if not app.peut_modifier('S') then
    raise exception 'Non autorisé sur l''écran S' using errcode = '42501';
  end if;
  perform app.exiger_aal2();

  return query
    select p.id,
           p.role,
           p.nom,
           u.email::text,
           u.last_sign_in_at,
           (select count(*)::integer from auth.mfa_factors f
             where f.user_id = p.id and f.status = 'verified'),
           (select max(f.created_at) from auth.mfa_factors f
             where f.user_id = p.id and f.status = 'verified'),
           app.mfa_obligatoire(p.role),
           exists (select 1 from app.mdp_a_changer m where m.id = p.id)
      from public.profil p
      join auth.users u on u.id = p.id
     order by p.role;
end;
$$;

/* ---------- grants ---------- */

revoke all on function public.mon_compte_etat() from public, anon;
revoke all on function public.mot_de_passe_change() from public, anon;
revoke all on function public.mfa_journal(text) from public, anon;
revoke all on function public.s_compte_cible(uuid, text) from public, anon;
revoke all on function public.s_compte_journal(uuid, text) from public, anon;
revoke all on function public.s_compte_exiger_mdp(uuid) from public, anon;
revoke all on function public.comptes_etat() from public, anon;

grant execute on function public.mon_compte_etat() to authenticated, service_role;
grant execute on function public.mot_de_passe_change() to authenticated, service_role;
grant execute on function public.mfa_journal(text) to authenticated, service_role;
grant execute on function public.s_compte_cible(uuid, text) to authenticated, service_role;
grant execute on function public.s_compte_journal(uuid, text) to authenticated, service_role;
grant execute on function public.s_compte_exiger_mdp(uuid) to authenticated, service_role;
grant execute on function public.comptes_etat() to authenticated, service_role;
