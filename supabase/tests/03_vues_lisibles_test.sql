-- supabase/tests/03_vues_lisibles_test.sql
-- M-1 (migration 0713): the *_lisible views withhold who / when / files from a role that
-- does not own the step, keep them for the role that does, and keep every row.
-- 0742 (wave 14) added the label dates, livraison_attendue and the three created_at, and
-- the guard below that every date or time column of the three views is in the masque list.

begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

create function pg_temp.valeur(p_role text, p_sql text, p_aal text default 'aal1')
returns text language plpgsql as $$
declare v_id uuid; v_res text;
begin
  select id into v_id from public.profil where role::text = p_role;
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_id, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute p_sql into v_res;
  exception when others then
    v_res := 'ERR:' || sqlstate || ':' || sqlerrm;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return v_res;
end $$;

select no_plan();

-- Give CMD-2026-013's line and CMD-2026-009 every value the views may mask, so a null
-- below can only come from the mask.
update public.ligne
   set analyse_fichier = 'ligne/a7/analyse_fichier/analyse.pdf',
       photo_produit = 'ligne/a7/photo_produit/photo.jpg',
       controle_le = date '2026-09-12', litige_tranche_le = date '2026-09-13',
       nom_propose_date = date '2026-09-14', date_creation_ligne = date '2026-09-08',
       etiquettes_imprimees = date '2026-09-16', sachets_etiquetes = date '2026-09-17',
       etiquettes_recollees = date '2026-09-18'
 where id = 'a0000000-0000-4000-8000-000000000007';
update public.commande set tracking_capture = 'commande/CMD-2026-013/tracking/capture.png'
 where id = 'CMD-2026-013';
insert into public.avoir (id, cmd_id, fichier, montant, motif, date, ajoute_par)
values ('e0000000-0000-4000-8000-000000000742', 'CMD-2026-013', 'commande/CMD-2026-013/avoir/avoir.pdf',
        10, 'autre', date '2026-09-15', 'Karol');

create temp table masque(vue text, cle text, col text, voient text[]);
insert into masque values
  -- commande_lisible, on CMD-2026-013 (Expédié) and CMD-2026-009 (Clôturée)
  ('commande_lisible', 'CMD-2026-013', 'cree_par',         '{Lukasz,Karol,Admin}'),
  ('commande_lisible', 'CMD-2026-013', 'date_creation',    '{Lukasz,Karol,Admin}'),
  ('commande_lisible', 'CMD-2026-013', 'montant',          '{Lukasz,Karol,Admin}'),
  ('commande_lisible', 'CMD-2026-013', 'devis_fichier',    '{Lukasz,Karol,Admin}'),
  ('commande_lisible', 'CMD-2026-013', 'verifie_le',       '{Lukasz,Karol,Admin}'),
  ('commande_lisible', 'CMD-2026-013', 'verifie_par',      '{Lukasz,Karol,Admin}'),
  ('commande_lisible', 'CMD-2026-013', 'date_paiement',    '{Lukasz,Karol,Admin}'),
  ('commande_lisible', 'CMD-2026-013', 'paye_par',         '{Lukasz,Karol,Admin}'),
  ('commande_lisible', 'CMD-2026-013', 'expedie_le',       '{Lukasz,Karol,Admin}'),
  ('commande_lisible', 'CMD-2026-013', 'expedie_par',      '{Lukasz,Karol,Admin}'),
  ('commande_lisible', 'CMD-2026-013', 'tracking',         '{Lukasz,Karol,Admin,LUMECAV}'),
  ('commande_lisible', 'CMD-2026-013', 'tracking_capture', '{Lukasz,Karol,Admin,LUMECAV}'),
  ('commande_lisible', 'CMD-2026-013', 'livraison_attendue', '{Lukasz,Karol,Admin,LUMECAV}'),
  ('commande_lisible', 'CMD-2026-013', 'created_at',       '{Lukasz,Karol,Admin}'),
  ('commande_lisible', 'CMD-2026-009', 'date_reception',   '{Lukasz,Karol,Admin,LUMECAV}'),
  ('commande_lisible', 'CMD-2026-009', 'date_facture',     '{Lukasz,Karol,Admin}'),
  ('commande_lisible', 'CMD-2026-009', 'facture_fichier',  '{Lukasz,Karol,Admin}'),
  ('commande_lisible', 'CMD-2026-009', 'date_cloture',     '{Lukasz,Karol,Admin}'),
  ('commande_lisible', 'CMD-2026-010', 'annulee_le',       '{Lukasz,Karol,Admin}'),
  -- ligne_lisible, on CMD-2026-013's line
  ('ligne_lisible', 'a0000000-0000-4000-8000-000000000007', 'prix_achat_g',        '{Lukasz,Karol,Admin}'),
  ('ligne_lisible', 'a0000000-0000-4000-8000-000000000007', 'analyse_fichier',     '{Lukasz,Karol,Admin,LUMECAV}'),
  ('ligne_lisible', 'a0000000-0000-4000-8000-000000000007', 'photo_produit',       '{Lukasz,Karol,Admin,LUMECAV,Gauthier}'),
  ('ligne_lisible', 'a0000000-0000-4000-8000-000000000007', 'controle_le',         '{Lukasz,Karol,Admin,LUMECAV}'),
  ('ligne_lisible', 'a0000000-0000-4000-8000-000000000007', 'nom_propose_date',    '{Lukasz,Karol,Admin,LUMECAV,Gauthier}'),
  ('ligne_lisible', 'a0000000-0000-4000-8000-000000000007', 'date_creation_ligne', '{Lukasz,Karol,Admin,LUMECAV}'),
  ('ligne_lisible', 'a0000000-0000-4000-8000-000000000007', 'litige_tranche_le',   '{Lukasz,Karol,Admin}'),
  ('ligne_lisible', 'a0000000-0000-4000-8000-000000000007', 'etiquettes_imprimees', '{Lukasz,Karol,Admin,LUMECAV}'),
  ('ligne_lisible', 'a0000000-0000-4000-8000-000000000007', 'sachets_etiquetes',   '{Lukasz,Karol,Admin,LUMECAV}'),
  ('ligne_lisible', 'a0000000-0000-4000-8000-000000000007', 'etiquettes_recollees', '{Lukasz,Karol,Admin,LUMECAV}'),
  ('ligne_lisible', 'a0000000-0000-4000-8000-000000000007', 'created_at',          '{Lukasz,Karol,Admin,LUMECAV}'),
  -- avoir_lisible, on the avoir inserted above
  ('avoir_lisible', 'e0000000-0000-4000-8000-000000000742', 'date',       '{Lukasz,Karol,Admin}'),
  ('avoir_lisible', 'e0000000-0000-4000-8000-000000000742', 'created_at', '{Lukasz,Karol,Admin}');

-- Every masked value exists in the base row (as postgres), else the test proves nothing.
select isnt(
         case m.vue
           when 'commande_lisible' then (select to_jsonb(c) ->> m.col from public.commande c where c.id = m.cle)
           when 'ligne_lisible'    then (select to_jsonb(l) ->> m.col from public.ligne l where l.id::text = m.cle)
           when 'avoir_lisible'    then (select to_jsonb(a) ->> m.col from public.avoir a where a.id::text = m.cle)
         end,
         null, format('%s.%s est renseigné en base pour %s', m.vue, m.col, m.cle))
  from masque m;

-- Every date or time column of the three views is classified in masque, so a column added
-- later (by any migration) cannot reach Gauthier or Jay raw without a decision and a test.
select is(
         (select string_agg(format('%s.%s', c.table_name, c.column_name), ', '
                            order by c.table_name, c.column_name)
            from information_schema.columns c
           where c.table_schema = 'public'
             and c.table_name in ('commande_lisible', 'ligne_lisible', 'avoir_lisible')
             and (c.data_type = 'date' or c.data_type like 'timestamp%')
             and not exists (select 1 from masque m where m.vue = c.table_name and m.col = c.column_name)),
         null, 'toute colonne date / heure des vues lisibles est dans masque');

-- The mask, role by role.
select is(
         pg_temp.valeur(r.role, format('select %I::text from public.%I where id::text = %L', m.col, m.vue, m.cle)) is not null,
         r.role = any (m.voient),
         format('%s %s %s.%s', r.role, case when r.role = any (m.voient) then 'voit' else 'ne voit pas' end, m.vue, m.col))
  from (values ('Lukasz'), ('Karol'), ('LUMECAV'), ('Gauthier'), ('Jay'), ('Admin')) r(role)
  cross join masque m;

-- avoir_lisible: file, date and author are the order desk's.
select is(pg_temp.valeur(r.role,
         $$select concat_ws('|', fichier, date::text, ajoute_par::text, montant::text) from public.avoir_lisible where cmd_id = 'CMD-2026-013'$$),
       '', format('%s ne voit ni fichier, ni date, ni auteur, ni montant d avoir', r.role))
  from (values ('LUMECAV'), ('Gauthier'), ('Jay')) r(role);
select is(pg_temp.valeur('Karol',
         $$select concat_ws('|', fichier, date::text, ajoute_par::text, (montant = 10)::text) from public.avoir_lisible where cmd_id = 'CMD-2026-013'$$),
       'commande/CMD-2026-013/avoir/avoir.pdf|2026-09-15|Karol|true', 'Karol voit l avoir entier');
select is(pg_temp.valeur('LUMECAV',
         $$select motif from public.avoir_lisible where cmd_id = 'CMD-2026-013'$$),
       'autre', 'LUMECAV voit toujours la ligne d avoir (écran C en lecture)');

-- Rows are kept, and so is what Mon poste prints on a task card.
select is(pg_temp.valeur(r.role,
         $$select count(*)::text from public.commande_lisible where id in ('CMD-2026-009','CMD-2026-010','CMD-2026-011','CMD-2026-012','CMD-2026-013')$$),
       '5', format('%s voit toujours les 5 commandes', r.role))
  from (values ('Lukasz'), ('Karol'), ('LUMECAV'), ('Gauthier'), ('Jay'), ('Admin')) r(role);
select is(pg_temp.valeur(r.role,
         $$select concat_ws('|', id, statut::text, fournisseur_id) from public.commande_lisible where id = 'CMD-2026-013'$$),
       (select concat_ws('|', id, statut::text, fournisseur_id) from public.commande where id = 'CMD-2026-013'),
       format('%s voit id, statut et fournisseur_id', r.role))
  from (values ('LUMECAV'), ('Gauthier'), ('Jay')) r(role);
select is(pg_temp.valeur(r.role,
         $$select count(*)::text from public.ligne_lisible where cmd_id in ('CMD-2026-009','CMD-2026-010','CMD-2026-011','CMD-2026-012','CMD-2026-013')$$),
       '7', format('%s voit toujours les 7 lignes', r.role))
  from (values ('LUMECAV'), ('Gauthier'), ('Jay')) r(role);

-- LUMECAV keeps what screen H itself produces and reads.
select is(pg_temp.valeur('LUMECAV',
         $$select concat_ws('|', "analyse", analyse_fichier, photo_produit, pret_a_produire, presence)
             from public.ligne_lisible where id = 'a0000000-0000-4000-8000-000000000007'$$),
       (select concat_ws('|', "analyse", analyse_fichier, photo_produit, pret_a_produire, presence)
          from public.ligne where id = 'a0000000-0000-4000-8000-000000000007'),
       'LUMECAV lit les colonnes de contrôle qualité de H');

-- ---------------------------------------------------------------------------
-- Review F1: who / when also lived inside jsonb columns. The RPCs write
--   commande.cases        {<case>: {coche, qui, quand}}                  (c_cocher)
--   commande.probleme     {enCours, caseEnCause, commentaire, date, par, resolu, corrige}
--   commande.comparaisons {prix: [{ligne_id, ref, prix, res}], fournisseur, iban}
--   ligne.repartition     {local, box, par, quand}                       (l_repartition, j_imprimer)
-- A role must not find a qui / par / quand key anywhere in a row of either view, except in
-- the jsonb columns of a screen it owns (LUMECAV: checklist H, caracteristiques H,
-- repartition L/M; Gauthier: caracteristiques K).
-- ---------------------------------------------------------------------------

update public.commande
   set probleme = jsonb_build_object('enCours', false, 'caseEnCause', 'tva', 'commentaire', 'test',
                    'date', '2026-09-09', 'par', 'Karol', 'resolu', '2026-09-10', 'corrige', 'oui'),
       comparaisons = jsonb_build_object(
                    'prix', jsonb_build_array(jsonb_build_object('ligne_id', 'a0000000-0000-4000-8000-000000000007',
                              'ref', 'Tarmac', 'prix', 0.42, 'res', 'OK')),
                    'fournisseur', jsonb_build_object('lu', 'x', 'fiche', 'x', 'res', 'OK'),
                    'iban', jsonb_build_object('lu', 'FR76', 'ref', 'FR76', 'res', 'OK'))
 where id = 'CMD-2026-013';
update public.ligne
   set checklist = jsonb_build_object('odeur', 'OK'),
       caracteristiques = jsonb_build_object('gout', 'fruité')
 where id = 'a0000000-0000-4000-8000-000000000007';

create function pg_temp.fuite(j jsonb) returns boolean language sql immutable as $f$
  select jsonb_path_exists(j, 'lax $.**.qui') or jsonb_path_exists(j, 'lax $.**.par')
      or jsonb_path_exists(j, 'lax $.**.quand')
$f$;
grant execute on function pg_temp.fuite(jsonb) to authenticated;

-- Preconditions: the base tables do carry such keys, so a 0 below means masked.
select ok((select count(*) from public.commande c where pg_temp.fuite(c.cases)) > 0,
  'cases porte qui / quand en base');
select ok((select count(*) from public.commande c where pg_temp.fuite(c.probleme)) > 0,
  'probleme porte par en base');
select ok((select count(*) from public.ligne l where pg_temp.fuite(l.repartition)) > 0,
  'repartition porte par / quand en base');

select is(pg_temp.valeur(v.role, format(
         'select count(*)::text from public.%I x where pg_temp.fuite(to_jsonb(x) - %L::text[])',
         v.vue, v.permis)),
       '0', format('%s : aucune clé qui / par / quand dans %s (hors %s)', v.role, v.vue, v.permis))
  from (values
    ('LUMECAV',  'commande_lisible', '{}'),
    ('Gauthier', 'commande_lisible', '{}'),
    ('Jay',      'commande_lisible', '{}'),
    ('LUMECAV',  'ligne_lisible',    '{checklist,caracteristiques,repartition}'),
    ('Gauthier', 'ligne_lisible',    '{caracteristiques}'),
    ('Jay',      'ligne_lisible',    '{}')
  ) v(role, vue, permis);

-- What the screens need survives the mask.
select is(pg_temp.valeur('LUMECAV',
         $$select (cases -> 'tva' ->> 'coche') from public.commande_lisible where id = 'CMD-2026-011'$$),
       (select cases -> 'tva' ->> 'coche' from public.commande where id = 'CMD-2026-011'),
       'LUMECAV garde coche dans cases (écran C en lecture)');
select is(pg_temp.valeur('Gauthier',
         $$select concat_ws('|', probleme ->> 'enCours', probleme ->> 'commentaire') from public.commande_lisible where id = 'CMD-2026-013'$$),
       'false|test', 'Gauthier garde enCours et commentaire de probleme');
select is(pg_temp.valeur('Jay',
         $$select comparaisons::text from public.commande_lisible where id = 'CMD-2026-013'$$),
       null, 'Jay ne voit pas comparaisons (prix d achat et IBAN)');
select is(pg_temp.valeur('LUMECAV',
         $$select comparaisons::text from public.commande_lisible where id = 'CMD-2026-013'$$),
       null, 'LUMECAV ne voit pas comparaisons (prix d achat et IBAN)');
select isnt(pg_temp.valeur('Karol',
         $$select comparaisons::text from public.commande_lisible where id = 'CMD-2026-013'$$),
       null, 'Karol voit comparaisons');
select is(pg_temp.valeur('Gauthier',
         $$select concat_ws('|', repartition ->> 'local', repartition ->> 'box') from public.ligne_lisible l
            where repartition is not null order by id limit 1$$),
       (select concat_ws('|', repartition ->> 'local', repartition ->> 'box') from public.ligne
         where repartition is not null order by id limit 1),
       'Gauthier garde local / box de repartition, sans par ni quand');
select is(pg_temp.valeur('LUMECAV',
         $$select repartition::text from public.ligne_lisible where repartition is not null order by id limit 1$$),
       (select repartition::text from public.ligne where repartition is not null order by id limit 1),
       'LUMECAV voit repartition entière (écran L)');
select is(pg_temp.valeur('Karol',
         $$select cases::text from public.commande_lisible where id = 'CMD-2026-011'$$),
       (select cases::text from public.commande where id = 'CMD-2026-011'),
       'Karol voit cases entier');

select * from finish();
rollback;
