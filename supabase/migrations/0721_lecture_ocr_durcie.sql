-- 0721_lecture_ocr_durcie.sql
-- Real invoice reading, hardened after the wave 10 review (docs/wave10/ocr-durcie.md).
--
-- 1. public.c_date_facture_manuelle also takes an invoice read with lines but no date.
--    c_facture_lue (0719) stores date_facture NULL with double_check OK or écart when the OCR
--    found no date (or a malformed one), and that date could never be typed: this function
--    took only double_check = 'illisible'. It now takes any order whose invoice is on file
--    and whose date is empty, keeps taking an unreadable invoice as before, and still refuses
--    a readable invoice that already has its date.
--    It also refuses an order with no invoice on file. The old test, `v_double_check <>
--    'illisible'`, let a NULL double check through, so an order with no invoice at all took
--    a hand-typed invoice date.
-- 2. public.c_facture_lue checks the file it records: directly under
--    commande/{p_cmd_id}/facture/, and present in the `fichiers` bucket. The client uploads
--    before it calls (src/hooks/lecture.ts), so a path failing either test was not written
--    by the CRM's upload for this order.
--    That holds for step 20 only. b1_creer (step 4, Facture mode) still records any
--    p_facture_fichier unchecked, since the fixtures driver passes names with no object,
--    and section 1 accepts a typed date on such an order too (its invoice is on file, its
--    date empty). Setting such a path takes a role that can edit B (Lukasz and Admin in the
--    default Accès).
--
-- Both are copied from their live definitions (pg_get_functiondef with 0001..0720 applied);
-- only the lines marked 0721 change. Same signature, SECURITY DEFINER, search_path, journal
-- entries and Retour inverse. `create or replace` keeps owners and grants; the grants are
-- restated anyway, as 0719 and 0200 wrote them. Idempotent. Never an em dash.

/* ---------- 1. c_date_facture_manuelle ---------- */

CREATE OR REPLACE FUNCTION public.c_date_facture_manuelle(p_cmd_id text, p_date date, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare v_version integer; v_double_check text; v_date_facture date; v_facture_fichier text;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') then  -- 0708: role_in('Lukasz', 'Karol') dropped, C alone is exact
    raise exception 'Réservé à Lukasz ou Karol' using errcode = '42501';
  end if;
  if p_date is null then raise exception 'Date obligatoire'; end if;

  select version, double_check, date_facture, facture_fichier
    into v_version, v_double_check, v_date_facture, v_facture_fichier
    from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  -- 0721: an invoice on file, unreadable or read without a date. A readable invoice keeps
  -- the date it gave.
  if v_facture_fichier is null then raise exception 'Aucune facture chargée'; end if;
  if v_double_check is distinct from 'illisible' and v_date_facture is not null then
    raise exception 'Saisie manuelle réservée à une facture illisible ou sans date lue';
  end if;

  update public.commande set date_facture = p_date, version = version + 1 where id = p_cmd_id;
  perform app.jl('Commande ' || p_cmd_id, 'Date facture saisie à la main', '', p_date::text, '21', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.tracer('c_date_facture_manuelle', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('date_facture', null)));
end;
$function$;

revoke execute on function public.c_date_facture_manuelle(text, date, date) from public, anon;
grant execute on function public.c_date_facture_manuelle(text, date, date) to authenticated, service_role;

/* ---------- 2. c_facture_lue ---------- */

CREATE OR REPLACE FUNCTION public.c_facture_lue(p_cmd_id text, p_fichier text, p_date date, p_lignes jsonb, p_illisible boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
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
  v_dossier text := 'commande/' || p_cmd_id || '/facture/';  -- 0721
  v_nom text;                                                -- 0721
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

  -- 0721: the invoice folder of this order (src/adapters/storage.ts cheminFichier), one file
  -- name under it, and an object the CRM actually stored there. starts_with, not LIKE, so an
  -- order id is never read as a pattern.
  v_nom := substr(p_fichier, length(v_dossier) + 1);
  if not starts_with(p_fichier, v_dossier) or v_nom = '' or strpos(v_nom, '/') > 0 then
    raise exception 'Fichier facture hors du dossier de la commande (%)', v_dossier;
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'fichiers' and o.name = p_fichier) then
    raise exception 'Fichier facture introuvable dans le stockage';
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
