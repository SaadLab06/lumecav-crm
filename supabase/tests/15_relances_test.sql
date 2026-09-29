-- supabase/tests/15_relances_test.sql
-- Wave 14, migrations 0732 (the reminders of steps 24, 25, 93 and the carriers of step 29)
-- and 0733 (an order waiting on a returned new product's name, and that name kept once the
-- order closed on it). tests/relances.test.ts and tests/cloture-retour.test.ts walk the
-- cadence day by day and the lock race; this file pins the shape and one pass of each rule
-- inside the suite's own rolled-back transaction.

begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

create function pg_temp.essai(p_role text, p_sql text)
returns text language plpgsql as $$
declare v_id uuid; v_res text; v_etat text; v_msg text;
begin
  select id into v_id from public.profil where role::text = p_role;
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_id, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute p_sql into v_res;
    v_res := coalesce(nullif(v_res, ''), 'ok');
  exception when others then
    get stacked diagnostics v_etat = returned_sqlstate, v_msg = message_text;
    v_res := v_etat || ':' || v_msg;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return v_res;
end $$;

select no_plan();

/* ---------- shape ---------- */

select ok((select prosecdef from pg_proc where oid = f::regprocedure), format('%s est security definer', f))
  from unnest(array['app.job_relances()', 'app.commande_relances_fin()', 'app.fiche_relance_fin()',
                    'app.fiche_cloture()']) f;
select is(has_function_privilege(r, f, 'execute'), false, format('%s n exécute pas %s', r, f))
  from unnest(array['anon', 'authenticated']) r,
       unnest(array['app.job_relances()', 'app.relance_due(date,date)', 'app.commande_relances_fin()',
                    'app.fiche_relance_fin()', 'app.fiche_cloture()', 'app.jobs_quotidiens()']) f;
select ok(position('perform app.job_relances();' in prosrc) > 0, format('%s lance les relances', proname))
  from pg_proc where oid in ('app.jobs_quotidiens()'::regprocedure, 'public.jour_suivant_impl()'::regprocedure);
select is((select (length(prosrc) - length(replace(prosrc, 'skip locked', ''))) / length('skip locked')
            from pg_proc where oid = 'app.job_relances()'::regprocedure), 3,
  'les trois relances verrouillent la ligne qu elles relancent, sans attendre (skip locked)');
select ok((select position('exception when others' in prosrc) > 0 from pg_proc where oid = 'app.jobs_quotidiens()'::regprocedure),
  'jobs_quotidiens isole les relances des alertes stock');
select is((select string_agg(tgname || ':' || tgdeferrable || tginitdeferred, ',' order by tgname) from pg_trigger
            where tgname in ('commande_relances_fin', 'fiche_relance_fin', 'fiche_cloture') and not tgisinternal),
  'commande_relances_fin:falsefalse,fiche_cloture:truetrue,fiche_relance_fin:falsefalse',
  'les trois déclencheurs, la clôture différée en fin de transaction');
select is(app.relance_due(d0, d1), attendu, format('relance %s -> %s : %s', d0, d1, attendu))
  from (values ('2026-09-10'::date, '2026-09-10'::date, false), ('2026-09-10', '2026-09-11', true),
               ('2026-09-10', '2026-09-12', false), ('2026-09-10', '2026-09-13', true),
               (null, '2026-09-13', false)) v(d0, d1, attendu);

/* ---------- step 24 ---------- */

update app.horloge set aujourd_hui = '2026-09-13', reel = false;
insert into public.commande (id, date_creation, statut, fournisseur_id, mode, date_paiement, livraison_attendue)
values ('CMD-ZZ-15-24', '2026-09-01', 'Payé', 'f1', 'Devis', '2026-09-05', '2026-09-12');
select app.job_relances();
select app.job_relances();
select is((select string_agg(pour::text, ',' order by pour::text) from public.tache
            where cmd_id = 'CMD-ZZ-15-24' and type = 'retard' and ouverte), 'Karol,Lukasz',
  'étape 24 : une tâche Livraison en retard chez Karol et chez Lukasz, même rejoué');
select is((select count(*)::int from public.notification where cmd_id = 'CMD-ZZ-15-24' and col = '24'), 1,
  'étape 24 : un seul message le même jour');
update public.commande set statut = 'Réception en cours' where id = 'CMD-ZZ-15-24';
select is((select string_agg(distinct raison, ',') from public.tache where cmd_id = 'CMD-ZZ-15-24' and type = 'retard'),
  'Colis reçu', 'étape 24 : Réception en cours retire les tâches (relances stoppées)');

/* ---------- step 25 ---------- */

insert into public.commande (id, date_creation, statut, fournisseur_id, mode, date_reception)
values ('CMD-ZZ-15-25', '2026-09-01', 'Réception en cours', 'f1', 'Devis', '2026-09-12');
insert into public.ligne (cmd_id, ref_fournisseur, facture_presente) values ('CMD-ZZ-15-25', 'ZZ 25', 'Non');
select app.job_relances();
select is((select string_agg(pour::text, ',' order by pour::text) from public.tache
            where cmd_id = 'CMD-ZZ-15-25' and type = 'facture_manquante' and ouverte), 'Karol,Lukasz',
  'étape 25 : facture manquante à J+1 chez Karol et Lukasz');

/* ---------- step 93 and 0733 ---------- */

insert into public.commande (id, date_creation, statut, fournisseur_id, mode)
values ('CMD-ZZ-15-93', '2026-09-01', 'Réception en cours', 'f1', 'Devis');
insert into public.ligne (id, cmd_id, ref_fournisseur, quantite_kg, nouveau, presence, pret_a_produire, batch, categorie) values
  ('07320015-0000-4000-8000-000000000001', 'CMD-ZZ-15-93', 'ZZ RETOUR', 1, 'oui', 'présent', 'Litige', 'B-ZZ-15', 'Cher');
insert into public.fiche_produit (ligne_id, statut, statut_depuis)
values ('07320015-0000-4000-8000-000000000001', 'Caractéristiques remplies', '2026-09-12');

select is(pg_temp.essai('Lukasz', $$select public.i_trancher('07320015-0000-4000-8000-000000000001', 'Retour fournisseur', 'moisi')::text$$),
  'ok', 'Lukasz renvoie le nouveau produit');
select app.job_relances();
select is((select pour::text from public.tache where ligne_id = '07320015-0000-4000-8000-000000000001'
            and type = 'relance_fiche' and ouverte), 'Gauthier',
  'étape 93 : un retour sans nom relance Gauthier (la clôture l attend)');
set constraints all immediate;
select is((select statut::text from public.commande where id = 'CMD-ZZ-15-93'), 'Réception en cours',
  'étape 80 : la commande attend le nom du produit renvoyé');

select is(pg_temp.essai('Gauthier', $$select public.k_nom_valide('07320015-0000-4000-8000-000000000001', 'ZZ-RETOUR-15')::text$$),
  'ok', 'Gauthier valide le nom');
set constraints all immediate;
select is((select statut::text from public.commande where id = 'CMD-ZZ-15-93'), 'Clôturée',
  'étape 80 : Nom validé clôture la commande');
select is((select string_agg(type || ':' || pour, ',' order by type) from public.tache
            where ligne_id = '07320015-0000-4000-8000-000000000001' and ouverte and pour = 'Gauthier'), 'fiche:Gauthier',
  'carte 74 : Fiche à rédiger chez Gauthier, produit renvoyé compris ; la relance du nom est retirée');
select is((select pour::text from public.notification
            where ligne_id = '07320015-0000-4000-8000-000000000001' and col = '74'), 'Gauthier',
  'le message de l étape 74 est celui de toute ligne');

select is(pg_temp.essai('Gauthier', $$select public.k_corriger_fiche('07320015-0000-4000-8000-000000000001', 'Caractéristiques remplies')::text$$),
  'P0001:Commande clôturée : correction impossible', 'Corriger le nom est refusé sur la commande que ce nom a clôturée');
select is((select ref_cbdoo from public.ligne where id = '07320015-0000-4000-8000-000000000001'), 'ZZ-RETOUR-15',
  'la Réf. CBDOO de la commande clôturée reste');

update app.horloge set aujourd_hui = '2026-09-14';
select app.job_relances();
select is((select pour::text from public.tache where ligne_id = '07320015-0000-4000-8000-000000000001'
            and type = 'relance_fiche' and ouverte), 'Gauthier', 'étape 93 : le retour nommé est relancé comme toute fiche');

/* ---------- step 29 ---------- */

select lives_ok($$insert into public.reception (id, date_reception, transporteur) values ('REC-ZZ-15', '2026-09-13', 'DPD')$$,
  'étape 29 : DPD est un transporteur reconnu');
select throws_ok($$insert into public.reception (id, date_reception, transporteur) values ('REC-ZZ-15b', '2026-09-13', 'FEDEX')$$,
  '23514', null, 'étape 29 : un transporteur hors liste est refusé');

/* ---------- jobs_quotidiens: a failing reminder does not undo the morning ---------- */

-- Last on purpose: it replaces app.job_relances for the rest of this rolled-back transaction
-- (a savepoint would also roll back pgTAP's own count of these two results).

update app.horloge set reel = true;
create or replace function app.job_relances() returns void language plpgsql as $f$
begin
  raise exception 'relance en panne';
end $f$;
select lives_ok($$select app.jobs_quotidiens()$$, 'une relance en panne ne fait pas échouer le contrôle du matin');
select is((select nouvelle from public.journal where objet = 'Contrôle quotidien' and quoi = 'Relances non faites'
            order by id desc limit 1), 'relance en panne', 'la panne est écrite au Journal');

select * from finish();
rollback;
