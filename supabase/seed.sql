-- seed.sql
-- Faithful port of seed() and seedStock() from crm-lumecav-maquette-31.html
-- (mockup lines 526 to 600), plus the six local accounts the mockup replaces with a
-- role dropdown.
--
-- DATE_DEMO is 2026-09-13. Every relative date below is computed from it exactly the
-- way the mockup computes it with addDays().
--
-- Replayed in full by `supabase db reset`, which drops and recreates the database
-- first, so plain INSERTs are correct and no ON CONFLICT noise is needed.

-- ---------------------------------------------------------------------------
-- 1. Six accounts, one per role. Password `lumecav`, local only.
--    email_confirmed_at is set so GoTrue accepts a password sign-in with no email step.
-- ---------------------------------------------------------------------------

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, last_sign_in_at,
  raw_app_meta_data, raw_user_meta_data,
  created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
)
values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-4111-8111-111111111111',
   'authenticated', 'authenticated', 'lukasz@lumecav.local',
   extensions.crypt('lumecav', extensions.gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}'::jsonb,
   '{"role":"Lukasz","nom":"Lukasz"}'::jsonb, now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '22222222-2222-4222-8222-222222222222',
   'authenticated', 'authenticated', 'karol@lumecav.local',
   extensions.crypt('lumecav', extensions.gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}'::jsonb,
   '{"role":"Karol","nom":"Karol"}'::jsonb, now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '33333333-3333-4333-8333-333333333333',
   'authenticated', 'authenticated', 'lumecav@lumecav.local',
   extensions.crypt('lumecav', extensions.gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}'::jsonb,
   '{"role":"LUMECAV","nom":"LUMECAV"}'::jsonb, now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '44444444-4444-4444-8444-444444444444',
   'authenticated', 'authenticated', 'gauthier@lumecav.local',
   extensions.crypt('lumecav', extensions.gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}'::jsonb,
   '{"role":"Gauthier","nom":"Gauthier"}'::jsonb, now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '55555555-5555-4555-8555-555555555555',
   'authenticated', 'authenticated', 'jay@lumecav.local',
   extensions.crypt('lumecav', extensions.gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}'::jsonb,
   '{"role":"Jay","nom":"Jay"}'::jsonb, now(), now(), '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '66666666-6666-4666-8666-666666666666',
   'authenticated', 'authenticated', 'admin@lumecav.local',
   extensions.crypt('lumecav', extensions.gen_salt('bf')), now(), now(),
   '{"provider":"email","providers":["email"]}'::jsonb,
   '{"role":"Admin","nom":"Admin"}'::jsonb, now(), now(), '', '', '', '');

-- The email identity row GoTrue looks up on a password sign-in. The shape of
-- auth.identities changed across GoTrue versions, so pick the one this stack has.
do $identities$
begin
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'auth' and table_name = 'identities' and column_name = 'provider_id'
  ) then
    insert into auth.identities (
      id, user_id, identity_data, provider, provider_id,
      last_sign_in_at, created_at, updated_at
    )
    select
      gen_random_uuid(), u.id,
      jsonb_build_object(
        'sub', u.id::text, 'email', u.email,
        'email_verified', true, 'phone_verified', false),
      'email', u.id::text, now(), now(), now()
    from auth.users u
    where u.email like '%@lumecav.local';
  else
    insert into auth.identities (
      id, user_id, identity_data, provider,
      last_sign_in_at, created_at, updated_at
    )
    select
      u.id::text, u.id,
      jsonb_build_object('sub', u.id::text, 'email', u.email),
      'email', now(), now(), now()
    from auth.users u
    where u.email like '%@lumecav.local';
  end if;
end
$identities$;

insert into public.profil (id, role, nom) values
  ('11111111-1111-4111-8111-111111111111', 'Lukasz',   'Lukasz'),
  ('22222222-2222-4222-8222-222222222222', 'Karol',    'Karol'),
  ('33333333-3333-4333-8333-333333333333', 'LUMECAV',  'LUMECAV'),
  ('44444444-4444-4444-8444-444444444444', 'Gauthier', 'Gauthier'),
  ('55555555-5555-4555-8555-555555555555', 'Jay',      'Jay'),
  ('66666666-6666-4666-8666-666666666666', 'Admin',    'Admin');

-- ---------------------------------------------------------------------------
-- 2. The access matrix, from accesDefaut() (mockup lines 314 to 338).
--    Every cell not named below is 'rien', which is what accesDefaut() does too.
--
--    One single change against the mockup: screen N, Jay, 'voir' becomes 'modifier'.
--    That is decision C2 of PLAN.md section 9: phase E steps 103 and 104 have Jay
--    entering samples, losses, customer returns and small bud reconditioning, and the
--    CRM SAV panel is gated on peut_modifier('N') rather than on a role name.
--    The insert writes the final value directly because the Admin rows are immutable
--    once written (trigger app.acces_admin_immuable).
-- ---------------------------------------------------------------------------

insert into public.acces (ecran, role, niveau)
select
  e.ecran,
  r.role,
  coalesce(o.niveau::public.niveau_acces, 'rien'::public.niveau_acces)
from unnest(array[
       'A','B','C','D','E','F','G','H','I','J','K',
       'L','M','N','O','P','Q','R','S','T','U'
     ]) as e(ecran)
cross join unnest(enum_range(null::public.role_app)) as r(role)
left join (values
  ('A','Lukasz','modifier'),   ('A','Karol','modifier'),   ('A','Admin','modifier'),
  ('B','Lukasz','modifier'),   ('B','Admin','modifier'),
  ('C','Lukasz','modifier'),   ('C','Karol','modifier'),   ('C','LUMECAV','voir'),
  ('C','Admin','modifier'),
  ('D','Lukasz','modifier'),   ('D','Karol','voir'),       ('D','Admin','modifier'),
  ('E','Lukasz','modifier'),   ('E','Karol','modifier'),   ('E','LUMECAV','modifier'),
  ('E','Admin','modifier'),
  ('F','Lukasz','modifier'),   ('F','Karol','modifier'),   ('F','LUMECAV','modifier'),
  ('F','Admin','modifier'),
  ('G','Lukasz','modifier'),   ('G','Karol','modifier'),   ('G','LUMECAV','modifier'),
  ('G','Admin','modifier'),
  ('H','Lukasz','modifier'),   ('H','Karol','modifier'),   ('H','LUMECAV','modifier'),
  ('H','Admin','modifier'),
  ('I','Lukasz','modifier'),   ('I','Admin','modifier'),
  ('J','Lukasz','modifier'),   ('J','Karol','modifier'),   ('J','LUMECAV','modifier'),
  ('J','Admin','modifier'),
  ('K','Lukasz','modifier'),   ('K','Karol','modifier'),   ('K','Gauthier','modifier'),
  ('K','Admin','modifier'),
  ('L','Lukasz','modifier'),   ('L','Karol','modifier'),   ('L','LUMECAV','modifier'),
  ('L','Admin','modifier'),
  ('M','LUMECAV','modifier'),  ('M','Admin','modifier'),
  ('N','Lukasz','modifier'),   ('N','Karol','modifier'),   ('N','Jay','modifier'),
  ('N','Admin','modifier'),
  ('O','Lukasz','modifier'),   ('O','Gauthier','modifier'),('O','LUMECAV','modifier'),
  ('O','Admin','modifier'),
  ('P','Lukasz','modifier'),   ('P','Karol','modifier'),   ('P','LUMECAV','voir'),
  ('P','Admin','modifier'),
  ('Q','Lukasz','modifier'),   ('Q','Karol','modifier'),   ('Q','LUMECAV','modifier'),
  ('Q','Gauthier','modifier'), ('Q','Jay','modifier'),     ('Q','Admin','modifier'),
  ('R','Lukasz','voir'),       ('R','Admin','voir'),
  ('S','Lukasz','voir'),       ('S','Admin','modifier'),
  ('T','Lukasz','voir'),       ('T','Admin','voir'),
  ('U','Lukasz','modifier'),   ('U','Karol','modifier'),   ('U','LUMECAV','modifier'),
  ('U','Gauthier','modifier'), ('U','Admin','modifier')
) as o(ecran, role, niveau)
  on o.ecran = e.ecran
 and o.role::public.role_app = r.role;

-- ---------------------------------------------------------------------------
-- 3. Suppliers.
-- ---------------------------------------------------------------------------

insert into public.fournisseur (id, nom, iban, tel, commentaire, expediteurs) values
  ('f1', 'Green Valley', 'FR76 3000 6000 0112 3456 7890 189', '+33 6 12 34 56 78',
   'Fleurs indoor, paiement avant livraison', array['GREEN VALLEY SAS']),
  ('f2', 'Alpine Hemp',  'CH93 0076 2011 6238 5295 7',        '+41 79 123 45 67',
   'Fleurs greenhouse, livraison DHL',        array['ALPINE HEMP GMBH']);

-- ---------------------------------------------------------------------------
-- 4. Proposed product names, from NOMS_DEFAUT. batch null means still free.
-- ---------------------------------------------------------------------------

insert into public.nom_propose (id, nom, origine, ajoute_par, date, batch) values
  ('n1', 'Purple Haze', 'nom recyclé d''un produit en rupture', 'Gauthier', '2026-08-20', null),
  ('n2', 'Mango Kush',  'nouveau nom',                          'Gauthier', '2026-08-20', null),
  ('n3', 'Cheese',      'nom recyclé d''un produit en rupture', 'Lukasz',   '2026-09-02', null);

-- ---------------------------------------------------------------------------
-- 5. Orders CMD-2026-009 to CMD-2026-013.
--    `cases` is the four-checkbox object the mockup builds with chk(qui, quand).
-- ---------------------------------------------------------------------------

insert into public.commande (
  id, date_creation, cree_par, mode, statut,
  fournisseur_id, fournisseur_lu, fournisseur_valide, lignes_validees, illisible,
  montant, iban_lu, devis_fichier, facture_fichier, date_facture,
  cases, verifie_le, verifie_par,
  date_paiement, paye_par, preuve_virement, livraison_attendue,
  tracking, expedie_le, expedie_par,
  date_reception, double_check, date_cloture, annulee_le
) values
  ('CMD-2026-009', '2026-07-05', 'Lukasz', 'Devis', 'Clôturée',
   'f1', 'Green Valley', true, true, false,
   6400, 'FR76 3000 6000 0112 3456 7890 189',
   'Devis_GreenValley_2026-009.pdf', 'Facture_GV_2026-071.pdf', '2026-07-09',
   '{"prix":{"coche":true,"qui":"Karol","quand":"2026-07-06"},
     "tva":{"coche":true,"qui":"Karol","quand":"2026-07-06"},
     "fournisseur":{"coche":true,"qui":"Karol","quand":"2026-07-06"},
     "iban":{"coche":true,"qui":"Karol","quand":"2026-07-06"}}'::jsonb,
   '2026-07-06', 'Karol',
   '2026-07-06', 'Karol', 'virement_009.pdf', '2026-07-13',
   'GV-2026-77410', '2026-07-08', 'Karol',
   '2026-07-14', 'OK', '2026-07-20', null),

  ('CMD-2026-010', '2026-07-15', 'Lukasz', 'Devis', 'Annulée',
   'f1', 'Green Valley', true, true, false,
   2250, 'FR76 3000 6000 0112 3456 7890 189',
   'Devis_GreenValley_2026-010.pdf', null, null,
   '{}'::jsonb, null, null,
   null, null, null, null,
   null, null, null,
   null, null, null, '2026-07-16'),

  ('CMD-2026-011', '2026-07-22', 'Lukasz', 'Devis', 'Clôturée',
   'f2', 'Alpine Hemp', true, true, false,
   5560, 'CH93 0076 2011 6238 5295 7',
   'Devis_AlpineHemp_2026-07.pdf', 'Facture_AH_2026-097.pdf', '2026-07-27',
   '{"prix":{"coche":true,"qui":"Karol","quand":"2026-07-23"},
     "tva":{"coche":true,"qui":"Karol","quand":"2026-07-23"},
     "fournisseur":{"coche":true,"qui":"Karol","quand":"2026-07-23"},
     "iban":{"coche":true,"qui":"Karol","quand":"2026-07-23"}}'::jsonb,
   '2026-07-23', 'Karol',
   '2026-07-23', 'Karol', 'virement_011.pdf', '2026-07-30',
   'AH-70021', '2026-07-26', 'Karol',
   '2026-07-30', 'OK', '2026-08-05', null),

  ('CMD-2026-012', '2026-08-18', 'Lukasz', 'Devis', 'Clôturée',
   'f1', 'Green Valley', true, true, false,
   1900, 'FR76 3000 6000 0112 3456 7890 189',
   'Devis_GreenValley_2026-012.pdf', 'Facture_GV_2026-088.pdf', '2026-08-22',
   '{"prix":{"coche":true,"qui":"Karol","quand":"2026-08-19"},
     "tva":{"coche":true,"qui":"Karol","quand":"2026-08-19"},
     "fournisseur":{"coche":true,"qui":"Karol","quand":"2026-08-19"},
     "iban":{"coche":true,"qui":"Karol","quand":"2026-08-19"}}'::jsonb,
   '2026-08-19', 'Karol',
   '2026-08-19', 'Karol', 'virement_012.pdf', '2026-08-26',
   'GV-2026-80115', '2026-08-21', 'Karol',
   '2026-08-27', 'OK', '2026-09-01', null),

  ('CMD-2026-013', '2026-09-04', 'Lukasz', 'Devis', 'Expédié',
   'f2', 'Alpine Hemp', true, true, false,
   3360, 'CH93 0076 2011 6238 5295 7',
   'Devis_AlpineHemp_2026-09-A.pdf', null, null,
   '{"prix":{"coche":true,"qui":"Karol","quand":"2026-09-07"},
     "tva":{"coche":true,"qui":"Karol","quand":"2026-09-07"},
     "fournisseur":{"coche":true,"qui":"Karol","quand":"2026-09-07"},
     "iban":{"coche":true,"qui":"Karol","quand":"2026-09-07"}}'::jsonb,
   '2026-09-07', 'Karol',
   '2026-09-08', 'Karol', 'virement_013.pdf', '2026-09-15',
   'AH-77123', '2026-09-10', 'Karol',
   null, null, null, null);

-- Order lines. The ids are fixed so the stock block below can address them.
insert into public.ligne (
  id, cmd_id, ref_fournisseur, quantite_kg, prix_achat_g,
  categorie, type_produit, nouveau, batch, ref_cbdoo,
  date_creation_ligne, facture_presente, double_check
) values
  ('a0000000-0000-4000-8000-000000000001', 'CMD-2026-009', 'Amnesia',  10, 0.45,
   'Cher',  'Fleur', 'non', '142A', 'AMNESIA',  '2026-07-06', 'Oui', 'OK'),
  ('a0000000-0000-4000-8000-000000000002', 'CMD-2026-009', 'Gelato',    5, 0.38,
   'Moyen', 'Fleur', 'non', '137B', 'GELATO',   '2026-07-06', 'Oui', 'OK'),
  ('a0000000-0000-4000-8000-000000000003', 'CMD-2026-010', 'Amnesia',   5, 0.45,
   'Cher',  'Fleur', 'non', null,   null,       null,         null,  null),
  ('a0000000-0000-4000-8000-000000000004', 'CMD-2026-011', 'Tarmac',    8, 0.42,
   'Cher',  'Fleur', 'non', '140A', 'TARMAC',   '2026-07-23', 'Oui', 'OK'),
  ('a0000000-0000-4000-8000-000000000005', 'CMD-2026-011', 'Zkittlez',  4, 0.55,
   'Cher',  'Fleur', 'non', '139C', 'ZKITTLEZ', '2026-07-23', 'Oui', 'OK'),
  ('a0000000-0000-4000-8000-000000000006', 'CMD-2026-012', 'Gelato',    5, 0.38,
   'Moyen', 'Fleur', 'non', '137C', 'GELATO',   '2026-08-19', 'Oui', 'OK'),
  ('a0000000-0000-4000-8000-000000000007', 'CMD-2026-013', 'Tarmac',    8, 0.42,
   'Cher',  'Fleur', 'non', '140B', 'TARMAC',   '2026-09-08', 'Non', null);

-- ---------------------------------------------------------------------------
-- 6. seedStock(). Local slots first, because mk() reads them when it places a bag.
-- ---------------------------------------------------------------------------

insert into public.reference (ref_cbdoo, emplacement) values
  ('AMNESIA',  'A-01'),
  ('GELATO',   'A-02'),
  ('TARMAC',   'A-03'),
  ('ZKITTLEZ', 'A-04');

-- Port of mk(ligne, nLocal, nBox, nVide, d0, ventes).
-- Bag i is Vide while i <= nVide, then En stock local while i <= nVide + nLocal,
-- then Au box. Every bag enters at the box (step 96); the ones that are not staying
-- there leave it and enter the local warehouse the next day (step 95); an empty bag
-- leaves the local warehouse on its own date (step 102).
do $seed_stock$
declare
  d_demo constant date := '2026-09-13';
  cfg          record;
  lg           record;
  v_total      integer;
  v_i          integer;
  v_lieu       text;
  v_vide_le    date;
  v_sachet_id  text;
  v_emplacement text;
  v_vente      jsonb;
  v_rang       integer;
begin
  for cfg in
    select *
      from (values
        ('a0000000-0000-4000-8000-000000000001'::uuid, 1, 0, 39, date '2026-07-16',
         '[[1,20],[2,50],[3,10],[5,100],[6,20],[8,50],[9,4],[11,20],[12,100],[14,10],
           [15,50],[17,20],[19,4],[20,10],[22,50],[24,20],[26,10],[28,50]]'::jsonb),
        ('a0000000-0000-4000-8000-000000000006'::uuid, 2, 8, 0, date '2026-08-29',
         '[[2,20],[6,50],[10,10],[15,20],[21,50],[27,20]]'::jsonb),
        ('a0000000-0000-4000-8000-000000000004'::uuid, 1, 2, 29, date '2026-08-01',
         '[[1,100],[2,50],[3,100],[4,50],[5,100],[7,100],[8,50],[9,100],[10,50],[12,100],
           [13,100],[15,50],[16,100],[18,100],[19,50],[21,100],[22,100],[24,100],[25,50],
           [27,100],[28,100],[29,50]]'::jsonb),
        ('a0000000-0000-4000-8000-000000000005'::uuid, 2, 14, 0, date '2026-08-01',
         '[[3,10],[9,20],[16,4],[23,10]]'::jsonb)
      ) as t(ligne_id, n_local, n_box, n_vide, d0, ventes)
  loop
    v_total := cfg.n_local + cfg.n_box + cfg.n_vide;

    -- mk() promotes the line to a controlled, labelled, split one.
    update public.ligne set
      pret_a_produire      = 'Prêt à produire',
      quantite_recue_kg    = quantite_kg,
      grammage_sachet      = case categorie
                               when 'Cher'    then 250
                               when 'Moyen'   then 500
                               when 'Destock' then 1000
                               else 250
                             end,
      etiquettes_imprimees = cfg.d0,
      controle_le          = cfg.d0,
      repartition          = jsonb_build_object(
                               'local', 2,
                               'box', v_total - 2,
                               'par', 'LUMECAV',
                               'quand', cfg.d0)
    where id = cfg.ligne_id;

    select * into lg from public.ligne where id = cfg.ligne_id;

    select emplacement into v_emplacement
      from public.reference where ref_cbdoo = lg.ref_cbdoo;

    for v_i in 1 .. v_total loop
      v_lieu := case
                  when v_i <= cfg.n_vide then 'Vide'
                  when v_i <= cfg.n_vide + cfg.n_local then 'En stock local'
                  else 'Au box'
                end;
      v_sachet_id := lg.batch || '-' || v_i;
      v_vide_le := case when v_lieu = 'Vide' then cfg.d0 + (3 + v_i) else null end;

      insert into public.sachet (
        id, ligne_id, batch, n, total, poids_g, ref_cbdoo, qr,
        imprime_le, reimpressions, lieu, emplacement, plan_id, vide_le, ferme_oui
      ) values (
        v_sachet_id, lg.id, lg.batch, v_i, v_total, lg.grammage_sachet, lg.ref_cbdoo,
        'QR-' || v_sachet_id,
        cfg.d0, 0, v_lieu,
        case when v_lieu = 'Au box' then null else v_emplacement end,
        'seed', v_vide_le, v_vide_le
      );

      insert into public.mouvement (date, ref_cbdoo, batch, sachet_id, type, lieu, grammes, qui, col)
      values (cfg.d0, lg.ref_cbdoo, lg.batch, v_sachet_id,
              'entrée box', 'box', lg.grammage_sachet, 'Automatique', '96');

      if v_lieu <> 'Au box' then
        insert into public.mouvement (date, ref_cbdoo, batch, sachet_id, type, lieu, grammes, qui, col)
        values (cfg.d0 + 1, lg.ref_cbdoo, lg.batch, v_sachet_id,
                'sortie box', 'box', lg.grammage_sachet, 'LUMECAV', '95');

        insert into public.mouvement (date, ref_cbdoo, batch, sachet_id, type, lieu, grammes, qui, col)
        values (cfg.d0 + 1, lg.ref_cbdoo, lg.batch, v_sachet_id,
                'entrée local', 'local', lg.grammage_sachet, 'LUMECAV', '95');
      end if;

      if v_lieu = 'Vide' then
        insert into public.mouvement (
          date, ref_cbdoo, batch, sachet_id, type, lieu, grammes, qui, col, commentaire
        ) values (
          v_vide_le, lg.ref_cbdoo, lg.batch, v_sachet_id,
          'sortie vide', 'local', lg.grammage_sachet, 'LUMECAV', '102', 'historique importé'
        );
      end if;
    end loop;

    -- Sales history: [joursAvantLaDemo, grammes], numbered 31000 + j*7 + index.
    v_rang := 0;
    for v_vente in select value from jsonb_array_elements(cfg.ventes) as t(value) loop
      insert into public.vente (date, num_site, ref_cbdoo, grammes, etat)
      values (
        d_demo - (v_vente ->> 0)::integer,
        (31000 + (v_vente ->> 0)::integer * 7 + v_rang)::text,
        lg.ref_cbdoo,
        (v_vente ->> 1)::integer,
        'enregistrée'
      );
      v_rang := v_rang + 1;
    end loop;
  end loop;
end
$seed_stock$;

-- The last "Oui" answer per stocked Ref. CBDOO, two days before the demo date.
update public.reference
   set dernier_oui_le = date '2026-09-13' - 2,
       dernier_oui_seq = 0
 where ref_cbdoo in ('AMNESIA', 'GELATO', 'TARMAC', 'ZKITTLEZ');

-- ---------------------------------------------------------------------------
-- 7. The reconditioned small bud bag of TARMAC, nine days before the demo date,
--    and the end-of-bag answer that produced it (steps 101, 102, 105).
-- ---------------------------------------------------------------------------

insert into public.sachet (
  id, ligne_id, batch, n, total, poids_g, ref_cbdoo, qr, lieu, special, created_at
) values (
  'TARMAC-SB', null, null, 1, 1, 180, 'TARMAC', 'QR-TARMAC-SB',
  'En stock local', 'smallbud', timestamptz '2026-09-04 00:00:00+00'
);

insert into public.mouvement (
  date, ref_cbdoo, batch, sachet_id, type, lieu, grammes, qui, col, special
) values (
  '2026-09-04', 'TARMAC', '140A', 'TARMAC-SB',
  'entrée small bud', 'local', 180, 'LUMECAV', '105', true
);

insert into public.fin_de_sachet (
  ref_cbdoo, batch, sachet_id, date, qui, reponse, small_g, trim_g, attendu_g, ecart_g, sachets
) values (
  'TARMAC', '140A', '140A-2', '2026-09-04', 'LUMECAV', 'Oui', 180, 12, 200, 8, 2
);

update public.reference set option_small_bud = 'créée' where ref_cbdoo = 'TARMAC';

-- ---------------------------------------------------------------------------
-- 8. The Box Découverte bundle and its dated composition.
-- ---------------------------------------------------------------------------

insert into public.box_produit (id, nom, id_woo, type) values
  ('bp1', 'Box Découverte', '5120', 'simple');

insert into public.box_composition (box_produit_id, date, par, lignes) values
  ('bp1', '2026-08-15', 'Karol',
   '[{"ref_cbdoo":"AMNESIA","grammes":10},
     {"ref_cbdoo":"GELATO","grammes":10},
     {"ref_cbdoo":"ZKITTLEZ","grammes":10}]'::jsonb);

-- ---------------------------------------------------------------------------
-- 9. The one notification the mockup seeds: step 18, parcel on the way.
--    No `pour`, so it creates no task. That is the rule "an informational Slack
--    creates no task", enforced structurally.
-- ---------------------------------------------------------------------------

insert into public.notification (
  col, canal, mention, titre, lignes, cmd_id, driver, sent_at, created_at
) values (
  '18', '#reception', array['@LUMECAV'], 'Colis en route',
  array[
    'Fournisseur : Alpine Hemp',
    'Livraison attendue : 15/09/2026',
    'Tracking : AH-77123',
    'Produits, une ligne par produit :',
    '  Tarmac · 8 kg',
    'N° commande : CMD-2026-013',
    'Colis : [lien]'
  ],
  'CMD-2026-013', 'log',
  timestamptz '2026-09-10 00:00:00+00',
  timestamptz '2026-09-10 00:00:00+00'
);

-- ---------------------------------------------------------------------------
-- 10. The seed journal line.
-- ---------------------------------------------------------------------------

insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col) values (
  'Simulation', '2026-09-13', '00:00', 'Démo',
  'Données de démo chargées (historique importé du 2suivi : CMD-2026-009 à 013)',
  '', '', ''
);
