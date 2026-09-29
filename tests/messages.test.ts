/**
 * Wave 14 P1-11: the confirmation toasts that promise a task. Each text is tied to what its
 * RPC really writes, through the local database in a rolled-back transaction (the
 * tests/horloge.test.ts harness), and each screen is checked to use the helper instead of
 * the mockup's literal.
 *
 *   step 18 card: "Message Slack à LUMECAV (ligne Saad), information seule : pas de tâche,
 *                 LUMECAV voit la commande sur Colis (règle du 21/09)";
 *   step 48 / 67: "tâche chez LUMECAV et chez Karol : Karol n'est dans la boucle que pour un
 *                 retour (décision du 18/09)"; a task for LUMECAV alone otherwise.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { abonner } from '@/components/toastStore';
import {
  LIGNES_DEJA_VALIDEES,
  MESSAGE_DEBLOQUE,
  exigerLigneTouchee,
  messageErreur,
  messageExpedie,
  messageLitigeTranche,
  messageVerifierCloture,
} from '@/domain/messages';
import { surEchecBrouillon } from '@/hooks/commandes';
import { queryClient } from '@/lib/queryClient';

const LUKASZ = '11111111-1111-4111-8111-111111111111';
const KAROL = '22222222-2222-4222-8222-222222222222';

describe('the texts', () => {
  it('step 18: Expédié promises no task', () => {
    expect(messageExpedie('CMD-2026-014')).toBe('CMD-2026-014 : Expédié. LUMECAV la voit sur Colis (pas de tâche)');
    expect(messageExpedie('CMD-2026-014')).not.toMatch(/tâche dans le Mon poste/);
  });

  it('steps 48 and 67: Karol is named on Retour fournisseur only', () => {
    expect(messageLitigeTranche('AMN', 'Prêt à produire')).toBe('AMN : Prêt à produire, tâche dans le Mon poste de LUMECAV');
    expect(messageLitigeTranche('AMN', 'Problème fournisseur')).toBe(
      'AMN : Problème fournisseur, tâche dans le Mon poste de LUMECAV',
    );
    expect(messageLitigeTranche('AMN', 'Retour fournisseur')).toBe(
      'AMN : Retour fournisseur, tâches dans le Mon poste de LUMECAV et Karol',
    );
  });

  it('step 80: a new product sent back without its name says who unblocks the closure', () => {
    expect(messageLitigeTranche('NEW', 'Retour fournisseur', true)).toBe(
      'NEW : Retour fournisseur, tâches dans le Mon poste de LUMECAV et Karol. Nom à valider par Gauthier avant la clôture',
    );
    // Only on a return: the other rulings leave the naming where it was.
    expect(messageLitigeTranche('NEW', 'Prêt à produire', true)).toBe('NEW : Prêt à produire, tâche dans le Mon poste de LUMECAV');
  });

  it('no text claims a Slack went out', () => {
    for (const t of [
      messageExpedie('X'),
      messageLitigeTranche('X', 'Retour fournisseur', true),
      MESSAGE_DEBLOQUE,
      LIGNES_DEJA_VALIDEES,
    ]) {
      expect(t).not.toMatch(/Slack/i);
    }
  });

  it('F8: a draft write that touched nothing is an error, one that touched its row is not', () => {
    expect(() => exigerLigneTouchee([])).toThrow(LIGNES_DEJA_VALIDEES);
    expect(() => exigerLigneTouchee(null)).toThrow(LIGNES_DEJA_VALIDEES);
    expect(() => exigerLigneTouchee([{ id: 'x' }])).not.toThrow();
  });

  it('a failed write says the server s words, whether it threw an Error or a PostgREST object', () => {
    expect(messageErreur(new Error(LIGNES_DEJA_VALIDEES), 'X')).toBe(LIGNES_DEJA_VALIDEES);
    expect(messageErreur({ message: LIGNES_DEJA_VALIDEES, code: '42501' }, 'X')).toBe(LIGNES_DEJA_VALIDEES);
    expect(messageErreur({ code: '42501' }, 'Enregistrement impossible')).toBe('Enregistrement impossible');
    expect(messageErreur('texte', 'X')).toBe('X');
    expect(messageErreur(new Error(''), 'X')).toBe('X');
  });

  it('step 80: "Vérifier la clôture" says whether the order closed, and promises nothing otherwise', () => {
    expect(messageVerifierCloture('CMD-2026-014', 'Clôturée')).toBe('CMD-2026-014 : Clôturée');
    expect(messageVerifierCloture('CMD-2026-014', 'Réception en cours')).toBe('CMD-2026-014 : clôture pas encore possible');
    expect(messageVerifierCloture('CMD-2026-014', null)).toBe('CMD-2026-014 : clôture pas encore possible');
  });
});

describe('F8: a refused B3 draft write reaches the person', () => {
  it('surEchecBrouillon toasts the refusal and reloads that order', () => {
    const vus: (string | null)[] = [];
    const fin = abonner((m) => vus.push(m));
    const invalider = vi.spyOn(queryClient, 'invalidateQueries');
    try {
      surEchecBrouillon('CMD-ZZ-F8', { message: LIGNES_DEJA_VALIDEES, code: '42501' });
      expect(vus[0]).toBe(LIGNES_DEJA_VALIDEES);
      expect(invalider).toHaveBeenCalledWith({ queryKey: ['commande', 'CMD-ZZ-F8'] });
    } finally {
      fin();
      invalider.mockRestore();
    }
  });

  const hooks = readFileSync(new URL('../src/hooks/commandes.ts', import.meta.url), 'utf8');
  const corps = (nom: string) => {
    const debut = hooks.indexOf(`export function ${nom}(`);
    return hooks.slice(debut, hooks.indexOf('\n}\n', debut));
  };

  it('the three draft hooks call it on error, so a caller that never awaits still shows it', () => {
    expect(corps('useModifierLigneBrouillon')).toContain('onError: (e, a) => surEchecBrouillon(a.cmdId, e)');
    expect(corps('useSupprimerLigneBrouillon')).toContain('onError: (e, a) => surEchecBrouillon(a.cmdId, e)');
    expect(corps('useAjouterLigneBrouillon')).toContain('onError: (e, cmdId) => surEchecBrouillon(cmdId, e)');
  });

  it('screen C fires them with mutate, leaving no unhandled rejection behind', () => {
    const fiche = readFileSync(new URL('../src/screens/commandes/FicheCommande.tsx', import.meta.url), 'utf8');
    expect(fiche).not.toMatch(/void (modifierLigne|ajouterLigne)\.mutateAsync/);
    expect(fiche).toMatch(/modifierLigne\.mutate\(\{ id: l\.id, cmdId: c\.id, champs: patch \}\)/);
    expect(fiche).toMatch(/ajouterLigne\.mutate\(c\.id\)/);
  });
});

describe('step 80: the Clôturée step of the Parcours', () => {
  it('the Clôturée step promises no automatic closure, offers the check to G or H, and shows a failed read', () => {
    const etape = readFileSync(new URL('../src/screens/transverse/EcranEtape.tsx', import.meta.url), 'utf8');
    expect(etape).not.toContain('la clôture est automatique');
    expect(etape).toContain("'Aucun blocage trouvé.'");
    expect(etape).toContain("const peutVerifier = Boolean(cmdId) && (peutModifier('G') || peutModifier('H'));");
    expect(etape).toMatch(/\{peutVerifier \? \(\s*<Actions>\s*<Btn[\s\S]*?Vérifier la clôture/);
    expect(etape).toContain('toast(messageVerifierCloture(cmdId!, s))');
    expect(etape).toMatch(/enCours && attente\.error \?/);
  });
});

describe('the screens use them', () => {
  const fiche = readFileSync(new URL('../src/screens/commandes/FicheCommande.tsx', import.meta.url), 'utf8');
  const litiges = readFileSync(new URL('../src/screens/reception/Litiges.tsx', import.meta.url), 'utf8');

  it('no copy of the mockup literals is left', () => {
    expect(fiche).not.toContain('Expédié, tâche dans le Mon poste de LUMECAV');
    expect(fiche).not.toContain("'Débloquée : comparaisons recalculées");
    expect(litiges).not.toContain("', tâches dans le Mon poste de LUMECAV et Karol'");
  });

  it('each click toasts its helper', () => {
    expect(fiche).toMatch(/toast\(messageExpedie\(c\.id\)\)/);
    expect(fiche).toMatch(/toast\(MESSAGE_DEBLOQUE\)/);
    expect(litiges).toMatch(/toast\(messageLitigeTranche\(l\.ref_fournisseur, decision, /);
  });
});

/* ---------- what the RPCs write ---------- */

const ESSAI = `
create function pg_temp.essai(p_uid text, p_sql text) returns text language plpgsql as $f$
declare v text;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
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

function valeur(lignes: string[], cle: string): string | undefined {
  return lignes.find((l) => l.startsWith(cle + '='))?.slice(cle.length + 1);
}

const CMD = 'CMD-ZZ-MSG';
const L = '0732aaaa-0000-4000-8000-000000000001';

describe('the server writes what the text says', () => {
  it('c_expedier: one information message for LUMECAV, no task for anyone', () => {
    const r = sql(`
      insert into public.commande (id, date_creation, statut, fournisseur_id, mode, date_paiement)
      values ('${CMD}', '2026-09-01', 'Payé', 'f1', 'Devis', '2026-09-05');
      select 'R:exp=' || coalesce(pg_temp.essai('${KAROL}', $q$select public.c_expedier('${CMD}', 'TRK-1', null)::text$q$), '');
      select 'R:taches=' || count(*) from public.tache where cmd_id = '${CMD}';
      select 'R:notif=' || count(*) || '|' || coalesce(string_agg(coalesce(pour::text, 'null') || ':' || array_to_string(mention, ' '), ','), '')
        from public.notification where cmd_id = '${CMD}' and col = '18';`);
    expect(valeur(r, 'exp')).toBe('');
    expect(valeur(r, 'taches')).toBe('0');
    expect(valeur(r, 'notif')).toBe('1|null:@LUMECAV');
  });

  for (const [decision, attendu] of [
    ['Prêt à produire', 'LUMECAV'],
    ['Problème fournisseur', 'LUMECAV'],
    ['Retour fournisseur', 'Karol,LUMECAV'],
  ] as const) {
    it(`i_trancher ${decision}: tasks for ${attendu}, which is what the toast names`, () => {
      const r = sql(`
        insert into public.commande (id, date_creation, statut, fournisseur_id, mode) values ('${CMD}', '2026-09-01', 'Réception en cours', 'f1', 'Devis');
        insert into public.ligne (id, cmd_id, ref_fournisseur, quantite_kg, nouveau, presence, pret_a_produire, batch, categorie, ref_cbdoo)
        values ('${L}', '${CMD}', 'ZZ MSG', 1, 'non', 'présent', 'Litige', 'B-ZZ-MSG', 'Cher', 'ZZ-MSG');
        select 'R:t=' || coalesce(pg_temp.essai('${LUKASZ}', $q$select public.i_trancher('${L}', '${decision}', 'motif')::text$q$), '');
        select 'R:pour=' || string_agg(pour::text, ',' order by pour::text) from public.tache where ligne_id = '${L}' and type = 'litige_tranche' and ouverte;`);
      expect(valeur(r, 't')).toBe('');
      expect(valeur(r, 'pour')).toBe(attendu);
      const texte = messageLitigeTranche('ZZ MSG', decision);
      expect(texte.includes('Karol')).toBe(attendu.includes('Karol'));
      expect(texte.includes('LUMECAV')).toBe(true);
    });
  }
});
