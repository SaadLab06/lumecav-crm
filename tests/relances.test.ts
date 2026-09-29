/**
 * Migration 0732: the daily reminders of steps 24 (livraison en retard), 25 (facture
 * manquante) and 93 (fiche produit sans changement de statut), and the triggers that stop
 * them.
 *
 * Every database case runs inside a transaction that is rolled back, through the local db
 * container, exactly like tests/horloge.test.ts: the fixtures, the clock moves and every row
 * the job writes disappear at the end. pg_temp.essai runs one statement as a given caller
 * and returns its value, or 'ERR:<sqlstate>:<message>'.
 *
 * The seed's simulated today is 2026-09-13. Fixtures use ids no counter hands out.
 */
import * as processus from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RELANCE_FICHE, STATUTS_FICHE, TRANSPORTEURS } from '@/domain/constants';
import { relanceDue } from '@/domain/delais';

const LUKASZ = '11111111-1111-4111-8111-111111111111';
const KAROL = '22222222-2222-4222-8222-222222222222';
const LUMECAV = '33333333-3333-4333-8333-333333333333';
const JAY = '55555555-5555-4555-8555-555555555555';

const ESSAI = `
create function pg_temp.essai(p_uid text, p_sql text) returns text language plpgsql as $f$
declare v text;
begin
  if p_uid = 'postgres' then
    null;
  elsif p_uid = 'anon' then
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    perform set_config('role', 'anon', true);
  else
    perform set_config('request.jwt.claims',
      json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
    perform set_config('role', 'authenticated', true);
  end if;
  begin
    execute p_sql into v;
  exception when others then
    v := 'ERR:' || sqlstate || ':' || sqlerrm;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return v;
end $f$;`;

function sql(corps: string): string[] {
  const sortie = execFileSync(
    'docker',
    ['exec', '-i', 'supabase_db_Lumecav', 'psql', '-U', 'postgres', '-tA', '-q', '-v', 'ON_ERROR_STOP=1'],
    { input: `begin;\n${ESSAI}\n${corps}\nrollback;\n`, encoding: 'utf8' },
  );
  return sortie
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.startsWith('R:'))
    .map((s) => s.slice(2));
}

function essai(cle: string, uid: string, requete: string): string {
  return `select 'R:${cle}=' || coalesce(pg_temp.essai('${uid}', $q$${requete}$q$), '<null>');`;
}

function valeur(lignes: string[], cle: string): string | undefined {
  return lignes.find((l) => l.startsWith(cle + '='))?.slice(cle.length + 1);
}

const JOUR = (d: string) => `update app.horloge set aujourd_hui = '${d}';`;
const JOB = 'select app.job_relances();';

/* ---------- step 24 ---------- */

const C24 = 'CMD-ZZ-0732-24';
/** Paid 2026-09-05, expected 2026-09-12: the 13th is the day after, the first reminder day. */
const FIX24 = `
insert into public.commande (id, date_creation, statut, fournisseur_id, mode, date_paiement, livraison_attendue, tracking)
values ('${C24}', '2026-09-01', 'Payé', 'f1', 'Devis', '2026-09-05', '2026-09-12', 'XY123');
insert into public.ligne (cmd_id, ref_fournisseur, quantite_kg, facture_presente) values ('${C24}', 'ZZ 24', 1, 'Non');`;

/** Open tasks, notifications and reminder journal rows of one order, one line. */
const ETAT = (cle: string, cmd: string, type: string, col: string) => `
select 'R:${cle}=' || coalesce((select string_agg(pour::text, ',' order by pour::text) from public.tache
   where cmd_id = '${cmd}' and type = '${type}' and ouverte), '-')
  || '|' || (select count(*) from public.tache where cmd_id = '${cmd}' and type = '${type}')
  || '|' || (select count(*) from public.notification where cmd_id = '${cmd}' and col = '${col}')
  || '|' || (select count(*) from public.journal where cmd_id = '${cmd}' and col = '${col}' and qui = 'Automatique'
               and quoi in ('Relance livraison en retard', 'Rappel facture manquante'));`;

describe('0732 cadence : le lendemain, puis tous les 2 jours', () => {
  it('app.relance_due et relanceDue (src/domain/delais.ts) donnent les mêmes jours', () => {
    const jours = Array.from({ length: 10 }, (_, d) => d - 1);
    const r = sql(`
      select 'R:' || d || '=' || app.relance_due('2026-09-10'::date, '2026-09-10'::date + d)
        from unnest(array[${jours.join(',')}]) d order by d;`);
    const attendu = jours.map((d) => {
      const jour = new Date(Date.UTC(2026, 8, 10 + d)).toISOString().slice(0, 10);
      return `${d}=${relanceDue('2026-09-10', jour)}`;
    });
    expect(r).toEqual(attendu);
    // The days themselves: 1, 3, 5, 7 after the date, never the date itself or the day before.
    expect(r.filter((l) => l.endsWith('=true'))).toEqual(['1=true', '3=true', '5=true', '7=true']);
  });

  it('une date absente ne relance jamais', () => {
    const r = sql(`select 'R:' || coalesce(app.relance_due(null, '2026-09-13')::text, 'null');`);
    expect(r).toEqual(['false']);
    expect(relanceDue(null, '2026-09-13')).toBe(false);
  });
});

describe('0732 étape 24 : livraison en retard', () => {
  it('Jour suivant, le lendemain de Livraison attendue : une tâche Karol et Lukasz, un Slack, une ligne de Journal', () => {
    const r = sql(`${FIX24.replace("'2026-09-12', 'XY123'", "'2026-09-13', 'XY123'")}
      ${ETAT('avant', C24, 'retard', '24')}
      ${essai('js', JAY, 'select public.jour_suivant()::text')}
      ${ETAT('apres', C24, 'retard', '24')}
      select 'R:lignes=' || array_to_string(lignes, ' / ') || '|' || titre || '|' || canal || '|' || array_to_string(mention, ' ')
        from public.notification where cmd_id = '${C24}' and col = '24';
      select 'R:journal=' || nouvelle || '|' || quand from public.journal where cmd_id = '${C24}' and col = '24';`);
    expect(valeur(r, 'js')).toBe('2026-09-14');
    expect(valeur(r, 'avant')).toBe('-|0|0|0');
    expect(valeur(r, 'apres')).toBe('Karol,Lukasz|2|1|1');
    expect(valeur(r, 'lignes')).toBe(
      'Fournisseur : Green Valley / Payée le : 05/09/2026, Livraison attendue : 13/09/2026 / Tracking : XY123 / N° commande : ' +
        C24 +
        '|Livraison en retard|#achats|@Karol @Lukasz',
    );
    expect(valeur(r, 'journal')).toBe('1 j de retard|2026-09-14');
  });

  it('rejoué le même jour, le contrôle n écrit rien de plus', () => {
    const r = sql(`${FIX24} ${JOB} ${ETAT('un', C24, 'retard', '24')} ${JOB} ${JOB} ${ETAT('trois', C24, 'retard', '24')}`);
    expect(valeur(r, 'un')).toBe('Karol,Lukasz|2|1|1');
    expect(valeur(r, 'trois')).toBe('Karol,Lukasz|2|1|1');
  });

  it('rien le jour de Livraison attendue ni entre deux relances ; tous les 2 jours un Slack, jamais deux tâches ouvertes (C5)', () => {
    const r = sql(`${FIX24}
      ${JOUR('2026-09-12')} ${JOB} ${ETAT('j0', C24, 'retard', '24')}
      ${JOUR('2026-09-13')} ${JOB} ${ETAT('j1', C24, 'retard', '24')}
      ${JOUR('2026-09-14')} ${JOB} ${ETAT('j2', C24, 'retard', '24')}
      ${JOUR('2026-09-15')} ${JOB} ${ETAT('j3', C24, 'retard', '24')}
      ${JOUR('2026-09-17')} ${JOB} ${ETAT('j5', C24, 'retard', '24')}`);
    expect(valeur(r, 'j0')).toBe('-|0|0|0');
    expect(valeur(r, 'j1')).toBe('Karol,Lukasz|2|1|1');
    expect(valeur(r, 'j2')).toBe('Karol,Lukasz|2|1|1');
    expect(valeur(r, 'j3')).toBe('Karol,Lukasz|2|2|2');
    expect(valeur(r, 'j5')).toBe('Karol,Lukasz|2|3|3');
  });

  it('après Fait, la relance suivante rouvre une tâche pour celui qui l a faite, seulement lui', () => {
    const r = sql(`${FIX24} ${JOB}
      ${essai('fait', KAROL, `select public.q_tache_fait((select id from public.tache where cmd_id = '${C24}' and type = 'retard' and pour = 'Karol'))::text`)}
      ${ETAT('apres_fait', C24, 'retard', '24')}
      ${JOUR('2026-09-14')} ${JOB} ${ETAT('j2', C24, 'retard', '24')}
      ${JOUR('2026-09-15')} ${JOB} ${ETAT('j3', C24, 'retard', '24')}`);
    expect(valeur(r, 'fait')).toBe('');
    expect(valeur(r, 'apres_fait')).toBe('Lukasz|2|1|1');
    expect(valeur(r, 'j2')).toBe('Lukasz|2|1|1');
    expect(valeur(r, 'j3')).toBe('Karol,Lukasz|3|2|2');
  });

  it('relier le colis passe en Réception en cours et retire les tâches retard (« relances stoppées »)', () => {
    const r = sql(`${FIX24} ${JOB}
      insert into public.reception (id, date_reception, video) values ('REC-ZZ-0732', '2026-09-13', 'reception/REC-ZZ-0732/video/v.webm');
      ${essai('relier', LUMECAV, `select public.relier('REC-ZZ-0732', '${C24}')::text`)}
      select 'R:statut=' || statut from public.commande where id = '${C24}';
      select 'R:fermees=' || string_agg(pour || ':' || raison, ',' order by pour::text) from public.tache where cmd_id = '${C24}' and type = 'retard';
      ${JOUR('2026-09-15')} ${JOB} ${ETAT('j3', C24, 'retard', '24')}`);
    expect(valeur(r, 'relier')).toBe('');
    expect(valeur(r, 'statut')).toBe('Réception en cours');
    expect(valeur(r, 'fermees')).toBe('Karol:Colis reçu,Lukasz:Colis reçu');
    // And nothing more is sent once the parcel is in.
    expect(valeur(r, 'j3')).toBe('-|2|1|1');
  });

  it('une commande Annulée ou pas encore payée ne relance pas', () => {
    const r = sql(`${FIX24}
      update public.commande set statut = 'Annulée' where id = '${C24}';
      insert into public.commande (id, date_creation, statut, fournisseur_id, mode, livraison_attendue)
      values ('CMD-ZZ-0732-VE', '2026-09-01', 'Vérifié', 'f1', 'Devis', '2026-09-12');
      ${JOB}
      ${ETAT('annulee', C24, 'retard', '24')}
      ${ETAT('verifiee', 'CMD-ZZ-0732-VE', 'retard', '24')}`);
    expect(valeur(r, 'annulee')).toBe('-|0|0|0');
    expect(valeur(r, 'verifiee')).toBe('-|0|0|0');
  });
});

/* ---------- step 25 ---------- */

const C25 = 'CMD-ZZ-0732-25';
const FIX25 = `
insert into public.commande (id, date_creation, statut, fournisseur_id, mode, montant, date_paiement, date_reception)
values ('${C25}', '2026-09-01', 'Réception en cours', 'f1', 'Devis', 1234.5, '2026-09-02', '2026-09-12');
insert into public.ligne (cmd_id, ref_fournisseur, quantite_kg, facture_presente) values ('${C25}', 'ZZ 25', 1, 'Non');`;

describe('0732 étape 25 : facture manquante', () => {
  it('à J+1 de la réception sans facture : une tâche Karol et Lukasz, puis c_facture les retire', () => {
    const r = sql(`${FIX25} ${JOB}
      ${ETAT('rappel', C25, 'facture_manquante', '25')}
      select 'R:lignes=' || array_to_string(lignes, ' / ') from public.notification where cmd_id = '${C25}' and col = '25';
      ${essai('facture', KAROL, `select public.c_facture('${C25}', 'conforme')::text`)}
      ${ETAT('apres', C25, 'facture_manquante', '25')}
      ${JOUR('2026-09-15')} ${JOB} ${ETAT('j3', C25, 'facture_manquante', '25')}`);
    expect(valeur(r, 'rappel')).toBe('Karol,Lukasz|2|1|1');
    expect(valeur(r, 'lignes')).toBe(
      `Fournisseur : Green Valley / Montant : 1234,50 € / Date réception : 12/09/2026 / N° commande : ${C25}`,
    );
    expect(valeur(r, 'facture')).toBe('');
    expect(valeur(r, 'apres')).toBe('-|2|1|1');
    // The invoice is in: no reminder on the next reminder day.
    expect(valeur(r, 'j3')).toBe('-|2|1|1');
  });

  it('rien pour une commande Annulée, avec facture, ou dont aucune ligne n est marquée sans facture', () => {
    const r = sql(`${FIX25}
      insert into public.commande (id, date_creation, statut, fournisseur_id, mode, date_reception, facture_fichier)
      values ('CMD-ZZ-0732-FA', '2026-09-01', 'Réception en cours', 'f1', 'Devis', '2026-09-12', 'Facture.pdf');
      insert into public.ligne (cmd_id, ref_fournisseur, facture_presente) values ('CMD-ZZ-0732-FA', 'ZZ FA', 'Non');
      insert into public.commande (id, date_creation, statut, fournisseur_id, mode, date_reception)
      values ('CMD-ZZ-0732-OU', '2026-09-01', 'Réception en cours', 'f1', 'Facture', '2026-09-12');
      insert into public.ligne (cmd_id, ref_fournisseur, facture_presente) values ('CMD-ZZ-0732-OU', 'ZZ OU', 'Oui');
      update public.commande set statut = 'Annulée' where id = '${C25}';
      ${JOB}
      ${ETAT('annulee', C25, 'facture_manquante', '25')}
      ${ETAT('facture', 'CMD-ZZ-0732-FA', 'facture_manquante', '25')}
      ${ETAT('oui', 'CMD-ZZ-0732-OU', 'facture_manquante', '25')}`);
    expect(valeur(r, 'annulee')).toBe('-|0|0|0');
    expect(valeur(r, 'facture')).toBe('-|0|0|0');
    expect(valeur(r, 'oui')).toBe('-|0|0|0');
  });

  it('Annulée retire une tâche facture_manquante déjà ouverte', () => {
    const r = sql(`${FIX25} ${JOB}
      update public.commande set statut = 'Annulée' where id = '${C25}';
      select 'R:raisons=' || string_agg(pour || ':' || raison, ',' order by pour::text) from public.tache where cmd_id = '${C25}';`);
    expect(valeur(r, 'raisons')).toBe('Karol:Commande Annulée,Lukasz:Commande Annulée');
  });
});

/* ---------- step 93 ---------- */

const C93 = 'CMD-ZZ-0732-93';
const L_CAR = '07320000-0000-4000-8000-000000000001';
const L_RED = '07320000-0000-4000-8000-000000000002';
const L_RET = '07320000-0000-4000-8000-000000000003';
const L_RETN = '07320000-0000-4000-8000-000000000004';
const L_TER = '07320000-0000-4000-8000-000000000005';
const L_NUL = '07320000-0000-4000-8000-000000000006';
const FIX93 = `
insert into public.commande (id, date_creation, statut, fournisseur_id, mode) values ('${C93}', '2026-09-01', 'Réception en cours', 'f1', 'Devis');
insert into public.ligne (id, cmd_id, ref_fournisseur, nouveau, pret_a_produire, ref_cbdoo) values
  ('${L_CAR}', '${C93}', 'ZZ CAR', 'oui', 'Prêt à produire', null),
  ('${L_RED}', '${C93}', 'ZZ RED', 'oui', 'Prêt à produire', 'ZZ-RED'),
  ('${L_RET}', '${C93}', 'ZZ RET', 'oui', 'Retour fournisseur', null),
  ('${L_RETN}', '${C93}', 'ZZ RETN', 'oui', 'Retour fournisseur', 'ZZ-RETN'),
  ('${L_TER}', '${C93}', 'ZZ TER', 'oui', 'Prêt à produire', 'ZZ-TER'),
  ('${L_NUL}', '${C93}', 'ZZ NUL', 'oui', null, 'ZZ-NUL');
insert into public.fiche_produit (ligne_id, statut, statut_depuis) values
  ('${L_CAR}', 'Caractéristiques remplies', '2026-09-12'),
  ('${L_RED}', 'Fiche rédigée', '2026-09-12'),
  ('${L_RET}', 'Caractéristiques remplies', '2026-09-12'),
  ('${L_RETN}', 'Nom validé', '2026-09-12'),
  ('${L_TER}', 'Terminé', '2026-09-12'),
  ('${L_NUL}', 'Nom validé', '2026-09-12');`;

const RELANCES93 = (cle: string) => `
select 'R:${cle}=' || coalesce((select string_agg(l.ref_fournisseur || ':' || t.pour, ',' order by l.ref_fournisseur)
   from public.tache t join public.ligne l on l.id = t.ligne_id
  where t.cmd_id = '${C93}' and t.type = 'relance_fiche' and t.ouverte), '-')
  || '|' || (select count(*) from public.notification where cmd_id = '${C93}' and col = '93');`;

describe('0732 étape 93 : relance des fiches produit', () => {
  it('le lendemain : Gauthier sur Caractéristiques remplies et Nom validé, Karol sur Fiche rédigée, rien sur Terminé', () => {
    const r = sql(`${FIX93} ${JOB} ${RELANCES93('j1')}
      select 'R:msg=' || titre || '|' || array_to_string(lignes, ' / ') || '|' || array_to_string(mention, ' ')
        from public.notification n where n.ligne_id = '${L_RED}' and col = '93';
      select 'R:lien=' || (lien ->> 'route') || '|' || (lien -> 'params' ->> 'ligne') from public.tache where ligne_id = '${L_CAR}';`);
    // A returned new product is reminded like any other (spec card 74 gives it its page
    // task too): before its name, which the closure waits for (step 80), and after. A line
    // whose verdict is not set (ZZ NUL) is reminded as well: no filter on it drops a sheet.
    expect(valeur(r, 'j1')).toBe('ZZ CAR:Gauthier,ZZ NUL:Gauthier,ZZ RED:Karol,ZZ RET:Gauthier,ZZ RETN:Gauthier|5');
    expect(valeur(r, 'msg')).toBe('Thread ZZ RED|Relance : statut Fiche rédigée depuis 1 jour, Karol à toi|@Karol');
    expect(valeur(r, 'lien')).toBe(`/produits|${L_CAR}`);
  });

  it('suit la table RELANCE_FICHE de src/domain/constants.ts pour chaque statut', () => {
    const lignes = STATUTS_FICHE.map(
      (_s, i) => `('07320000-0000-4000-8000-00000000010${i}', '${C93}', 'ZZ S${i}', 'oui', 'Prêt à produire', 'ZZ-S${i}')`,
    );
    const fiches = STATUTS_FICHE.map((s, i) => `('07320000-0000-4000-8000-00000000010${i}', '${s}', '2026-09-12')`);
    const r = sql(`
      insert into public.commande (id, date_creation, statut, fournisseur_id, mode) values ('${C93}', '2026-09-01', 'Réception en cours', 'f1', 'Devis');
      insert into public.ligne (id, cmd_id, ref_fournisseur, nouveau, pret_a_produire, ref_cbdoo) values ${lignes.join(',')};
      insert into public.fiche_produit (ligne_id, statut, statut_depuis) values ${fiches.join(',')};
      ${JOB}
      select 'R:' || f.statut || '=' || coalesce((select t.pour::text from public.tache t where t.ligne_id = f.ligne_id and t.type = 'relance_fiche'), 'null')
        from public.fiche_produit f join public.ligne l on l.id = f.ligne_id where l.cmd_id = '${C93}' order by f.statut;`);
    expect(r).toEqual(STATUTS_FICHE.map((s) => `${s}=${RELANCE_FICHE[s] ?? 'null'}`));
  });

  it('pas de relance le jour même ni le 2e jour, puis le 3e ; un changement de statut retire la tâche', () => {
    const r = sql(`${FIX93}
      ${JOUR('2026-09-12')} ${JOB} ${RELANCES93('j0')}
      ${JOUR('2026-09-13')} ${JOB} ${RELANCES93('j1')}
      ${JOUR('2026-09-14')} ${JOB} ${RELANCES93('j2')}
      update public.fiche_produit set statut = 'Photos OK', statut_depuis = '2026-09-14' where ligne_id = '${L_RED}';
      ${RELANCES93('apres_statut')}
      select 'R:raison=' || raison || '|' || retiree_le from public.tache where ligne_id = '${L_RED}' and type = 'relance_fiche';
      select 'R:journal=' || count(*) from public.journal where ligne_id = '${L_RED}' and quoi like 'Tâche retirée : Relance fiche%';
      ${JOUR('2026-09-15')} ${JOB} ${RELANCES93('j3')}`);
    expect(valeur(r, 'j0')).toBe('-|0');
    expect(valeur(r, 'j1')).toBe('ZZ CAR:Gauthier,ZZ NUL:Gauthier,ZZ RED:Karol,ZZ RET:Gauthier,ZZ RETN:Gauthier|5');
    expect(valeur(r, 'j2')).toBe('ZZ CAR:Gauthier,ZZ NUL:Gauthier,ZZ RED:Karol,ZZ RET:Gauthier,ZZ RETN:Gauthier|5');
    expect(valeur(r, 'apres_statut')).toBe('ZZ CAR:Gauthier,ZZ NUL:Gauthier,ZZ RET:Gauthier,ZZ RETN:Gauthier|5');
    expect(valeur(r, 'raison')).toBe('Statut fiche produit : Photos OK|2026-09-14');
    expect(valeur(r, 'journal')).toBe('1');
    // The 15th is the 3rd day for the unchanged sheets, the 1st for the one that moved.
    expect(valeur(r, 'j3')).toBe('ZZ CAR:Gauthier,ZZ NUL:Gauthier,ZZ RED:Karol,ZZ RET:Gauthier,ZZ RETN:Gauthier|10');
  });
});

/* ---------- step 29 ---------- */

describe('0732 étape 29 : les transporteurs reconnus', () => {
  it('la base accepte exactement la liste TRANSPORTEURS de src/domain/constants.ts', () => {
    const r = sql(`
      select 'R:liste=' || string_agg(v, ',' order by o)
        from pg_constraint c,
             regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') with ordinality m(x, o),
             lateral (select m.x[1] as v) v
       where c.conname = 'reception_transporteur_check';
      insert into public.reception (id, date_reception, transporteur) values ('REC-ZZ-0732-DPD', '2026-09-13', 'MONDIAL RELAY');
      select 'R:mr=' || transporteur from public.reception where id = 'REC-ZZ-0732-DPD';
      savepoint s;
      ${essai('fedex', 'postgres', `insert into public.reception (id, date_reception, transporteur) values ('REC-ZZ-0732-FX', '2026-09-13', 'FEDEX') returning id`)}
      rollback to savepoint s;`);
    expect(valeur(r, 'liste')?.split(',')).toEqual([...TRANSPORTEURS]);
    expect(valeur(r, 'mr')).toBe('MONDIAL RELAY');
    expect(valeur(r, 'fedex')).toMatch(/^ERR:23514:/);
  });
});

/* ---------- the two clocks, and who may run it ---------- */

describe('0732 horloges et droits', () => {
  it('horloge simulée : jobs_quotidiens ne relance rien, Jour suivant si', () => {
    const r = sql(`${FIX24.replace("'2026-09-12', 'XY123'", "'2026-09-13', 'XY123'")}
      select app.jobs_quotidiens();
      ${ETAT('cron', C24, 'retard', '24')}`);
    expect(valeur(r, 'cron')).toBe('-|0|0|0');
  });

  it('une relance en panne ne défait pas le contrôle du matin : elle est annulée seule, dite au Journal', () => {
    // The failing reminder writes a row, then fails: that row goes, the call still returns.
    const r = sql(`
      update app.horloge set reel = true;
      create or replace function app.job_relances() returns void language plpgsql as $f$
      begin
        perform app.jl('ZZ panne', 'écrit avant la panne', '', '', '', app.aujourd_hui(), 'Automatique'::public.acteur);
        raise exception 'relance en panne';
      end $f$;
      ${essai('cron', 'postgres', 'select app.jobs_quotidiens()::text')}
      select 'R:avant=' || count(*) from public.journal where objet = 'ZZ panne';
      select 'R:journal=' || quoi || '|' || nouvelle || '|' || qui || '|' || (quand = (now() at time zone 'Europe/Paris')::date)
        from public.journal where objet = 'Contrôle quotidien' order by id desc limit 1;`);
    // It returned (void, the empty text) instead of raising: the morning's transaction commits.
    expect(valeur(r, 'cron')).toBe('');
    expect(valeur(r, 'avant')).toBe('0');
    expect(valeur(r, 'journal')).toBe('Relances non faites|relance en panne|Automatique|true');
  });

  it('horloge réelle : jobs_quotidiens relance, daté du jour de Paris', () => {
    const r = sql(`
      insert into public.commande (id, date_creation, statut, fournisseur_id, mode, date_paiement, livraison_attendue)
      values ('${C24}', '2026-09-01', 'Payé', 'f1', 'Devis', (now() at time zone 'Europe/Paris')::date - 8,
              (now() at time zone 'Europe/Paris')::date - 1);
      update app.horloge set reel = true;
      select app.jobs_quotidiens();
      ${ETAT('cron', C24, 'retard', '24')}
      select 'R:dates=' || (select string_agg(distinct date::text, ',') from public.tache where cmd_id = '${C24}')
        || '|' || ((now() at time zone 'Europe/Paris')::date)::text;`);
    expect(valeur(r, 'cron')).toBe('Karol,Lukasz|2|1|1');
    const [dates, paris] = (valeur(r, 'dates') ?? '').split('|');
    expect(dates).toBe(paris);
  });

  it('ni anon ni authenticated n exécutent job_relances ni relance_due, et aucune ne lit la date de l hôte', () => {
    const r = sql(`
      ${essai('anon', 'anon', 'select app.job_relances()::text')}
      ${essai('lukasz', LUKASZ, 'select app.job_relances()::text')}
      select 'R:acl=' || r || ':' || f || '=' || has_function_privilege(r, f, 'execute')
        from unnest(array['anon', 'authenticated']) r,
             unnest(array['app.job_relances()', 'app.relance_due(date,date)', 'app.commande_relances_fin()', 'app.fiche_relance_fin()']) f;
      select 'R:hote=' || count(*) from pg_proc p
       where p.oid in ('app.job_relances()'::regprocedure, 'app.relance_due(date,date)'::regprocedure,
                       'app.commande_relances_fin()'::regprocedure, 'app.fiche_relance_fin()'::regprocedure,
                       'app.jobs_quotidiens()'::regprocedure, 'public.jour_suivant_impl()'::regprocedure)
         and (p.prosrc ilike '%current_date%'
              or not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%'));`);
    expect(valeur(r, 'anon')).toMatch(/^ERR:42501:/);
    expect(valeur(r, 'lukasz')).toMatch(/^ERR:42501:/);
    expect(r.filter((l) => l.startsWith('acl=')).every((l) => l.endsWith('=false'))).toBe(true);
    expect(r.filter((l) => l.startsWith('acl='))).toHaveLength(8);
    expect(valeur(r, 'hote')).toBe('0');
  });
});

/* ---------- a reminder never races the click that ends it ---------- */

// Two real sessions, as in tests/rls.test.ts (F8): one holds the change that ends a reminder
// (relier moving the order to Réception en cours, a sheet moving on) open for a moment, the
// daily check runs meanwhile. The fixtures are committed under ids no counter hands out and
// removed in afterAll; both sessions roll back, so nothing either writes is kept.

interface Flux {
  on(evenement: 'data', f: (d: { toString(encodage: 'utf8'): string }) => void): void;
}
interface Enfant {
  stdout: Flux;
  stderr: Flux;
  stdin: { end(texte: string): void };
  on(evenement: 'error', f: (e: unknown) => void): void;
  on(evenement: 'close', f: () => void): void;
}
const { spawn } = processus as unknown as { spawn(cmd: string, args: string[]): Enfant };

function psql(script: string): string {
  return execFileSync(
    'docker',
    ['exec', '-i', 'supabase_db_Lumecav', 'psql', '-U', 'postgres', '-tA', '-q', '-v', 'ON_ERROR_STOP=1'],
    { input: script, encoding: 'utf8' },
  );
}

function psqlEnFond(script: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn('docker', ['exec', '-i', 'supabase_db_Lumecav', 'psql', '-U', 'postgres', '-tA', '-q']);
    let sortie = '';
    p.stdout.on('data', (d) => (sortie += d.toString('utf8')));
    p.stderr.on('data', (d) => (sortie += d.toString('utf8')));
    p.on('error', reject);
    p.on('close', () => resolve(sortie));
    p.stdin.end(script);
  });
}

const attendre = (ms: number) => new Promise((r) => setTimeout(r, ms));

const V_PRIS = 'CMD-ZZ-0732-V1';
const V_LIBRE = 'CMD-ZZ-0732-V2';
const V_FICHES = 'CMD-ZZ-0732-V3';
const LV_PRISE = '07320000-0000-4000-8000-0000000000f1';
const LV_LIBRE = '07320000-0000-4000-8000-0000000000f2';
const V_CMDS = [V_PRIS, V_LIBRE, V_FICHES].map((c) => `'${c}'`).join(',');

function vNettoyer(): void {
  psql(`
delete from public.notification where cmd_id in (${V_CMDS});
delete from public.tache where cmd_id in (${V_CMDS});
delete from public.journal where cmd_id in (${V_CMDS});
delete from public.fiche_produit where ligne_id in ('${LV_PRISE}', '${LV_LIBRE}');
delete from public.ligne where cmd_id in (${V_CMDS});
delete from public.commande where id in (${V_CMDS});`);
}

describe('0732 la relance saute une ligne verrouillée par le clic qui la termine', () => {
  beforeAll(() => {
    vNettoyer();
    psql(`
insert into public.commande (id, date_creation, statut, fournisseur_id, mode, date_paiement, livraison_attendue) values
  ('${V_PRIS}', '2026-09-01', 'Payé', 'f1', 'Devis', '2026-09-05', '2026-09-12'),
  ('${V_LIBRE}', '2026-09-01', 'Payé', 'f1', 'Devis', '2026-09-05', '2026-09-12');
insert into public.commande (id, date_creation, statut, fournisseur_id, mode) values ('${V_FICHES}', '2026-09-01', 'Réception en cours', 'f1', 'Devis');
insert into public.ligne (id, cmd_id, ref_fournisseur, nouveau, pret_a_produire, ref_cbdoo) values
  ('${LV_PRISE}', '${V_FICHES}', 'ZZ V PRISE', 'oui', 'Prêt à produire', 'ZZ-V-PRISE'),
  ('${LV_LIBRE}', '${V_FICHES}', 'ZZ V LIBRE', 'oui', 'Prêt à produire', 'ZZ-V-LIBRE');
insert into public.fiche_produit (ligne_id, statut, statut_depuis) values
  ('${LV_PRISE}', 'Fiche rédigée', '2026-09-12'),
  ('${LV_LIBRE}', 'Fiche rédigée', '2026-09-12');`);
  }, 30_000);
  afterAll(() => vNettoyer(), 30_000);

  it('relier et un changement de statut en cours : rien pour eux, les autres relancés, sans attendre', async () => {
    // Session A: the parcel is being linked and a sheet is moving on, not committed yet.
    const clic = psqlEnFond(`begin;
update public.commande set statut = 'Réception en cours' where id = '${V_PRIS}';
update public.fiche_produit set statut = 'Photos OK', statut_depuis = '2026-09-13' where ligne_id = '${LV_PRISE}';
select pg_sleep(3);
rollback;`);
    await attendre(800);
    // Session B: the check of the 13th, the day after Livraison attendue and the sheets' date.
    const debut = Date.now();
    const r = psql(`begin;
update app.horloge set aujourd_hui = '2026-09-13', reel = false;
select app.job_relances();
select 'R:retard=' || c.id || ':' || coalesce((select string_agg(pour::text, ',' order by pour::text) from public.tache t
   where t.cmd_id = c.id and t.type = 'retard' and t.ouverte), '-')
  from public.commande c where c.id in ('${V_PRIS}', '${V_LIBRE}') order by c.id;
select 'R:fiche=' || l.ref_fournisseur || ':' || coalesce((select string_agg(pour::text, ',') from public.tache t
   where t.ligne_id = l.id and t.type = 'relance_fiche' and t.ouverte), '-')
  from public.ligne l where l.cmd_id = '${V_FICHES}' order by l.ref_fournisseur;
rollback;`);
    const duree = Date.now() - debut;
    await clic;
    const lignes = r
      .split('\n')
      .map((x) => x.trim())
      .filter((x) => x.startsWith('R:'))
      .map((x) => x.slice(2));
    expect(lignes).toEqual([
      `retard=${V_PRIS}:-`,
      `retard=${V_LIBRE}:Karol,Lukasz`,
      'fiche=ZZ V LIBRE:Karol',
      'fiche=ZZ V PRISE:-',
    ]);
    // SKIP LOCKED: the check did not queue behind the click.
    expect(duree).toBeLessThan(2000);
  }, 30_000);
});
