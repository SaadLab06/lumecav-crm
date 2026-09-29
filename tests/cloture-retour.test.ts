/**
 * Migration 0733, wave 14 P1-10: an order whose new product is sent back to the supplier.
 *
 * The spec keeps the closure rule (step 80, Saad lane: "un Retour fournisseur d'un nouveau
 * produit sans Réf. CBDOO bloque la clôture"), so the order waits for Nom validé. What was
 * wrong around it:
 *   - once named, nothing closed the order: verifier_cloture ran only from the control, the
 *     ruling, the samples and Pas reçu, never from k_nom_valide, k_en_ligne or k_termine.
 *     The same gap kept every order with a new product Prêt à produire open after its sheet
 *     went En ligne (step 80: "la fiche produit doit être En ligne ou Terminé");
 *   - once closed that way, "Corriger le nom" could clear the Réf. CBDOO the closure was
 *     granted on.
 * k_nom_valide itself keeps its 0707 body (review fix): spec card 74 gives Gauthier a "Fiche
 * à rédiger" task on every named product, a returned one included, whichever click came
 * first.
 *
 * Every case runs in a transaction that is rolled back, like tests/horloge.test.ts. The
 * closure trigger is deferred to the end of the transaction (so it runs after the RPC that
 * moved the sheet), which a rolled-back test reaches with `set constraints all immediate`.
 */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { peutCloturer } from '@/domain/verdict';

const LUKASZ = '11111111-1111-4111-8111-111111111111';
const GAUTHIER = '44444444-4444-4444-8444-444444444444';

const ESSAI = `
create function pg_temp.essai(p_uid text, p_sql text) returns text language plpgsql as $f$
declare v text;
begin
  if p_uid <> 'postgres' then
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

/** Fires the deferred closure trigger inside the rolled-back transaction. */
const FIN_TX = 'set constraints all immediate;';

const CMD = 'CMD-ZZ-0733';
const L1 = '07330000-0000-4000-8000-000000000001';
const L2 = '07330000-0000-4000-8000-000000000002';

/** One new product in dispute, its sheet at Caractéristiques remplies, Gauthier's naming task open. */
function fixture(pretAProduire = 'Litige'): string {
  return `
insert into public.commande (id, date_creation, statut, fournisseur_id, mode) values ('${CMD}', '2026-09-01', 'Réception en cours', 'f1', 'Devis');
insert into public.ligne (id, cmd_id, ref_fournisseur, quantite_kg, nouveau, presence, pret_a_produire, batch, categorie)
values ('${L1}', '${CMD}', 'ZZ NOUVEAU', 1, 'oui', 'présent', '${pretAProduire}', 'B-ZZ-0733', 'Cher');
insert into public.fiche_produit (ligne_id, statut, statut_depuis) values ('${L1}', 'Caractéristiques remplies', '2026-09-12');
insert into public.tache (pour, titre, type, cmd_id, ligne_id, date) values ('Gauthier', 'Nom à valider ZZ NOUVEAU', 'nom', '${CMD}', '${L1}', '2026-09-12');`;
}

const ETAT = (cle: string) => `
select 'R:${cle}=' || (select statut from public.commande where id = '${CMD}')
  || '|' || coalesce((select string_agg(type || ':' || pour, ',' order by type, pour::text) from public.tache
                       where cmd_id = '${CMD}' and ouverte and pour = 'Gauthier'), '-');`;

const TRANCHER_RETOUR = essai('trancher', LUKASZ, `select public.i_trancher('${L1}', 'Retour fournisseur', 'moisi')::text`);
const NOMMER = (ref: string) => essai('nom', GAUTHIER, `select public.k_nom_valide('${L1}', '${ref}')::text`);

describe('0733 Retour fournisseur d un nouveau produit', () => {
  it('Retour fournisseur : la commande attend le nom (étape 80), Gauthier garde sa tâche nom', () => {
    const r = sql(`${fixture()} ${TRANCHER_RETOUR} ${FIN_TX} ${ETAT('apres')}`);
    expect(valeur(r, 'trancher')).toBe('');
    expect(valeur(r, 'apres')).toBe('Réception en cours|nom:Gauthier');
  });

  it('Nom validé clôture la commande ; Gauthier reçoit Fiche à rédiger comme sur toute ligne (carte 74)', () => {
    const r = sql(`${fixture()} ${TRANCHER_RETOUR} ${NOMMER('zz-retour-0733')}
      ${FIN_TX} ${ETAT('apres')}
      select 'R:ref=' || ref_cbdoo from public.ligne where id = '${L1}';
      select 'R:msg=' || coalesce(pour::text, 'null') || '|' || coalesce(tache_type, 'null') || '|' || array_to_string(lignes, ' / ')
        from public.notification where ligne_id = '${L1}' and col = '74';
      select 'R:cloture=' || count(*) from public.journal where cmd_id = '${CMD}' and col = '80' and nouvelle = 'Clôturée';`);
    expect(valeur(r, 'nom')).toBe('');
    expect(valeur(r, 'ref')).toBe('ZZ-RETOUR-0733');
    expect(valeur(r, 'apres')).toBe('Clôturée|fiche:Gauthier');
    expect(valeur(r, 'msg')).toBe('Gauthier|fiche|Nom validé : ZZ-RETOUR-0733. Gauthier, fiche à rédiger');
    expect(valeur(r, 'cloture')).toBe('1');
  });

  it('le nom validé avant la décision de Lukasz finit dans le même état que l ordre inverse', () => {
    const r = sql(`${fixture()} ${NOMMER('zz-avant-0733')}
      ${FIN_TX} ${ETAT('litige')}
      ${TRANCHER_RETOUR} ${ETAT('apres')}
      select 'R:cloture=' || count(*) from public.journal where cmd_id = '${CMD}' and col = '80' and nouvelle = 'Clôturée';`);
    expect(valeur(r, 'nom')).toBe('');
    // Named while still in dispute: the dispute holds the order, the page task is open.
    expect(valeur(r, 'litige')).toBe('Réception en cours|fiche:Gauthier');
    expect(valeur(r, 'trancher')).toBe('');
    expect(valeur(r, 'apres')).toBe('Clôturée|fiche:Gauthier');
    expect(valeur(r, 'cloture')).toBe('1');
  });

  it('le même clic sur un nouveau produit Prêt à produire ouvre la tâche Fiche à rédiger, et la commande attend En ligne', () => {
    const r = sql(`${fixture('Prêt à produire')} ${NOMMER('zz-pret-0733')}
      ${FIN_TX} ${ETAT('apres')}
      select 'R:msg=' || coalesce(pour::text, 'null') || '|' || tache_type || '|' || array_to_string(lignes, ' / ')
        from public.notification where ligne_id = '${L1}' and col = '74';`);
    expect(valeur(r, 'nom')).toBe('');
    expect(valeur(r, 'apres')).toBe('Réception en cours|fiche:Gauthier');
    expect(valeur(r, 'msg')).toBe('Gauthier|fiche|Nom validé : ZZ-PRET-0733. Gauthier, fiche à rédiger');
  });

  it('un nouveau produit Prêt à produire : la commande se clôture quand la fiche passe En ligne', () => {
    const r = sql(`${fixture('Prêt à produire')}
      update public.ligne set ref_cbdoo = 'ZZ-PRET-0733' where id = '${L1}';
      update public.fiche_produit set statut = 'Photos OK' where ligne_id = '${L1}';
      ${FIN_TX} ${ETAT('photos')}
      update public.fiche_produit set statut = 'En ligne' where ligne_id = '${L1}';
      ${FIN_TX} ${ETAT('en_ligne')}`);
    expect(valeur(r, 'photos')).toBe('Réception en cours|nom:Gauthier');
    expect(valeur(r, 'en_ligne')?.split('|')[0]).toBe('Clôturée');
  });

  it('le retour nommé ne clôture pas tant qu une autre ligne attend', () => {
    const r = sql(`${fixture()}
      insert into public.ligne (id, cmd_id, ref_fournisseur, quantite_kg, nouveau, presence) values ('${L2}', '${CMD}', 'ZZ AUTRE', 1, 'non', 'absent');
      ${TRANCHER_RETOUR} ${NOMMER('zz-retour-0733')}
      ${FIN_TX} ${ETAT('apres')}`);
    expect(valeur(r, 'apres')).toBe('Réception en cours|fiche:Gauthier');
  });

  it('k_nom_valide garde ses refus : nom déjà utilisé, rôle sans O', () => {
    const r = sql(`${fixture()}
      insert into public.reference (ref_cbdoo) values ('ZZ-PRIS-0733');
      insert into public.sachet (id, ref_cbdoo, poids_g, lieu) values ('ZZ-0733-S1', 'ZZ-PRIS-0733', 250, 'Vide');
      ${essai('pris', GAUTHIER, `select public.k_nom_valide('${L1}', 'ZZ-PRIS-0733')::text`)}
      ${essai('karol', '22222222-2222-4222-8222-222222222222', `select public.k_nom_valide('${L1}', 'ZZ-AUTRE')::text`)}`);
    expect(valeur(r, 'pris')).toBe('ERR:P0001:Nouveau nom déjà utilisé comme Réf. CBDOO : refusé');
    expect(valeur(r, 'karol')).toMatch(/^ERR:P0001:(Non autorisé|Réservé)/);
  });
});

describe('0733 Corriger le nom après une clôture', () => {
  const CORRIGER = essai('corriger', GAUTHIER, `select public.k_corriger_fiche('${L1}', 'Caractéristiques remplies')::text`);
  const LIGNE = (cle: string) => `
select 'R:${cle}=' || coalesce((select ref_cbdoo from public.ligne where id = '${L1}'), 'null')
  || '|' || (select statut from public.fiche_produit where ligne_id = '${L1}')
  || '|' || (select statut from public.commande where id = '${CMD}');`;

  it('refusé sur la commande que ce nom a clôturée : la Réf. CBDOO reste', () => {
    const r = sql(`${fixture()} ${TRANCHER_RETOUR} ${NOMMER('zz-retour-0733')} ${FIN_TX}
      ${CORRIGER} ${LIGNE('apres')}`);
    expect(valeur(r, 'corriger')).toBe('ERR:P0001:Commande clôturée : correction impossible');
    expect(valeur(r, 'apres')).toBe('ZZ-RETOUR-0733|Nom validé|Clôturée');
  });

  it('toujours permis sur une commande ouverte : le nom repart à valider', () => {
    const r = sql(`${fixture('Prêt à produire')} ${NOMMER('zz-pret-0733')} ${FIN_TX}
      ${CORRIGER} ${LIGNE('apres')}`);
    expect(valeur(r, 'corriger')).toBe('');
    expect(valeur(r, 'apres')).toBe('null|Caractéristiques remplies|Réception en cours');
  });

  it('les deux autres corrections restent permises sur la commande clôturée (étape 80 ne les lit pas)', () => {
    const r = sql(`${fixture()} ${TRANCHER_RETOUR} ${NOMMER('zz-retour-0733')} ${FIN_TX}
      update public.fiche_produit set statut = 'Fiche rédigée' where ligne_id = '${L1}';
      ${essai('corriger', GAUTHIER, `select public.k_corriger_fiche('${L1}', 'Nom validé')::text`)}
      ${LIGNE('apres')}`);
    expect(valeur(r, 'corriger')).toBe('');
    expect(valeur(r, 'apres')).toBe('ZZ-RETOUR-0733|Nom validé|Clôturée');
  });
});

describe('0733 la clôture différée tourne sous l identité de celui qui a cliqué', () => {
  it('au COMMIT de Gauthier : la ligne verifier_cloture de action_log est la sienne, et son Retour le dit', () => {
    // As PostgREST runs a call: the caller's claims and role for the whole transaction, the
    // deferred trigger firing at its end (here `set constraints all immediate`) still inside.
    const r = sql(`${fixture()} ${TRANCHER_RETOUR}
      select set_config('request.jwt.claims', json_build_object('sub', '${GAUTHIER}', 'role', 'authenticated', 'aal', 'aal2')::text, true);
      set local role authenticated;
      select public.k_nom_valide('${L1}', 'zz-jwt-0733');
      ${FIN_TX}
      reset role;
      select set_config('request.jwt.claims', '', true);
      select 'R:trace=' || coalesce(acteur::text, 'null') || '|' || coalesce(acteur_role::text, 'null') || '|' || coalesce(externe, 'null')
        from public.action_log where action = 'verifier_cloture' and scope_id = '${CMD}';
      ${ETAT('apres')}
      ${essai('retour', GAUTHIER, 'select public.retour()')}`);
    expect(valeur(r, 'apres')).toBe('Clôturée|fiche:Gauthier');
    expect(valeur(r, 'trace')).toBe(`${GAUTHIER}|Gauthier|la commande est clôturée automatiquement`);
    expect(valeur(r, 'retour')).toBe('ERR:P0001:Impossible: la commande est clôturée automatiquement');
  });
});

describe('"Vérifier la clôture" on an order stuck before 0733', () => {
  it('Karol (G) closes the order whose sheet was already Terminé; Gauthier (no G, no H) is refused', () => {
    // The sheet reached Terminé before the trigger existed: nothing re-checked the closure.
    // Inserted at Terminé, which the update trigger does not see (no lock on a shared table).
    const r = sql(`
      insert into public.commande (id, date_creation, statut, fournisseur_id, mode) values ('${CMD}', '2026-09-01', 'Réception en cours', 'f1', 'Devis');
      insert into public.ligne (id, cmd_id, ref_fournisseur, quantite_kg, nouveau, presence, pret_a_produire, ref_cbdoo, categorie)
      values ('${L1}', '${CMD}', 'ZZ BLOQUE', 1, 'oui', 'présent', 'Prêt à produire', 'ZZ-BLOQUE-0733', 'Cher');
      insert into public.fiche_produit (ligne_id, statut, statut_depuis) values ('${L1}', 'Terminé', '2026-09-12');
      ${ETAT('avant')}
      ${essai('gauthier', GAUTHIER, `select public.verifier_cloture_client('${CMD}')::text`)}
      ${essai('karol', '22222222-2222-4222-8222-222222222222', `select public.verifier_cloture_client('${CMD}')::text`)}
      ${ETAT('apres')}`);
    expect(valeur(r, 'avant')?.split('|')[0]).toBe('Réception en cours');
    expect(valeur(r, 'gauthier')).toBe('ERR:42501:Réservé à la réception de commande');
    expect(valeur(r, 'karol')).toBe('');
    expect(valeur(r, 'apres')?.split('|')[0]).toBe('Clôturée');
  });
});

describe('step 80: verifier_cloture and peutCloturer agree on nouveau, sheet by sheet', () => {
  it('oui, non and unknown, with no sheet, at Nom validé and En ligne', () => {
    const cas: { nouveau: 'oui' | 'non' | null; fiche: string | null }[] = [];
    for (const nouveau of ['oui', 'non', null] as const)
      for (const fiche of [null, 'Nom validé', 'En ligne']) cas.push({ nouveau, fiche });
    const id = (i: number) => `CMD-ZZ-0733-P${i}`;
    const ligne = (i: number) => `07330000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`;
    const r = sql(
      cas
        .map(
          (c, i) => `
insert into public.commande (id, date_creation, statut, fournisseur_id, mode) values ('${id(i)}', '2026-09-01', 'Réception en cours', 'f1', 'Devis');
insert into public.ligne (id, cmd_id, ref_fournisseur, quantite_kg, nouveau, presence, pret_a_produire, ref_cbdoo, categorie)
values ('${ligne(i)}', '${id(i)}', 'ZZ P${i}', 1, ${c.nouveau ? `'${c.nouveau}'` : 'null'}, 'présent', 'Prêt à produire', 'ZZ-P${i}', 'Cher');
${c.fiche ? `insert into public.fiche_produit (ligne_id, statut, statut_depuis) values ('${ligne(i)}', '${c.fiche}', '2026-09-12');` : ''}
select public.verifier_cloture('${id(i)}');
select 'R:${i}=' || statut from public.commande where id = '${id(i)}';`,
        )
        .join('\n'),
    );
    const sqlDit = cas.map((_c, i) => valeur(r, String(i)) === 'Clôturée');
    const tsDit = cas.map((c) =>
      peutCloturer(
        { id: 'x', statut: 'Réception en cours' },
        [{ pret_a_produire: 'Prêt à produire', ref_cbdoo: 'R', nouveau: c.nouveau, fiche_statut: c.fiche }],
        [],
      ),
    );
    expect(tsDit).toEqual(sqlDit);
    // What that means: a known old product needs no sheet; a new or unknown one needs En ligne.
    expect(sqlDit).toEqual([false, false, true, true, true, true, false, false, true]);
  });
});
