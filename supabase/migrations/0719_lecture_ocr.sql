-- 0719_lecture_ocr.sql
-- Real document reading (Mistral OCR through n8n, supabase/functions/lire-document).
-- docs/ocr-connexion-report.md.
--
-- 1. Supplier matching. The fixtures read 'Green Valley' and the seed stores 'Green Valley',
--    so b1_creer_impl could match on `nom = p_fournisseur_lu`. A real quote prints the legal
--    name ('GREEN VALLEY SAS', 'Green Valley S.A.S.'), which never matched. The label read
--    (f_photo_etiquette) had the mirror problem: exact match on fournisseur.expediteurs only.
--    Both now go through app.fournisseur_par_nom, which compares normalised names (upper
--    case, no accents, no punctuation, no legal suffix, single spaces) against the supplier
--    name and every entry of its expediteurs list.
-- 2. public.c_facture_lue: c_facture (fixtures, driven by a variante) ported to a real
--    invoice read, the double check computed from the lines the OCR returned.
-- 3. public.peut_modifier_ecran: the edit-level twin of public.peut_voir_ecran, so the Edge
--    Function can ask the access matrix with the caller's own JWT.
--
-- b1_creer_impl and f_photo_etiquette are copied from their live definitions
-- (pg_get_functiondef after a reset with 0001..0718 applied); only the supplier lookup line
-- changes. `create or replace` keeps their existing grants. Idempotent. Never an em dash.

/* ---------- normalisation helpers ---------- */

-- Upper case, accents folded, dots dropped (so S.A.S. becomes SAS), any other run of
-- non alphanumerics turned into one space, trimmed. NULL for an empty result.
create or replace function app.texte_normalise(p text)
returns text
language sql
immutable
set search_path = public, pg_catalog
as $$
  select nullif(btrim(regexp_replace(
    replace(
      upper(translate(coalesce(p, ''),
        'àâäáãåçéèêëíìîïñóòôöõúùûüýÿÀÂÄÁÃÅÇÉÈÊËÍÌÎÏÑÓÒÔÖÕÚÙÛÜÝŸ',
        'aaaaaaceeeeiiiinooooouuuuyyAAAAAACEEEEIIIINOOOOOUUUUYY')),
      '.', ''),
    '[^A-Z0-9]+', ' ', 'g')), '')
$$;

-- texte_normalise, then the legal form words removed wherever they stand as a word.
create or replace function app.nom_normalise(p text)
returns text
language sql
immutable
set search_path = public, pg_catalog
as $$
  select nullif(btrim(regexp_replace(
    regexp_replace(coalesce(app.texte_normalise(p), ''),
      '\m(SASU|SAS|SARL|EURL|SA|GMBH|AG|BV|NV|SL|SRL|SPA|LTD|LLC|INC)\M', ' ', 'g'),
    '\s+', ' ', 'g')), '')
$$;

-- The supplier a read name designates, or NULL. The supplier name wins over an expediteurs
-- entry, then the smallest id, so the answer is stable.
create or replace function app.fournisseur_par_nom(p_nom text)
returns text
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  with lu as (select app.nom_normalise(p_nom) as n)
  select f.id
    from public.fournisseur f, lu
   where lu.n is not null
     and (app.nom_normalise(f.nom) = lu.n
          or exists (select 1 from unnest(f.expediteurs) e where app.nom_normalise(e) = lu.n))
   order by (app.nom_normalise(f.nom) = lu.n) desc, f.id
   limit 1
$$;

-- Called only from inside SECURITY DEFINER RPCs (0716 convention).
revoke execute on function app.texte_normalise(text)     from public, anon, authenticated;
revoke execute on function app.nom_normalise(text)       from public, anon, authenticated;
revoke execute on function app.fournisseur_par_nom(text) from public, anon, authenticated;
grant execute on function app.texte_normalise(text)     to service_role;
grant execute on function app.nom_normalise(text)       to service_role;
grant execute on function app.fournisseur_par_nom(text) to service_role;

/* ---------- screen edit right, for the Edge Function ---------- */

create or replace function public.peut_modifier_ecran(p_ecran text)
returns boolean
language sql
stable
set search_path = public, pg_catalog
as $$
  select app.peut_modifier(p_ecran::character)
$$;
revoke execute on function public.peut_modifier_ecran(text) from public, anon;
grant execute on function public.peut_modifier_ecran(text) to authenticated, service_role;

/* ---------- b1_creer_impl: live body, supplier lookup replaced ---------- */

CREATE OR REPLACE FUNCTION public.b1_creer_impl(p_mode text, p_devis_fichier text, p_facture_fichier text, p_fournisseur_lu text, p_montant numeric, p_iban_lu text, p_date_facture date, p_illisible boolean, p_lignes jsonb, p_aujourdhui date)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_id           text;
  v_fournisseur_id text;
  v_ligne        jsonb;
  v_qualif       record;
begin
  if not app.peut_modifier('C') or not app.peut_modifier('B') then  -- 0708: was role_in('Lukasz')
    raise exception 'Réservé à Lukasz' using errcode = '42501';
  end if;
  if p_mode not in ('Devis', 'Facture') then
    raise exception 'Mode invalide';
  end if;

  v_id := app.next_cmd_id(p_aujourdhui);

  if not p_illisible then
    v_fournisseur_id := app.fournisseur_par_nom(p_fournisseur_lu);  -- 0719: was nom = p_fournisseur_lu
  end if;

  insert into public.commande (
    id, date_creation, cree_par, mode, statut,
    fournisseur_id, fournisseur_lu, fournisseur_valide, lignes_validees, illisible,
    montant, iban_lu, devis_fichier, facture_fichier, date_facture,
    facture_presente, cases, comparaisons, probleme,
    double_check, version
  ) values (
    v_id, p_aujourdhui, app.role(), p_mode, 'Devis reçu',
    v_fournisseur_id, case when p_illisible then '' else p_fournisseur_lu end, false, false, coalesce(p_illisible, false),
    p_montant, case when p_illisible then '' else p_iban_lu end,
    case when p_mode = 'Facture' then null else p_devis_fichier end,
    case when p_mode = 'Facture' then p_facture_fichier else null end,
    case when p_mode = 'Facture' then p_date_facture else null end,
    case when p_mode = 'Facture' then 'Oui' else null end,
    '{}'::jsonb, null, null,
    case when p_mode = 'Facture' then 'sans devis' else null end, 0
  );

  for v_ligne in select * from jsonb_array_elements(coalesce(p_lignes, '[]'::jsonb))
  loop
    select * into v_qualif
      from app.qualifier_ligne(v_fournisseur_id, v_ligne ->> 'ref_fournisseur', null);

    insert into public.ligne (
      cmd_id, ref_fournisseur, quantite_kg, prix_achat_g, categorie, type_produit, nouveau,
      facture_presente, trouve, version
    ) values (
      v_id,
      coalesce(v_ligne ->> 'ref_fournisseur', ''),
      nullif(v_ligne ->> 'quantite_kg', '')::numeric,
      nullif(v_ligne ->> 'prix_achat_g', '')::numeric,
      'Cher', v_qualif.type_produit, v_qualif.nouveau,
      case when p_mode = 'Facture' then 'Oui' else null end,
      v_qualif.trouve, 0
    );
  end loop;

  perform app.jl(
    'Commande ' || v_id,
    'Commande créée' || case when p_mode = 'Facture' then ' avec la facture, sans devis' else '' end,
    '', 'Statut commande = Devis reçu',
    case when p_mode = 'Facture' then '4' else '3' end,
    p_aujourdhui, app.role()::text::public.acteur, v_id
  );

  if p_illisible then
    perform app.jl('Commande ' || v_id, 'Lecture IA : lecture impossible', '', '', '3', p_aujourdhui, 'Automatique'::public.acteur, v_id);
  else
    perform app.jl(
      'Commande ' || v_id,
      'Lecture IA du ' || case when p_mode = 'Facture' then 'fichier facture' else 'devis' end
        || ' : fournisseur ' || case when v_fournisseur_id is not null then 'trouvé' else 'pas trouvé (' || coalesce(p_fournisseur_lu, '') || ')' end
        || ', Montant = ' || coalesce(p_montant::text, ''),
      '', '', case when p_mode = 'Facture' then '4' else '3' end,
      p_aujourdhui, 'Automatique'::public.acteur, v_id
    );
  end if;

  return v_id;
end;
$function$;

/* ---------- f_photo_etiquette: live body, supplier lookup replaced ---------- */

CREATE OR REPLACE FUNCTION public.f_photo_etiquette(p_reception_id text, p_photo text, p_lecture text, p_expediteur text DEFAULT NULL::text, p_transporteur text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_avant reception;
  v_fournisseur_id text;
begin
  select * into v_avant from reception where id = p_reception_id for update;
  if not found then raise exception 'Réception introuvable'; end if;
  if not app.peut_modifier('F') then raise exception 'Pas les droits sur la fiche colis'; end if;
  if v_avant.cmd_id is not null or v_avant.echantillons then
    raise exception 'Réception déjà reliée ou marquée Échantillons';
  end if;

  if p_lecture = 'illisible' then
    update reception set
      photo_etiquette = p_photo, lecture = to_jsonb('illisible'::text), expediteur = null, transporteur = null,
      fournisseur_id = null, version = version + 1
    where id = p_reception_id;
    perform reception_jl('Réception ' || p_reception_id,
      case when v_avant.photo_etiquette is null then 'Photo étiquette d''expédition prise' else 'Photo étiquette d''expédition reprise' end,
      coalesce(v_avant.photo_etiquette, ''), p_photo, '27', null, null, p_reception_id);
    perform reception_jl('Réception ' || p_reception_id, 'Lecture IA de l''étiquette : illisible', '', 'fournisseur inconnu', '29', 'Automatique', null, p_reception_id);
  else
    v_fournisseur_id := app.fournisseur_par_nom(p_expediteur);  -- 0719: was p_expediteur = any(expediteurs)
    update reception set
      photo_etiquette = p_photo, lecture = to_jsonb('ok'::text), expediteur = p_expediteur, transporteur = p_transporteur,
      fournisseur_id = v_fournisseur_id, version = version + 1
    where id = p_reception_id;
    perform reception_jl('Réception ' || p_reception_id,
      case when v_avant.photo_etiquette is null then 'Photo étiquette d''expédition prise' else 'Photo étiquette d''expédition reprise' end,
      coalesce(v_avant.photo_etiquette, ''), p_photo, '27', null, null, p_reception_id);
    perform reception_jl('Réception ' || p_reception_id, 'Lecture IA de l''étiquette : Expéditeur, Transporteur', '',
      p_expediteur || ' · ' || coalesce(p_transporteur, '') || ' · ' || coalesce((select nom from fournisseur where id = v_fournisseur_id), 'fournisseur inconnu'),
      '29', 'Automatique', null, p_reception_id);
  end if;

  perform reception_action_log('f_photo_etiquette', 'reception', p_reception_id, v_avant.version,
    jsonb_build_object('table', 'reception', 'id', p_reception_id, 'set', jsonb_build_object(
      'photo_etiquette', v_avant.photo_etiquette, 'lecture', v_avant.lecture, 'expediteur', v_avant.expediteur,
      'transporteur', v_avant.transporteur, 'fournisseur_id', v_avant.fournisseur_id)));
end;
$function$;

/* ---------- c_facture_lue: c_facture driven by a real read ---------- */

-- p_lignes is the OCR's lines as n8n returns them: [{ "ref": text, "q": kg, "p": euros/g }].
-- Each quote line is matched to the first invoice line with the same normalised product
-- name. Comparison at the stored precision (quantity 3 decimals, price 4), zero tolerance,
-- as the fixtures' écart variant implies: any difference is an écart. A quote line absent
-- from the invoice is a quantity écart with facture = 0. When one line differs on both,
-- the quantity is reported (the UI's double_check JSON holds one field per line).
-- Unreadable (p_illisible, or no line at all) takes c_facture's 'illisible' path: no date,
-- double_check = 'illisible', and Karol types the date by hand (c_date_facture_manuelle).
create or replace function public.c_facture_lue(
  p_cmd_id text, p_fichier text, p_date date, p_lignes jsonb, p_illisible boolean default false)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $function$
declare
  v_aujourdhui date := app.aujourd_hui();
  v_statut public.statut_commande; v_version integer; v_mode text; v_fournisseur_nom text;
  v_ancien text;
  v_ligne record; v_lue jsonb; v_q numeric; v_p numeric;
  v_ecart_trouve boolean := false;
  v_double_check text;
  v_illisible boolean;
  v_ancien_dc text; v_ancienne_date date;
  v_inverse jsonb;
begin
  if not app.peut_modifier('C') then
    raise exception 'Réservé à Lukasz ou Karol' using errcode = '42501';
  end if;
  if coalesce(btrim(p_fichier), '') = '' then raise exception 'Fichier facture manquant'; end if;

  select statut, version, mode, facture_fichier, double_check, date_facture
    into v_statut, v_version, v_mode, v_ancien, v_ancien_dc, v_ancienne_date
    from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut not in ('Payé', 'Expédié', 'Réception en cours', 'Clôturée') then
    raise exception 'Actif dès Statut commande = Payé, jusqu''à Clôturée';
  end if;

  select f.nom into v_fournisseur_nom from public.commande c join public.fournisseur f on f.id = c.fournisseur_id where c.id = p_cmd_id;

  v_illisible := coalesce(p_illisible, false)
    or p_lignes is null or jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) = 0;

  -- What Retour puts back (docs/review-ocr.md O-2): the order's previous invoice fields, every
  -- line's flags, and any task this click closes. Captured before anything changes.
  v_inverse := jsonb_build_object(
    'table', 'commande', 'id', p_cmd_id,
    'set', jsonb_build_object('facture_fichier', v_ancien, 'double_check', v_ancien_dc, 'date_facture', v_ancienne_date),
    'aussi', coalesce((select jsonb_agg(jsonb_build_object('table', 'ligne', 'id', l.id,
               'set', jsonb_build_object('facture_presente', l.facture_presente, 'double_check', l.double_check)))
             from public.ligne l where l.cmd_id = p_cmd_id), '[]'::jsonb),
    'taches_rouvrir', coalesce((select jsonb_agg(jsonb_build_object('type', t.type, 'cmd_id', t.cmd_id, 'ligne_id', t.ligne_id, 'pour', t.pour))
             from public.tache t where t.ouverte and t.cmd_id = p_cmd_id and t.type in ('facture_manquante', 'ecart')), '[]'::jsonb));

  -- Retour compares the order's version with the traced one plus one, so this click bumps it
  -- exactly once; the later updates of the same row leave it alone.
  update public.commande set facture_fichier = p_fichier, version = version + 1 where id = p_cmd_id;

  if v_mode <> 'Facture' then
    update public.ligne set facture_presente = 'Oui', version = version + 1 where cmd_id = p_cmd_id;
  end if;

  perform app.jl('Commande ' || p_cmd_id, case when v_ancien is not null then 'Facture (fichier) remplacée' else 'Facture (fichier) uploadée, Facture présente = Oui' end,
    coalesce(v_ancien, ''), p_fichier, '20', v_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.fermer_taches(p_cmd_id, array['facture_manquante'], 'Facture uploadée', v_aujourdhui);

  if v_illisible then
    update public.commande set double_check = 'illisible', date_facture = null where id = p_cmd_id;
    update public.ligne set double_check = null, version = version + 1 where cmd_id = p_cmd_id;
    perform app.jl('Commande ' || p_cmd_id, 'Lecture IA de la facture : lecture impossible', '', '', '21', v_aujourdhui, 'Automatique'::public.acteur, p_cmd_id);
    perform app.tracer('c_facture_lue', 'commande', p_cmd_id, v_version, v_inverse);
    return;
  end if;

  update public.commande set date_facture = p_date where id = p_cmd_id;

  for v_ligne in select id, ref_fournisseur, quantite_kg, prix_achat_g from public.ligne where cmd_id = p_cmd_id order by id loop
    select e into v_lue
      from jsonb_array_elements(p_lignes) e
     where app.texte_normalise(e ->> 'ref') = app.texte_normalise(v_ligne.ref_fournisseur)
     limit 1;
    v_q := case when jsonb_typeof(v_lue -> 'q') = 'number' then round((v_lue ->> 'q')::numeric, 3) end;
    v_p := case when jsonb_typeof(v_lue -> 'p') = 'number' then round((v_lue ->> 'p')::numeric, 4) end;

    if v_lue is null or v_q is null or v_q is distinct from v_ligne.quantite_kg then
      v_double_check := jsonb_build_object(
        'champ', 'Quantité commandée (kg)', 'devis', v_ligne.quantite_kg, 'facture', coalesce(v_q, 0)
      )::text;
    elsif v_p is null or v_p is distinct from v_ligne.prix_achat_g then
      v_double_check := jsonb_build_object(
        'champ', 'Prix d''achat / g', 'devis', v_ligne.prix_achat_g, 'facture', coalesce(v_p, 0)
      )::text;
    else
      v_double_check := 'OK';
    end if;

    update public.ligne set double_check = v_double_check, version = version + 1 where id = v_ligne.id;

    if v_double_check <> 'OK' then
      v_ecart_trouve := true;
      perform app.notifier(
        '22', '#achats', array['@Karol', '@Lukasz'], 'Écart facture / devis',
        array['Ligne : ' || v_ligne.ref_fournisseur],
        'Karol', 'Lukasz', 'Écart facture ' || coalesce(v_fournisseur_nom, ''), 'ecart', p_cmd_id, v_ligne.id, null, null,
        jsonb_build_object('screen', 'C', 'arg', p_cmd_id), v_aujourdhui
      );
    end if;
  end loop;

  update public.commande set double_check = case when v_ecart_trouve then 'écart' else 'OK' end where id = p_cmd_id;
  perform app.jl('Commande ' || p_cmd_id, 'Lecture IA : Date facture, double check facture / devis', '', coalesce(p_date::text, ''), '21', v_aujourdhui, 'Automatique'::public.acteur, p_cmd_id);

  if not v_ecart_trouve then
    perform app.fermer_taches(p_cmd_id, array['ecart'], 'Facture sans écart re-uploadée', v_aujourdhui);
  end if;

  perform app.tracer('c_facture_lue', 'commande', p_cmd_id, v_version, v_inverse,
    case when v_ecart_trouve then 'un message Slack est parti' else null end
  );
end;
$function$;

revoke execute on function public.c_facture_lue(text, text, date, jsonb, boolean) from public, anon;
grant execute on function public.c_facture_lue(text, text, date, jsonb, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------------
-- c_facture (fixture mode) had the same undo defect as the first c_facture_lue: three
-- version bumps per click, so Retour was always refused, and an inverse that nulled the
-- invoice fields. Redefined from its live body with only those lines changed; create or
-- replace keeps its grants.
create or replace function public.c_facture(p_cmd_id text, p_variante text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_statut public.statut_commande; v_version integer; v_mode text; v_fournisseur_nom text;
  v_nom_fichier text; v_ancien text;
  v_ligne record; v_i integer := 0;
  v_ecart_trouve boolean := false;
  v_double_check text;
  v_ancien_dc text; v_ancienne_date date;
  v_inverse jsonb;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') then  -- 0708: role_in('Lukasz', 'Karol') dropped, C alone is exact
    raise exception 'Réservé à Lukasz ou Karol' using errcode = '42501';
  end if;
  if p_variante not in ('conforme', 'ecart', 'illisible') then raise exception 'Variante inconnue'; end if;

  select statut, version, mode, facture_fichier, double_check, date_facture
    into v_statut, v_version, v_mode, v_ancien, v_ancien_dc, v_ancienne_date
    from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut not in ('Payé', 'Expédié', 'Réception en cours', 'Clôturée') then
    raise exception 'Actif dès Statut commande = Payé, jusqu''à Clôturée';
  end if;

  select f.nom into v_fournisseur_nom from public.commande c join public.fournisseur f on f.id = c.fournisseur_id where c.id = p_cmd_id;
  v_nom_fichier := case p_variante
    when 'conforme' then 'Facture_' || regexp_replace(coalesce(v_fournisseur_nom, ''), '\s+', '', 'g') || '.pdf'
    when 'ecart'    then 'Facture_' || regexp_replace(coalesce(v_fournisseur_nom, ''), '\s+', '', 'g') || '_ecart.pdf'
    else 'facture_floue.jpg'
  end;

  -- 0719: same undo fix as c_facture_lue. Retour restores the previous invoice fields, the
  -- lines' flags and the tasks this click closes, and the order's version moves once per click.
  v_inverse := jsonb_build_object(
    'table', 'commande', 'id', p_cmd_id,
    'set', jsonb_build_object('facture_fichier', v_ancien, 'double_check', v_ancien_dc, 'date_facture', v_ancienne_date),
    'aussi', coalesce((select jsonb_agg(jsonb_build_object('table', 'ligne', 'id', l.id,
               'set', jsonb_build_object('facture_presente', l.facture_presente, 'double_check', l.double_check)))
             from public.ligne l where l.cmd_id = p_cmd_id), '[]'::jsonb),
    'taches_rouvrir', coalesce((select jsonb_agg(jsonb_build_object('type', t.type, 'cmd_id', t.cmd_id, 'ligne_id', t.ligne_id, 'pour', t.pour))
             from public.tache t where t.ouverte and t.cmd_id = p_cmd_id and t.type in ('facture_manquante', 'ecart')), '[]'::jsonb));

  update public.commande set facture_fichier = v_nom_fichier, version = version + 1 where id = p_cmd_id;

  if v_mode <> 'Facture' then
    update public.ligne set facture_presente = 'Oui', version = version + 1 where cmd_id = p_cmd_id;
  end if;

  perform app.jl('Commande ' || p_cmd_id, case when v_ancien is not null then 'Facture (fichier) remplacée' else 'Facture (fichier) uploadée, Facture présente = Oui' end,
    coalesce(v_ancien, ''), v_nom_fichier, '20', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.fermer_taches(p_cmd_id, array['facture_manquante'], 'Facture uploadée', p_aujourdhui);

  if p_variante = 'illisible' then
    update public.commande set double_check = 'illisible', date_facture = null where id = p_cmd_id;
    update public.ligne set double_check = null, version = version + 1 where cmd_id = p_cmd_id;
    perform app.jl('Commande ' || p_cmd_id, 'Lecture IA de la facture : lecture impossible', '', '', '21', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id);
    perform app.tracer('c_facture', 'commande', p_cmd_id, v_version,
      v_inverse);
    return;
  end if;

  update public.commande set date_facture = p_aujourdhui where id = p_cmd_id;

  for v_ligne in select id, ref_fournisseur, quantite_kg, prix_achat_g from public.ligne where cmd_id = p_cmd_id order by id loop
    if p_variante = 'ecart' and v_i = 0 then
      v_double_check := jsonb_build_object(
        'champ', 'Quantité commandée (kg)', 'devis', v_ligne.quantite_kg, 'facture', v_ligne.quantite_kg - 0.5
      )::text;
      update public.ligne set double_check = v_double_check, version = version + 1 where id = v_ligne.id;
      v_ecart_trouve := true;

      perform app.notifier(
        '22', '#achats', array['@Karol', '@Lukasz'], 'Écart facture / devis',
        array['Ligne : ' || v_ligne.ref_fournisseur],
        'Karol', 'Lukasz', 'Écart facture ' || coalesce(v_fournisseur_nom, ''), 'ecart', p_cmd_id, v_ligne.id, null, null,
        jsonb_build_object('screen', 'C', 'arg', p_cmd_id), p_aujourdhui
      );
    elsif p_variante = 'ecart' and v_i = 1 then
      v_double_check := jsonb_build_object(
        'champ', 'Prix d''achat / g', 'devis', v_ligne.prix_achat_g, 'facture', v_ligne.prix_achat_g + 0.02
      )::text;
      update public.ligne set double_check = v_double_check, version = version + 1 where id = v_ligne.id;
      v_ecart_trouve := true;

      perform app.notifier(
        '22', '#achats', array['@Karol', '@Lukasz'], 'Écart facture / devis',
        array['Ligne : ' || v_ligne.ref_fournisseur],
        'Karol', 'Lukasz', 'Écart facture ' || coalesce(v_fournisseur_nom, ''), 'ecart', p_cmd_id, v_ligne.id, null, null,
        jsonb_build_object('screen', 'C', 'arg', p_cmd_id), p_aujourdhui
      );
    else
      update public.ligne set double_check = 'OK', version = version + 1 where id = v_ligne.id;
    end if;

    v_i := v_i + 1;
  end loop;

  update public.commande set double_check = case when v_ecart_trouve then 'écart' else 'OK' end where id = p_cmd_id;
  perform app.jl('Commande ' || p_cmd_id, 'Lecture IA : Date facture, double check facture / devis', '', p_aujourdhui::text, '21', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id);

  if not v_ecart_trouve then
    perform app.fermer_taches(p_cmd_id, array['ecart'], 'Facture sans écart re-uploadée', p_aujourdhui);
  end if;

  perform app.tracer('c_facture', 'commande', p_cmd_id, v_version,
    v_inverse,
    case when v_ecart_trouve then 'un message Slack est parti' else null end
  );
end;
$function$;
