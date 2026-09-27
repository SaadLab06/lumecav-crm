-- supabase/tests/05_catalogue_test.sql
-- Catalog guards for H-1 (0712), M-2 (0714), L-1 (0716), L-7 (0718), plus the linter
-- checks the audit reproduced by hand.

begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select no_plan();

-- H-1: authenticated holds no write privilege on a business or audit table, except the
-- ligne draft (column INSERT and UPDATE, DELETE), and no TRUNCATE anywhere in public.
select is(
         has_table_privilege('authenticated', format('public.%I', t), 'INSERT')
      or has_table_privilege('authenticated', format('public.%I', t), 'UPDATE')
      or has_table_privilege('authenticated', format('public.%I', t), 'DELETE'),
         false, format('authenticated n écrit pas dans %s', t))
  from unnest(array['acces', 'avoir', 'box_composition', 'box_produit', 'commande', 'echantillon',
                    'fiche_produit', 'fin_de_sachet', 'fournisseur', 'mouvement', 'nom_propose',
                    'plan_box', 'reception', 'reference', 'sachet', 'tache', 'journal',
                    'action_log', 'notification', 'profil', 'mouvement_v58', 'vente_v58',
                    'vente_exportee', 'instruction_expedition', 'retour_attendu', 'retour_client',
                    'v_stock', 'v_reachat']) t;

select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'v', 'p')
      and has_table_privilege('authenticated', c.oid, 'TRUNCATE')),
  0, 'authenticated n a TRUNCATE sur aucune table de public');

select is(
  (select array_agg(column_name::text order by column_name) from information_schema.column_privileges
    where table_schema = 'public' and table_name = 'ligne' and grantee = 'authenticated' and privilege_type = 'UPDATE'),
  array['categorie', 'nouveau', 'prix_achat_g', 'quantite_kg', 'ref_fournisseur', 'type_produit'],
  'ligne : UPDATE limité aux colonnes du brouillon B3');
select is(
  (select array_agg(column_name::text order by column_name) from information_schema.column_privileges
    where table_schema = 'public' and table_name = 'ligne' and grantee = 'authenticated' and privilege_type = 'INSERT'),
  array['categorie', 'cmd_id', 'nouveau', 'ref_fournisseur', 'type_produit'],
  'ligne : INSERT limité aux colonnes du brouillon B3');

-- The only write policies left in public are the three ligne draft ones.
select is(
  (select array_agg(tablename || '.' || policyname order by tablename, policyname) from pg_policies
    where schemaname = 'public' and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')),
  array['ligne.ligne_brouillon_delete', 'ligne.ligne_brouillon_insert', 'ligne.ligne_brouillon_update'],
  'seules les politiques du brouillon ligne autorisent une écriture');

-- M-2: the bucket.
select is((select public from storage.buckets where id = 'fichiers'), false, 'bucket fichiers privé');
select is((select file_size_limit from storage.buckets where id = 'fichiers'), 52428800::bigint,
  'bucket fichiers limité à 50 MiB');
select ok((select allowed_mime_types @> array['application/pdf', 'image/jpeg', 'video/mp4', 'video/quicktime']
             from storage.buckets where id = 'fichiers'),
  'bucket fichiers accepte PDF, photos et vidéos');
select ok((select not (allowed_mime_types && array['text/html', 'text/plain', 'application/octet-stream',
                                                  'image/svg+xml', 'application/x-msdownload'])
             from storage.buckets where id = 'fichiers'),
  'bucket fichiers refuse HTML, texte, SVG et exécutables');
select is((select count(*)::int from pg_policies where schemaname = 'storage' and tablename = 'objects'
             and policyname like 'fichiers_%' and coalesce(qual, with_check) like '%fichier_lisible%'),
  4, 'les 4 politiques de chemin de 0710 sont en place');

-- L-1: authenticated executes exactly the app functions called outside a definer RPC.
select is(
  (select array_agg(p.proname::text order by p.proname) from pg_proc p
    where p.pronamespace = 'app'::regnamespace and has_function_privilege('authenticated', p.oid, 'execute')),
  array['aujourd_hui', 'categorie_ref', 'fichier_lisible', 'niveau', 'peut_modifier', 'peut_voir', 'role', 'sans_qui_quand', 'transit_ref'],
  'authenticated n exécute que les fonctions app appelées par les politiques et les vues');
select is(
  (select count(*)::int from (
     select distinct m[1] as f from pg_policies,
       regexp_matches(coalesce(qual, '') || ' ' || coalesce(with_check, ''), 'app\.([a-z_]+)\(', 'g') m) x
    where not has_function_privilege('authenticated', ('app.' || x.f)::regproc, 'execute')),
  0, 'toute fonction app citée par une politique reste exécutable par authenticated');

-- Linter: function_search_path_mutable.
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app')
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')),
  0, 'aucune fonction de public ou app sans search_path fixé');

-- L-7: the seven foreign keys are indexed (leading column).
select ok(
         exists (select 1 from pg_index i
                  where i.indrelid = format('public.%I', t)::regclass
                    and i.indkey[0] = (select attnum from pg_attribute
                                        where attrelid = format('public.%I', t)::regclass and attname = c)),
         format('index sur %s.%s', t, c))
  from (values ('commande', 'fournisseur_id'), ('reception', 'fournisseur_id'),
               ('ligne', 'nom_propose_id'), ('ligne', 'pesee_rec_id'),
               ('vente_exportee', 'box_produit_id'), ('box_composition', 'box_produit_id'),
               ('mouvement', 'sachet_id'), ('mouvement', 'ligne_id'),
               ('action_log', 'annule_par')) v(t, c);

select ok((select qual like '%( SELECT auth.uid()%' from pg_policies
            where schemaname = 'public' and tablename = 'action_log' and policyname = 'action_log_select'),
  'action_log_select évalue auth.uid() une fois par requête');

-- Journal stays append-only for every client role.
select is(has_table_privilege(r, format('public.%I', t), p), false, format('%s : pas de %s sur %s', r, p, t))
  from unnest(array['authenticated', 'anon']) r,
       unnest(array['journal', 'action_log']) t,
       unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p;

-- L-1 / L-2 for the future: a function created later (by postgres, as migrations are) is
-- not executable by anon, in public or in app, nor by authenticated in app. (authenticated
-- keeps Supabase's default EXECUTE on new public functions; out of scope here.)
create function public.zz_sonde_defaut() returns int language sql as 'select 1';
create function app.zz_sonde_defaut() returns int language sql as 'select 1';
create table public.zz_sonde_defaut(x int);
select is(has_function_privilege(r, f, 'execute'), false, format('%s n exécute pas une nouvelle fonction %s', r, f))
  from (values ('anon', 'public.zz_sonde_defaut()'), ('anon', 'app.zz_sonde_defaut()'),
               ('authenticated', 'app.zz_sonde_defaut()')) v(r, f);
select is(has_table_privilege('anon', 'public.zz_sonde_defaut', p), false, format('anon n a pas %s sur une nouvelle table', p))
  from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p;

-- Review F9: nor may authenticated write or truncate a table created later.
select is(has_table_privilege('authenticated', 'public.zz_sonde_defaut', p), false,
          format('authenticated n a pas %s sur une nouvelle table', p))
  from unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p;
select is(has_table_privilege('authenticated', 'public.zz_sonde_defaut', 'SELECT'), true,
          'authenticated garde SELECT sur une nouvelle table (RLS décide)');

select * from finish();
rollback;
