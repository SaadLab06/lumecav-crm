/**
 * deploy/n8n/workflows/slack-envoi.json, the n8n half of the Slack drain (migration 0730,
 * docs/gaps.md P0-1). No n8n here: the file is read as data, its node chain and options are
 * pinned, and the two expressions that build requests are evaluated on sample inputs, the
 * way n8n would, so a wrong field name or a loose `ok` check fails here and not on the VPS.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// @types/node is not installed (tests/node-shim.d.ts declares the few Node APIs the tests
// use); node:vm is loaded through a non-literal specifier, with the one signature needed.
const NODE_VM = 'node:vm';
const { runInNewContext } = (await import(/* @vite-ignore */ NODE_VM)) as {
  runInNewContext: (code: string, contexte: Record<string, unknown>, options: { timeout: number }) => unknown;
};

interface Noeud {
  name: string;
  type: string;
  typeVersion: number;
  onError?: string;
  parameters: Record<string, unknown> & { options?: Record<string, unknown> };
  credentials?: Record<string, { id: string; name: string }>;
}
interface Workflow {
  id: string;
  name: string;
  active: boolean;
  settings: Record<string, unknown>;
  nodes: Noeud[];
  connections: Record<string, { main: { node: string }[][] }>;
}

const brut = readFileSync(new URL('../deploy/n8n/workflows/slack-envoi.json', import.meta.url), 'utf8');
const installeur = readFileSync(new URL('../deploy/slack-install.sh', import.meta.url), 'utf8');
const wf = JSON.parse(brut) as Workflow;
const migration = readFileSync(new URL('../supabase/migrations/0730_slack_envoi.sql', import.meta.url), 'utf8');

function noeud(nom: string): Noeud {
  const n = wf.nodes.find((x) => x.name === nom);
  if (!n) throw new Error(`noeud absent : ${nom}`);
  return n;
}

/**
 * Evaluates an n8n `={{ ... }}` expression from the workflow file in a separate V8 context
 * holding only `$json` and a `$('Nom').item.json` lookup, as n8n's expression sandbox does.
 */
function evaluer(expression: unknown, json: unknown, reserve: Record<string, unknown> = {}): unknown {
  const texte = String(expression);
  expect(texte.startsWith('={{') && texte.endsWith('}}')).toBe(true);
  const dollar = (nom: string) => {
    if (nom !== 'Réserver') throw new Error(`noeud inattendu dans l'expression : ${nom}`);
    return { item: { json: reserve } };
  };
  return runInNewContext(`(${texte.slice(3, -2)})`, { $json: json, $: dollar }, { timeout: 1000 });
}

/** Argument names of `create or replace function <nom>(`, in order. */
function arguments_(nom: string): string[] {
  const debut = migration.indexOf(`create or replace function ${nom}(`);
  expect(debut).toBeGreaterThanOrEqual(0);
  const liste = migration.slice(migration.indexOf('(', debut) + 1, migration.indexOf(')', debut));
  return liste.split(',').map((a) => a.trim().split(/\s+/)[0] ?? '');
}

describe('slack-envoi.json : forme', () => {
  it('se lit, est livré inactif, ne garde pas les exécutions réussies', () => {
    expect(wf.id).toMatch(/^[A-Za-z0-9]{16}$/);
    expect(wf.active).toBe(false);
    expect(wf.settings.executionOrder).toBe('v1');
    expect(wf.settings.saveDataSuccessExecution).toBe('none');
  });

  it('enchaîne Chaque minute > Réserver > À envoyer ? > Slack > Marquer, sans noeud Code', () => {
    const suite = (nom: string, sortie = 0) => wf.connections[nom]?.main[sortie]?.map((c) => c.node) ?? [];
    expect(suite('Chaque minute')).toEqual(['Réserver']);
    expect(suite('Réserver')).toEqual(['À envoyer ?']);
    expect(suite('À envoyer ?', 0)).toEqual(['Slack chat.postMessage']);
    expect(suite('À envoyer ?', 1)).toEqual([]);
    expect(suite('Slack chat.postMessage')).toEqual(['Marquer']);
    expect(wf.nodes.map((n) => n.type).sort()).toEqual([
      'n8n-nodes-base.httpRequest',
      'n8n-nodes-base.httpRequest',
      'n8n-nodes-base.httpRequest',
      'n8n-nodes-base.if',
      'n8n-nodes-base.scheduleTrigger',
    ]);
    expect(noeud('Chaque minute').parameters.rule).toEqual({ interval: [{ field: 'minutes', minutesInterval: 1 }] });
  });

  it('appelle le drain par la passerelle interne, avec la seule identité lumecav-notif-api', () => {
    for (const [nom, rpc] of [['Réserver', 'notif_reserver'], ['Marquer', 'notif_marquer']] as const) {
      const n = noeud(nom);
      expect(n.parameters.method).toBe('POST');
      expect(n.parameters.url).toBe(`http://kong:8000/rest/v1/rpc/${rpc}`);
      expect(n.parameters.authentication).toBe('genericCredentialType');
      expect(n.parameters.genericAuthType).toBe('httpCustomAuth');
      expect(n.credentials).toEqual({ httpCustomAuth: { id: 'LumecavNotifApi1', name: 'lumecav-notif-api' } });
    }
    expect(JSON.parse(String(noeud('Réserver').parameters.jsonBody))).toEqual({ p_max: 20 });
  });

  it('poste sur chat.postMessage avec le jeton du bot, une requête toutes les 1,1 s, sans jamais casser la boucle', () => {
    const n = noeud('Slack chat.postMessage');
    expect(n.parameters.url).toBe('https://slack.com/api/chat.postMessage');
    expect(n.parameters.authentication).toBe('predefinedCredentialType');
    expect(n.parameters.nodeCredentialType).toBe('slackApi');
    expect(n.credentials).toEqual({ slackApi: { id: 'LumecavSlackBot1', name: 'slack-bot' } });
    expect(n.parameters.options?.batching).toEqual({ batch: { batchSize: 1, batchInterval: 1100 } });
    expect(n.parameters.options?.response).toEqual({ response: { neverError: true } });
    expect(n.onError).toBe('continueRegularOutput');
  });

  it("ne contient aucun secret : ni jeton Slack, ni JWT, ni mot de passe, ni en-tête d'authentification", () => {
    expect(brut).not.toMatch(/xox[abprs]-/);
    expect(brut).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/);
    expect(brut).not.toMatch(/Bearer\s/);
    expect(brut).not.toMatch(/"(password|apikey|accessToken|token)"\s*:/i);
  });
});

describe('slack-envoi.json : expressions, évaluées comme n8n', () => {
  const slack = noeud('Slack chat.postMessage').parameters.jsonBody;
  const marquer = noeud('Marquer').parameters.jsonBody;

  it('lit les colonnes que public.notif_reserver renvoie, et passe les arguments de public.notif_marquer', () => {
    const colonnes = migration.match(/function public\.notif_reserver\([^)]*\)\s+returns table \(([^)]*)\)/)?.[1] ?? '';
    const noms = colonnes.split(',').map((c) => c.trim().split(/\s+/)[0]);
    expect(noms).toEqual(['id', 'channel', 'texte', 'thread_ts', 'racine']);
    for (const c of ['channel', 'texte', 'thread_ts']) expect(String(slack)).toContain(`$json.${c}`);
    expect(String(marquer)).toContain("$('Réserver').item.json.id");
    expect(arguments_('public.notif_reserver')).toEqual(['p_max']);
    const corps = JSON.parse(String(evaluer(marquer, { ok: true, ts: '1.2', channel: 'C1' }, { id: 'x' })));
    expect(Object.keys(corps)).toEqual(arguments_('public.notif_marquer'));
  });

  it('message racine : pas de thread_ts ; réponse : le thread_ts ; jamais de dépliage de lien', () => {
    const racine = JSON.parse(String(evaluer(slack, { id: 'x', channel: 'C0PROD001', texte: '*Amnesia*', thread_ts: null, racine: true })));
    expect(racine).toEqual({ channel: 'C0PROD001', text: '*Amnesia*', unfurl_links: false, unfurl_media: false });
    const reponse = JSON.parse(String(evaluer(slack, { id: 'y', channel: 'C0PROD001', texte: 'Fiche close', thread_ts: '1700000000.000100', racine: false })));
    expect(reponse.thread_ts).toBe('1700000000.000100');
  });

  it("Slack ok : envoyé avec ts et canal ; ok false, ok 'true' en texte, ou erreur réseau : échec avec la raison", () => {
    const m = (json: unknown) => JSON.parse(String(evaluer(marquer, json, { id: 'a7300000-0000-4000-8000-000000000001' })));
    expect(m({ ok: true, ts: '1700000000.000100', channel: 'C0STOCK01' })).toEqual({
      p_id: 'a7300000-0000-4000-8000-000000000001', p_ok: true, p_ts: '1700000000.000100', p_channel: 'C0STOCK01', p_erreur: null,
    });
    expect(m({ ok: false, error: 'not_in_channel' })).toMatchObject({ p_ok: false, p_ts: null, p_channel: null, p_erreur: 'not_in_channel' });
    expect(m({ ok: 'true', ts: '1.2', channel: 'C1' })).toMatchObject({ p_ok: false });
    expect(m({ error: { message: 'connect ECONNREFUSED' } })).toMatchObject({ p_ok: false, p_erreur: 'http : connect ECONNREFUSED' });
    expect(m({})).toMatchObject({ p_ok: false, p_erreur: 'http : {}' });
  });
});

describe('deploy/slack-install.sh : accordé au workflow', () => {
  /** The script without its closing heredoc of instructions (printed, never run). */
  const execute = installeur.slice(0, installeur.indexOf("cat <<'TXT'"));
  /** The same, comment lines dropped: what bash actually runs. */
  const code = execute
    .split('\n')
    .filter((l) => !/^\s*#/.test(l))
    .join('\n');

  it('importe les credentials sous les identifiants et noms que le workflow référence', () => {
    const references = wf.nodes.flatMap((n) => Object.entries(n.credentials ?? {}).map(([type, c]) => ({ type, ...c })));
    expect(references.length).toBeGreaterThan(0);
    for (const c of references) {
      expect(execute, c.name).toContain(`"id": "${c.id}", "name": "${c.name}", "type": "${c.type}"`);
    }
  });

  it("remplace exactement l'adresse de passerelle du workflow, et publie ce workflow-là", () => {
    const urls = wf.nodes.map((n) => String(n.parameters.url ?? '')).filter((u) => u.includes('/rest/v1/'));
    expect(urls).toHaveLength(2);
    expect([...new Set(urls.map((u) => u.slice(0, u.indexOf('/rest/v1/'))))]).toEqual(['http://kong:8000']);
    expect(execute).toContain('sed "s#http://kong:8000#$gw#g" "$WF"');
    expect(execute).toContain(`WF_ID=${wf.id}\n`);
    expect(execute).toContain('n8nx publish:workflow --id="$WF_ID"');
  });

  it('signe un jeton du seul rôle lumecav_notif, et vérifie le refus de la clé anon comme son accès à lui', () => {
    expect(execute).toContain('"role": "lumecav_notif"');
    expect(execute).not.toMatch(/"role":\s*"(service_role|authenticated|postgres|supabase_admin)"/);
    expect(execute).toMatch(/r=\$\(appel ANON\)\s+case "\$r" in\s+401\*42501\*\|403\*42501\*\)/);
    expect(execute).toMatch(/r=\$\(appel JETON\)\s+case "\$r" in\s+'200 "inconnu"'\)/);
  });

  it("efface ses fichiers secrets même s'il s'arrête en route : piège EXIT posé avant le premier, jeton du bot compris", () => {
    const piege = code.indexOf('trap nettoyer EXIT');
    const fichiers = [...code.matchAll(/dans_n8n (\/tmp\/\S+)/g)].map((m) => m[1] ?? '');
    expect(fichiers.length).toBeGreaterThanOrEqual(3);
    expect(piege).toBeGreaterThan(0);
    expect(code.indexOf('dans_n8n /tmp/')).toBeGreaterThan(piege);
    const nettoyer = code.slice(code.indexOf('nettoyer() {'), piege);
    for (const f of fichiers) expect(nettoyer, f).toContain(f);
    expect(nettoyer).toContain('shred -u "$JETON_SLACK"');
    // The flag that lets the trap shred the token file is raised before python opens it.
    const lu = code.indexOf('JETON_LU=1');
    expect(lu).toBeGreaterThan(piege);
    expect(lu).toBeLessThan(code.indexOf('python3 - "$JETON_SLACK"'));
  });

  it("imprime un essai à blanc sur un canal de test avant les quatre vrais canaux", () => {
    const texte = installeur.slice(installeur.indexOf("cat <<'TXT'"));
    const essai = texte.indexOf("insert into app.slack_canal (canal, channel_id) values ('#essai'");
    expect(essai).toBeGreaterThan(0);
    expect(texte.indexOf("select app.slack_activer(")).toBeGreaterThan(essai);
    expect(texte.indexOf("('#achats', 'C...')")).toBeGreaterThan(texte.indexOf("delete from app.slack_canal where canal = '#essai'"));
  });

  it("n'allume jamais Slack lui-même et n'affiche aucun secret", () => {
    expect(code.length).toBeGreaterThan(2000);
    expect(code).not.toMatch(/slack_activer|slack_reglage/);
    expect(code).not.toMatch(/set -x|set -o xtrace/);
    // No secret value is ever expanded into echo, printf or a command line argument.
    expect(execute).not.toMatch(/(echo|printf)[^\n]*\$\{?(JETON|ANON|secret|jeton)\b/);
    expect(execute).not.toMatch(/-e\s+\w+=\$/);
    expect(installeur).toContain("select app.slack_activer('https://72-62-233-218.sslip.io');");
  });
});
