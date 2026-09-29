-- 0738_sachet_numero.sql
-- Wave 14, P0-3: bag IDs printed by the CRM continue the S- numbering of the J0 labels.
--
-- Stock pipeline v10, column 2 (the stock contract, which wins over v2-58 for stock): "40
-- sachets d'Amnesia Haze, S-1401 à S-1440", and the stock mockup numbers every bag, old and
-- new, from one counter (crm-stock-maquette-06 nextSachetId(), 'S-' + 4 digits). The labels
-- already stuck at J0 are S-0001 to S-1393 (docs/etiquettes/generer.py, deploy/stock-j0.py),
-- and their QR holds the ID alone. From this file on, j_imprimer gives every new bag the
-- next free S- number, from S-1401 upward, and its QR holds that same ID. Existing bags keep
-- their IDs ('142A-3', special bags 'AMNESIA-SM'): every scan looks a bag up by id or qr.
--
-- This also removes j_imprimer's dependency on batch uniqueness: id = batch || '-' || n
-- made a second line with the same batch fail on the sachet primary key.
--
-- The counter is a row of public._compteur (0200), the same mechanism as the batch and
-- order numbers: transactional (a rolled-back print gives its numbers back), serialised by
-- the row lock, and configurable by one UPDATE. `valeur` is the last number handed out, so
-- the first bag after this file is S-1401. The S-1401 floor is shared with
-- deploy/stock-j0.py, which refuses any label ID from S-1401 up (that range belongs to the
-- CRM). To start higher, on the VPS:
--   update public._compteur set valeur = <first number - 1> where cle = 'sachet';
-- Never below 1400: S-0001 to S-1393 are already printed on bags, and before the J0 import
-- no bag row says so, so skipping the IDs taken would not protect them. app.nouvel_id_sachet
-- enforces the floor itself: a lower value gives S-1401 (or the next free ID above it).
--
-- Objects: row public._compteur('sachet'); app.nouvel_id_sachet() (new); public.j_imprimer
-- (redefined, body of 0726 with the two ID expressions changed and the range added to the
-- Journal). Re-runnable.

insert into public._compteur (cle, valeur) values ('sachet', 1400)
on conflict (cle) do nothing;

-- Never below a number already used: a bag typed by hand as a sac entamé (l_sac_entame
-- takes the label's ID as given) may already carry an S- number above the floor.
update public._compteur
   set valeur = greatest(valeur, coalesce((
         select max(substring(id from '^S-([0-9]{1,9})$')::integer)
           from public.sachet
          where id ~ '^S-[0-9]{1,9}$'), 0))
 where cle = 'sachet';

create or replace function app.nouvel_id_sachet()
  returns text
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_n  integer;
  v_id text;
begin
  loop
    -- Upsert like app.next_cmd_id: a missing row restarts at the floor instead of failing.
    -- The floor holds for a row set too low as well: never a J0 number (S-0001 to S-1393).
    insert into public._compteur (cle, valeur) values ('sachet', 1401)
      on conflict (cle) do update set valeur = greatest(public._compteur.valeur + 1, 1401)
      returning valeur into v_n;
    -- Four digits at least, never truncated (lpad cuts a longer string): S-9999, S-10000.
    v_id := 'S-' || lpad(v_n::text, greatest(4, length(v_n::text)), '0');
    exit when not exists (select 1 from public.sachet where id = v_id or qr = v_id);
  end loop;
  return v_id;
end;
$$;

comment on function app.nouvel_id_sachet() is
  'Wave 14 (P0-3): the next free bag ID, never below S-1401, from public._compteur(''sachet''). Called by j_imprimer only.';

revoke execute on function app.nouvel_id_sachet() from public, anon, authenticated;
grant execute on function app.nouvel_id_sachet() to service_role;

-- J. Labels: one bag per label, the last one at the remainder, so the bags always add up to
-- the weighing. No ledger row (the grams entered at the quality control). Body of 0726 with
-- two changes: id and qr come from app.nouvel_id_sachet() (the QR holds the ID alone, like
-- the J0 labels), and the Journal row names the ID range. Bags are numbered in n order, so
-- bag n/N always carries the n-th number of the range.
create or replace function public.j_imprimer(p_ligne_id uuid) returns void
language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_avant ligne;
  v_c commande;
  v_total_g int;
  v_n int;
  v_reste int;
  v_i int;
  v_sans_ref boolean;
  v_local int;
  v_id text;
  v_premier text;
begin
  select * into v_avant from ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  if v_avant.pret_a_produire <> 'Prêt à produire' then raise exception 'Ligne pas Prête à produire'; end if;
  if v_avant.etiquettes_imprimees is not null then raise exception 'Étiquettes déjà imprimées'; end if;
  if v_avant.grammage_sachet is null or v_avant.quantite_recue_kg is null then raise exception 'Grammage ou quantité manquant'; end if;
  if not app.peut_modifier('J') then raise exception 'Pas les droits'; end if;

  select * into v_c from commande where id = v_avant.cmd_id;

  v_sans_ref := v_avant.nouveau = 'oui' and v_avant.ref_cbdoo is null;
  v_total_g := round(v_avant.quantite_recue_kg * 1000);
  v_n := floor(v_total_g::numeric / v_avant.grammage_sachet);
  v_reste := v_total_g - v_n * v_avant.grammage_sachet;

  for v_i in 1..v_n loop
    v_id := app.nouvel_id_sachet();
    v_premier := coalesce(v_premier, v_id);
    insert into sachet (id, ligne_id, batch, n, total, poids_g, ref_cbdoo, qr, imprime_le, reimpressions, lieu, version)
    values (v_id, p_ligne_id, v_avant.batch, v_i, v_n + case when v_reste > 0 then 1 else 0 end,
      v_avant.grammage_sachet, case when v_sans_ref then null else v_avant.ref_cbdoo end, v_id,
      app.aujourd_hui(), 0, 'Au box', 0);
  end loop;
  if v_reste > 0 then
    v_i := v_n + 1;
    v_id := app.nouvel_id_sachet();
    v_premier := coalesce(v_premier, v_id);
    insert into sachet (id, ligne_id, batch, n, total, poids_g, ref_cbdoo, qr, imprime_le, reimpressions, lieu, version)
    values (v_id, p_ligne_id, v_avant.batch, v_i, v_n + 1, v_reste,
      case when v_sans_ref then null else v_avant.ref_cbdoo end, v_id, app.aujourd_hui(), 0, 'Au box', 0);
  end if;

  if v_avant.repartition is null then
    v_local := least(2, v_n + case when v_reste > 0 then 1 else 0 end);
    update ligne set repartition = jsonb_build_object('local', v_local, 'box', (v_n + case when v_reste > 0 then 1 else 0 end) - v_local, 'par', 'Automatique', 'quand', app.aujourd_hui())
    where id = p_ligne_id;
  end if;

  update ligne set etiquettes_imprimees = app.aujourd_hui(), etiquettes_sans_ref = v_sans_ref,
    carton_de_cote = carton_de_cote or v_sans_ref, version = version + 1
  where id = p_ligne_id;

  perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur,
    'Étiquettes imprimées, ' || (v_n + case when v_reste > 0 then 1 else 0 end) || ' Sachet créés (Au box)', '',
    case when v_sans_ref then 'sans Réf. CBDOO, Batch mis de côté dans un carton' else 'avec Réf. CBDOO ' || v_avant.ref_cbdoo end
      || case when v_premier is null then ''
              when v_premier = v_id then ' · ' || v_premier
              else ' · ' || v_premier || ' à ' || v_id end,
    case when v_sans_ref then '69' else (case when v_avant.nouveau = 'oui' then '69' else '50' end) end, null, v_c.id, null, p_ligne_id);
  if v_sans_ref then
    perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur, 'Batch mis de côté, en attente de la Réf. CBDOO', '', 'carton de côté', '72', null, v_c.id, null, p_ligne_id);
  end if;

  perform reception_action_log('j_imprimer', 'ligne', p_ligne_id::text, v_avant.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id, 'set', jsonb_build_object(
      'etiquettes_imprimees', null, 'etiquettes_sans_ref', v_avant.etiquettes_sans_ref, 'carton_de_cote', v_avant.carton_de_cote)),
    'des étiquettes sont imprimées');
end;
$$;
