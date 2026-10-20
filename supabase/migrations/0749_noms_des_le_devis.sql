-- 0749_noms_des_le_devis.sql
-- Lukasz, 2026-10-20: "it does not allow me to choose the name from the beginning", "same
-- for new product", "is it possible to add to database all the products we have on the
-- website, so we avoid writing down new product every time", "batch should start at 5000".
--
-- 1. public.catalogue_site: the products of cbdoo.fr (WooCommerce Store API, public), with
--    the variety each one sits on (the part after " | ", "WeNeed | SOLERO CREAM" gives Solero
--    Cream). Filled by deploy/catalogue-site.py. Read by every signed-in role (public data),
--    written only by that script.
-- 2. app.qualifier_ligne: a quote line with no earlier purchase is recognised when its
--    description names a known variety (one in stock, or on the site), longest name first:
--    Nouveau produit = non, trouve = {ref_cbdoo, source}. Lukasz sees it and can change it.
-- 3. The B3 draft may write ligne.ref_cbdoo: the Réf. CBDOO is chosen on the order, for
--    every line. c_payer keeps it (before, payment overwrote a "non" line with no history
--    with "Nom à proposer"), else takes the recognised one.
-- 4. k_nom_valide accepts the name Lukasz already gave (its own bags no longer count as
--    "already used", the case he typed is kept); a different validated name goes onto the
--    line's bags with a "recoller" task for LUMECAV.
-- 5. Batches: the next one is 5000 at least.
--
-- Redefines app.qualifier_ligne (body of 0200 plus the catalogue step), public.c_payer
-- (body of 0708), public.k_nom_valide (body of 0707). Never an em dash.

create table if not exists public.catalogue_site (
  id_woo     bigint primary key,
  nom        text not null,
  variete    text not null,
  categories text[] not null default '{}',
  maj_le     timestamptz not null default now()
);
comment on table public.catalogue_site is
  '0749: the cbdoo.fr products and the variety each sits on. Suggestions for the Réf. CBDOO on an order, and how a quote line is recognised. Filled by deploy/catalogue-site.py.';
alter table public.catalogue_site enable row level security;
alter table public.catalogue_site force row level security;
revoke all on public.catalogue_site from anon, authenticated;
grant select on public.catalogue_site to authenticated;
drop policy if exists catalogue_site_select on public.catalogue_site;
create policy catalogue_site_select on public.catalogue_site for select to authenticated using (true);

-- The variety a supplier description names: a known variety (stock first, then the site)
-- whose normalised name stands as whole words in it; the longest one wins.
create or replace function app.variete_reconnue(p_ref_fournisseur text)
  returns table (ref_cbdoo text, source text)
  language sql
  stable
  security definer
  set search_path = public, pg_catalog
as $$
  with texte as (select ' ' || coalesce(app.texte_normalise(p_ref_fournisseur), '') || ' ' as t),
  noms as (
    select r.ref_cbdoo as nom, 'stock' as source, 0 as rang from public.reference r
    union select s.ref_cbdoo, 'stock', 0 from public.sachet s where s.ref_cbdoo is not null
    union select c.variete, 'site', 1 from public.catalogue_site c
  )
  select n.nom, n.source
    from noms n, texte
   where length(coalesce(app.texte_normalise(n.nom), '')) >= 4
     and texte.t like '% ' || app.texte_normalise(n.nom) || ' %'
   order by length(app.texte_normalise(n.nom)) desc, n.rang, n.nom
   limit 1
$$;
revoke execute on function app.variete_reconnue(text) from public, anon, authenticated;
grant execute on function app.variete_reconnue(text) to service_role;

create or replace function app.qualifier_ligne(
  p_fournisseur_id text,
  p_ref_fournisseur text,
  p_sauf_cmd_id text
) returns table (type_produit text, nouveau text, trouve jsonb)
  language plpgsql
  stable
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_batch text;
  v_ref_cbdoo text;
  v_type text;
  v_source text;
begin
  select d.batch, d.ref_cbdoo, d.type_produit into v_batch, v_ref_cbdoo, v_type
    from app.dernier_achat(p_fournisseur_id, p_ref_fournisseur, p_sauf_cmd_id) d;

  if v_batch is not null then
    -- 0749: an earlier line left without a name takes the one the description names.
    if v_ref_cbdoo is null then
      select v.ref_cbdoo into v_ref_cbdoo from app.variete_reconnue(p_ref_fournisseur) v;
    end if;
    return query select v_type, 'non'::text, jsonb_build_object('batch', v_batch, 'ref_cbdoo', v_ref_cbdoo);
    return;
  end if;

  -- 0749: never bought from this supplier, but a variety already sold.
  select v.ref_cbdoo, v.source into v_ref_cbdoo, v_source from app.variete_reconnue(p_ref_fournisseur) v;
  if v_ref_cbdoo is not null then
    return query select 'Fleur'::text, 'non'::text, jsonb_build_object('ref_cbdoo', v_ref_cbdoo, 'source', v_source);
  else
    return query select 'Fleur'::text, 'oui'::text, null::jsonb;
  end if;
end;
$$;

-- 3. The draft writes the Réf. CBDOO too (0712 lists the draft's columns).
grant update (ref_cbdoo) on public.ligne to authenticated;

-- 5. Batches from 5000.
update public._compteur set valeur = greatest(valeur, 4999) where cle = 'batch';

CREATE OR REPLACE FUNCTION public.c_payer(p_cmd_id text, p_date_paiement date, p_preuve_virement text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_statut public.statut_commande; v_version integer; v_mode text;
  v_livraison date;
  v_ligne record;
  v_gen_batch text;
  v_gen_ref_cbdoo text;
  v_dernier_batch text;
  v_dernier_ref_cbdoo text;
  v_m text[];
  v_base text;
  v_lettres text;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') then  -- 0708: role_in('Lukasz', 'Karol') dropped, C alone is exact
    raise exception 'Réservé à Lukasz ou Karol' using errcode = '42501';
  end if;
  if p_preuve_virement is null or btrim(p_preuve_virement) = '' then
    raise exception 'Actif seulement si la Preuve de virement est chargée';
  end if;

  select statut, version, mode into v_statut, v_version, v_mode from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut <> 'Vérifié' then raise exception 'Actif seulement si Statut commande = Vérifié'; end if;

  v_livraison := p_date_paiement + 7;

  update public.commande
     set date_paiement = p_date_paiement, paye_par = app.role(), preuve_virement = p_preuve_virement,
         statut = 'Payé', livraison_attendue = v_livraison, version = version + 1
   where id = p_cmd_id;

  perform app.jl('Commande ' || p_cmd_id, 'Marquer comme payé : Date paiement, Preuve de virement', '', p_date_paiement::text || ', ' || p_preuve_virement, '13', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.jl('Commande ' || p_cmd_id, 'Statut commande', 'Vérifié', 'Payé', '13', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.jl('Commande ' || p_cmd_id, 'Livraison attendue = Date paiement + 7 jours', '', v_livraison::text, '14', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id);

  for v_ligne in select id, ref_fournisseur, nouveau, cmd_id, ref_cbdoo, trouve from public.ligne where cmd_id = p_cmd_id loop
    v_dernier_batch := null;
    v_dernier_ref_cbdoo := null;

    if v_ligne.nouveau = 'oui' then
      v_gen_batch := app.next_batch();
      v_gen_ref_cbdoo := 'Nom à proposer';
    else
      select d.batch, d.ref_cbdoo into v_dernier_batch, v_dernier_ref_cbdoo from app.dernier_achat(
        (select fournisseur_id from public.commande where id = p_cmd_id), v_ligne.ref_fournisseur, p_cmd_id
      ) d;
      if v_dernier_batch is null then
        v_gen_batch := app.next_batch();
        v_gen_ref_cbdoo := 'Nom à proposer';
      else
        -- batchSuivant(): same numeric base, letter suffix bumped one step
        -- ("142" -> "142A", "137B" -> "137C"). Mirrors src/screens/commandes/regles.ts.
        v_m := regexp_match(v_dernier_batch, '^(\d+)([A-Z]*)$');
        if v_m is null then
          v_base := v_dernier_batch;
          v_lettres := '';
        else
          v_base := v_m[1];
          v_lettres := coalesce(v_m[2], '');
        end if;
        if v_lettres = '' then
          v_gen_batch := v_base || 'A';
        else
          v_gen_batch := v_base || left(v_lettres, length(v_lettres) - 1)
                        || chr(ascii(right(v_lettres, 1)) + 1);
        end if;
        v_gen_ref_cbdoo := v_dernier_ref_cbdoo;
      end if;
    end if;

    -- 0749: the Réf. CBDOO Lukasz chose on the line wins; else, for a product already sold,
    -- the one recognised at intake (trouve: the last purchase's, or the variety the
    -- description names); else the rule above.
    v_gen_ref_cbdoo := coalesce(nullif(btrim(v_ligne.ref_cbdoo), ''),
      case when v_ligne.nouveau = 'non' then nullif(v_ligne.trouve ->> 'ref_cbdoo', '') end,
      v_gen_ref_cbdoo);

    update public.ligne
       set date_creation_ligne = p_aujourdhui,
           facture_presente = case when v_mode <> 'Facture' then 'Non' else facture_presente end,
           batch = v_gen_batch, ref_cbdoo = v_gen_ref_cbdoo,
           version = version + 1
     where id = v_ligne.id;

    perform app.jl('Commande ' || p_cmd_id || ' · ligne ' || v_ligne.ref_fournisseur, 'Batch et Réf. CBDOO générés', '', v_gen_batch || ' / ' || v_gen_ref_cbdoo, '16', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id, null, v_ligne.id);
    perform app.jl('Commande ' || p_cmd_id || ' · ligne ' || v_ligne.ref_fournisseur, 'Date création ligne, Facture présente', '', p_aujourdhui::text, '14', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id, null, v_ligne.id);
  end loop;

  perform app.tracer('c_payer', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id,
      'set', jsonb_build_object('statut', 'Vérifié', 'date_paiement', null, 'paye_par', null, 'preuve_virement', null, 'livraison_attendue', null),
      'aussi', jsonb_build_array(jsonb_build_object('table', 'ligne', 'where', jsonb_build_object('cmd_id', p_cmd_id),
        'set', jsonb_build_object('date_creation_ligne', null, 'facture_presente', null))))
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.k_nom_valide(p_ligne_id uuid, p_ref_cbdoo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_ligne    public.ligne%rowtype;
  v_fiche    public.fiche_produit%rowtype;
  v_ref      text := upper(trim(coalesce(p_ref_cbdoo, '')));
  v_recycle  boolean;
  v_existe   boolean;
  v_avant    text;
  v_thread   text;
  v_titre    text;
begin
  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K';
  end if;
  if not app.peut_modifier('O') then
    raise exception 'Réservé à : Gauthier ou Lukasz';
  end if;

  if v_ref = '' then
    raise exception 'Réf. CBDOO obligatoire';
  end if;

  select * into v_ligne from public.ligne where id = p_ligne_id for update;
  if not found then
    raise exception 'Ligne introuvable';
  end if;

  select * into v_fiche from public.fiche_produit where ligne_id = p_ligne_id for update;
  if not found or v_fiche.statut <> 'Caractéristiques remplies' then
    raise exception 'Nom déjà validé ou fiche introuvable';
  end if;

  select exists(
    select 1 from public.nom_propose np
     where np.id = v_ligne.nom_propose_id and np.origine ilike '%recycl%'
  ) into v_recycle;

  -- 0749: a name Lukasz already gave this line at the order is kept as he wrote it (case
  -- aside), and its own bags and Réception row do not count as "already used".
  if v_ligne.ref_cbdoo is not null and lower(v_ligne.ref_cbdoo) = lower(btrim(p_ref_cbdoo)) then
    v_ref := v_ligne.ref_cbdoo;
  end if;

  select
      exists(select 1 from public.ligne l2 where l2.id <> p_ligne_id and l2.ref_cbdoo = v_ref)
      or exists(select 1 from public.sachet s where s.ref_cbdoo = v_ref and s.ligne_id is distinct from p_ligne_id)
      or exists(select 1 from public.mouvement m where m.ref_cbdoo = v_ref and m.ligne_id is distinct from p_ligne_id)
    into v_existe;

  if v_existe and not v_recycle then
    raise exception 'Nouveau nom déjà utilisé comme Réf. CBDOO : refusé';
  end if;

  select coalesce(np.nom, v_ligne.ref_fournisseur) into v_thread
    from public.nom_propose np where np.id = v_ligne.nom_propose_id;
  v_thread := coalesce(v_thread, v_ligne.ref_fournisseur);

  v_avant := v_ligne.ref_cbdoo;

  update public.ligne
     set ref_cbdoo = v_ref, version = version + 1
   where id = p_ligne_id;

  -- 0749: the bags already carry the name given at the order; a different validated name
  -- goes onto them too, and LUMECAV gets a task to reprint and stick their labels.
  if v_avant is not null and v_avant <> v_ref
     and exists (select 1 from public.sachet where ligne_id = p_ligne_id) then
    update public.sachet set ref_cbdoo = v_ref, version = version + 1 where ligne_id = p_ligne_id;
    insert into public.tache (pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
    values ('LUMECAV', 'Recoller les étiquettes ' || v_ref || ' · Batch ' || coalesce(v_ligne.batch, ''), 'recoller',
            v_ligne.cmd_id, p_ligne_id, jsonb_build_object('route', '/etiquettes/' || p_ligne_id),
            app.aujourd_hui(), current_time, true)
    on conflict do nothing;
  end if;

  update public.fiche_produit
     set statut = 'Nom validé', statut_depuis = app.aujourd_hui(), version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values (app.role()::text::public.acteur, app.aujourd_hui(), current_time,
          'Commande ' || v_ligne.cmd_id || ' · ligne ' || v_ligne.ref_fournisseur,
          'Réf. CBDOO écrite sur le Batch', coalesce(v_avant, ''), v_ref, '74', v_ligne.cmd_id, p_ligne_id);

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values ('Automatique', app.aujourd_hui(), current_time,
          'Fiche produit ' || v_ref, 'Statut fiche produit',
          'Caractéristiques remplies', 'Nom validé', '74', v_ligne.cmd_id, p_ligne_id);

  update public.tache
     set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Nom validé'
   where ouverte and ligne_id = p_ligne_id and type = 'nom';

  v_titre := 'Fiche à rédiger ' || v_ref;

  insert into public.notification (col, canal, mention, titre, lignes, cmd_id, ligne_id, pour, tache_titre, tache_type)
  values ('74', '#produits', array['@Gauthier'], 'Thread ' || v_thread,
          array['Nom validé : ' || v_ref || '. Gauthier, fiche à rédiger'],
          v_ligne.cmd_id, p_ligne_id, 'Gauthier', v_titre, 'fiche');

  insert into public.tache (pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
  values ('Gauthier', v_titre, 'fiche', v_ligne.cmd_id, p_ligne_id,
          jsonb_build_object('route', '/produits', 'params', jsonb_build_object('ligne', p_ligne_id)),
          app.aujourd_hui(), current_time, true)
  on conflict do nothing;

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse, externe)
  values (auth.uid(), app.role(), 'k_nom_valide', 'fiche_produit', p_ligne_id::text, v_fiche.version,
          jsonb_build_object(
            'table', 'fiche_produit', 'id', p_ligne_id,
            'set', jsonb_build_object('statut', 'Caractéristiques remplies', 'statut_depuis', v_fiche.statut_depuis),
            'aussi', jsonb_build_array(jsonb_build_object(
              'table', 'ligne', 'where', jsonb_build_object('id', p_ligne_id),
              'set', jsonb_build_object('ref_cbdoo', v_avant))),
            'taches_rouvrir', jsonb_build_array(jsonb_build_object('type', 'nom', 'ligne_id', p_ligne_id))
          ),
          'un message Slack est parti');
end;
$function$;

-- The names offered in the Réf. CBDOO field of an order line: the varieties in stock as the
-- CRM writes them, then the site's other varieties; one entry per name, case aside.
create or replace function public.noms_varietes()
  returns table (nom text, source text)
  language sql
  stable
  security definer
  set search_path = public, pg_catalog
as $$
  select distinct on (lower(nom)) nom, source
    from (
      select r.ref_cbdoo as nom, 'stock' as source, 0 as rang from public.reference r
      union all select s.ref_cbdoo, 'stock', 0 from public.sachet s where s.ref_cbdoo is not null
      union all select c.variete, 'site', 1 from public.catalogue_site c
    ) n
   where coalesce(btrim(nom), '') <> ''
   order by lower(nom), rang
$$;
revoke execute on function public.noms_varietes() from public, anon;
grant execute on function public.noms_varietes() to authenticated;

CREATE OR REPLACE FUNCTION public.c_ligne_corriger(p_ligne_id uuid, p_champ text, p_valeur text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare v_cmd_id text; v_statut public.statut_commande; v_ref text; v_avant text; v_version integer;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') then  -- 0708: role_in('Lukasz', 'Karol', 'LUMECAV') dropped, C alone is exact
    raise exception 'Réservé à Lukasz, Karol ou LUMECAV' using errcode = '42501';
  end if;
  if p_champ not in ('batch', 'ref_cbdoo') then raise exception 'Champ inconnu'; end if;

  select l.cmd_id, l.ref_fournisseur, l.version into v_cmd_id, v_ref, v_version from public.ligne l where l.id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  select statut into v_statut from public.commande where id = v_cmd_id;
  -- 0748: an existing product whose Réf. CBDOO nobody gave (Nouveau produit = non, no
  -- earlier purchase found) can still be named while it is being received.
  if v_statut not in ('Payé', 'Expédié')
     and not (v_statut = 'Réception en cours' and p_champ = 'ref_cbdoo'
              and exists (select 1 from public.ligne where id = p_ligne_id and ref_cbdoo is null and nouveau = 'non')) then
    raise exception 'Corrigible seulement sur Payé ou Expédié'; end if;

  if p_champ = 'batch' then
    select batch into v_avant from public.ligne where id = p_ligne_id;
    update public.ligne set batch = p_valeur, version = version + 1 where id = p_ligne_id;
  else
    select ref_cbdoo into v_avant from public.ligne where id = p_ligne_id;
    -- 0749: labels already printed without a name are reprinted with it (col 75, j_reimprimer),
    -- for a "non" line too, not only a new product.
    update public.ligne
       set ref_cbdoo = p_valeur,
           etiquettes_sans_ref = etiquettes_sans_ref or (v_avant is null and etiquettes_imprimees is not null),
           version = version + 1
     where id = p_ligne_id;
  end if;

  perform app.jl('Commande ' || v_cmd_id || ' · ligne ' || v_ref, case when p_champ = 'batch' then 'Batch corrigé' else 'Réf. CBDOO corrigé' end,
    coalesce(v_avant, ''), coalesce(p_valeur, ''), '16', p_aujourdhui, app.role()::text::public.acteur, v_cmd_id, null, p_ligne_id);

  perform app.tracer('c_ligne_corriger', 'ligne', p_ligne_id::text, v_version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id::text, 'set', jsonb_build_object(p_champ, v_avant)));
end;
$function$
;
