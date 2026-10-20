-- deploy/rehearsal-0749.sql
-- Dry run of 0749 plus the cbdoo.fr catalogue on the LIVE database, one transaction rolled back.
--   ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 "docker exec -i supabase-db psql -U postgres -P pager=off -v ON_ERROR_STOP=1" < deploy/rehearsal-0749.sql > deploy/rehearsal-0749.out 2>&1

begin;
set local lock_timeout = '5s';
-- ======================= 0749 verbatim, start =======================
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
-- ======================= 0749 verbatim, end =========================
-- catalogue (deploy/catalogue-site.py), without its own begin/commit
-- Generated by deploy/catalogue-site.py from https://cbdoo.fr (Store API).
delete from public.catalogue_site;
insert into public.catalogue_site (id_woo, nom, variete, categories) values
(459052, 'WeNeed | FIRE', 'Fire', '{"AAAA+"}'),
(457385, 'WeNeed | MILKA POP', 'Milka Pop', '{"AAAA+"}'),
(457381, 'WeNeed | CHEM DOG', 'Chem Dog', '{"AAAA+"}'),
(453696, 'WeNeed | LEGENDARY SKUNK', 'Legendary Skunk', '{"AAAA+"}'),
(452070, 'WeNeed | GOATZILLA', 'Goatzilla', '{"AAAA+"}'),
(452060, '🎁 – BIG BUDDHA CHEESE', 'Big Buddha Cheese', '{"Cadeau CBD"}'),
(450588, 'WeNeed | TOAD VENOM', 'Toad Venom', '{"AAAA+"}'),
(449587, 'TRIM INDOOR USA', 'Trim Indoor USA', '{"CBD USA","TRIM CBD"}'),
(449497, 'CALIFORNIA DREAM', 'California Dream', '{"CBD USA"}'),
(449493, 'BUBBA KUSH', 'Bubba Kush', '{"CBD USA"}'),
(449489, 'SNOW WHITE CBN', 'Snow White CBN', '{}'),
(449425, 'SNOW WHITE', 'Snow White', '{}'),
(449413, 'WeNeed | DRIZZLE IN DAM', 'Drizzle In Dam', '{"AAAA+"}'),
(448457, 'KRYPTONITE', 'Kryptonite', '{"CBD USA"}'),
(448358, 'LIFTER USA', 'Lifter USA', '{"CBD USA"}'),
(448229, 'WeNeed | GOD FATHER OG', 'God Father OG', '{"AAAA+"}'),
(447763, 'WeNeed | APPLE SAUCE', 'Apple Sauce', '{"AAAA+"}'),
(447741, 'WeNeed | BANGKOK BLAZE', 'Bangkok Blaze', '{"AAAA+"}'),
(447731, 'WeNeed | TARMAC', 'Tarmac', '{"AAAA+"}'),
(447721, 'WeNeed | SOLERO CREAM', 'Solero Cream', '{"AAAA+"}'),
(445562, '🎁 – SMALL BUD OG (2 grammes achetés = 1 gramme offert ; 30 g max)', 'Small bud OG', '{"Cadeau CBD"}'),
(445541, 'PIATELLA', 'Piatella', '{"RÉSINES CBD"}'),
(444432, 'PEANUT BUTTER RUNTZ', 'Peanut Butter Runtz', '{}'),
(443418, 'SWEET GOLD POLLEN', 'Sweet Gold Pollen', '{"RÉSINES CBD"}'),
(443409, 'CALI KIEF', 'Cali Kief', '{"RÉSINES CBD"}'),
(443095, 'DRY POLLEN CBG', 'Dry Pollen CBG', '{"RÉSINES CBD"}'),
(443086, 'ICEROCK CBN', 'Icerock CBN', '{}'),
(443064, 'WATERMELON HAZE', 'Watermelon Haze', '{}'),
(443077, 'ICEROCK CBG', 'Icerock CBG', '{}'),
(438971, 'GUMMIES HAPPY GANJA SUPER PUISSANT 250MG – POT DE 25 | SUPREME 50%', 'Supreme 50', '{"GUMMIES DELTA 9 THC"}'),
(438963, 'GUMMIES HAPPY GANJA PUISSANT 60MG – POT DE 6 | SUPREME 50%', 'Supreme 50', '{"GUMMIES DELTA 9 THC"}'),
(366993, 'Huile de CBD 40% BROAD SPECTRUM SANS THC | KETAMA 0% THC', 'Ketama 0 THC', '{"Achat HUILES CBD"}'),
(366990, 'Huile de CBD 30% BROAD SPECTRUM SANS THC |  KETAMA 0% THC', 'Ketama 0 THC', '{"Achat HUILES CBD"}'),
(366987, 'Huile de CBD 20% BROAD SPECTRUM SANS THC | ZERO GRAVITY 0% THC', 'Zero Gravity 0 THC', '{"Achat HUILES CBD"}'),
(366984, 'Huile de CBD 10% BROAD SPECTRUM SANS THC  | ZERO GRAVITY 0% THC', 'Zero Gravity 0 THC', '{"Achat HUILES CBD"}'),
(366547, '🎁 – SMALL BUD RUNTZ (2 grammes achetés = 1 gramme offert ; 15 g max)', 'Small bud Runtz', '{"Cadeau CBD"}'),
(365894, 'ZERO GRAVITY 0% THC', 'Zero Gravity 0 THC', '{}'),
(365196, '🎁 – CALI PLATE HASH', 'Cali Plate Hash', '{"Cadeau CBD"}'),
(364031, '🎁 – STATIC', 'Static', '{"RÉSINES CBD"}'),
(360727, '🎁 – GREENKUSH', 'Greenkush', '{"Cadeau CBD"}'),
(359795, 'STATIC 24% CBN', 'Static 24 CBN', '{"RÉSINES CBD"}'),
(359198, 'SEED WEED', 'Seed Weed', '{"DÉSTOCKAGE CBD"}'),
(353357, '🎁 – BUBBLEGUM', 'Bubblegum', '{"Cadeau CBD"}'),
(350875, '🎁 – BLUE SHERBET', 'Blue Sherbet', '{"Cadeau CBD premium"}'),
(346578, '🎁 – QUEEN CALI HAZE (hydroponique)', 'Queen Cali Haze', '{"Cadeau CBD premium"}'),
(345717, '🎁 – KING FROZEN (hydroponique)', 'King Frozen', '{"Cadeau CBD"}'),
(342147, 'KING FROZEN', 'King Frozen', '{"CBD HYDROPONIQUE"}'),
(341404, '🎁 – MOBYDICK (2 grammes achetés = 1 gramme offert ; 15 g max)', 'Mobydick', '{"Cadeau CBD"}'),
(341277, '🎁 – ZOMBIE KUSH (hydroponique)', 'Zombie Kush', '{"Cadeau CBD"}'),
(338804, '🎁 – BRUCE BANNER (hydroponique)', 'Bruce Banner', '{"Cadeau CBD"}'),
(333702, '🎁 – DIESELTONIC', 'Dieseltonic', '{"Cadeau CBD"}'),
(333521, 'GUMMIES WHITE RABBIT SUPER PUISSANT 500MG – POT DE 25 | SNOW WHITE CBN', 'Snow White CBN', '{"GUMMIES DELTA 9 THC"}'),
(317085, '🎁 – GELATO', 'Gelato', '{"Cadeau CBD"}'),
(316245, 'GOLDEN HASH', 'Golden Hash', '{"RÉSINES CBD"}'),
(313906, '🎁 – PRIMERA', 'Primera', '{"Cadeau CBD"}'),
(312934, 'LEMON OG CANDY | CANDY OG', 'Candy OG', '{"10-OH-HHC"}'),
(312587, '🎁 – SMALL BUD EXTRA – (2 grammes achetés = 1 gramme offert)', 'Small bud Extra', '{"Cadeau CBD"}'),
(311988, 'GREEN FINISHER | GREEN BOMB', 'Green Bomb', '{"10-OH-HHC","MCPN"}'),
(311977, 'WARZONE | MALANA CREAM', 'Malana Cream', '{"10-OH-HHC","MCPN"}'),
(308764, '🎁 – HIYA POLM', 'Hiya Polm', '{"Cadeau CBD"}'),
(307785, 'GUMMIES WHITE RABBIT PUISSANT 60MG – POT DE 6 | SNOW WHITE', 'Snow White', '{"GUMMIES DELTA 9 THC"}'),
(307774, 'GUMMIES WHITE RABBIT EXTRA PUISSANT 60MG – POT DE 2 |  SNOW WHITE CBN', 'Snow White CBN', '{"GUMMIES DELTA 9 THC"}'),
(306960, 'KETAMA 0% THC', 'Ketama 0 THC', '{"RÉSINES CBD"}'),
(306562, '🎁 – TROPICAL LEMON (2 grammes achetés = 1 gramme offert ; 20 g max)', 'Tropical Lemon', '{"Cadeau CBD"}'),
(306372, '🎁 – DARK ZERO', 'Dark Zero', '{"Cadeau CBD"}'),
(304309, '🎁 – CALI SUNSET (hydroponique)', 'Cali Sunset', '{"Cadeau CBD"}'),
(303118, 'CALI SUNSET', 'Cali Sunset', '{"CBD HYDROPONIQUE","DÉSTOCKAGE CBD"}'),
(302715, '🎁 – BLUEBERRY', 'Blueberry', '{"Cadeau CBD"}'),
(302705, '🎁 – MOROCCAN POLLEN', 'Moroccan Pollen', '{"Cadeau CBD"}'),
(301775, '🎁 – ORANGE KUSH', 'Orange Kush', '{"Cadeau CBD"}'),
(301043, 'AK49 | AK47', 'AK47', '{"10-OH-HHC","MCPN"}'),
(300254, '🎁 – LIBERTY HAZE (hydroponique)', 'Liberty Haze', '{"Cadeau CBD"}'),
(298579, '🎁 – G13 HAZE', 'G13 Haze', '{"Cadeau CBD"}'),
(297318, 'POLLEN CBD', 'Pollen CBD', '{"RÉSINES CBD"}'),
(297309, 'TERMINATOR | GOATZILLA', 'Goatzilla', '{"THCN"}'),
(297156, 'GORILLA PUNCH | GORILLA GLUE', 'Gorilla Glue', '{"10-OH-HHC"}'),
(297151, 'GUMMIES DELTA-9 THC FRAISE 600MG | STRAWBERRY', 'Strawberry', '{"GUMMIES DELTA 9 THC"}'),
(296728, 'CAKE POUNDER', 'Cake Pounder', '{"10-OH-HHC"}'),
(296480, 'Huile CBD 10% – BROAD SPECTRUM – BIEN-ÊTRE | ZERO GRAVITY 0% THC', 'Zero Gravity 0 THC', '{"Achat HUILES CBD"}'),
(296477, 'Huile CBD 10% – BIEN-ÊTRE – FULL SPECTRUM | BIG SKUNK', 'Big Skunk', '{"Achat HUILES CBD"}'),
(296472, 'Huile CBD 10% – SOMMEIL – SANS THC | BELDIA CBN 0% THC', 'Beldia CBN 0 THC', '{"Achat HUILES CBD"}'),
(296366, 'Huile CBD 10% – SOMMEIL – FULL SPECTRUM | STATIC 24% CBN', 'Static 24 CBN', '{"Achat HUILES CBD"}'),
(296172, 'Huile CBN-CBD 20% – FULL SPECTRUM | STATIC 24% CBN', 'Static 24 CBN', '{"Achat HUILES CBD"}'),
(296169, 'Huile CBG-CBD 10% – FULL SPECTRUM | CBG HAZE OUTDOOR', 'CBG Haze Outdoor', '{"Achat HUILES CBD"}'),
(296159, 'Huile CBG 10% – FULL SPECTRUM | CBG HAZE OUTDOOR', 'CBG Haze Outdoor', '{"Achat HUILES CBD"}'),
(295801, '🎁 – CALI 47 (hydroponique)', 'Cali 47', '{"Cadeau CBD"}'),
(293565, 'SPITFIRE', 'Spitfire', '{"MCPN"}'),
(293727, 'APOLLO 11 | LIFTER USA', 'Lifter USA', '{"10-OH-HHC"}'),
(293547, 'CALI 47', 'Cali 47', '{"CBD HYDROPONIQUE"}'),
(293082, 'RS11', 'RS11', '{"CBD HYDROPONIQUE"}'),
(293067, 'PURPLE STAR | PURPLE RAIN', 'Purple Rain', '{"MCPN"}'),
(293044, 'SWISS GOLD', 'Swiss Gold', '{}'),
(292665, '🎁 – BUBBLEGUM GELATO (hydroponique)', 'Bubblegum Gelato', '{"Cadeau CBD"}'),
(292132, '🎁 –  PINK GUAVA (hydroponique)', 'Pink Guava', '{"Cadeau CBD"}'),
(290375, 'PURPLE ORANGE | CALIFORNIA DREAM', 'California Dream', '{"10-OH-HHC"}'),
(289824, '🎁 – CHEESY ICEOLATOR', 'Cheesy Iceolator', '{"Cadeau CBD"}'),
(289719, 'PUFF 10 OH HHC FRAISE – 700 PUFFS | STRAWBERRY', 'Strawberry', '{"10-OH-HHC"}'),
(289716, 'PUFF 10 OH HHC MANGUE – 700 PUFFS | FRUITY JACK', 'Fruity Jack', '{"10-OH-HHC"}'),
(289712, 'PUFF 10 OH HHC CITRON – 700 PUFFS | LEMON HAZE', 'Lemon Haze', '{"10-OH-HHC"}'),
(289533, 'BUBBLEGUM', 'Bubblegum', '{}'),
(289368, 'GUMMIES DELTA-9 THC FRAISE 375MG | STRAWBERRY', 'Strawberry', '{"GUMMIES DELTA 9 THC"}'),
(289366, 'GUMMIES DELTA-9 THC PÊCHE MANGUE 600MG | BANGKOK BLAZE', 'Bangkok Blaze', '{"GUMMIES DELTA 9 THC"}'),
(286357, '🎁 – SMALL BUD HAZELNUT (2 grammes achetés = 1 gramme offert ; 20 g max)', 'Small bud Hazelnut', '{"Cadeau CBD"}'),
(286226, 'RUSH | MALANA CREAM', 'Malana Cream', '{"MCPN"}'),
(286184, 'FROZEN INFERNO', 'Frozen Inferno', '{}'),
(286026, 'TROPICAL BREEZE', 'Tropical Breeze', '{"CBD HYDROPONIQUE"}'),
(286006, 'PURPLE KUSH | BLUEBERRY KUSH', 'Blueberry Kush', '{"10-OH-HHC","MCPN"}'),
(285978, 'REACTOR | PIATELLA', 'Piatella', '{"10-OH-HHC","MCPN"}'),
(285818, '🎁 – FRUITY JACK', 'Fruity Jack', '{"Cadeau CBD premium"}'),
(285783, 'FRUITY JACK', 'Fruity Jack', '{"CBD HYDROPONIQUE"}'),
(285218, 'BUBBLEGUM GELATO', 'Bubblegum Gelato', '{"CBD HYDROPONIQUE"}'),
(285124, 'PINK GUAVA', 'Pink Guava', '{"CBD HYDROPONIQUE","DÉSTOCKAGE CBD"}'),
(285071, 'LIBERTY HAZE', 'Liberty Haze', '{"CBD HYDROPONIQUE"}'),
(284636, 'GUMMIES DELTA-9 THC MYRTILLE CANDY 300MG | BLUE SHERBET', 'Blue Sherbet', '{"GUMMIES DELTA 9 THC"}'),
(284627, 'GUMMIES DELTA-9 THC PASTÈQUE 300MG | BUBBLEGUM GELATO', 'Bubblegum Gelato', '{"GUMMIES DELTA 9 THC"}'),
(284625, 'GUMMIES DELTA-9 THC RAISIN 300MG | DRIZZLE IN DAM', 'Drizzle In Dam', '{"GUMMIES DELTA 9 THC"}'),
(284620, 'GUMMIES DELTA-9 THC PASTÈQUE 600MG |  WATERMELON HAZE', 'Watermelon Haze', '{"GUMMIES DELTA 9 THC"}'),
(284616, 'GUMMIES DELTA-9 THC MYRTILLE CANDY 600MG | BUBBLEGUM GELATO', 'Bubblegum Gelato', '{"GUMMIES DELTA 9 THC"}'),
(284606, 'GUMMIES DELTA-9 THC RAISIN 30MG | DRIZZLE IN DAM', 'Drizzle In Dam', '{"GUMMIES DELTA 9 THC"}'),
(283605, 'TRIM ROYAL | TRIM INDOOR USA', 'Trim Indoor USA', '{"CBDP"}'),
(282757, 'AMNESIA BLOCK | OLIVETTE AMNESIA', 'Olivette Amnesia', '{"10-OH-HHC"}'),
(282744, 'SOUR AMNESIA | AMNESIA HAZE', 'Amnesia Haze', '{"10-OH-HHC"}'),
(282718, 'GELATO 45 | GELATO', 'Gelato', '{"10-OH-HHC"}'),
(282677, 'TRIM TONIC | TRIM SOLEIL', 'Trim Soleil', '{"10-OH-HHC"}'),
(282676, 'VAPE PEN 10-OH-HHC', 'Vape Pen 10-OH-HHC', '{"10-OH-HHC"}'),
(282554, '🎁 – COOKIE KUSH FROZEN (hydroponique)', 'Cookie Kush Frozen', '{"Cadeau CBD"}'),
(282547, '🎁 – SMALL BUD AMNEZ (2 grammes achetés = 1 gramme offert ; 15 g max)', 'Small bud Amnez', '{"Cadeau CBD"}'),
(282537, '🎁 – LE ROYAL', 'Le Royal', '{"Cadeau CBD"}'),
(282527, '🎁 – OG KUSH', 'OG Kush', '{"Cadeau CBD"}'),
(282510, 'MEAN GREEN', 'Mean Green', '{"10-OH-HHC","MCPN"}'),
(282174, 'SMALL GOJI OG', 'Small Goji OG', '{"THM"}'),
(282072, 'SPACE BOMB | GREEN BOMB', 'Green Bomb', '{"THM"}'),
(282056, 'ROCKET TRIM | TRIM INDOOR USA', 'Trim Indoor USA', '{"THM"}'),
(281950, 'LEMON HAZE', 'Lemon Haze', '{}'),
(281479, 'PEACH SHERBET', 'Peach Sherbet', '{}'),
(281470, 'KING HASH | GOLDEN HASH', 'Golden Hash', '{"MCPN"}'),
(281451, 'BAZOOKA | PIATELLA', 'Piatella', '{"THM"}'),
(281444, 'SMALL GHOST TRAIN', 'Small Ghost Train', '{"10-OH-HHC"}'),
(281195, 'GUMMIES DELTA-9 THC PÊCHE MANGUE 30MG | PEACH SHERBET', 'Peach Sherbet', '{"GUMMIES DELTA 9 THC"}'),
(281194, 'GUMMIES DELTA-9 THC PASTÈQUE 30MG | Candy OG', 'Candy OG', '{"GUMMIES DELTA 9 THC"}'),
(281193, 'GUMMIES DELTA-9 THC CBD FRAISE 30MG | STRAWBERRY', 'Strawberry', '{"GUMMIES DELTA 9 THC"}'),
(280949, 'GUMMIES DELTA-9 THC CBD RAINBOW 300MG | BUBBLEGUM GELATO', 'Bubblegum Gelato', '{"GUMMIES DELTA 9 THC"}'),
(280947, 'GUMMIES DELTA-9 THC CBN MYRTILLE 300MG | BLUE SHERBET', 'Blue Sherbet', '{"GUMMIES DELTA 9 THC"}'),
(280944, 'GUMMIES DELTA-9 THC PÊCHE MANGUE 300MG | PEACH SHERBET', 'Peach Sherbet', '{"GUMMIES DELTA 9 THC"}'),
(280941, 'GUMMIES DELTA-9 THC FRAISE 300MG | STRAWBERRY', 'Strawberry', '{"GUMMIES DELTA 9 THC"}'),
(280939, 'GUMMIES DELTA-9 THC RAISIN 600MG | DRIZZLE IN DAM', 'Drizzle In Dam', '{"GUMMIES DELTA 9 THC"}'),
(280410, 'AMARELO', 'Amarelo', '{"MCPN"}'),
(280378, 'SPACE MONKEY | LEGENDARY SKUNK', 'Legendary Skunk', '{"MCPN"}'),
(279112, 'GORILLA GAS | GORILLA KING', 'Gorilla King', '{"THM"}'),
(279098, 'OG KUSH', 'OG Kush', '{}'),
(279050, 'SWEETEST HASH | SWEET GOLD POLLEN', 'Sweet Gold Pollen', '{"10-OH-HHC"}'),
(279037, 'PAPAYA GELATO | GELATO', 'Gelato', '{"THM"}'),
(279023, '24K Kush Hash | GOLDEN KUSH', 'Golden Kush', '{"THM"}'),
(278761, 'BIG BUDDHA CHEESE', 'Big Buddha Cheese', '{}'),
(278210, 'HIYA POLM', 'Hiya Polm', '{"RÉSINES CBD"}'),
(278201, 'PRIMERA', 'Primera', '{"RÉSINES CBD"}'),
(278184, 'DARK ZERO', 'Dark Zero', '{"RÉSINES CBD"}'),
(278145, 'AFGHAN HASH', 'Afghan Hash', '{"RÉSINES CBD"}'),
(277821, 'FORBIDDEN FRUIT HASH | LEMON HASH', 'Lemon Hash', '{"CBDP"}'),
(277809, 'AMNESIA GMP', 'Amnesia Gmp', '{}'),
(277789, '🎁 – SMALL BUD SHIVA HAZE (2 grammes achetés = 1 gramme offert ; 20 g max)', 'Small bud Shiva Haze', '{"Cadeau CBD"}'),
(277141, 'FROZEN HASH | PIATELLA', 'Piatella', '{"10-OH-HHC"}'),
(276575, '🎁 – AMNESIA THM', 'Amnesia Thm', '{"Cadeau CBD"}'),
(276472, 'AMNESIA THM | AMNESIA HAZE', 'Amnesia Haze', '{"THM"}'),
(276458, 'BLUE MAGICIAN', 'Blue Magician', '{"THM"}'),
(276444, 'CALI GOLD | CALI KUSH', 'Cali Kush', '{"10-OH-HHC"}'),
(276436, 'MEDELLIN | OLIVETTE HASH', 'Olivette Hash', '{"CBDP"}'),
(276319, 'PAKISTAN CHITRAL KUSH | BUBBA KUSH', 'Bubba Kush', '{"THM"}'),
(276308, 'OG GOD FATHER | GOD FATHER OG', 'God Father OG', '{"10-OH-HHC"}'),
(276033, 'CRITICAL HASH 0%', 'Critical Hash 0', '{"RÉSINES CBD"}'),
(275738, 'ORION F1 | LEGENDARY SKUNK', 'Legendary Skunk', '{"THM"}'),
(275729, 'MOON DROPS | MOONROCK CBD', 'Moonrock CBD', '{"THM"}'),
(275705, 'STATIC', 'Static', '{"RÉSINES CBD"}'),
(275690, 'THE RIPPER', 'The Ripper', '{"10-OH-HHC"}'),
(275681, 'HEAD BANGER | GREEN BOMB', 'Green Bomb', '{"10-OH-HHC"}'),
(275667, 'FLY FARM HASH | MALANA CREAM', 'Malana Cream', '{"10-OH-HHC"}'),
(275643, 'JUNGLE FRUIT | TROPICAL BREEZE', 'Tropical Breeze', '{"CBDP"}'),
(275439, '🎁  – MAC (hydroponique)', 'Mac', '{"Cadeau CBD"}'),
(275332, 'SHERBET RAINBOW', 'Sherbet Rainbow', '{"CBD HYDROPONIQUE"}'),
(274876, 'CANDY MELON | CANDY OG', 'Candy OG', '{"CBDP"}'),
(274867, 'CALIFORNIA HAZE | CALI 47', 'Cali 47', '{"CBDP"}'),
(274856, 'SWEET DREAM', 'Sweet Dream', '{"CBDP"}'),
(274846, 'CREAMY HASH | CREAMY OG CBG', 'Creamy OG CBG', '{"CBDP"}'),
(274764, 'CALI PLATE HASH', 'Cali Plate Hash', '{"RÉSINES CBD"}'),
(274277, 'COOKIE KUSH FROZEN', 'Cookie Kush Frozen', '{"CBD HYDROPONIQUE"}'),
(273992, 'MOROCCO HASH', 'Morocco Hash', '{"RÉSINES CBD"}'),
(273834, '🎁 – CALI FROZEN (hydroponique)', 'Cali Frozen', '{"Cadeau CBD"}'),
(272643, '🎁 – SMALL BUD MONSTER', 'Small bud Monster', '{"Cadeau CBD"}'),
(270727, 'AMERICAN HAZE | QUEEN CALI HAZE', 'Queen Cali Haze', '{"THCB"}'),
(270713, 'COSMOS KUSH | BLUEBERRY KUSH', 'Blueberry Kush', '{"THCJD"}'),
(266855, 'MEXICAN HAZE', 'Mexican Haze', '{"THCB"}'),
(266828, 'G13 HAZE', 'G13 Haze', '{}'),
(265247, 'MAGIC TRIM | TRIM INDOOR USA', 'Trim Indoor USA', '{"THCB"}'),
(265240, 'SMALL BUD MONSTER | SMALL BUD MOONROCK', 'Small bud Moonrock', '{"THCB"}'),
(264140, '🎁 – SMALL BUD EXTRA (2 grammes achetés = 1 gramme offert ; 15 g max)', 'Small bud Extra', '{"Cadeau CBD"}'),
(263403, 'SMALL BUD SHIVA HAZE', 'Small bud Shiva Haze', '{}'),
(263377, 'SMALL BUD MASTER KUSH | GOLDEN KUSH', 'Golden Kush', '{"HHCPO"}'),
(263353, 'SMALL BUD BLUE MAGIC | SMALL BUD BERRIES', 'Small bud Berries', '{"THCJD"}'),
(263122, 'GREEN-P TRIM | TRIM INDOOR USA', 'Trim Indoor USA', '{"THCP"}'),
(263129, 'PLUTONIUM', 'Plutonium', '{"CBD HYDROPONIQUE"}'),
(262967, 'RUNZ MUFFIN GMP', 'Runz Muffin Gmp', '{}'),
(262394, 'PHANTOM | OG KUSH', 'OG Kush', '{"THCB"}'),
(260666, '– ORANGE KUSH', 'Orange Kush', '{"Cadeau CBD"}'),
(259108, 'PINK PANTHER | PINK GUAVA', 'Pink Guava', '{"THCPO"}'),
(259084, 'GIRL SCOUT COOKIES', 'Girl Scout Cookies', '{"THCPO"}'),
(259071, 'BLACK SHIVAS', 'Black Shivas', '{"DÉRIVÉS CBD","HHCPO","THCPO"}'),
(258626, '🎁 – MOBYDICK', 'Mobydick', '{"Cadeau CBD"}'),
(258503, 'BLUE DREAM', 'Blue Dream', '{"CBD HYDROPONIQUE"}'),
(258222, 'CALI FROZEN', 'Cali Frozen', '{"CBD HYDROPONIQUE"}'),
(258205, 'PURE KUSH GMP', 'Pure Kush Gmp', '{}'),
(258193, 'ORIGINAL GORILLA GMP', 'Original Gorilla Gmp', '{}'),
(258180, 'ATOMIC BOMB | GREEN BOMB', 'Green Bomb', '{"THCJD"}'),
(257947, 'SLURRICANE', 'Slurricane', '{"CBD HYDROPONIQUE"}'),
(255659, 'SMALL BUD CANNATONIC | DIESELTONIC', 'Dieseltonic', '{"THCP"}'),
(255641, 'WILD STRAW | STRAWBERRY', 'Strawberry', '{"THCP"}'),
(255618, 'FROZEN KUSH MINTS', 'Frozen Kush Mints', '{"THCP"}'),
(255382, '🎁 – NUKETOWN', 'Nuketown', '{"Cadeau CBD"}'),
(255375, '🎁 – NORTHERN LIGHT', 'Northern Light', '{"Cadeau CBD"}'),
(255352, 'SPICY MINT', 'Spicy Mint', '{"THCJD"}'),
(255337, 'PAPAYA PUNCH', 'Papaya Punch', '{"THCJD"}'),
(254066, 'CALI SIFT | CALI KIEF', 'Cali Kief', '{"THCP"}'),
(254054, 'MVP | SWEET GOLD POLLEN', 'Sweet Gold Pollen', '{"THCP"}'),
(253837, 'STRONG BUDDHA KUSH | BIG BUDDHA CHEESE', 'Big Buddha Cheese', '{"THCP"}'),
(253830, 'NUKETOWN | TARMAC', 'Tarmac', '{"THCP"}'),
(253818, 'PUFF THCP CHERRY CAKE – 20% – 250 PUFFS | BUBBLEGUM GELATO', 'Bubblegum Gelato', '{"THCP"}'),
(253655, 'PUFF THCPO BUBBLE GUM – 20% – 250 PUFFS | BUBBLEGUM', 'Bubblegum', '{"THCPO"}'),
(253654, 'PUFF THCPO PINEAPPLE PUNCH | PINEAPPLE', 'Pineapple', '{"THCPO"}'),
(253653, 'PUFF THCPO FORBIDDEN FRUITS – 20% – 250 PUFFS | TANGERINE DREAM', 'Tangerine Dream', '{"THCPO"}'),
(253646, 'CARTOUCHE VAPE PEN THCP 20% STRAWBERRY DIESEL | STRAWBERRY', 'Strawberry', '{"THCP"}'),
(253643, 'CARTOUCHE VAPE PEN THCP 20% LEMON HAZE | LEMON HAZE', 'Lemon Haze', '{"THCP"}'),
(253207, 'DRY SIFT | DRY POLLEN', 'Dry Pollen', '{"THCPO"}'),
(253199, 'KASHMIRI HASH | ORIGINAL AFGHAN', 'Original Afghan', '{"THV"}'),
(253187, 'SUPER POLM | MOROCCAN POLLEN', 'Moroccan Pollen', '{"THCN"}'),
(253176, 'TROPICANNA｜TROPICAL BREEZE', 'Tropicanna Tropical Breeze', '{"THCJD"}'),
(253169, 'JENNY KUSH | OG KUSH', 'OG Kush', '{"THCJD"}'),
(253162, 'MOJITO', 'Mojito', '{"THCJD"}'),
(253130, 'GREEN ROCK | MOONROCK CBD', 'Moonrock CBD', '{"HHCPO"}'),
(253114, 'BLACK DIAMOND', 'Black Diamond', '{"THCP"}'),
(253110, 'GOLD MAROCAIN | KETAMA GOLD', 'Ketama Gold', '{"THV"}'),
(253088, 'PUFF THCP KIWI SKUNK | LEGENDARY SKUNK', 'Legendary Skunk', '{"THCP"}'),
(250558, '🎁 – OLIVETTE AMNESIA', 'Olivette Amnesia', '{"Cadeau CBD"}'),
(248702, 'ZUSHI', 'Zushi', '{"CBD USA"}'),
(243894, '🎁 – WHITE WIDOW V3', 'White Widow V3', '{"Cadeau CBD"}'),
(242237, '🎁 – LIBANAIS ROUGE', 'Libanais Rouge', '{"Cadeau CBD"}'),
(241569, 'SPACE TRIM', 'Space Trim', '{"HHCPO"}'),
(240570, 'CINEX', 'Cinex', '{"THCP"}'),
(240563, 'TRAINWRECK', 'Trainwreck', '{"THCP"}'),
(240556, 'G13 | G13 HAZE', 'G13 Haze', '{"THCP"}'),
(240549, 'HAWAIIAN KUSH | CALI KUSH', 'Cali Kush', '{"THCP"}'),
(240507, 'SOUR DIESEL | LIFTER USA', 'Lifter USA', '{"10-OH-HHC","MCPN"}'),
(240498, 'GREEN BOMB', 'Green Bomb', '{"CBD USA"}'),
(240201, 'KOSHER KUSH HASH | CBN HASH 34%', 'CBN Hash 34', '{"THCN"}'),
(239257, '🎁 – RAINBOW CHIP', 'Rainbow Chip', '{"Cadeau CBD"}'),
(239163, '🎁 – STRAWBERRY', 'Strawberry', '{"Cadeau CBD"}'),
(236913, 'WAPANGA | CALI SUNSET', 'Cali Sunset', '{"THCPO"}'),
(236867, 'ATOMIK HAZE | AMNESIA HAZE', 'Amnesia Haze', '{"THCPO"}'),
(236141, 'RAINBOW CHIP | SHERBET RAINBOW', 'Sherbet Rainbow', '{"THCV"}'),
(236125, 'GORILLA KING', 'Gorilla King', '{}'),
(236117, 'NAMEK', 'Namek', '{"THCV"}'),
(236103, 'BROWN HASH | KETAMA GOLD', 'Ketama Gold', '{"THCV"}'),
(230587, 'SKYWALKER DRY | DRY POLLEN', 'Dry Pollen', '{"THCP"}'),
(229357, '🎁 – TANGERINE DREAM (2 grammes achetés = 1 gramme offert ; 15g max)', 'Tangerine Dream', '{"Cadeau CBD"}'),
(228262, 'WIZARD OG | CREAMY OG CBG', 'Creamy OG CBG', '{"THCP"}'),
(228248, 'CHOCOLATE BLAST', 'Chocolate Blast', '{"THCP"}'),
(228239, 'GOLDEN TIGER | GOLDEN HASH', 'Golden Hash', '{"THCPO"}'),
(228230, 'DRAGON | OLIVETTE HASH', 'Olivette Hash', '{"THCPO"}'),
(228219, 'DEATH STAR', 'Death Star', '{"THCPO"}'),
(228211, 'NOTORIOUS', 'Notorious', '{"THCPO"}'),
(225397, 'GOLDEN KUSH', 'Golden Kush', '{}'),
(225384, 'SWEET ZZ', 'Sweet Zz', '{}'),
(225203, 'HONEY HASH | SWEET GOLD POLLEN', 'Sweet Gold Pollen', '{"HHCPO"}'),
(225187, 'HEISENBERG | PURPLE HASH', 'Purple Hash', '{"HHCPO"}'),
(225151, 'MANGO MAC | MAC', 'Mac', '{"HHCPO"}'),
(225134, 'CANDY OG', 'Candy OG', '{}'),
(225125, 'BIG HAZE US', 'Big Haze Us', '{"THCP"}'),
(225111, '33 SPLITTER | GELATO', 'Gelato', '{"HHCPO"}'),
(225088, 'AMNESIA CRUNCH | AMNESIA HAZE', 'Amnesia Haze', '{"HHCPO"}'),
(225065, 'SUNSET RUNTZ | SMALL BUD RUNTZ', 'Small bud Runtz', '{"HHCPO"}'),
(223985, '🎁 – ORANGE KUSH (2 grammes achetés = 1 gramme offert ; 10g max)', 'Orange Kush', '{"Cadeau CBD"}'),
(222493, '🎁 – OLIVETTE AMNESIA (2 grammes achetés = 1 gramme offert ; 10g max)', 'Olivette Amnesia', '{"Cadeau CBD"}'),
(220615, 'FATALITY', 'Fatality', '{"THCP"}'),
(220060, 'KINGS JUICE | BANGKOK BLAZE', 'Bangkok Blaze', '{"HHCPO"}'),
(220052, 'GALACTIC GLUE | GORILLA GLUE', 'Gorilla Glue', '{"HHCPO"}'),
(219462, 'MAGGOT BRAIN', 'Maggot Brain', '{"HHCPO"}'),
(219403, 'AFGHAN SKUFF | ORIGINAL AFGHAN', 'Original Afghan', '{"HHCPO"}'),
(219381, 'DEEP SLEEP | STATIC 24% CBN', 'Static 24 CBN', '{"HHCPO"}'),
(219240, 'PURPLE RAIN', 'Purple Rain', '{"DÉSTOCKAGE CBD"}'),
(216043, 'PACIFIQUE OG | GOD FATHER OG', 'God Father OG', '{"THCP"}'),
(216027, 'BLACK CHERRY', 'Black Cherry', '{"THCP"}'),
(216010, 'ISLAND KUSH', 'Island Kush', '{"THCP"}'),
(215991, 'HITMAN OG KUSH | OG KUSH', 'OG Kush', '{"THCP"}'),
(215716, 'NEPALAIS | ORIGINAL AFGHAN', 'Original Afghan', '{"H3CBN"}'),
(215574, 'COSMIK DRY | DRY POLLEN', 'Dry Pollen', '{"THCV"}'),
(215342, 'WHITE P-ROCKS | ICEROCK CBD', 'Icerock CBD', '{"THCP"}'),
(215351, 'SMALL ACAPULCO', 'Small Acapulco', '{"CBD HYDROPONIQUE","DÉSTOCKAGE CBD"}'),
(215325, 'BLUE SHERBET', 'Blue Sherbet', '{}'),
(215307, 'JACK FROST | CRYSTAL SNOW', 'Crystal Snow', '{"H3CBN"}'),
(215169, 'AREA 51 | G13 HAZE', 'G13 Haze', '{"HHCPO"}'),
(213257, '🎁- CHEMDOG', 'Chemdog', '{"Cadeau CBD"}'),
(213207, '🎁 – SUPREME 50%', 'Supreme 50', '{"Cadeau CBD"}'),
(212469, 'Huile de CBD BASE COCO 50 % FULL SPECTRUM |  GOLDEN HASH', 'Golden Hash', '{"Achat HUILES CBD"}'),
(212451, 'Huile de CBD COCO 40 % – FULL SPECTRUM | MALANA CREAM', 'Malana Cream', '{"Achat HUILES CBD"}'),
(211735, 'JOKERZ', 'Jokerz', '{"HHCPO"}'),
(209720, 'DREAM TRIM | TRIM INDOOR USA', 'Trim Indoor USA', '{"THCP"}'),
(209711, 'CUBAN H4 | GOLDEN HASH', 'Golden Hash', '{"H4CBD"}'),
(209702, 'TROPICAL THUNDER', 'Tropical Thunder', '{"H4CBD"}'),
(209664, 'JUNGLE HAZE', 'Jungle Haze', '{"THCP"}'),
(209189, 'CALIFORNIA HASH | CALI PLATE HASH', 'Cali Plate Hash', '{"H4CBD"}'),
(209180, 'PURPLE HASH', 'Purple Hash', '{"RÉSINES CBD"}'),
(209171, 'CREAMY OG CBG', 'Creamy OG CBG', '{"RÉSINES CBD"}'),
(207137, 'HIGH VOLTAGE | SUPREME 50%', 'Supreme 50', '{"THCP"}'),
(207135, '420 DREAM | BLUE DREAM', 'Blue Dream', '{"THCP"}'),
(207128, 'AMG | OLIVETTE AMNESIA', 'Olivette Amnesia', '{"THCV"}'),
(207107, 'AK-48 | AK-47 CBD', 'AK-47 CBD', '{"THCV"}'),
(207105, 'OLD SCHOOL HASH | KETAMA GOLD', 'Ketama Gold', '{"H4CBD"}'),
(116849, 'CARAMEL HASH', 'Caramel Hash', '{"RÉSINES CBD"}'),
(206220, '🎁 – SMALL BUD GRAPEFRUIT (2 grammes achetés = 1 gramme offert ; 20 g max)', 'Small bud Grapefruit', '{"Cadeau CBD"}'),
(205047, 'VENOM OG | TOAD VENOM', 'Toad Venom', '{"H4CBD"}'),
(204955, 'V1 | BANGKOK BLAZE', 'Bangkok Blaze', '{"H4CBD"}'),
(204624, 'ALIEN HAZE | QUEEN CALI HAZE', 'Queen Cali Haze', '{"H3CBN"}'),
(204604, 'KHALIFA KUSH | OG KUSH', 'OG Kush', '{"THCP"}'),
(204351, 'MAC', 'Mac', '{"CBD HYDROPONIQUE"}'),
(204340, 'DURBAN POISON | TOAD VENOM', 'Toad Venom', '{"10-OH-HHC"}'),
(204220, 'CRITICAL MASS', 'Critical Mass', '{"HHCPO"}'),
(204212, 'SMALL BUD MOONROCK', 'Small bud Moonrock', '{}'),
(204204, 'ORIGINAL FROZEN | PIATELLA', 'Piatella', '{"10-OH-HHC"}'),
(203806, 'GOLD HASH | GOLDEN HASH', 'Golden Hash', '{"HHCPO"}'),
(203444, '🎁 – PINEAPPLE', 'Pineapple', '{"Cadeau CBD"}'),
(203047, 'SMALL BUD SUPER CHEESE', 'Small bud Super Cheese', '{"CBD HYDROPONIQUE"}'),
(203040, 'SUPER SILVER HAZE', 'Super Silver Haze', '{"CBD HYDROPONIQUE","DÉSTOCKAGE CBD"}'),
(203029, 'ZOMBIE KUSH', 'Zombie Kush', '{"CBD HYDROPONIQUE"}'),
(203011, 'BRUCE BANNER', 'Bruce Banner', '{"CBD HYDROPONIQUE"}'),
(201917, 'Huile de CBD 30 % – FULL SPECTRUM | STATIC', 'Static', '{"Achat HUILES CBD"}'),
(201527, 'KETAMA GOLD', 'Ketama Gold', '{"RÉSINES CBD"}'),
(201517, 'BELDIA CBN 0% THC', 'Beldia CBN 0 THC', '{"RÉSINES CBD"}'),
(201008, '🎁 – SMALL BUD COSMIC COOKIES (2 grammes achetés = 1 gramme offert ; 20g max)', 'Small bud Cosmic Cookies', '{"Cadeau CBD"}'),
(200401, 'CHERRY PIE', 'Cherry Pie', '{"CBD HYDROPONIQUE"}'),
(200392, 'COTTON CANDY KUSH', 'Cotton Candy Kush', '{"CBD HYDROPONIQUE"}'),
(200383, 'CHEMDOG', 'Chemdog', '{"CBD HYDROPONIQUE"}'),
(198678, '🎁 – BIG DADDY', 'Big Daddy', '{"Cadeau CBD"}'),
(197766, 'LE ROYAL', 'Le Royal', '{"RÉSINES CBD"}'),
(197752, 'LE KÉTAMA', 'Le Kétama', '{"RÉSINES CBD"}'),
(197742, 'MOROCCAN POLLEN', 'Moroccan Pollen', '{"RÉSINES CBD"}'),
(197732, 'ORIGINAL AFGHAN', 'Original Afghan', '{"RÉSINES CBD"}'),
(197712, 'ICE O LATOR HASH', 'Ice O Lator Hash', '{"RÉSINES CBD"}'),
(197697, 'MOONSTONE', 'Moonstone', '{}'),
(197098, '🎁 – BLUEBERRY KUSH', 'Blueberry Kush', '{"Cadeau CBD"}'),
(197091, '🎁- SKYWALKER OG', 'Skywalker OG', '{"Cadeau CBD"}'),
(197084, '🎁  – CALI KUSH', 'Cali Kush', '{"Cadeau CBD"}'),
(197077, '🎁 – CRYSTAL SNOW', 'Crystal Snow', '{"Cadeau CBD"}'),
(196930, 'AK47 H4CBD | AK-47 CBD', 'AK-47 CBD', '{"H4CBD"}'),
(196872, 'H4 CBD BROWN', 'H4 CBD Brown', '{"H4CBD"}'),
(196826, 'QUEEN CALI HAZE', 'Queen Cali Haze', '{"CBD HYDROPONIQUE"}'),
(196807, 'SUPER LEMON HAZE', 'Super Lemon Haze', '{"CBD HYDROPONIQUE"}'),
(195782, 'MALANA CREAM', 'Malana Cream', '{"RÉSINES CBD"}'),
(195771, 'CBN HASH 34%', 'CBN Hash 34', '{"RÉSINES CBD"}'),
(195763, 'H4CBD HASH | CBN HASH 34%', 'CBN Hash 34', '{"H4CBD"}'),
(195491, 'CRYSTAL SNOW', 'Crystal Snow', '{"CBD HYDROPONIQUE"}'),
(195470, 'CALI KUSH', 'Cali Kush', '{"CBD HYDROPONIQUE"}'),
(195459, 'SKYWALKER OG', 'Skywalker OG', '{"CBD HYDROPONIQUE"}'),
(195447, 'BLUEBERRY KUSH', 'Blueberry Kush', '{"CBD HYDROPONIQUE"}'),
(195384, 'SUPREME AMNESIA', 'Supreme Amnesia', '{}'),
(194937, '🎁 – SMALL BUD APPLE PUNCH (2 grammes achetés = 1 gramme offert)', 'Small bud Apple Punch', '{"Cadeau CBD"}'),
(193793, 'SMALL BUD APPLE PUNCH', 'Small bud Apple Punch', '{}'),
(193167, '🎁- TANGIE TONIC', 'Tangie Tonic', '{"Cadeau CBD"}'),
(175873, '🎁 – SMALL BUD JACK HERER (2 grammes achetés = 1 gramme offert ; 20 g max)', 'Small bud Jack Herer', '{"Cadeau CBD"}'),
(175818, 'SMALL BUD JACK HERER', 'Small bud Jack Herer', '{}'),
(174466, '🎁 – AMNESIA HAZE  (2 grammes achetés = 1 gramme offert ; 12 g max)', 'Amnesia Haze', '{"Cadeau CBD"}'),
(174033, 'TRIM FERMIER', 'Trim Fermier', '{"TRIM CBD"}'),
(172084, '🎁 – SMALL BUD COSMIC COOKIES', 'Small bud Cosmic Cookies', '{"Cadeau CBD"}'),
(171588, 'Huile de CBD 10% FULL SPECTRUM | HARLEQUIN', 'Harlequin', '{"Achat HUILES CBD"}'),
(171573, 'Huile de CBD 5% – FULL SPECTRUM | HARLEQUIN', 'Harlequin', '{"Achat HUILES CBD"}'),
(171543, 'Huile de CBD 20% – FULL SPECTRUM | AK-47', 'AK-47', '{"Achat HUILES CBD"}'),
(166624, '🎁 – SMALL BUD EMERALD JACK  (2 grammes achetés = 1 gramme offert ; 15g max)', 'Small bud Emerald Jack', '{"Cadeau CBD"}'),
(166045, 'SMALL BUD RUNTZ', 'Small bud Runtz', '{}'),
(94438, 'AMNESIA HAZE', 'Amnesia Haze', '{}'),
(163078, 'MIMOSA 3.0', 'Mimosa 3.0', '{"RÉSINES CBD"}'),
(159775, '🎁 – Livraison offerte', 'Livraison Offerte', '{"Cadeau CBD"}'),
(6413, 'GORILLA GLUE', 'Gorilla Glue', '{}'),
(44736, 'SMALL BUD HAZELNUT', 'Small bud Hazelnut', '{}'),
(60941, 'SMALL BUD OG', 'Small bud OG', '{}'),
(45926, 'SMALL BUD WATERMELON', 'Small bud Watermelon', '{}'),
(119382, 'SMALL BUD ORANGE KUSH', 'Small bud Orange Kush', '{}'),
(144893, 'SMALL BUD AMNEZ', 'Small bud Amnez', '{"DÉSTOCKAGE CBD"}'),
(156101, '🎁 – GORILLA GLUE', 'Gorilla Glue', '{"Cadeau CBD"}'),
(39935, 'SMALL BUD EXTRA', 'Small bud Extra', '{}'),
(167694, 'SMALL BUD COSMIC COOKIES', 'Small bud Cosmic Cookies', '{}'),
(119413, 'SMALL BUD GRAPEFRUIT', 'Small bud Grapefruit', '{}'),
(154622, '🎁 – SMALL BUD BERRIES (2 grammes achetés = 1 gramme offert ; 15 g max)', 'Small bud Berries', '{"Cadeau CBD"}'),
(154608, '🎁 – CANDY KUSH MEDIUM (2 grammes achetés = 1 gramme offert) (Copie)', 'Candy Kush Medium', '{"Cadeau CBD"}'),
(154607, '🎁 – Small Bud Berries (2 grammes achetés = 1 gramme offert)test', 'Small bud Berries Test', '{"Cadeau CBD"}'),
(52807, 'SMALL BUD MANGO', 'Small bud Mango', '{"DÉSTOCKAGE CBD"}'),
(153007, 'BIG SKUNK', 'Big Skunk', '{}'),
(152635, 'SUPER KIFF', 'Super Kiff', '{"RÉSINES CBD"}'),
(152627, 'SWEET SKITTLEZ HASH', 'Sweet Skittlez Hash', '{"RÉSINES CBD"}'),
(151793, 'NORTHERN LIGHT', 'Northern Light', '{}'),
(150038, '🎁 – BANANA MOON', 'Banana Moon', '{"Cadeau CBD"}'),
(150027, '🎁 – ORANGE BUD', 'Orange Bud', '{"Cadeau CBD"}'),
(145551, '🎁 – TANGERINE DREAM', 'Tangerine Dream', '{"Cadeau CBD"}'),
(143600, '🎁 – SMALL BUD BERRIES', 'Small bud Berries', '{"Cadeau CBD"}'),
(141069, '🎁 – MEDIUM BUD EXTRA (2 grammes achetés = 1 gramme offert)', 'Medium Bud Extra', '{"Cadeau CBD"}'),
(138860, '🎁 – MANDARIN COOKIE', 'Mandarin Cookie', '{"Cadeau CBD"}'),
(135795, 'MOBYDICK', 'Mobydick', '{"DÉSTOCKAGE CBD"}'),
(135771, 'CBG HAZE OUTDOOR', 'CBG Haze Outdoor', '{"DÉSTOCKAGE CBD"}'),
(132203, '🎁 – SUPER ROYAL HAZE', 'Super Royal Haze', '{"Cadeau CBD"}'),
(129656, '🎁- SMALL BUD ORANGE KUSH (2 grammes achetés = 1 gramme offert ; 25 g max)', 'Small bud Orange Kush', '{"Cadeau CBD"}'),
(156029, 'SMALL BUD EMERALD JACK', 'Small bud Emerald Jack', '{}'),
(127625, 'SMALL BUD BERRIES', 'Small bud Berries', '{}'),
(127610, 'TRIM SOLEIL', 'Trim Soleil', '{"TRIM CBD"}'),
(122846, 'TRIM', 'Trim', '{"TRIM CBD"}'),
(121863, 'TROPICAL LEMON', 'Tropical Lemon', '{}'),
(120580, 'GREENKUSH', 'Greenkush', '{}'),
(119785, 'CHEESY ICEOLATOR', 'Cheesy Iceolator', '{"RÉSINES CBD"}'),
(119767, 'ROSIN AMNEZ HASH', 'Rosin Amnez Hash', '{"RÉSINES CBD"}'),
(119754, 'TNT AMNEZ', 'Tnt Amnez', '{"RÉSINES CBD"}'),
(119730, 'SUPREME 50%', 'Supreme 50', '{"RÉSINES CBD"}'),
(116848, 'NEPAL CREAM', 'Nepal Cream', '{"RÉSINES CBD"}'),
(111370, 'OLIVETTE AMNESIA', 'Olivette Amnesia', '{"RÉSINES CBD"}'),
(111360, 'OLIVE KUSH', 'Olive Kush', '{"RÉSINES CBD"}'),
(111350, 'LIBANAIS ROUGE', 'Libanais Rouge', '{"RÉSINES CBD"}'),
(111333, 'KING HASSAN', 'King Hassan', '{"RÉSINES CBD"}'),
(111206, 'OLIVETTE HASH', 'Olivette Hash', '{"RÉSINES CBD"}'),
(111165, 'PLATINUM OG', 'Platinum OG', '{}'),
(109610, 'LEGENDARY PUNCH V2', 'Legendary Punch V2', '{}'),
(109122, '🎁 – SMALL BUD EXTRA (2 grammes achetés = 1 gramme offert)', 'Small bud Extra', '{"Cadeau CBD"}'),
(108532, '🎁 – CANDY KUSH MEDIUM (2 grammes achetés = 1 gramme offert)', 'Candy Kush Medium', '{"Cadeau CBD"}'),
(106893, 'TRIPLE H', 'Triple H', '{"RÉSINES CBD"}'),
(103432, '🎁  – AK47 CBD', 'AK47 CBD', '{"Cadeau CBD"}'),
(103410, '🎁 – SMALL BUD OG', 'Small bud OG', '{"Cadeau CBD"}'),
(95802, '🎁 – JELLY HASH', 'Jelly Hash', '{"Cadeau CBD"}'),
(95780, '🎁 – WHITE WIDOW V3 old', 'White Widow V3 Old', '{"Cadeau CBD"}'),
(95771, '🎁 – AMNESIA HAZE', 'Amnesia Haze', '{"Cadeau CBD"}'),
(91680, 'TANGERINE DREAM', 'Tangerine Dream', '{}'),
(91615, 'SUPER CREME', 'Super Creme', '{"RÉSINES CBD"}'),
(86984, 'ZKITTLEZ', 'Zkittlez', '{}'),
(85774, 'DRY POLLEN', 'Dry Pollen', '{"RÉSINES CBD"}'),
(85548, 'GOLDEN ICEOLATOR', 'Golden Iceolator', '{"CONCENTRÉS DE CBD"}'),
(85539, 'CRUMBLE CBG', 'Crumble CBG', '{"CONCENTRÉS DE CBD"}'),
(85530, 'TERPSOLATOR CBD', 'Terpsolator CBD', '{"CONCENTRÉS DE CBD"}'),
(85523, 'TERPSOLATOR CBG', 'Terpsolator CBG', '{"CONCENTRÉS DE CBD"}'),
(85513, 'CANNAWAX', 'Cannawax', '{"CONCENTRÉS DE CBD"}'),
(3023, 'CANDY KUSH', 'Candy Kush', '{}'),
(83290, 'JELLY HASH', 'Jelly Hash', '{"CONCENTRÉS DE CBD","RÉSINES CBD"}'),
(83275, 'BLACK MAMBA', 'Black Mamba', '{"RÉSINES CBD"}'),
(81655, '🎁 – SMALL BUD MANGO (2 grammes achetés = 1 gramme offert ; 20g max)', 'Small bud Mango', '{"Cadeau CBD"}'),
(81264, 'BUBBLE CRUNCH', 'Bubble Crunch', '{"CONCENTRÉS DE CBD"}'),
(81257, 'ISOLAT CBG', 'Isolat CBG', '{"CONCENTRÉS DE CBD"}'),
(81217, 'HONEY WAX', 'Honey Wax', '{"CONCENTRÉS DE CBD"}'),
(77370, 'CRUMBLE CBD', 'Crumble CBD', '{"CONCENTRÉS DE CBD"}'),
(65398, 'CRISTAUX DE CBD', 'Cristaux De CBD', '{"CONCENTRÉS DE CBD"}'),
(65370, 'LEMON HASH', 'Lemon Hash', '{"RÉSINES CBD"}'),
(65220, 'BROWN KIFF', 'Brown Kiff', '{"RÉSINES CBD"}'),
(65201, 'AMNESIA', 'Amnesia', '{}'),
(60992, 'BLACK AFGHAN', 'Black Afghan', '{"RÉSINES CBD"}'),
(55977, 'WHITE RHINO', 'White Rhino', '{"DÉSTOCKAGE CBD"}'),
(55985, 'MEDIHAZE', 'Medihaze', '{}'),
(55938, 'CANNADIESEL', 'Cannadiesel', '{"DÉSTOCKAGE CBD"}'),
(50794, 'CARAMELO', 'Caramelo', '{"RÉSINES CBD"}'),
(50556, 'CHARAS', 'Charas', '{"RÉSINES CBD"}'),
(45380, 'WHITE WIDOW V3', 'White Widow V3', '{}'),
(40441, 'H-KEEF', 'H-Keef', '{"DÉSTOCKAGE CBD","RÉSINES CBD"}'),
(29528, 'SUPER ROYAL HAZE', 'Super Royal Haze', '{}'),
(38803, 'ORANGE KUSH', 'Orange Kush', '{}'),
(50632, 'PINEAPPLE', 'Pineapple', '{}'),
(91992, 'AK-47 CBD', 'AK-47 CBD', '{}'),
(87365, 'BLUEBERRY', 'Blueberry', '{}'),
(28319, 'SWEETY BERRY', 'Sweety Berry', '{}'),
(23024, 'ICEROCK CBD', 'Icerock CBD', '{}'),
(138240, 'DIESELTONIC', 'Dieseltonic', '{}'),
(17392, 'MOONROCK CBD', 'Moonrock CBD', '{}'),
(16602, 'FLEURS FRAGMENTEES', 'Fleurs Fragmentees', '{"TRIM CBD"}'),
(16596, 'LOKAL', 'Lokal', '{"DÉSTOCKAGE CBD"}'),
(14506, 'GELATO', 'Gelato', '{}'),
(3781, 'CHEESE', 'Cheese', '{}'),
(3418, 'STRAWBERRY', 'Strawberry', '{}'),
(143678, 'ORANGE BUD', 'Orange Bud', '{}'),
(111433, 'MANDARIN COOKIE', 'Mandarin Cookie', '{}'),
(65183, 'BANANA MOON', 'Banana Moon', '{}'),
(1844, 'HARLEQUIN', 'Harlequin', '{"DÉSTOCKAGE CBD"}'),
(196817, 'BIG DADDY', 'Big Daddy', '{"CBD HYDROPONIQUE","DÉSTOCKAGE CBD"}'),
(191352, 'TANGIE TONIC', 'Tangie Tonic', '{}');
select count(*) as produits, count(distinct variete) as varietes from public.catalogue_site;

create function pg_temp.verifier(p_ok boolean, p_quoi text) returns void language plpgsql as $$
begin
  if p_ok is distinct from true then raise exception 'FAIL %', p_quoi; end if;
  raise notice 'OK %', p_quoi;
end $$;
create function pg_temp.comme(p_role text, p_sql text) returns text language plpgsql as $$
declare v_id uuid; v_res text;
begin
  select id into v_id from public.profil where role::text = p_role;
  perform set_config('request.jwt.claims', json_build_object('sub', v_id, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  perform set_config('role', 'authenticated', true);
  begin execute 'select ' || p_sql into v_res; exception when others then v_res := sqlstate || ':' || sqlerrm; end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return coalesce(nullif(v_res, ''), 'ok');
end $$;

/* catalogue and recognition */
select pg_temp.verifier((select count(*) from public.catalogue_site) > 400, 'catalogue chargé : ' || (select count(*) from public.catalogue_site) || ' produits');
select pg_temp.verifier((select count(*) from public.catalogue_site where variete = 'Solero Cream') = 1, 'WeNeed | SOLERO CREAM sur la variété Solero Cream');
select pg_temp.verifier((select q.nouveau = 'non' and q.trouve ->> 'ref_cbdoo' = 'Solero Cream' and q.trouve ->> 'source' = 'site'
   from app.qualifier_ligne((select fournisseur_id from public.commande where id = 'CMD-2026-001'),
     '[SC/I] Solero Cream - Dried biomass from registered genetic Carmagnola – Solero Cream', 'CMD-2026-001') q),
  'sans historique : Solero reconnu sur cbdoo.fr, Nouveau produit = non');
select pg_temp.verifier((select q.nouveau = 'non' and q.trouve ->> 'ref_cbdoo' = 'Solero Cream' and q.trouve ->> 'batch' = '144'
   from app.qualifier_ligne((select fournisseur_id from public.commande where id = 'CMD-2026-001'),
     '[SC/I] Solero Cream - new description text', null) q),
  'avec historique sans nom (CMD-2026-001) : même code [SC/I], nom pris sur le site, dernier batch 144');
select pg_temp.verifier((select q.nouveau = 'oui' and q.trouve is null
   from app.qualifier_ligne((select fournisseur_id from public.commande where id = 'CMD-2026-001'),
     '[TK/I] Teriyaki Sauce - Dried biomass from registered genetic Carmagnola - Dutch Punch', 'CMD-2026-001') q),
  'Teriyaki (absent du stock et du site) : nouveau produit');
select pg_temp.verifier((select q.trouve ->> 'ref_cbdoo' = 'AK 47' and q.trouve ->> 'source' = 'stock'
   from app.qualifier_ligne(null, 'AK 47 indoor premium 1kg', null) q),
  'une variété en stock garde son nom du CRM (AK 47)');
select pg_temp.verifier(pg_temp.comme('Lukasz', $$(select count(*) from public.noms_varietes())::text$$)::int > 200, 'noms proposés à Lukasz : stock + site');
select pg_temp.verifier(pg_temp.comme('Lukasz', $$(select string_agg(source, ',') from public.noms_varietes() where lower(nom) = 'big buddha cheese')$$) = 'stock', 'un nom en stock et sur le site : une seule entrée, celle du stock');
select pg_temp.verifier(pg_temp.comme('Gauthier', $$(select count(*) from public.catalogue_site)::text$$)::int > 400, 'le catalogue se lit avec n''importe quel compte');

/* batches */
select pg_temp.verifier((select valeur from public._compteur where cle = 'batch') = 4999, 'prochain batch : 5000');

/* a throwaway order paid as Lukasz: the names chosen on the order survive payment */
insert into public.commande (id, date_creation, statut, fournisseur_id, mode, version)
values ('CMD-TEST-0749', app.aujourd_hui(), 'Vérifié', (select fournisseur_id from public.commande where id = 'CMD-2026-001'), 'Devis', 0);
insert into public.ligne (cmd_id, ref_fournisseur, nouveau, ref_cbdoo, trouve, version) values
  ('CMD-TEST-0749', 'A tapé non', 'non', 'Mon Nom Choisi', null, 0),
  ('CMD-TEST-0749', 'B reconnu site', 'non', null, '{"ref_cbdoo": "Solero Cream", "source": "site"}', 0),
  ('CMD-TEST-0749', 'C nouveau nommé', 'oui', 'Teriyaki Sauce', null, 0),
  ('CMD-TEST-0749', 'D nouveau sans nom', 'oui', null, null, 0);
select pg_temp.verifier(pg_temp.comme('Lukasz', $$public.c_payer('CMD-TEST-0749', app.aujourd_hui(), 'preuve.pdf')$$) = 'ok', 'paiement de la commande test');
select pg_temp.verifier((select ref_cbdoo = 'Mon Nom Choisi' from public.ligne where cmd_id = 'CMD-TEST-0749' and ref_fournisseur like 'A%'), 'non + nom tapé : gardé au paiement');
select pg_temp.verifier((select ref_cbdoo = 'Solero Cream' from public.ligne where cmd_id = 'CMD-TEST-0749' and ref_fournisseur like 'B%'), 'non + reconnu : nom du site au paiement');
select pg_temp.verifier((select ref_cbdoo = 'Teriyaki Sauce' from public.ligne where cmd_id = 'CMD-TEST-0749' and ref_fournisseur like 'C%'), 'nouveau produit nommé : gardé au paiement');
select pg_temp.verifier((select ref_cbdoo is null from public.ligne where cmd_id = 'CMD-TEST-0749' and ref_fournisseur like 'D%'), 'nouveau produit sans nom : à proposer, comme avant');
select pg_temp.verifier((select min(batch::int) >= 5000 from public.ligne where cmd_id = 'CMD-TEST-0749'), 'batches de la commande test : ' || (select string_agg(batch, ',' order by batch) from public.ligne where cmd_id = 'CMD-TEST-0749'));

/* Gauthier validates the name Lukasz gave: accepted, his spelling kept */
insert into public.fiche_produit (ligne_id, statut, statut_depuis, version)
select id, 'Caractéristiques remplies', app.aujourd_hui(), 0 from public.ligne where cmd_id = 'CMD-TEST-0749' and ref_fournisseur like 'C%';
insert into public.sachet (id, ligne_id, poids_g, ref_cbdoo, lieu)
select 'S-TEST-0749', id, 250, 'Teriyaki Sauce', 'Au box' from public.ligne where cmd_id = 'CMD-TEST-0749' and ref_fournisseur like 'C%';
select pg_temp.verifier(pg_temp.comme('Gauthier', format($$public.k_nom_valide(%L, 'teriyaki sauce')$$,
  (select id from public.ligne where cmd_id = 'CMD-TEST-0749' and ref_fournisseur like 'C%'))) = 'ok',
  'Gauthier valide le nom déjà donné (ses propres sachets ne bloquent pas)');
select pg_temp.verifier((select ref_cbdoo = 'Teriyaki Sauce' from public.ligne where cmd_id = 'CMD-TEST-0749' and ref_fournisseur like 'C%'), 'l''orthographe de Lukasz est gardée');

/* today's order: naming a printed Solero line arms the reprint */
select pg_temp.verifier(pg_temp.comme('Lukasz', $$public.c_ligne_corriger('a18ef578-432d-454e-9bf0-671fc76b27e7', 'ref_cbdoo', 'Small bud Solero Cream')$$) = 'ok', 'Solero Small nommé en réception');
select pg_temp.verifier((select etiquettes_sans_ref from public.ligne where id = 'a18ef578-432d-454e-9bf0-671fc76b27e7'), 'étiquettes imprimées sans nom : réimpression armée');
select pg_temp.verifier(pg_temp.comme('LUMECAV', $$public.j_reimprimer(null, 'a18ef578-432d-454e-9bf0-671fc76b27e7')$$) = 'ok', 'LUMECAV réimprime avec le nom');
select pg_temp.verifier(not exists (select 1 from public.sachet where ligne_id = 'a18ef578-432d-454e-9bf0-671fc76b27e7' and ref_cbdoo is distinct from 'Small bud Solero Cream'), 'les sachets portent le nom');
select pg_temp.verifier(exists (select 1 from public.tache where ligne_id = 'a18ef578-432d-454e-9bf0-671fc76b27e7' and type = 'recoller' and ouverte), 'tâche Recoller pour LUMECAV');

select 'Répétition 0749 : toutes les vérifications OK, ROLLBACK' as resultat;
rollback;
