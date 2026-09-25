-- 0715_mfa_aal2_operations_sensibles.sql
-- SECURITY_AUDIT.md M-4, database side.
--
-- A phished Admin or Lukasz password alone could rewrite the access matrix or cancel an
-- order. Those two operations now require a session that passed a second factor
-- (GoTrue sets the JWT claim aal = 'aal2' after a TOTP challenge).
--
-- Review F6: the gate is on the operation, not on the role name. Whoever reaches these
-- RPCs needs aal2, so a role later granted S or B modifier through the matrix still needs
-- MFA. A missing claim counts as aal1 (fail closed), which also refuses a call without a
-- user JWT. The screen permission check runs FIRST: a role that does not hold S (or B and
-- C) keeps getting its usual refusal, and is never sent to an MFA challenge that could
-- not help it. Today only Admin (S, B, C) and Lukasz (B, C) get past that check.
--
-- The error is fixed on purpose: the frontend matches the message 'MFA requise' to send
-- the user through the TOTP challenge, and the hint says which level is missing.
--
-- Bodies are copied from the latest definition of each function:
--   s_acces       0702_action_log_couverture.sql (wrapper)
--   s_acces_impl  0601_rpc_transverse.sql, renamed by 0702
--   c_annuler     0708_pas_recu_et_scan.sql
-- with one line added right after the screen permission check: perform app.exiger_aal2();
-- The s_acces wrapper only calls s_acces_impl, which carries the gate.

create or replace function app.exiger_aal2()
returns void
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
begin
  if coalesce(auth.jwt() ->> 'aal', 'aal1') <> 'aal2' then
    raise exception 'MFA requise' using errcode = '42501', hint = 'aal2';
  end if;
end;
$$;

-- Called only from inside SECURITY DEFINER RPCs, which run as its owner.
revoke all on function app.exiger_aal2() from public, anon, authenticated;
grant execute on function app.exiger_aal2() to service_role;

CREATE OR REPLACE FUNCTION public.s_acces_impl(p_ecran text, p_role role_app, p_niveau niveau_acces)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_avant public.niveau_acces;
  v_date  date := app.aujourd_hui();
begin
  if not app.peut_modifier('S') then
    raise exception 'Non autorisé sur l''écran S' using errcode = '42501';
  end if;
  perform app.exiger_aal2();  -- 0715
  if p_role = 'Admin' then
    raise exception 'La colonne Admin ne se modifie pas';
  end if;

  select niveau into v_avant from public.acces
   where ecran = p_ecran and role = p_role for update;
  if not found then
    insert into public.acces (ecran, role, niveau) values (p_ecran, p_role, p_niveau);
    v_avant := 'rien';
  else
    if v_avant = p_niveau then return; end if;
    update public.acces set niveau = p_niveau where ecran = p_ecran and role = p_role;
  end if;

  perform app.jl(
    'Accès', 'Accès ' || p_ecran || ' pour ' || p_role::text,
    v_avant::text, p_niveau::text, '', v_date
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.s_acces(p_ecran text, p_role role_app, p_niveau niveau_acces)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
begin
  perform public.s_acces_impl(p_ecran, p_role, p_niveau);
  insert into public.action_log (acteur, acteur_role, action, externe)
  values (auth.uid(), app.role(), 's_acces', 'la matrice des accès se modifie sur l''écran S');
end;
$function$;

CREATE OR REPLACE FUNCTION public.c_annuler(p_cmd_id text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare v_statut public.statut_commande; v_version integer; r record;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') or not app.peut_modifier('B') then  -- 0708: was role_in('Lukasz')
    raise exception 'Réservé à Lukasz' using errcode = '42501';
  end if;
  perform app.exiger_aal2();  -- 0715
  select statut, version into v_statut, v_version from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut not in ('Devis reçu', 'Vérifié') then raise exception 'Annulation impossible après Payé'; end if;

  update public.commande set statut = 'Annulée', annulee_le = p_aujourdhui, version = version + 1 where id = p_cmd_id;
  perform app.jl('Commande ' || p_cmd_id, 'Statut commande', v_statut::text, 'Annulée', '10', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);

  for r in select id, pour, titre from public.tache where ouverte and cmd_id = p_cmd_id loop
    update public.tache set ouverte = false, retiree_le = p_aujourdhui, raison = 'Commande annulée' where id = r.id;
    perform app.jl('Mon poste de ' || r.pour::text, 'Tâche retirée', r.titre, 'commande annulée', '10', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id);
  end loop;

  perform app.notifier(
    '10', '#achats', array['@Karol'], 'Commande annulée', array['Annulée par ' || app.role()::text || ' le ' || p_aujourdhui::text],
    'Karol', null, 'Commande annulée ' || p_cmd_id, 'annulee', p_cmd_id, null, null, null,
    jsonb_build_object('screen', 'C', 'arg', p_cmd_id), p_aujourdhui
  );

  perform app.tracer('c_annuler', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('statut', v_statut, 'annulee_le', null)),
    'un message Slack est parti'
  );
end;
$function$;
