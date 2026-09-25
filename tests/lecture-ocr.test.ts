/**
 * 0719: real document reading. Supplier matching by normalised name (b1_creer_impl and
 * f_photo_etiquette) and c_facture_lue, the invoice double check driven by the OCR lines.
 *
 * Each case runs inside a transaction that is rolled back, through the local db container,
 * as tests/ref-a-proposer.test.ts does, so nothing is left in the seed. The caller is set
 * with request.jwt.claims, which is what auth.uid() and app.role() read.
 */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const LUKASZ = '11111111-1111-4111-8111-111111111111';
const KAROL = '22222222-2222-4222-8222-222222222222';
const LUMECAV = '33333333-3333-4333-8333-333333333333';

function en(uid: string): string {
  return `set local role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${uid}","role":"authenticated"}', true);`;
}
const POSTGRES = 'reset role;';

/** Runs `corps` in a rolled-back transaction; returns every output line prefixed `R:`. */
function sql(corps: string): string[] {
  const sortie = execFileSync(
    'docker',
    ['exec', '-i', 'supabase_db_Lumecav', 'psql', '-U', 'postgres', '-tA', '-q', '-v', 'ON_ERROR_STOP=1'],
    { input: `begin;\n${corps}\nrollback;\n`, encoding: 'utf8' },
  );
  return sortie
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.startsWith('R:'))
    .map((s) => s.slice(2));
}

/** b1_creer as Lukasz with the given read supplier name; returns the matched supplier id. */
function fournisseurDuDevis(nomLu: string): string {
  const nom = nomLu.replace(/'/g, "''");
  const [id] = sql(`${en(LUKASZ)}
    create temp table t_id on commit drop as
      select public.b1_creer('Devis', 'commande/x/devis/d.pdf', null, '${nom}', 100, null, null, false,
        '[{"ref_fournisseur":"Amnesia","quantite_kg":1,"prix_achat_g":0.4}]'::jsonb) as id;
    ${POSTGRES}
    select 'R:' || coalesce(c.fournisseur_id, '<aucun>') from public.commande c join t_id on t_id.id = c.id;`);
  return id ?? '';
}

describe('0719 correspondance fournisseur (b1_creer)', () => {
  it.each(['GREEN VALLEY SAS', 'green valley', 'Green Valley S.A.S.', 'Green  Valley, SARL'])(
    '%s trouve f1',
    (nom) => {
      expect(fournisseurDuDevis(nom)).toBe('f1');
    },
  );

  it('ALPINE HEMP GMBH trouve f2', () => {
    expect(fournisseurDuDevis('ALPINE HEMP GMBH')).toBe('f2');
  });

  it('un nom inconnu ne trouve rien', () => {
    expect(fournisseurDuDevis('Sunny Farms SL')).toBe('<aucun>');
    expect(fournisseurDuDevis('SAS')).toBe('<aucun>');
  });
});

describe('0719 correspondance fournisseur (f_photo_etiquette)', () => {
  function fournisseurEtiquette(exp: string): string {
    const [id] = sql(`${en(LUMECAV)}
      create temp table t_rec on commit drop as select public.f_nouvelle() as id;
      select public.f_photo_etiquette((select id from t_rec), 'reception/x/photo_etiquette/e.jpg', 'ok', '${exp}', 'CHRONOPOST');
      ${POSTGRES}
      select 'R:' || coalesce(r.fournisseur_id, '<aucun>') from public.reception r join t_rec on t_rec.id = r.id;`);
    return id ?? '';
  }

  it('Green Valley S.A.S. et le nom nu trouvent f1', () => {
    expect(fournisseurEtiquette('Green Valley S.A.S.')).toBe('f1');
    expect(fournisseurEtiquette('GREEN VALLEY')).toBe('f1');
  });

  it('HEMP LOGISTICS BV reste inconnu', () => {
    expect(fournisseurEtiquette('HEMP LOGISTICS BV')).toBe('<aucun>');
  });
});

/*
 * c_facture_lue on the seed order CMD-2026-013 (Expédié, one line Tarmac 8 kg at 0.42 €/g).
 * A second quote line (Amnesia 5 kg at 0.45) is added inside the transaction so one call can
 * carry a quantity gap and a price gap at once.
 */
const CMD = 'CMD-2026-013';
const PREPARER = `insert into public.ligne (cmd_id, ref_fournisseur, quantite_kg, prix_achat_g, version)
  values ('${CMD}', 'Amnesia', 5, 0.45, 0);`;
const CONFORME = `'[{"ref":"TARMAC","q":8,"p":0.42},{"ref":"Amnésia","q":5.0,"p":0.45}]'::jsonb`;
const ECART = `'[{"ref":"Tarmac","q":7.5,"p":0.42},{"ref":"Amnesia","q":5,"p":0.47}]'::jsonb`;

function facture(lignes: string, illisible = false, date = "'2026-09-10'"): string {
  return `select public.c_facture_lue('${CMD}', 'commande/${CMD}/facture/f.pdf', ${date}, ${lignes}, ${illisible});`;
}

const ETAT = `
  select 'R:cmd=' || coalesce(double_check, '') || '|date=' || coalesce(date_facture::text, '') || '|fichier=' || coalesce(facture_fichier, '')
    from public.commande where id = '${CMD}';
  select 'R:ligne=' || ref_fournisseur || '=' || coalesce(double_check, '') || '|present=' || coalesce(facture_presente, '')
    from public.ligne where cmd_id = '${CMD}' order by ref_fournisseur;
  select 'R:taches=' || pour || '=' || count(*) from public.tache
   where ouverte and cmd_id = '${CMD}' and type = 'ecart' group by pour order by pour;
  select 'R:ouvertes=' || count(*) from public.tache where ouverte and cmd_id = '${CMD}' and type = 'ecart';`;

describe('0719 c_facture_lue', () => {
  it('une facture conforme donne OK et Facture présente = Oui', () => {
    const r = sql(`${PREPARER} ${en(KAROL)} ${facture(CONFORME)} ${POSTGRES} ${ETAT}`);
    expect(r).toContain(`cmd=OK|date=2026-09-10|fichier=commande/${CMD}/facture/f.pdf`);
    expect(r).toContain('ligne=Amnesia=OK|present=Oui');
    expect(r).toContain('ligne=Tarmac=OK|present=Oui');
    expect(r).toContain('ouvertes=0');
  });

  it("un écart de quantité et un écart de prix donnent l'écart et les tâches de Karol et Lukasz, puis une facture conforme les ferme", () => {
    const r = sql(`${PREPARER} ${en(KAROL)} ${facture(ECART)} ${POSTGRES} ${ETAT}
      select 'R:---';
      ${en(KAROL)} ${facture(CONFORME)} ${POSTGRES} ${ETAT}`);
    const i = r.indexOf('---');
    const avant = r.slice(0, i);
    const apres = r.slice(i + 1);

    expect(avant).toContain('cmd=écart|date=2026-09-10|fichier=commande/' + CMD + '/facture/f.pdf');
    const qte = avant.find((l) => l.startsWith('ligne=Tarmac='));
    const prix = avant.find((l) => l.startsWith('ligne=Amnesia='));
    expect(JSON.parse(qte!.split('=')[2]!.split('|')[0]!)).toEqual({ champ: 'Quantité commandée (kg)', devis: 8, facture: 7.5 });
    expect(JSON.parse(prix!.split('=')[2]!.split('|')[0]!)).toEqual({ champ: "Prix d'achat / g", devis: 0.45, facture: 0.47 });
    expect(avant).toContain('taches=Karol=2');
    expect(avant).toContain('taches=Lukasz=2');

    expect(apres).toContain(`cmd=OK|date=2026-09-10|fichier=commande/${CMD}/facture/f.pdf`);
    expect(apres).toContain('ouvertes=0');
  });

  it('une ligne du devis absente de la facture est un écart de quantité à 0', () => {
    const r = sql(`${PREPARER} ${en(KAROL)} ${facture(`'[{"ref":"Tarmac","q":8,"p":0.42}]'::jsonb`)} ${POSTGRES} ${ETAT}`);
    expect(r).toContain('cmd=écart|date=2026-09-10|fichier=commande/' + CMD + '/facture/f.pdf');
    const l = r.find((x) => x.startsWith('ligne=Amnesia='));
    expect(JSON.parse(l!.split('=')[2]!.split('|')[0]!)).toMatchObject({ devis: 5, facture: 0 });
  });

  it('illisible: pas de date, double check illisible, puis Karol saisit la date à la main', () => {
    const r = sql(`${PREPARER} ${en(KAROL)} ${facture("'[]'::jsonb", true, 'null')} ${POSTGRES} ${ETAT}
      select 'R:---';
      ${en(KAROL)} select public.c_date_facture_manuelle('${CMD}', '2026-09-11'); ${POSTGRES} ${ETAT}`);
    const i = r.indexOf('---');
    expect(r.slice(0, i)).toContain(`cmd=illisible|date=|fichier=commande/${CMD}/facture/f.pdf`);
    expect(r.slice(0, i)).toContain('ligne=Tarmac=|present=Oui');
    expect(r.slice(i + 1)).toContain(`cmd=illisible|date=2026-09-11|fichier=commande/${CMD}/facture/f.pdf`);
  });

  it('une liste de lignes vide suit aussi le chemin illisible', () => {
    const r = sql(`${en(KAROL)} ${facture("'[]'::jsonb")} ${POSTGRES} ${ETAT}`);
    expect(r).toContain(`cmd=illisible|date=|fichier=commande/${CMD}/facture/f.pdf`);
  });

  it('refuse un rôle sans droit de modifier C', () => {
    expect(() => sql(`${en(LUMECAV)} ${facture(CONFORME)}`)).toThrow();
  });

  // docs/review-ocr.md O-2: Retour after c_facture_lue. It used to be refused every time
  // ("quelqu'un d'autre a agi depuis") because one click bumped the order's version 3 times.
  it('Retour après une facture conforme remet la commande et les lignes comme avant', () => {
    const r = sql(`${PREPARER} ${ETAT} select 'R:---';
      ${en(KAROL)} ${facture(CONFORME)} select public.retour(); ${POSTGRES} ${ETAT}`);
    const i = r.indexOf('---');
    expect(r.slice(i + 1)).toEqual(r.slice(0, i));
  });

  it('Retour après une facture qui en remplace une autre rend la lecture précédente', () => {
    const r = sql(`${PREPARER} ${en(KAROL)} ${facture(CONFORME)} ${POSTGRES} ${ETAT} select 'R:---';
      ${en(KAROL)} ${facture("'[]'::jsonb", true, 'null')} select public.retour(); ${POSTGRES} ${ETAT}`);
    const i = r.indexOf('---');
    expect(r.slice(i + 1)).toEqual(r.slice(0, i));
    expect(r.slice(i + 1)).toContain(`cmd=OK|date=2026-09-10|fichier=commande/${CMD}/facture/f.pdf`);
  });

  it('Retour marche aussi après c_facture (mode démo), même défaut corrigé', () => {
    const r = sql(`${ETAT} select 'R:---';
      ${en(KAROL)} select public.c_facture('${CMD}', 'conforme'); select public.retour(); ${POSTGRES} ${ETAT}`);
    const i = r.indexOf('---');
    expect(r.slice(i + 1)).toEqual(r.slice(0, i));
  });

  it('Retour est refusé après un écart, le message Slack est parti', () => {
    expect(() => sql(`${PREPARER} ${en(KAROL)} ${facture(ECART)} select public.retour();`)).toThrow(/Slack est parti/);
  });

  it("n'est exécutable ni par anon ni par public", () => {
    const [acl] = sql(`select 'R:' || array_to_string(proacl, ',') from pg_proc
      where oid = 'public.c_facture_lue(text,text,date,jsonb,boolean)'::regprocedure;`);
    expect(acl).toMatch(/authenticated=X/);
    expect(acl).not.toMatch(/(^|,)=X|anon=X/);
  });
});
