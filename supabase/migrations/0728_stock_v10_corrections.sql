-- 0728_stock_v10_corrections.sql
-- Wave 13.4, database lane: the fixes the two wave 13.3 reviews asked for
-- (docs/wave13/13.3-revue-code.md, docs/wave13/13.3-fidelite.md). 0725 to 0727 are
-- committed and stay untouched: every change here is create or replace, an added column or
-- index, or an added function. Re-appliable with psql (every step guarded or idempotent).
--
--   H1  m_repondre_oui / m_repondre_non lock the variety, then the bag, and refuse a bag
--       already answered; app.fermer_groupe locks the open group before counting it.
--   H2  vente_exportee is unique on (commande, id_woo, variation_g, option): two variations
--       of one product in one order both write, the same call twice still writes once.
--   M1  app.j0_stock writes one Réception row per validated line without bags (tied to the
--       line), so Corriger le contrôle and a re-validation invert it like any other.
--   M2  app.ecrire_mouvement locks the variety's reference row: writers of one variety
--       serialize, and a Oui's dernier_oui_seq cannot be overtaken.
--   M3  app.j0_stock counts a special bag only when labelled at J0 (imprime_le = J0 date).
--   M6  f_retour_client refuses an unknown Réf. CBDOO.
--   M7  app.exiger_forme: a big bud product takes big bud, small bud, trim; a Small bud
--       product small bud and trim; a Trim product trim only (Inventaire, SAV, Retour).
--   M8  n_sav(..., p_ticket text default null): a SAV ticket writes once; an Annulation vente
--       never exceeds what the order exported for that variety and forme.
--   L1  app.j0_stock takes its lock before the "J0 already written" check.
--   L2  m_corriger_dernier_oui refuses an answer older than the variety's J0.
--   F1  v_reachat.mois_restants = 13 - month (pipeline column 17 example).
--   F3  "nothing else scanned since" is per variety.
--   F4  a new special bag gives LUMECAV a task to print and stick its QR label.
--   F5  v_stock.derniers_sachets also holds the 10 % rule (reference.derniers_sachets_le).
--   F6  a rupture puts a box_alerte task on every Box produit holding the variety.
--   F8  m_scan_local / m_scan_vide answer "Étiquette inconnue" (no exception).
--   F10 p_box_id_woo(p_box_id, p_id_woo): the ID produit WooCommerce of a Box produit.
--   F11 sachet.local_le, the date a bag came to the local stock.
--   Also: l_id_woo refuses an ID a Box produit already carries.
--
-- Guards through app.peut_modifier(<screen>) only; search_path pinned on every function.
-- Never an em dash.

/* ---------- columns and keys ---------- */

-- F11: the date of the move to local (column 3), set by m_scan_local, cleared by its undo.
alter table public.sachet add column if not exists local_le date;
comment on column public.sachet.local_le is 'Date the bag was scanned Au local (column 3). Set by m_scan_local, cleared by its Retour (0728).';

-- M8: the CRM SAV ticket a row was written for; one row per ticket.
alter table public.mouvement add column if not exists ticket_sav text;
create unique index if not exists mouvement_ticket_sav_key on public.mouvement (ticket_sav) where ticket_sav is not null;
comment on column public.mouvement.ticket_sav is
  'n_sav idempotency key (the CRM SAV ticket). A repeated ticket returns the existing N° mouvement (0728).';

-- H2: a line of the export is the product, its variation and its option.
drop index if exists public.vente_exportee_unique;
create unique index vente_exportee_unique
  on public.vente_exportee (commande, id_woo, (coalesce(variation_g, 0)), (coalesce(option, '')));

/* ---------- M2 and M8: the single writer locks the variety, carries the ticket ---------- */

drop function if exists app.ecrire_mouvement(date, text, text, integer, text, text, text, public.acteur, text, text, uuid, bigint);

create or replace function app.ecrire_mouvement(
  p_date        date,
  p_ref         text,
  p_forme       text,
  p_quantite_g  integer,
  p_type        text,
  p_source      text,
  p_reference   text,
  p_auteur      public.acteur,
  p_commentaire text default null,
  p_sachet_id   text default null,
  p_ligne_id    uuid default null,
  p_inverse_de  bigint default null,
  p_ticket      text default null
)
  returns bigint
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_n bigint;
begin
  if coalesce(p_quantite_g, 0) = 0 then
    return null;
  end if;
  if coalesce(btrim(p_ref), '') = '' then
    raise exception 'Mouvement : Réf. CBDOO obligatoire' using errcode = '22023';
  end if;

  insert into public.reference (ref_cbdoo) values (p_ref) on conflict (ref_cbdoo) do nothing;
  -- 0728 (M2): every writer of one variety waits here for the others, so the N° mouvement a
  -- Oui records as dernier_oui_seq cannot be overtaken by a row committed after it.
  perform 1 from public.reference where ref_cbdoo = p_ref for update;

  insert into public.mouvement (date, ref_cbdoo, forme, quantite_g, type, source, reference, auteur,
                                commentaire, sachet_id, ligne_id, inverse_de, ticket_sav)
  values (coalesce(p_date, app.aujourd_hui()), p_ref, p_forme, p_quantite_g, p_type, p_source, p_reference,
          coalesce(p_auteur, 'Automatique'), nullif(btrim(p_commentaire), ''), p_sachet_id, p_ligne_id, p_inverse_de,
          nullif(btrim(p_ticket), ''))
  returning n into v_n;

  return v_n;
end;
$$;

comment on function app.ecrire_mouvement(date, text, text, integer, text, text, text, public.acteur, text, text, uuid, bigint, text) is
  'The one writer of public.mouvement (0725). Null and nothing written for 0 g. Locks the variety''s reference row (0728).';
revoke execute on function app.ecrire_mouvement(date, text, text, integer, text, text, text, public.acteur, text, text, uuid, bigint, text)
  from public, anon, authenticated;

/* ---------- F8, F11: the two scans ---------- */

create or replace function public.m_scan_local(p_sachet_id text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_sachet   public.sachet%rowtype;
  v_ref      public.reference%rowtype;
  v_emplacement text;
  v_plafond  integer;
  v_categorie text;
  v_local_g  integer;
  v_avertissement text;
begin
  if not app.peut_modifier('M') then
    raise exception 'Réservé à Scan (M)' using errcode = '42501';
  end if;

  -- 0728 (col 21): the QR carries the bag id (J0 labels: qr = id); an unknown one is answered.
  select * into v_sachet from public.sachet where id = p_sachet_id or qr = p_sachet_id
   order by (id = p_sachet_id) desc limit 1 for update;
  if not found then
    return jsonb_build_object('refus', true, 'message', 'Étiquette inconnue');
  end if;
  p_sachet_id := v_sachet.id;

  if v_sachet.lieu = 'Vide' then
    return jsonb_build_object('refus', true, 'message', 'Sachet vide : refusé');
  end if;
  if v_sachet.lieu = 'En stock local' then
    return jsonb_build_object('refus', true, 'message', 'déjà au local');
  end if;

  select * into v_ref from public.reference where ref_cbdoo = v_sachet.ref_cbdoo for update;
  if not found then
    insert into public.reference (ref_cbdoo) values (v_sachet.ref_cbdoo) returning * into v_ref;
  end if;
  v_emplacement := v_ref.emplacement;

  update public.sachet
     set lieu = 'En stock local',
         emplacement = v_emplacement,
         local_le = app.aujourd_hui(),
         version = version + 1
   where id = p_sachet_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Sachet ' || p_sachet_id, 'Scan au local : Au box vers En stock local',
          'Au box', 'En stock local' || coalesce(' · ' || v_emplacement, ''), '95');

  if v_ref.a_recommander_le is not null then
    update public.reference set a_recommander_le = null, version = version + 1 where ref_cbdoo = v_sachet.ref_cbdoo;
    insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
    values ('Automatique', app.aujourd_hui(), (clock_timestamp())::time,
            'Stock ' || v_sachet.ref_cbdoo, 'Retirée de la liste à recommander', '', 'nouveau Batch scanné au local', '108');
    update public.tache set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Nouveau Batch scanné'
     where ouverte and ref = v_sachet.ref_cbdoo and type = 'recommander';
  end if;

  if v_ref.derniers_sachets_le is not null then
    update public.reference set derniers_sachets_le = null, version = version + 1 where ref_cbdoo = v_sachet.ref_cbdoo;
    insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
    values ('Automatique', app.aujourd_hui(), (clock_timestamp())::time,
            'Stock ' || v_sachet.ref_cbdoo, 'Bandeau derniers sachets retiré', '', 'nouveau lot', '113');
  end if;

  -- Step 116: this reference was cut from the site and a fresh lot just landed local.
  if v_ref.coupee_le is not null and v_ref.remise_en_ligne_le is null then
    perform app.notifier('116', '#stock', array['@Karol', '@Lukasz'], 'Retour en stock',
      array['Réf. CBDOO : ' || v_sachet.ref_cbdoo, 'Nouveau lot : Batch ' || coalesce(v_sachet.batch, ''), 'Karol, remets la variété en ligne'],
      'Karol', 'Lukasz', 'Remettre ' || v_sachet.ref_cbdoo || ' en ligne', 'remettre', null, null, null, v_sachet.ref_cbdoo,
      jsonb_build_object('screen', 'L', 'arg', 'ref:' || v_sachet.ref_cbdoo), app.aujourd_hui());
  end if;

  select coalesce(local_g, 0) into v_local_g from app.stock_ref(v_sachet.ref_cbdoo);
  select categorie into v_categorie
    from public.ligne
   where ref_cbdoo = v_sachet.ref_cbdoo and batch is not null
   order by coalesce(etiquettes_imprimees, date_creation_ligne) desc nulls last, created_at desc
   limit 1;
  v_plafond := app.plein_sachet(coalesce(v_categorie, 'Cher')) * 2;
  if v_local_g > v_plafond then
    v_avertissement := 'plus de sachets au local que le maximum (' || v_plafond || ' g)';
  end if;

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse)
  values (auth.uid(), app.role(), 'm_scan_local', 'sachet', p_sachet_id, v_sachet.version,
          jsonb_build_object('table', 'sachet', 'id', p_sachet_id,
            'set', jsonb_build_object('lieu', 'Au box', 'emplacement', v_sachet.emplacement, 'local_le', v_sachet.local_le)));

  return jsonb_build_object('refus', false, 'message', 'passé En stock local', 'avertissement', v_avertissement, 'emplacement', v_emplacement);
end;
$$;

create or replace function public.m_scan_vide(p_sachet_id text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_sachet public.sachet%rowtype;
  v_vides_depuis_oui integer;
  v_force  boolean;
begin
  if not app.peut_modifier('M') then
    raise exception 'Réservé à Scan (M)' using errcode = '42501';
  end if;

  -- 0728 (col 21): an unknown label is answered, not raised.
  select * into v_sachet from public.sachet where id = p_sachet_id or qr = p_sachet_id
   order by (id = p_sachet_id) desc limit 1 for update;
  if not found then
    return jsonb_build_object('refus', true, 'message', 'Étiquette inconnue');
  end if;
  p_sachet_id := v_sachet.id;

  if v_sachet.special is not null then
    return jsonb_build_object('refus', true, 'message', 'Sachet spécial : jamais vide');
  end if;
  if v_sachet.lieu = 'Au box' then
    return jsonb_build_object('refus', true, 'message', 'ce sachet est au box, passe par le retour du box');
  end if;
  if v_sachet.lieu = 'Vide' then
    return jsonb_build_object('refus', true, 'message', 'déjà vide');
  end if;

  update public.sachet
     set lieu = 'Vide', vide_le = app.aujourd_hui(), version = version + 1
   where id = p_sachet_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Sachet ' || p_sachet_id, 'Scan sachet vide', 'En stock local', 'Vide', '102');

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse)
  values (auth.uid(), app.role(), 'm_scan_vide', 'sachet', p_sachet_id, v_sachet.version,
          jsonb_build_object('table', 'sachet', 'id', p_sachet_id,
            'set', jsonb_build_object('lieu', 'En stock local', 'vide_le', null)));

  if v_sachet.ref_cbdoo is null then
    perform app.fermer_groupe(p_sachet_id, 'Non', 0, 0);
    return jsonb_build_object('refus', false, 'message', 'passé en Vide', 'question', false);
  end if;

  select count(*) into v_vides_depuis_oui
    from public.sachet s
   where s.ref_cbdoo = v_sachet.ref_cbdoo
     and s.special is null
     and s.lieu = 'Vide'
     and s.ferme_oui is null;

  v_force := v_vides_depuis_oui >= 4;

  return jsonb_build_object(
    'refus', false, 'message', 'passé en Vide', 'question', true,
    'ref', v_sachet.ref_cbdoo, 'force', v_force, 'groupe', v_vides_depuis_oui);
end;
$$;

create or replace function app.deposer_special(p_ref text, p_type text, p_grammes integer)
  returns text
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_id text;
begin
  -- 0728: several bags of one kind may exist (the J0 tool labels them); the latest wins.
  select id into v_id from public.sachet where ref_cbdoo = p_ref and special = p_type
   order by imprime_le desc nulls last, created_at desc limit 1;
  if v_id is null then
    v_id := p_ref || '-' || upper(left(p_type, 2));
    insert into public.sachet (id, ligne_id, batch, n, total, poids_g, ref_cbdoo, qr, lieu, special)
    values (v_id, null, null, 1, 1, 0, p_ref, 'QR-' || v_id, 'En stock local', p_type)
    on conflict (id) do nothing;
    insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
    values ('Automatique', app.aujourd_hui(), (clock_timestamp())::time,
            'Sachet ' || v_id, 'Sachet ' || (case when p_type = 'smallbud' then 'small bud' else 'trim' end) || ' créé pour ' || p_ref,
            '', 'QR QR-' || v_id, '105');
    -- 0728 (col 7): its label is printed and stuck by LUMECAV. A task, no Slack.
    insert into public.tache (pour, titre, type, ref, lien, date, heure)
    values ('LUMECAV',
            'Imprimer et coller l''étiquette QR du sachet ' || (case when p_type = 'smallbud' then 'small bud' else 'trim' end) || ' de ' || p_ref,
            'etiquette_speciale', v_id, jsonb_build_object('screen', 'L', 'arg', 'ref:' || p_ref),
            app.aujourd_hui(), (clock_timestamp())::time)
    on conflict do nothing;
  end if;

  update public.sachet set poids_g = poids_g + p_grammes where id = v_id;
  return v_id;
end;
$$;


/* ---------- H1: one answer per bag, the group locked ---------- */

-- Locks the variety (same order as every writer: reference first), then the bag, and checks
-- the bag still waits for its answer: Vide, not closed by a Oui, no answer recorded. A double
-- tap, or two tablets, get the second call refused instead of a second Small bud / Trim.
create or replace function app.verrouiller_reponse(p_sachet_id text)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_ref    text;
  v_sachet public.sachet%rowtype;
begin
  select ref_cbdoo into v_ref from public.sachet where id = p_sachet_id;
  if v_ref is not null then
    insert into public.reference (ref_cbdoo) values (v_ref) on conflict (ref_cbdoo) do nothing;
    perform 1 from public.reference where ref_cbdoo = v_ref for update;
  end if;
  select * into v_sachet from public.sachet where id = p_sachet_id for update;
  if not found or v_sachet.lieu <> 'Vide' or v_sachet.ferme_oui is not null
     or exists (select 1 from public.fin_de_sachet f where f.sachet_id = p_sachet_id) then
    raise exception 'Ce sachet n''attend pas de réponse' using errcode = 'P0002';
  end if;
end;
$$;

revoke execute on function app.verrouiller_reponse(text) from public, anon, authenticated;

-- Body of 0501 with the lock and the stricter check.
create or replace function public.m_repondre_oui_impl(p_sachet_id text, p_small integer, p_trim integer)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
begin
  if not app.peut_modifier('M') then
    raise exception 'Réservé à Scan (M)' using errcode = '42501';
  end if;
  perform app.verrouiller_reponse(p_sachet_id);
  perform app.fermer_groupe(p_sachet_id, 'Oui', coalesce(p_small, 0), coalesce(p_trim, 0));
end;
$$;

create or replace function public.m_repondre_non_impl(p_sachet_id text)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_force boolean;
begin
  if not app.peut_modifier('M') then
    raise exception 'Réservé à Scan (M)' using errcode = '42501';
  end if;
  perform app.verrouiller_reponse(p_sachet_id);

  select (count(*) >= 4) into v_force
    from public.sachet s
   where s.ref_cbdoo = (select ref_cbdoo from public.sachet where id = p_sachet_id)
     and s.special is null and s.lieu = 'Vide' and s.ferme_oui is null;
  if v_force then
    raise exception 'Le Oui est obligatoire à partir du 4e sachet' using errcode = '22023';
  end if;

  perform app.fermer_groupe(p_sachet_id, 'Non', 0, 0);
end;
$$;

revoke all on function public.m_repondre_oui_impl(text, integer, integer) from public, anon, authenticated;
revoke all on function public.m_repondre_non_impl(text) from public, anon, authenticated;

create or replace function app.fermer_groupe(p_sachet_id text, p_reponse text, p_small integer, p_trim integer)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_sachet    public.sachet%rowtype;
  v_ref       text;
  v_r         public.reference%rowtype;
  v_forme     text;
  v_small     integer := coalesce(p_small, 0);
  v_trim      integer := coalesce(p_trim, 0);
  v_poids     integer;
  v_groupe_n  integer;
  v_sorties   integer;
  v_attendu   integer;
  v_ecart     integer;
  v_demarrage boolean;
  v_commentaire text;
  v_auteur    public.acteur := coalesce(app.role()::text::public.acteur, 'Automatique');
  v_ns        bigint[] := '{}';
  v_n         bigint;
  v_special   text;
  v_auj       date := app.aujourd_hui();
  v_fermes    text[];
begin
  select * into v_sachet from public.sachet where id = p_sachet_id;
  v_ref := v_sachet.ref_cbdoo;

  if p_reponse = 'Non' then
    insert into public.fin_de_sachet (ref_cbdoo, batch, sachet_id, date, qui, reponse, created_at)
    values (v_ref, v_sachet.batch, p_sachet_id, v_auj, app.role(), 'Non', clock_timestamp());

    insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
    values (app.role()::text::public.acteur, v_auj, (clock_timestamp())::time,
            'Sachet ' || p_sachet_id, 'Fin de sachet : Non', '', 'le fond passe dans le sachet suivant', '102');
    if v_ref is not null then
      perform app.verifier_fin_variete(v_ref, v_sachet.batch);
    end if;
    return;
  end if;

  if v_small < 0 or v_trim < 0 then
    raise exception 'Small bud et trim pesées : deux nombres, 0 ou plus' using errcode = '22023';
  end if;

  insert into public.reference (ref_cbdoo) values (v_ref) on conflict (ref_cbdoo) do nothing;
  select * into v_r from public.reference where ref_cbdoo = v_ref for update;
  -- 0728 (H1): the variety, then its open group, locked before anything is counted.
  perform 1 from public.sachet s
   where s.ref_cbdoo = v_ref and s.special is null and s.lieu = 'Vide' and s.ferme_oui is null
   order by s.id
   for update;

  v_forme := app.forme_produit(v_ref);
  if v_forme <> 'big bud' then v_small := 0; end if;
  if v_forme = 'trim' then v_trim := 0; end if;

  select coalesce(sum(s.poids_g), 0), count(*)
    into v_poids, v_groupe_n
    from public.sachet s
   where s.ref_cbdoo = v_ref and s.special is null and s.lieu = 'Vide' and s.ferme_oui is null;

  v_sorties := app.sorties_depuis(v_ref, v_r.dernier_oui_seq, v_forme);
  v_attendu := v_poids - v_sorties;
  v_ecart := v_attendu - v_small - v_trim;
  v_demarrage := coalesce(v_r.dernier_oui_j0, true);
  v_commentaire := nullif(concat_ws(' · ',
    case when v_demarrage then 'premier Oui après J0, écart de démarrage' end,
    case when v_ecart < 0 then 'écart négatif' end), '');

  v_n := app.ecrire_mouvement(v_auj, v_ref, v_forme, -v_attendu, 'Fin de sachet', 'Scan', p_sachet_id,
                              v_auteur, v_commentaire, p_sachet_id);
  if v_n is not null then v_ns := v_ns || v_n; end if;

  if v_small > 0 then
    v_special := app.deposer_special(v_ref, 'smallbud', v_small);
    v_ns := v_ns || app.ecrire_mouvement(v_auj, v_ref, 'small bud', v_small, 'Small bud', 'Scan', p_sachet_id,
                                         v_auteur, null, v_special);
  end if;
  if v_trim > 0 then
    v_special := app.deposer_special(v_ref, 'trim', v_trim);
    v_ns := v_ns || app.ecrire_mouvement(v_auj, v_ref, 'trim', v_trim, 'Trim', 'Scan', p_sachet_id,
                                         v_auteur, null, v_special);
  end if;

  -- 0727: the ids of the bags this Oui closes, so Corriger reopens exactly them.
  with f as (
    update public.sachet set ferme_oui = v_auj
     where ref_cbdoo = v_ref and special is null and lieu = 'Vide' and ferme_oui is null
    returning id)
  select coalesce(array_agg(id order by id), '{}'::text[]) into v_fermes from f;

  update public.reference
     set dernier_oui_le = v_auj,
         dernier_oui_seq = (select coalesce(max(n), 0) from public.mouvement),
         dernier_oui_j0 = false,
         version = version + 1
   where ref_cbdoo = v_ref;

  -- created_at from clock_timestamp(): m_corriger_dernier_oui finds "the last answer" by it,
  -- and now() ties every answer of one transaction.
  insert into public.fin_de_sachet (ref_cbdoo, batch, sachet_id, date, qui, reponse, small_g, trim_g, attendu_g, ecart_g, sachets,
                                    demarrage, seq_avant, le_avant, j0_avant, mouvements, sachets_fermes, created_at)
  values (v_ref, v_sachet.batch, p_sachet_id, v_auj, app.role(), 'Oui', v_small, v_trim, v_attendu, v_ecart, v_groupe_n,
          v_demarrage, v_r.dernier_oui_seq, v_r.dernier_oui_le, v_r.dernier_oui_j0, v_ns, v_fermes, clock_timestamp());

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, v_auj, (clock_timestamp())::time,
          'Sachet ' || p_sachet_id, 'Fin de sachet : Oui', '',
          'small ' || v_small || ' g, trim ' || v_trim || ' g, attendu ' || v_attendu || ' g, écart ' || v_ecart || ' g'
            || case when v_demarrage then ' (démarrage, ne compte pas)' else '' end, '105');

  -- First small bud of the variety: the "small bud" choice goes on the product page. Slack
  -- to Karol and Lukasz, task for both (column 7).
  if v_small > 0 and v_r.option_small_bud is null then
    update public.reference set option_small_bud = 'demandée', version = version + 1 where ref_cbdoo = v_ref;
    perform app.notifier('105', '#stock', array['@Karol', '@Lukasz'], 'Option small bud à créer',
      array['Réf. CBDOO : ' || v_ref, 'Première small bud de fond de sachet pesée, ajouter le choix small bud sur la fiche produit du site'],
      'Karol', 'Lukasz', 'Ajouter le choix small bud sur ' || v_ref, 'option_sb', null, null, null, v_ref,
      jsonb_build_object('screen', 'L', 'arg', 'ref:' || v_ref), v_auj);
  end if;

  perform app.verifier_fin_variete(v_ref, v_sachet.batch);
end;
$$;

create or replace function public.m_corriger_dernier_oui_impl(p_sachet_id text)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_fin public.fin_de_sachet%rowtype;
  v_dernier_scan uuid;
  v_n bigint;
  v_auteur public.acteur := coalesce(app.role()::text::public.acteur, 'Automatique');
begin
  if not app.peut_modifier('M') then
    raise exception 'Réservé à Scan (M)' using errcode = '42501';
  end if;

  select * into v_fin from public.fin_de_sachet where sachet_id = p_sachet_id order by created_at desc limit 1;
  if not found then raise exception 'Aucune réponse à corriger pour ce sachet' using errcode = 'P0002'; end if;

  -- 0728 (col 7): "tant que rien d'autre n'est scanné sur la variété".
  select id into v_dernier_scan from public.fin_de_sachet
   where ref_cbdoo is not distinct from v_fin.ref_cbdoo
   order by created_at desc limit 1;
  if v_dernier_scan is distinct from v_fin.id then
    raise exception 'Impossible : un autre sachet de cette variété a été scanné depuis' using errcode = '55000';
  end if;

  -- 0728 (L2): an answer from before the variety's J0 is history, J0 counted its result.
  if v_fin.created_at < (select min(m.created_at) from public.mouvement m
                          where m.ref_cbdoo = v_fin.ref_cbdoo and m.reference like 'J0 %') then
    raise exception 'Impossible : cette réponse date d''avant le J0 de la variété' using errcode = '55000';
  end if;

  perform 1 from public.sachet where id = p_sachet_id for update;

  if v_fin.reponse = 'Oui' then
    -- 0727: exactly the bags this Oui closed. A row written before 0727 has no list and
    -- falls back to the bags closed that day.
    if v_fin.sachets_fermes is not null then
      update public.sachet set ferme_oui = null where id = any(v_fin.sachets_fermes);
    else
      update public.sachet set ferme_oui = null
       where ref_cbdoo = v_fin.ref_cbdoo and special is null and lieu = 'Vide' and ferme_oui = v_fin.date;
    end if;

    foreach v_n in array coalesce(v_fin.mouvements, '{}'::bigint[]) loop
      perform app.inverser_mouvement(v_n, v_auteur, 'Oui du sachet ' || p_sachet_id || ' corrigé');
    end loop;

    if coalesce(v_fin.small_g, 0) > 0 then
      update public.sachet set poids_g = greatest(0, poids_g - v_fin.small_g)
       where ref_cbdoo = v_fin.ref_cbdoo and special = 'smallbud';
    end if;
    if coalesce(v_fin.trim_g, 0) > 0 then
      update public.sachet set poids_g = greatest(0, poids_g - v_fin.trim_g)
       where ref_cbdoo = v_fin.ref_cbdoo and special = 'trim';
    end if;

    -- A v2-58 answer (no seq_avant) never moved the new dernier Oui: leave it alone.
    if v_fin.seq_avant is not null then
      update public.reference
         set dernier_oui_le = v_fin.le_avant,
             dernier_oui_seq = v_fin.seq_avant,
             dernier_oui_j0 = coalesce(v_fin.j0_avant, true),
             version = version + 1
       where ref_cbdoo = v_fin.ref_cbdoo;
    end if;
  end if;

  delete from public.fin_de_sachet where id = v_fin.id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Sachet ' || p_sachet_id, 'Fin de sachet corrigée', v_fin.reponse, 'question posée de nouveau', '102');
end;
$$;

/* ---------- M7: which forme a product can hold ---------- */

-- A big bud variety holds big bud, and the small bud and trim weighed from its bags; a
-- Small bud product holds small bud and the trim of its bags; a Trim product holds trim.
create or replace function app.exiger_forme(p_ref text, p_forme text)
  returns void
  language plpgsql
  immutable
  set search_path = pg_catalog
as $$
declare
  v_produit text := app.forme_produit(p_ref);
begin
  if p_forme is null or p_forme not in ('big bud', 'small bud', 'trim') then
    raise exception 'Forme : big bud, small bud ou trim' using errcode = '22023';
  end if;
  if (v_produit = 'small bud' and p_forme = 'big bud') or (v_produit = 'trim' and p_forme <> 'trim') then
    raise exception 'Forme % impossible pour % : un produit % n''a que %', p_forme, p_ref, v_produit,
      case v_produit when 'small bud' then 'du small bud et du trim' else 'du trim' end
      using errcode = '22023';
  end if;
end;
$$;

revoke execute on function app.exiger_forme(text, text) from public, anon, authenticated;

/* ---------- M6, M7: customer return, Inventaire ---------- */

create or replace function public.f_retour_client(p_commande text, p_lignes jsonb)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_cmd    text := nullif(btrim(p_commande), '');
  v_l      jsonb;
  v_ref    text;
  v_g      integer;
  v_oui    integer := 0;
  v_non    integer := 0;
  v_refs   text[] := '{}';
  v_resume text[] := '{}';
  v_auteur public.acteur := coalesce(app.role()::text::public.acteur, 'Automatique');
  v_etat   text;
  v_forme  text;
begin
  if not app.peut_modifier('F') then
    raise exception 'Réservé à Réceptions (F)' using errcode = '42501';
  end if;
  if v_cmd is null then
    raise exception 'Numéro de commande obligatoire' using errcode = '22023';
  end if;
  if jsonb_typeof(p_lignes) is distinct from 'array' or jsonb_array_length(p_lignes) = 0 then
    raise exception 'Au moins un produit' using errcode = '22023';
  end if;

  for v_l in select value from jsonb_array_elements(p_lignes) loop
    v_ref := nullif(btrim(v_l ->> 'ref_cbdoo'), '');
    v_g := (v_l ->> 'grammes')::integer;
    if v_ref is null or coalesce(v_g, 0) <= 0 or jsonb_typeof(v_l -> 'revendable') is distinct from 'boolean' then
      raise exception 'Chaque produit : Réf. CBDOO, grammes (plus de 0) et revendable oui / non' using errcode = '22023';
    end if;
    -- 0727: an optional forme per line (the variety's small bud option comes back as small bud).
    v_forme := coalesce(nullif(btrim(v_l ->> 'forme'), ''), app.forme_produit(v_ref));
    -- 0728 (M6): the variety must exist; a typo would create a phantom reference.
    if not exists (select 1 from public.reference where ref_cbdoo = v_ref) then
      raise exception 'Réf. CBDOO inconnue : %', v_ref using errcode = '22023';
    end if;
    perform app.exiger_forme(v_ref, v_forme);
    if (v_l ->> 'revendable')::boolean then
      perform app.ecrire_mouvement(app.aujourd_hui(), v_ref, v_forme, v_g, 'Retour', 'Réception',
                                   v_cmd, v_auteur);
      v_oui := v_oui + 1;
      v_refs := v_refs || v_ref;
    else
      v_non := v_non + 1;
    end if;
    v_resume := v_resume || (v_ref || ' ' || v_g || ' g, revendable ' || case when (v_l ->> 'revendable')::boolean then 'oui' else 'non' end);
  end loop;

  insert into public.retour_client (date, commande, lignes, par)
  values (app.aujourd_hui(), v_cmd, p_lignes, v_auteur);
  delete from public.retour_attendu where commande = v_cmd;

  v_etat := case when v_non = 0 then 'oui' when v_oui = 0 then 'non' else 'en partie' end;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (v_auteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Commande client ' || v_cmd, 'Retour client reçu', '', array_to_string(v_resume, ' · '), '104');

  perform app.notifier('104', '#stock', array['@Lukasz'], 'Retour client reçu',
    array['Commande : ' || v_cmd] || v_resume,
    'Jay', null, 'Retour reçu, commande ' || v_cmd || ', revendable ' || v_etat || ' : traiter le client',
    'retour_client', null, null, null, v_cmd, jsonb_build_object('screen', 'N'), app.aujourd_hui());

  foreach v_ref in array coalesce((select array_agg(distinct x) from unnest(v_refs) x), '{}'::text[]) loop
    perform app.verifier_fin_variete(v_ref, null);
  end loop;

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, externe)
  values (auth.uid(), app.role(), 'f_retour_client', null, v_cmd,
          'un mouvement de stock est écrit, corrigez par une ligne inverse');
end;
$$;

create or replace function public.n_ajouter_mouvement(p_ref text, p_forme text, p_grammes integer, p_commentaire text)
  returns bigint
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_n bigint;
  v_ref text := nullif(btrim(p_ref), '');
begin
  if not app.peut_modifier('N') then
    raise exception 'Réservé à Mouvements (N)' using errcode = '42501';
  end if;
  if v_ref is null or coalesce(p_grammes, 0) = 0 or coalesce(btrim(p_commentaire), '') = '' then
    raise exception 'Réf. CBDOO, quantité (différente de 0) et commentaire obligatoires' using errcode = '22023';
  end if;
  perform app.exiger_forme(v_ref, p_forme);

  v_n := app.ecrire_mouvement(app.aujourd_hui(), v_ref, p_forme, p_grammes, 'Inventaire', 'Inventaire',
                              'inventaire ' || to_char(app.aujourd_hui(), 'DD/MM/YYYY'),
                              app.role()::text::public.acteur, p_commentaire);

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Stock ' || v_ref, 'Mouvement ajouté : Inventaire', '',
          p_grammes || ' g ' || p_forme || ' · ' || btrim(p_commentaire), '104');

  perform app.verifier_fin_variete(v_ref, null);

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, externe)
  values (auth.uid(), app.role(), 'n_ajouter_mouvement', 'reference', v_ref,
          'un mouvement de stock est écrit, corrigez par une ligne inverse');
  return v_n;
end;
$$;

create or replace function public.l_id_woo(p_ref text, p_id_woo text)
  returns integer
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_ref    text := nullif(btrim(p_ref), '');
  v_id     text := nullif(btrim(p_id_woo), '');
  v_avant  public.reference%rowtype;
  v_autre  text;
  v_v      public.vente_exportee%rowtype;
  v_n      integer := 0;
  v_auteur public.acteur := coalesce(app.role()::text::public.acteur, 'Automatique');
begin
  if not app.peut_modifier('L') then
    raise exception 'Réservé à Stock (L)' using errcode = '42501';
  end if;
  if v_ref is null or v_id is null then
    raise exception 'Réf. CBDOO et ID produit WooCommerce obligatoires' using errcode = '22023';
  end if;

  select ref_cbdoo into v_autre from public.reference where id_woo = v_id and ref_cbdoo <> v_ref;
  if v_autre is null then
    -- 0728: a Box produit's ID pasted on a variety would take the Box's sales.
    select 'Box produit ' || nom into v_autre from public.box_produit where id_woo = v_id limit 1;
  end if;
  if v_autre is not null then
    raise exception 'ID produit WooCommerce % déjà collé sur %', v_id, v_autre using errcode = '23505';
  end if;

  insert into public.reference (ref_cbdoo) values (v_ref) on conflict (ref_cbdoo) do nothing;
  select * into v_avant from public.reference where ref_cbdoo = v_ref for update;
  update public.reference set id_woo = v_id, version = version + 1 where ref_cbdoo = v_ref;

  for v_v in
    select * from public.vente_exportee
     where id_woo = v_id and statut = 'en attente'
     order by created_at
     for update
  loop
    if v_v.variation_g is not null then
      perform app.ecrire_mouvement(v_v.date, v_ref,
                                   case when v_v.option = 'small bud' then 'small bud' else app.forme_produit(v_ref) end,
                                   -(v_v.variation_g * v_v.quantite), 'Vente', 'Site', v_v.commande, 'Automatique',
                                   'écrite à la saisie de l''ID produit WooCommerce');
      update public.vente_exportee set statut = 'écrite', ref_cbdoo = v_ref where id = v_v.id;
      v_n := v_n + 1;
    end if;
  end loop;

  update public.tache set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'ID produit WooCommerce collé'
   where ouverte and type = 'id_woo' and ref = v_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (v_auteur, app.aujourd_hui(), (clock_timestamp())::time, 'Stock ' || v_ref, 'ID produit WooCommerce',
          coalesce(v_avant.id_woo, ''), v_id || case when v_n > 0 then ' · ' || v_n || ' ligne(s) Vente écrite(s)' else '' end, '100');

  if v_n > 0 then
    perform app.verifier_fin_variete(v_ref, null);
    insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, externe)
    values (auth.uid(), app.role(), 'l_id_woo', 'reference', v_ref,
            'un mouvement de stock est écrit, corrigez par une ligne inverse');
  else
    insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse)
    values (auth.uid(), app.role(), 'l_id_woo', 'reference', v_ref, v_avant.version,
            jsonb_build_object('table', 'reference', 'id', v_ref, 'set', jsonb_build_object('id_woo', v_avant.id_woo)));
  end if;
  return v_n;
end;
$$;


/* ---------- M7, M8: the SAV webhook ---------- */

drop function if exists public.n_sav(text, text, integer, text, text);

create or replace function public.n_sav(
  p_type      text,
  p_ref       text,
  p_grammes   integer,
  p_reference text,
  p_forme     text default null,
  p_ticket    text default null
)
  returns bigint
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_ref   text := nullif(btrim(p_ref), '');
  v_cmd   text := nullif(btrim(p_reference), '');
  v_forme text := coalesce(nullif(btrim(p_forme), ''), app.forme_produit(p_ref));
  v_n     bigint;
  v_msg   text;
  v_tk    text := nullif(btrim(p_ticket), '');
  v_exp   integer;
  v_ann   integer;
begin
  perform app.refuser_simulation_en_production();

  if coalesce(auth.role(), '') <> 'service_role' and not app.peut_modifier('N') then
    raise exception 'Réservé à Mouvements (N)' using errcode = '42501';
  end if;
  if p_type is null or p_type not in ('Annulation vente', 'Échantillon', 'Cadeau', 'Échange', 'Renvoi') then
    raise exception 'Type SAV : Annulation vente, Échantillon, Cadeau, Échange ou Renvoi' using errcode = '22023';
  end if;
  if v_ref is null or coalesce(p_grammes, 0) <= 0 then
    raise exception 'Réf. CBDOO et grammes (plus de 0) obligatoires' using errcode = '22023';
  end if;
  perform app.exiger_forme(v_ref, v_forme);

  -- 0728: the variety is locked first, so the ticket check and the cap below hold against a
  -- concurrent call.
  insert into public.reference (ref_cbdoo) values (v_ref) on conflict (ref_cbdoo) do nothing;
  perform 1 from public.reference where ref_cbdoo = v_ref for update;

  -- 0728 (M8): a SAV ticket is written once; the webhook's retry gets the same N° mouvement.
  if v_tk is not null then
    select n into v_n from public.mouvement where ticket_sav = v_tk;
    if found then
      return v_n;
    end if;
  end if;

  -- "Seulement pour une commande déjà exportée" (column 9), and never more than was exported
  -- for that order, variety and forme (0728, M8).
  if p_type = 'Annulation vente' then
    select coalesce(-sum(m.quantite_g), 0) into v_exp from public.mouvement m
     where m.ref_cbdoo = v_ref and m.forme = v_forme and m.type in ('Vente', 'Vente Box produit')
       and split_part(m.reference, ' · ', 1) = v_cmd;
    if v_cmd is null or v_exp <= 0 then
      raise exception 'Annulation refusée : la commande % n''a pas été exportée pour %', coalesce(v_cmd, '(vide)'), v_ref
        using errcode = '55000';
    end if;
    select coalesce(sum(m.quantite_g), 0) into v_ann from public.mouvement m
     where m.ref_cbdoo = v_ref and m.forme = v_forme and m.type = 'Annulation vente' and m.reference = v_cmd;
    if v_ann + p_grammes > v_exp then
      raise exception 'Annulation refusée : % g déjà annulés sur les % g exportés de % pour la commande %', v_ann, v_exp, v_ref, v_cmd
        using errcode = '55000';
    end if;
  end if;

  v_n := app.ecrire_mouvement(app.aujourd_hui(), v_ref, v_forme,
                              case when p_type = 'Annulation vente' then p_grammes else -p_grammes end,
                              p_type, 'SAV', v_cmd, 'Jay', null, null, null, null, v_tk);

  v_msg := case p_type
    when 'Annulation vente' then 'Commande annulée, ne pas envoyer'
    when 'Cadeau'           then 'Ajouter ' || p_grammes || ' g de ' || v_ref || ' en cadeau'
    when 'Échantillon'      then 'Commande SAV à préparer : ' || p_grammes || ' g de ' || v_ref || ' (échantillon)'
    when 'Échange'          then 'Commande SAV à préparer : ' || p_grammes || ' g de ' || v_ref || ' (remplacement)'
    when 'Renvoi'           then 'Commande SAV à préparer : ' || p_grammes || ' g de ' || v_ref || ' (renvoi colis perdu)'
  end;
  insert into public.instruction_expedition (date, commande, message) values (app.aujourd_hui(), v_cmd, v_msg);

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values ('Automatique', app.aujourd_hui(), (clock_timestamp())::time,
          'Stock ' || v_ref, 'Mouvement CRM SAV : ' || p_type, '',
          p_grammes || ' g ' || v_forme || coalesce(' · ' || v_cmd, ''),
          case when p_type = 'Échantillon' then '103' else '104' end);

  perform app.verifier_fin_variete(v_ref, null);

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, externe)
  values (auth.uid(), app.role(), 'n_sav', 'reference', v_ref,
          'un mouvement de stock est écrit, corrigez par une ligne inverse');
  return v_n;
end;
$$;

comment on function public.n_sav(text, text, integer, text, text, text) is
  'Stock pipeline v10, columns 9 to 12. The future n8n webhook calls it with the service role '
  '(p_ticket: the CRM SAV ticket, written once); the simulation panel calls it as the '
  'signed-in person, simulated clock only (0724).';

/* ---------- F6: rupture, the Box produit alert ---------- */

create or replace function app.declencher_rupture(p_ref text, p_motif text)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_deja boolean;
  v_batch text;
  v_boxes text;
  v_box   record;
begin
  select rupture_le is not null and coupee_le is null and remise_en_ligne_le is null
    into v_deja
    from public.reference where ref_cbdoo = p_ref;
  if coalesce(v_deja, false) then return; end if;

  update public.reference set rupture_le = app.aujourd_hui(), version = version + 1 where ref_cbdoo = p_ref;

  select batch into v_batch from public.ligne where ref_cbdoo = p_ref order by created_at desc limit 1;

  select string_agg(bp.nom, ', ') into v_boxes
    from public.box_produit bp
    join public.box_composition bc on bc.id = app.derniere_composition(bp.id)
   where exists (select 1 from jsonb_array_elements(bc.lignes) l where l ->> 'ref_cbdoo' = p_ref);

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values ('Automatique', app.aujourd_hui(), (clock_timestamp())::time,
          'Stock ' || p_ref, 'Rupture de la variété', '', p_motif, '114');

  perform app.notifier('114', '#stock', array['@Karol', '@Lukasz'], 'Rupture de la variété',
    array['Réf. CBDOO : ' || p_ref, 'Dernier lot : Batch ' || coalesce(v_batch, ''),
          'Box produit concernés : ' || coalesce(v_boxes, 'aucun'), 'Karol, coupe la variété sur le site'],
    'Karol', 'Lukasz', 'Couper ' || p_ref || ' sur le site', 'couper', null, null, null, p_ref,
    jsonb_build_object('screen', 'L', 'arg', 'ref:' || p_ref), app.aujourd_hui());

  -- 0728 (col 16): every Box produit whose current composition holds the variety is in alert,
  -- a task for Karol and Lukasz (twins, closed together), no Slack beyond the one above.
  for v_box in
    select bp.id, bp.nom
      from public.box_produit bp
      join public.box_composition bc on bc.id = app.derniere_composition(bp.id)
     where exists (select 1 from jsonb_array_elements(bc.lignes) l where l ->> 'ref_cbdoo' = p_ref)
     order by bp.nom
  loop
    insert into public.tache (pour, titre, type, ref, lien, date, heure)
    select x.pour, v_box.nom || ' contient ' || p_ref || ', en rupture : retirer le Box du site ou changer sa composition',
           'box_alerte', v_box.id, jsonb_build_object('screen', 'P'), app.aujourd_hui(), (clock_timestamp())::time
      from (values ('Karol'::public.role_app), ('Lukasz'::public.role_app)) x(pour)
    on conflict do nothing;
  end loop;
end;
$$;

/* ---------- F10: the ID produit WooCommerce of a Box produit ---------- */

-- Box produit form, "Modifier": the ID produit WooCommerce is editable. Refused when a
-- variety or another Box produit already carries it (vente_export matches on it). Real
-- inverse: Retour puts the previous ID back.
create or replace function public.p_box_id_woo(p_box_id text, p_id_woo text)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_box public.box_produit%rowtype;
  v_id  text := nullif(btrim(p_id_woo), '');
begin
  if not app.peut_modifier('P') then
    raise exception 'Réservé à Box produit (P)' using errcode = '42501';
  end if;
  if v_id is null then
    raise exception 'ID produit WooCommerce obligatoire' using errcode = '22023';
  end if;
  select * into v_box from public.box_produit where id = p_box_id for update;
  if not found then
    raise exception 'Box produit introuvable' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.box_produit where id_woo = v_id and id <> p_box_id)
     or exists (select 1 from public.reference where id_woo = v_id) then
    raise exception 'ID produit WooCommerce % déjà utilisé', v_id using errcode = '23505';
  end if;
  if v_box.id_woo is not distinct from v_id then
    return;
  end if;

  update public.box_produit set id_woo = v_id where id = p_box_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Box produit ' || v_box.nom, 'ID produit WooCommerce', coalesce(v_box.id_woo, ''), v_id, '109');

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, inverse)
  values (auth.uid(), app.role(), 'p_box_id_woo', 'box_produit', p_box_id,
          jsonb_build_object('table', 'box_produit', 'id', p_box_id, 'set', jsonb_build_object('id_woo', v_box.id_woo)));
end;
$$;

revoke execute on function public.p_box_id_woo(text, text) from public, anon;
grant execute on function public.p_box_id_woo(text, text) to authenticated;

/* ---------- F5, F1: the two views ---------- */

create or replace view public.v_stock
  with (security_invoker = on)
as
with refs as (
  select ref_cbdoo from public.reference
  union
  select ref_cbdoo from public.sachet where ref_cbdoo is not null
  union
  select ref_cbdoo from public.mouvement
),
base as (
  select
    x.ref_cbdoo,
    case when left(upper(x.ref_cbdoo), 9) = 'SMALL BUD' then 'small bud'
         when left(upper(x.ref_cbdoo), 4) = 'TRIM' then 'trim'
         else 'big bud' end as forme,
    coalesce(r.dernier_oui_seq, 0) as dernier_oui_seq,
    r.dernier_oui_le,
    coalesce(r.dernier_oui_j0, true) as dernier_oui_j0,
    r.rupture_le,
    r.derniers_sachets_le,
    r.option_small_bud,
    r.id_woo,
    app.aujourd_hui() as auj
  from refs x
  left join public.reference r on r.ref_cbdoo = x.ref_cbdoo
  -- 0727: the figures are for the screens that hold Stock (L). A role without it would read
  -- a ledger its RLS lets through next to bags it does not (Jay: N but not L).
  where app.role() is null or app.peut_voir('L')
),
calc as (
  select
    b.*,
    cat.categorie,
    coalesce(sa.batches, '{}'::text[]) as batches,
    coalesce(th.g, 0)::integer as theorique_g,
    coalesce(sa.physique_g, 0)::integer as physique_g,
    coalesce(sa.local_g, 0)::integer as local_g,
    coalesce(sa.box_g, 0)::integer as box_g,
    coalesce(sa.nb_local, 0)::integer as nb_local,
    coalesce(sa.nb_box, 0)::integer as nb_box,
    coalesce(sa.nb_vide, 0)::integer as nb_vide,
    coalesce(so.g, 0)::integer as sorties_depuis_oui_g,
    sp.small_bud_g,
    sp.trim_g,
    case when coalesce(vi.g, 0) > 0 then vi.g / 30.0 end as vitesse
  from base b
  cross join lateral (select app.categorie_ref(b.ref_cbdoo) as categorie) cat
  left join lateral (
    select
      array_agg(distinct s.batch order by s.batch) filter (where s.lieu <> 'Vide' and s.batch is not null) as batches,
      sum(s.poids_g) filter (where s.lieu <> 'Vide') as physique_g,
      sum(s.poids_g) filter (where s.lieu = 'En stock local') as local_g,
      sum(s.poids_g) filter (where s.lieu = 'Au box') as box_g,
      count(*) filter (where s.lieu = 'En stock local') as nb_local,
      count(*) filter (where s.lieu = 'Au box') as nb_box,
      count(*) filter (where s.lieu = 'Vide') as nb_vide
    from public.sachet s
    where s.ref_cbdoo = b.ref_cbdoo and s.special is null) sa on true
  left join lateral (
    select sum(m.quantite_g) as g from public.mouvement m
     where m.ref_cbdoo = b.ref_cbdoo and m.forme = b.forme) th on true
  left join lateral (
    select -sum(m.quantite_g) as g from public.mouvement m
     where m.ref_cbdoo = b.ref_cbdoo and m.forme = b.forme and m.n > b.dernier_oui_seq
       and m.type in ('Vente', 'Vente Box produit', 'Échantillon', 'Cadeau', 'Échange', 'Renvoi',
                      'Annulation vente', 'Retour')) so on true
  left join lateral (
    select
      case when b.forme = 'big bud' and bool_or(m.forme = 'small bud')
           then coalesce(sum(m.quantite_g) filter (where m.forme = 'small bud'), 0)::integer end as small_bud_g,
      case when b.forme <> 'trim' and bool_or(m.forme = 'trim')
           then coalesce(sum(m.quantite_g) filter (where m.forme = 'trim'), 0)::integer end as trim_g
    from public.mouvement m
    where m.ref_cbdoo = b.ref_cbdoo and m.forme <> b.forme) sp on true
  left join lateral (
    select -sum(m.quantite_g) as g from public.mouvement m
     where m.ref_cbdoo = b.ref_cbdoo and m.forme = b.forme and m.date > b.auj - 30
       and m.type in ('Vente', 'Vente Box produit', 'Annulation vente')) vi on true
),
fin as (
  select
    c.*,
    c.physique_g - c.sorties_depuis_oui_g as vendables_g,
    case when c.vitesse is not null
         then floor(greatest(0, c.physique_g - c.sorties_depuis_oui_g) / c.vitesse)::integer end as jours_restants,
    (c.physique_g - c.sorties_depuis_oui_g) <= 0 or (c.nb_local + c.nb_box) = 0 as en_rupture
  from calc c
)
select
  f.ref_cbdoo,
  f.forme,
  f.categorie,
  f.batches,
  f.theorique_g,
  f.physique_g,
  f.vendables_g,
  f.theorique_g - f.vendables_g as ecart_g,
  f.local_g,
  f.box_g,
  f.nb_local,
  f.nb_box,
  f.nb_vide,
  f.small_bud_g,
  f.trim_g,
  f.sorties_depuis_oui_g,
  f.dernier_oui_le,
  f.dernier_oui_j0,
  round(f.vitesse, 1) as vitesse_g_jour,
  f.jours_restants,
  f.auj + f.jours_restants as rupture_estimee_le,
  coalesce(f.jours_restants <= 14, false) as a_risque,
  f.en_rupture,
  not f.en_rupture and ((f.nb_local + f.nb_box) <= 2 or f.derniers_sachets_le is not null) as derniers_sachets,
  f.nb_local <= 1 and f.nb_box > 0 as a_ramener,
  f.nb_box = 0 and (coalesce(f.jours_restants <= 14, false) or f.en_rupture) as a_recommander,
  f.rupture_le,
  f.option_small_bud,
  f.id_woo
from fin f;

create or replace view public.v_reachat
  with (security_invoker = on)
as
with p as (
  select app.aujourd_hui() as auj
)
select
  s.ref_cbdoo,
  s.categorie,
  coalesce(v.g, 0)::integer as vendus_mois_g,
  (13 - extract(month from p.auj))::integer as mois_restants,
  (coalesce(v.g, 0) * (13 - extract(month from p.auj)))::integer as necessaire_g,
  s.physique_g,
  coalesce(t.g, 0)::integer as transit_g,
  greatest(0, coalesce(v.g, 0) * (13 - extract(month from p.auj)) - s.physique_g - coalesce(t.g, 0))::integer as a_racheter_g,
  r.taux_recommande
from public.v_stock s
cross join p
left join public.reference r on r.ref_cbdoo = s.ref_cbdoo
left join lateral (
  select -sum(m.quantite_g) as g from public.mouvement m
   where m.ref_cbdoo = s.ref_cbdoo and m.forme = s.forme
     and m.type in ('Vente', 'Vente Box produit', 'Annulation vente')
     and m.date >= (date_trunc('month', p.auj) - interval '1 month')::date
     and m.date < date_trunc('month', p.auj)::date) v on true
cross join lateral (select app.transit_ref(s.ref_cbdoo) as g) t;

revoke all on public.v_stock, public.v_reachat from anon;
revoke insert, update, delete, truncate, references, trigger on public.v_stock, public.v_reachat from authenticated;
grant select on public.v_stock, public.v_reachat to authenticated, service_role;

/* ---------- L1, M1, M3: J0 ---------- */

create or replace function app.j0_stock(p_date date, p_auteur public.acteur)
  returns integer
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_ref_j0 text;
  v_r      record;
  v_n      integer := 0;
  v_seq    bigint;
  v_l      record;
begin
  if p_date is null or p_auteur is null then
    raise exception 'J0 : date et auteur obligatoires' using errcode = '22023';
  end if;
  -- 0728 (L1): the lock before the check, so two runs cannot both pass it.
  perform pg_advisory_xact_lock(hashtextextended('app.j0_stock', 0));
  if exists (select 1 from public.mouvement where reference like 'J0 %') then
    raise exception 'J0 déjà écrit : le stock de départ ne s''écrit qu''une fois' using errcode = '55000';
  end if;

  v_ref_j0 := 'J0 ' || to_char(p_date, 'DD/MM/YYYY');

  insert into public.reference (ref_cbdoo)
  select distinct s.ref_cbdoo from public.sachet s where s.ref_cbdoo is not null
  union
  select distinct l.ref_cbdoo from public.ligne l
   where l.pret_a_produire = 'Prêt à produire' and coalesce(btrim(l.ref_cbdoo), '') <> ''
  on conflict (ref_cbdoo) do nothing;

  -- 0728 (M1): a validated line without bags and without its Réception row (validated before
  -- the ledger) gets one now, tied to the line, so a later Corriger le contrôle or a
  -- re-validation inverts it like any other Réception.
  for v_l in
    select l.* from public.ligne l
     where l.pret_a_produire = 'Prêt à produire' and coalesce(l.quantite_recue_kg, 0) > 0
       and coalesce(btrim(l.ref_cbdoo), '') <> ''
       and not exists (select 1 from public.sachet s where s.ligne_id = l.id)
       and not exists (select 1 from public.mouvement m
                        where m.ligne_id = l.id and m.type = 'Réception' and m.inverse_de is null
                          and not exists (select 1 from public.mouvement i where i.inverse_de = m.n))
     order by l.ref_cbdoo, l.id
  loop
    if app.ecrire_mouvement(p_date, v_l.ref_cbdoo, app.forme_produit(v_l.ref_cbdoo), round(v_l.quantite_recue_kg * 1000)::integer,
                            'Réception', 'Réception',
                            v_ref_j0 || ' · ' || coalesce(v_l.pesee_rec_id || ' · ', '') || 'Batch ' || coalesce(v_l.batch, ''),
                            p_auteur, null, null, v_l.id) is not null then
      v_n := v_n + 1;
    end if;
  end loop;

  for v_r in
    with sacs as (
      -- 0727: a bag printed before its line had a Réf. CBDOO (new product) counts under the
      -- line's ref once the name is validated, even before the labels are reprinted.
      select coalesce(s.ref_cbdoo, l.ref_cbdoo) as ref_cbdoo,
             case s.special when 'smallbud' then 'small bud' when 'trim' then 'trim'
                            else app.forme_produit(coalesce(s.ref_cbdoo, l.ref_cbdoo)) end as forme,
             sum(s.poids_g) as g
        from public.sachet s
        left join public.ligne l on l.id = s.ligne_id
       where coalesce(s.ref_cbdoo, l.ref_cbdoo) is not null and s.lieu <> 'Vide'
         -- 0728 (M3): a special bag counts only when labelled and weighed at J0; an older one
         -- holds a cumulative deposit weight, not what is in it.
         and (s.special is null or s.imprime_le = p_date)
       group by 1, 2
    ),
    -- 0727: a line validated (Prêt à produire, weighed, Réf. CBDOO set) whose labels are
    -- not printed yet has no bag: its grams are stock all the same, and the bags catch up
    -- in physique when j_imprimer prints them.
    sans_sac as (
      select l.ref_cbdoo, app.forme_produit(l.ref_cbdoo) as forme,
             sum(round(l.quantite_recue_kg * 1000)) as g
        from public.ligne l
       where l.pret_a_produire = 'Prêt à produire' and coalesce(l.quantite_recue_kg, 0) > 0
         and coalesce(btrim(l.ref_cbdoo), '') <> ''
         and not exists (select 1 from public.sachet s where s.ligne_id = l.id)
       group by 1, 2
    ),
    cible as (
      select ref_cbdoo, forme, sum(g) as g from (select * from sacs union all select * from sans_sac) x group by 1, 2
    ),
    lignes as (
      select m.ref_cbdoo, m.forme, sum(m.quantite_g) as g from public.mouvement m group by 1, 2
    )
    select coalesce(s.ref_cbdoo, l.ref_cbdoo) as ref_cbdoo, coalesce(s.forme, l.forme) as forme,
           coalesce(s.g, 0)::integer - coalesce(l.g, 0)::integer as ecart
      from cible s
      full join lignes l on l.ref_cbdoo = s.ref_cbdoo and l.forme = s.forme
     order by 1, 2
  loop
    if app.ecrire_mouvement(p_date, v_r.ref_cbdoo, v_r.forme, v_r.ecart, 'Inventaire', 'Inventaire', v_ref_j0,
                            p_auteur, 'stock de départ, sachets étiquetés') is not null then
      v_n := v_n + 1;
    end if;
  end loop;

  select coalesce(max(n), 0) into v_seq from public.mouvement;
  update public.reference
     set dernier_oui_le = p_date, dernier_oui_seq = v_seq, dernier_oui_j0 = true, version = version + 1;
  update public.sachet set ferme_oui = p_date
   where special is null and lieu = 'Vide' and ferme_oui is null;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (p_auteur, p_date, (clock_timestamp())::time, 'Stock', 'J0 : stock de départ', '',
          v_n || ' ligne(s) Inventaire ou Réception · ' || v_ref_j0, '104');
  return v_n;
end;
$$;

/* ---------- privileges (create or replace keeps them; restated for a first apply) ---------- */

revoke execute on function app.j0_stock(date, public.acteur) from public, anon, authenticated;
grant execute on function app.j0_stock(date, public.acteur) to service_role;
revoke execute on function app.deposer_special(text, text, integer) from public, anon, authenticated;
revoke execute on function app.fermer_groupe(text, text, integer, integer) from public, anon, authenticated;
revoke execute on function app.declencher_rupture(text, text) from public, anon, authenticated;
revoke all on function public.m_corriger_dernier_oui_impl(text) from public, anon, authenticated;

revoke execute on function public.m_scan_local(text) from public, anon;
revoke execute on function public.m_scan_vide(text) from public, anon;
revoke execute on function public.f_retour_client(text, jsonb) from public, anon;
revoke execute on function public.n_ajouter_mouvement(text, text, integer, text) from public, anon;
revoke execute on function public.n_sav(text, text, integer, text, text, text) from public, anon;
revoke execute on function public.l_id_woo(text, text) from public, anon;
grant execute on function public.m_scan_local(text) to authenticated;
grant execute on function public.m_scan_vide(text) to authenticated;
grant execute on function public.f_retour_client(text, jsonb) to authenticated;
grant execute on function public.n_ajouter_mouvement(text, text, integer, text) to authenticated;
grant execute on function public.n_sav(text, text, integer, text, text, text) to authenticated, service_role;
grant execute on function public.l_id_woo(text, text) to authenticated;
