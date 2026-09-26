-- 0724_simulations_fermees.sql
-- Wave 12: no simulation button may write into real data.
--
-- Three buttons port the mockup's SIM() helper, a stand-in for an event that comes from
-- outside the CRM: "Vente site (WooCommerce)" and "Annulée sur le site" on L (Stock, Ventes
-- tab), "Saisie CRM SAV (webhook)" on N (Mouvements). They call public.vente_webhook,
-- public.l_vente_annuler and public.n_sav as the signed-in person. On the live site (real
-- clock, 0720) one click wrote a fake sale or a fake SAV movement into real stock.
--
-- The client hides SimBtn unless the simulated clock is confirmed (src/components/SimBtn.tsx),
-- but the server decides: on the real clock these three RPCs now refuse every caller whose
-- JWT role is not service_role, with 'Simulation désactivée en production'. service_role is
-- let through because the real WooCommerce and SAV webhooks will call the same RPCs with the
-- service key. A caller with no JWT at all (psql, a script) is refused too: fail closed.
-- On the simulated clock (local work, seed, tests) nothing changes.
--
-- The clock is read through public.horloge_reelle() (0720), the reader the client uses too,
-- so there is one flag and no new setting.
--
-- Only the guard is new. Each create or replace below copies the live definition
-- (pg_get_functiondef on 2026-09-26: vente_webhook and n_sav are the 0702 wrappers,
-- l_vente_annuler is 0706) and adds one line at the top of the body, before anything is read
-- or written, so a refusal leaves no vente, mouvement, journal or action_log row behind. The
-- *_impl functions keep their own checks and stay out of authenticated's reach (0702).
--
-- Known and left alone here (docs/wave12/simulations.md): the three RPCs refuse service_role
-- today anyway, through their own permission checks. vente_webhook_impl's service_role
-- bypass (0501) reads the legacy GUC request.jwt.claim.role, which PostgREST 12 no longer
-- sets, and n_sav_impl and l_vente_annuler have no bypass. The guard never stands in the way
-- of the future webhook; wiring that webhook is its own change.
--
-- Idempotent: replayed on every clean reset and re-applied by psql. Grants are re-stated the
-- way 0717 expects (no PUBLIC, no anon, an explicit grant per caller). Never an em dash.

/* ---------- 1. the guard ---------- */

create or replace function app.refuser_simulation_en_production()
  returns void
  language plpgsql
  security definer
  set search_path = pg_catalog
as $$
begin
  if public.horloge_reelle() and coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'Simulation désactivée en production'
      using errcode = '42501',
            hint = 'Sur l''horloge réelle, seul le webhook (clé service) enregistre une vente ou un mouvement SAV.';
  end if;
end;
$$;

comment on function app.refuser_simulation_en_production() is
  'Raises 42501 on the real clock (public.horloge_reelle(), 0720) unless the JWT role is '
  'service_role. First line of every RPC a simulation button (SimBtn) calls: vente_webhook, '
  'l_vente_annuler, n_sav (0724).';

-- 0716 / 0719 convention for app functions no policy or view calls: the RPCs above run as
-- their owner and reach it that way.
revoke execute on function app.refuser_simulation_en_production() from public, anon, authenticated;
grant execute on function app.refuser_simulation_en_production() to service_role;

/* ---------- 2. "Vente site (WooCommerce)", step 100 ---------- */

create or replace function public.vente_webhook(
  p_num_site text, p_ref_cbdoo text, p_grammes integer,
  p_id_woo text default null, p_option_vente text default null, p_box_produit_id text default null
)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
begin
  perform app.refuser_simulation_en_production();

  perform public.vente_webhook_impl(p_num_site, p_ref_cbdoo, p_grammes, p_id_woo, p_option_vente, p_box_produit_id);
  insert into public.action_log (acteur, acteur_role, action, externe)
  values (auth.uid(), app.role(), 'vente_webhook', 'une vente du site est enregistrée');
end;
$$;

revoke execute on function public.vente_webhook(text, text, integer, text, text, text) from public, anon;
grant execute on function public.vente_webhook(text, text, integer, text, text, text) to authenticated, service_role;

/* ---------- 3. "Annulée sur le site", step 100 ---------- */

create or replace function public.l_vente_annuler(p_vente_id uuid)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_vente public.vente%rowtype;
begin
  perform app.refuser_simulation_en_production();

  if not app.peut_modifier('L') then
    raise exception 'Réservé à Stock (L)' using errcode = '42501';
  end if;

  select * into v_vente from public.vente where id = p_vente_id for update;
  if not found then raise exception 'Vente introuvable' using errcode = 'P0002'; end if;
  if v_vente.etat is distinct from 'enregistrée' then
    raise exception 'Cette vente n''est pas enregistrée' using errcode = '55000';
  end if;

  update public.vente set etat = 'annulée' where id = p_vente_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values ('Automatique', app.aujourd_hui(), (clock_timestamp())::time,
          'Stock ' || v_vente.ref_cbdoo, 'Vente annulée (site)',
          v_vente.grammes || ' g · commande ' || coalesce(v_vente.num_site, ''), 'annulée', '100');

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, externe)
  values (auth.uid(), app.role(), 'l_vente_annuler', 'vente', p_vente_id::text,
          'une annulation du site est enregistrée');
end;
$$;

revoke execute on function public.l_vente_annuler(uuid) from public, anon;
grant execute on function public.l_vente_annuler(uuid) to authenticated, service_role;

/* ---------- 4. "Saisie CRM SAV (webhook)", steps 103 and 104 ---------- */

create or replace function public.n_sav(
  p_ref text, p_type text, p_grammes integer, p_reference_client text
)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
begin
  perform app.refuser_simulation_en_production();

  perform public.n_sav_impl(p_ref, p_type, p_grammes, p_reference_client);
  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, externe)
  values (auth.uid(), app.role(), 'n_sav', 'reference', p_ref,
          'un mouvement de stock est écrit, ajoutez un mouvement compensatoire');
end;
$$;

revoke execute on function public.n_sav(text, text, integer, text) from public, anon;
grant execute on function public.n_sav(text, text, integer, text) to authenticated, service_role;
