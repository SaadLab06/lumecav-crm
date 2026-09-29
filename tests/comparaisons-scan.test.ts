/**
 * Migration 0734, wave 14 P3-3 (a) and (b).
 *
 * (a) The 3 comparisons of step 8 freeze the last known purchase price at the Valider des
 *     lignes click, as the mockup's calcComparaisons does (`dernier`), instead of screen C
 *     re-deriving it from the lines of today. Débloquer recomputes them (spec step 10: "Les
 *     3 comparaisons recalculées"), which the toast already claimed.
 * (b) Scanning a bag from the box to the local warehouse clears the variety's "à
 *     recommander" and "derniers sachets" flags only when the bag belongs to a lot printed on
 *     or after the day the flag was raised: an old bag brought back during the "À ramener du
 *     box" routine is not a new lot. When it does clear them, the scan's Retour restores
 *     them and reopens the tasks it closed.
 *
 * Every case runs in a transaction that is rolled back, like tests/horloge.test.ts.
 */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const LUKASZ = '11111111-1111-4111-8111-111111111111';
const LUMECAV = '33333333-3333-4333-8333-333333333333';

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

/* ---------- (a) ---------- */

const F = 'f-zz-0734';
const A = 'CMD-ZZ-0734-A';
const B = 'CMD-ZZ-0734-B';
const FIX_A = `
insert into public.fournisseur (id, nom, iban) values ('${F}', 'ZZ Fournisseur 0734', 'FR76 0734');
insert into public.commande (id, date_creation, statut, fournisseur_id, mode) values ('${A}', '2026-08-01', 'Clôturée', '${F}', 'Devis');
insert into public.ligne (cmd_id, ref_fournisseur, quantite_kg, prix_achat_g, batch) values
  ('${A}', 'ZZ REF 0734', 2, 0.40, 'B-ZZ-0734-A'),
  ('${A}', 'ZZ MEME 0734', 2, 0.30, 'B-ZZ-0734-A2');
insert into public.commande (id, date_creation, statut, fournisseur_id, mode, fournisseur_lu, iban_lu, fournisseur_valide)
values ('${B}', '2026-09-10', 'Devis reçu', '${F}', 'Devis', 'ZZ Fournisseur 0734', 'FR76 AUTRE', true);
insert into public.ligne (cmd_id, ref_fournisseur, quantite_kg, prix_achat_g, created_at) values
  ('${B}', 'ZZ REF 0734', 2, 0.45, now()),
  ('${B}', 'ZZ MEME 0734', 1, 0.30, now() + interval '1 second'),
  ('${B}', 'ZZ JAMAIS 0734', 1, 0.50, now() + interval '2 seconds');`;

const PRIX = (cle: string) => `
select 'R:${cle}=' || string_agg((p ->> 'ref') || ':' || coalesce(trim_scale((p ->> 'dernier')::numeric)::text, 'null') || ':' || (p ->> 'res'), ',' order by p ->> 'ref')
  from public.commande c, jsonb_array_elements(c.comparaisons -> 'prix') p where c.id = '${B}';`;

describe('0734 (a) comparaisons figées au clic Valider des lignes', () => {
  it('b3 enregistre le dernier prix connu et le résultat de la même comparaison', () => {
    const r = sql(`${FIX_A}
      ${essai('b3', LUKASZ, `select public.b3_valider_lignes('${B}')::text`)}
      ${PRIX('prix')}
      select 'R:four=' || (comparaisons -> 'fournisseur' ->> 'res') || '|' || (comparaisons -> 'iban' ->> 'res')
        from public.commande where id = '${B}';
      select 'R:journal=' || nouvelle from public.journal where cmd_id = '${B}' and col = '8';`);
    expect(valeur(r, 'b3')).toBe('');
    expect(valeur(r, 'prix')).toBe('ZZ JAMAIS 0734:null:jamais acheté,ZZ MEME 0734:0.3:OK,ZZ REF 0734:0.4:écart');
    expect(valeur(r, 'four')).toBe('OK|écart');
    expect(valeur(r, 'journal')).toBe(
      'prix : ZZ REF 0734 : écart, ZZ MEME 0734 : OK, ZZ JAMAIS 0734 : jamais acheté · fournisseur : OK · IBAN : écart',
    );
  });

  it('corriger plus tard le prix de l achat précédent ne change pas la comparaison figée', () => {
    const r = sql(`${FIX_A}
      ${essai('b3', LUKASZ, `select public.b3_valider_lignes('${B}')::text`)}
      update public.ligne set prix_achat_g = 0.45 where cmd_id = '${A}' and ref_fournisseur = 'ZZ REF 0734';
      ${PRIX('prix')}`);
    expect(valeur(r, 'prix')).toBe('ZZ JAMAIS 0734:null:jamais acheté,ZZ MEME 0734:0.3:OK,ZZ REF 0734:0.4:écart');
  });

  it('Débloquer recalcule les 3 comparaisons (étape 10), et son inverse garde les anciennes', () => {
    const r = sql(`${FIX_A}
      ${essai('b3', LUKASZ, `select public.b3_valider_lignes('${B}')::text`)}
      update public.commande set probleme = '{"enCours": true, "caseEnCause": "iban", "commentaire": "IBAN"}'::jsonb where id = '${B}';
      update public.fournisseur set iban = 'FR76 AUTRE' where id = '${F}';
      ${essai('debloquer', LUKASZ, `select public.c_debloquer('${B}', 'IBAN corrigé sur la fiche')::text`)}
      select 'R:iban=' || (comparaisons -> 'iban' ->> 'res') || '|' || (comparaisons -> 'iban' ->> 'ref') from public.commande where id = '${B}';
      select 'R:journal=' || qui || '|' || nouvelle from public.journal where cmd_id = '${B}' and col = '10' and quoi = '3 comparaisons calculées';
      select 'R:inverse=' || (inverse -> 'set' -> 'comparaisons' -> 'iban' ->> 'res') || '|' || (inverse -> 'set' ? 'cases')
        from public.action_log where action = 'c_debloquer' and scope_id = '${B}';`);
    expect(valeur(r, 'debloquer')).toBe('');
    expect(valeur(r, 'iban')).toBe('OK|FR76 AUTRE');
    expect(valeur(r, 'journal')).toBe(
      'Automatique|prix : ZZ REF 0734 : écart, ZZ MEME 0734 : OK, ZZ JAMAIS 0734 : jamais acheté · fournisseur : OK · IBAN : OK',
    );
    expect(valeur(r, 'inverse')).toBe('écart|true');
  });
});

/* ---------- (b) ---------- */

const REF = 'ZZ-SCAN-0734';
const FIX_B = `
insert into public.reference (ref_cbdoo, a_recommander_le, derniers_sachets_le) values ('${REF}', '2026-09-10', '2026-09-10');
insert into public.sachet (id, ref_cbdoo, poids_g, lieu, imprime_le, batch) values
  ('ZZ-0734-VIEUX', '${REF}', 250, 'Au box', '2026-09-01', 'B-ZZ-OLD'),
  ('ZZ-0734-NEUF', '${REF}', 250, 'Au box', '2026-09-11', 'B-ZZ-NEW'),
  ('ZZ-0734-NUL', '${REF}', 250, 'Au box', null, 'B-ZZ-NUL');
insert into public.tache (pour, titre, type, ref, date) values
  ('Lukasz', 'À recommander ${REF}', 'recommander', '${REF}', '2026-09-10'),
  ('Karol', 'Réassort à prévoir ${REF}', 'recommander', '${REF}', '2026-09-10');`;

const DRAPEAUX = (cle: string) => `
select 'R:${cle}=' || coalesce((select a_recommander_le::text from public.reference where ref_cbdoo = '${REF}'), 'null')
  || '|' || coalesce((select derniers_sachets_le::text from public.reference where ref_cbdoo = '${REF}'), 'null')
  || '|' || coalesce((select string_agg(pour::text, ',' order by pour::text) from public.tache where ref = '${REF}' and type = 'recommander' and ouverte), '-');`;

describe('0734 (b) le scan au local ne retire les alertes que pour un nouveau lot', () => {
  it('un vieux sachet ramené du box (imprimé avant l alerte) garde les deux drapeaux et les tâches', () => {
    const r = sql(`${FIX_B}
      ${essai('scan', LUMECAV, `select public.m_scan_local('ZZ-0734-VIEUX')->>'message'`)}
      ${DRAPEAUX('apres')}`);
    expect(valeur(r, 'scan')).toBe('passé En stock local');
    expect(valeur(r, 'apres')).toBe('2026-09-10|2026-09-10|Karol,Lukasz');
  });

  it('un sachet sans date d impression ne compte pas comme un nouveau lot', () => {
    const r = sql(`${FIX_B}
      ${essai('scan', LUMECAV, `select public.m_scan_local('ZZ-0734-NUL')->>'message'`)}
      ${DRAPEAUX('apres')}`);
    expect(valeur(r, 'apres')).toBe('2026-09-10|2026-09-10|Karol,Lukasz');
  });

  it('un sachet du nouveau lot retire les drapeaux et les tâches ; son Retour les remet', () => {
    const r = sql(`${FIX_B}
      ${essai('scan', LUMECAV, `select public.m_scan_local('ZZ-0734-NEUF')->>'message'`)}
      ${DRAPEAUX('apres')}
      select 'R:journal=' || string_agg(quoi, ',' order by quoi) from public.journal where objet = 'Stock ${REF}';
      select app.appliquer_inverse((select inverse from public.action_log where action = 'm_scan_local' and scope_id = 'ZZ-0734-NEUF' order by id desc limit 1));
      ${DRAPEAUX('retour')}
      select 'R:sachet=' || lieu from public.sachet where id = 'ZZ-0734-NEUF';`);
    expect(valeur(r, 'scan')).toBe('passé En stock local');
    expect(valeur(r, 'apres')).toBe('null|null|-');
    expect(valeur(r, 'journal')).toBe('Bandeau derniers sachets retiré,Retirée de la liste à recommander');
    expect(valeur(r, 'retour')).toBe('2026-09-10|2026-09-10|Karol,Lukasz');
    expect(valeur(r, 'sachet')).toBe('Au box');
  });

  it('chaque drapeau suit sa propre date', () => {
    const r = sql(`${FIX_B}
      update public.reference set derniers_sachets_le = '2026-09-12' where ref_cbdoo = '${REF}';
      ${essai('scan', LUMECAV, `select public.m_scan_local('ZZ-0734-NEUF')->>'message'`)}
      ${DRAPEAUX('apres')}`);
    // Printed on the 11th: after the à recommander flag (10th), before the derniers sachets one (12th).
    expect(valeur(r, 'apres')).toBe('null|2026-09-12|-');
  });
});
