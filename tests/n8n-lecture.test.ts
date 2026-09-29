/**
 * tests/n8n-lecture.test.ts
 *
 * P1-9 (wave 14, docs/wave14/ops.md): an OCR outage must never be recorded as an unreadable
 * invoice. deploy/n8n/workflows/lecture-document.json used to answer HTTP 200 { erreur } on
 * any Mistral failure (continueRegularOutput), which the CRM stores as `illisible`, skipping
 * the step 21 double check and its step 22 Slack. Now:
 *   - Mistral OCR leaves failures by its error output, to "Classer l'échec";
 *   - a refused document (Mistral 400, 413, 415, 422) stays HTTP 200 { erreur } (illisible,
 *     typed by hand, as before);
 *   - anything else (bad key, quota, Mistral down, timeout, network, unknown) answers 502,
 *     which lire-document passes on as 502 and src/adapters/ai.ts reponseLecture throws on;
 *   - an invalid input answers 422 (lire-document validates first, so the CRM never sends one).
 *
 * 1. The JSON's graph, read as data.
 * 2. The two Code nodes' own JavaScript (this repo's file, the thing under test), run by a
 *    child node process in a sandboxed vm context, with the error shapes n8n produces.
 * 3. The label schema lists the carriers src/domain/constants.ts TRANSPORTEURS holds.
 * 4. deploy/n8n/importer-workflow.sh, read as text and checked with `bash -n`.
 * 5. Opt-in (LUMECAV_TEST_N8N=1, about two minutes): the workflow imported into a throwaway
 *    n8n 2.40.5 container (the VPS version) with dummy credentials under the VPS ids and
 *    Mistral replaced by a stub inside the container (`--network none`), every class of
 *    answer posted for real. LUMECAV_TEST_N8N_JSON points it at another file (the red proof).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TRANSPORTEURS } from '@/domain/constants';

interface Noeud {
  name: string;
  type: string;
  onError?: string;
  parameters: Record<string, unknown> & {
    jsCode?: string;
    options?: { responseCode?: number };
  };
  credentials?: Record<string, { id: string; name: string }>;
}
interface Lien {
  node: string;
  type: string;
  index: number;
}
interface Workflow {
  id: string;
  nodes: Noeud[];
  connections: Record<string, { main: Lien[][] }>;
}

const CHEMIN = new URL('../deploy/n8n/workflows/lecture-document.json', import.meta.url);
const W = JSON.parse(readFileSync(CHEMIN, 'utf8')) as Workflow;
const noeud = (nom: string): Noeud => {
  const n = W.nodes.find((x) => x.name === nom);
  if (!n) throw new Error('no node ' + nom);
  return n;
};
const sorties = (nom: string, i: number): string[] => (W.connections[nom]?.main[i] ?? []).map((l) => l.node);
const RESPOND = 'n8n-nodes-base.respondToWebhook';
/** HTTP status a respond node answers with (no responseCode: n8n's 200). */
const code = (nom: string): number => noeud(nom).parameters.options?.responseCode ?? 200;

/** Every respond node reachable from (node, output), with the path that reaches it. */
function reponses(depart: string, sortie: number): Array<{ fin: string; chemin: string[] }> {
  const res: Array<{ fin: string; chemin: string[] }> = [];
  const pile: Array<{ nom: string; chemin: string[] }> = sorties(depart, sortie).map((n) => ({
    nom: n,
    chemin: [depart + '[' + sortie + ']', n],
  }));
  while (pile.length) {
    const { nom, chemin } = pile.pop() as { nom: string; chemin: string[] };
    if (noeud(nom).type === RESPOND) {
      res.push({ fin: nom, chemin });
      continue;
    }
    (W.connections[nom]?.main ?? []).forEach((liens, i) =>
      liens.forEach((l) => pile.push({ nom: l.node, chemin: [...chemin, nom + '[' + i + ']', l.node] })),
    );
  }
  return res;
}

/**
 * A child `node` process runs one Code node's JavaScript (runOnceForAllItems) with one input
 * item, in a fresh vm context that only holds n8n's `$input` and `$`, and prints the items.
 */
const COUREUR = [
  "const vm = require('vm');",
  "let e = '';",
  "process.stdin.on('data', (c) => (e += c));",
  "process.stdin.on('end', () => {",
  '  const { js, item, precedent } = JSON.parse(e);',
  '  const contexte = { $input: { first: () => ({ json: item }) }, $: () => ({ first: () => ({ json: precedent }) }) };',
  "  const r = vm.runInNewContext('(function () {\\n' + js + '\\n})()', contexte, { timeout: 1000 });",
  '  process.stdout.write(JSON.stringify(r));',
  '});',
].join('\n');
function executer(nom: string, entree: unknown, precedent: unknown = {}): Array<{ json: Record<string, unknown> }> {
  const js = noeud(nom).parameters.jsCode as string;
  const sortie = execFileSync('node', ['-e', COUREUR], {
    input: JSON.stringify({ js, item: entree, precedent }),
    encoding: 'utf8',
  });
  return JSON.parse(sortie) as Array<{ json: Record<string, unknown> }>;
}
const classer = (error: unknown) =>
  executer("Classer l'échec", { type: 'facture', corps: { document: 'x' }, error })[0]!.json;

describe('lecture-document.json : le graphe', () => {
  it("Mistral OCR sort ses échecs par la sortie d'erreur", () => {
    expect(noeud('Mistral OCR').onError).toBe('continueErrorOutput');
    expect(sorties('Mistral OCR', 0)).toEqual(['Format CRM']);
    expect(sorties('Mistral OCR', 1)).toEqual(["Classer l'échec"]);
  });

  it('le succès finit sur la réponse 200, sans autre issue', () => {
    const r = reponses('Mistral OCR', 0);
    expect(r.map((x) => x.fin)).toEqual(['Réponse']);
    expect(code('Réponse')).toBe(200);
  });

  it('un échec de Mistral finit en 502, ou en 200 seulement par la branche « document refusé »', () => {
    const r = reponses('Mistral OCR', 1);
    expect(new Set(r.map((x) => code(x.fin)))).toEqual(new Set([502, 200]));
    for (const x of r) {
      if (code(x.fin) === 200) expect(x.chemin).toContain('Service en panne ?[1]');
      else expect(x.chemin).toContain('Service en panne ?[0]');
    }
    expect(code('Réponse service indisponible')).toBe(502);
    expect(JSON.stringify(noeud('Service en panne ?').parameters)).toContain('service de lecture indisponible');
  });

  it('une entrée invalide répond 422, jamais 200', () => {
    expect(sorties('Entrée valide ?', 1)).toEqual(['Réponse entrée invalide']);
    expect(code('Réponse entrée invalide')).toBe(422);
  });

  it('les réponses renvoient le JSON du nœud précédent, rien de la requête', () => {
    for (const n of W.nodes.filter((x) => x.type === RESPOND)) {
      expect(n.parameters.respondWith).toBe('json');
      expect(n.parameters.responseBody).toBe('={{ JSON.stringify($json) }}');
    }
  });

  it('garde les identifiants de credentials du VPS', () => {
    expect(W.id).toBe('LumecavLectureOC');
    expect(noeud('Webhook lecture').credentials?.httpHeaderAuth?.id).toBe('LumecavWebhook01');
    expect(noeud('Webhook lecture').parameters.authentication).toBe('headerAuth');
    expect(noeud('Mistral OCR').credentials?.mistralCloudApi?.id).toBe('rOgdG71UIZToc9bp');
  });

  it("n'a pas de tiret cadratin", () => {
    expect(readFileSync(CHEMIN, 'utf8').includes('\u2014')).toBe(false);
  });
});

/**
 * The error item n8n 2.40.5 really hands over (captured in the throwaway container): n8n's
 * generic message, Mistral's own message in description, the status and body in cause.
 */
const NODE_API_ERROR = (code: number, message: string, corps = 'stub ' + code) => ({
  message,
  timestamp: 1790000000000,
  name: 'NodeApiError',
  description: corps,
  context: {},
  cause: { name: 'AxiosError', message: code + ' - "{\\"message\\":\\"' + corps + '\\"}"' },
});
const REQUETE_INVALIDE = 'Bad request - please check your parameters';

describe("lecture-document.json : le code de « Classer l'échec »", () => {
  it.each([
    [NODE_API_ERROR(401, 'Authorization failed - please check your credentials'), 'Mistral HTTP 401'],
    [NODE_API_ERROR(429, 'The service is receiving too many requests from you'), 'Mistral HTTP 429'],
    [NODE_API_ERROR(500, 'The service was not able to process your request'), 'Mistral HTTP 500'],
    [{ httpCode: '401', message: '401 - {"detail":"Unauthorized"}' }, 'Mistral HTTP 401'],
    [{ statusCode: 403 }, 'Mistral HTTP 403'],
    [{ status: 402 }, 'Mistral HTTP 402'],
    [{ response: { status: 429 } }, 'Mistral HTTP 429'],
    [{ message: '500 - {"message":"internal"}' }, 'Mistral HTTP 500'],
    [{ httpCode: '503' }, 'Mistral HTTP 503'],
    [{ code: 'ECONNABORTED', message: 'timeout of 90000ms exceeded' }, 'délai dépassé'],
    [{ message: 'The connection timed out, consider setting the Retry option' }, 'délai dépassé'],
    [{ code: 'ECONNRESET', message: 'socket hang up' }, 'Mistral injoignable'],
    [{}, 'Mistral injoignable'],
    ['texte au lieu d un objet', 'Mistral injoignable'],
  ])('panne %j : 502 service de lecture indisponible (%s)', (error, detail) => {
    expect(classer(error)).toEqual({ erreur: 'service de lecture indisponible', detail });
  });

  it.each([413, 415])('document refusé par Mistral (HTTP %i) : reste illisible, quel que soit le texte', (c) => {
    const attendu = { erreur: 'document refusé par le service de lecture', detail: 'Mistral HTTP ' + c };
    expect(classer({ httpCode: String(c), message: c + ' - {"message":"too large"}' })).toEqual(attendu);
    expect(classer(NODE_API_ERROR(c, REQUETE_INVALIDE))).toEqual(attendu);
  });

  it.each([
    [400, 'Invalid document: the PDF could not be decoded'],
    [400, 'Image could not be processed'],
    [422, 'Document has too many pages'],
    [422, 'The file is corrupted'],
  ])('HTTP %i qui nomme le document (%s) : document refusé, reste illisible', (c, corps) => {
    const attendu = { erreur: 'document refusé par le service de lecture', detail: 'Mistral HTTP ' + c };
    expect(classer(NODE_API_ERROR(c, REQUETE_INVALIDE, corps))).toEqual(attendu);
    expect(classer({ httpCode: String(c), message: c + ' - {"message":"' + corps + '"}' })).toEqual(attendu);
  });

  it.each([
    // The request, not the document: a schema, a model or a field Mistral no longer takes.
    [422, 'Invalid document_annotation_format: unsupported json_schema'],
    [400, "Invalid model: 'mistral-ocr-latest' not found"],
    [422, '[{\\"type\\":\\"missing\\",\\"loc\\":[\\"body\\",\\"document\\"],\\"msg\\":\\"Field required\\"}]'],
    [400, 'Extra inputs are not permitted'],
    // Nothing says which: the service, so the file is kept and nothing is recorded.
    [400, 'stub 400'],
    [422, 'Unprocessable Entity'],
  ])("HTTP %i qui ne nomme pas le document (%s) : 502, rien n'est noté illisible", (c, corps) => {
    const attendu = { erreur: 'service de lecture indisponible', detail: 'Mistral HTTP ' + c };
    expect(classer(NODE_API_ERROR(c, REQUETE_INVALIDE, corps))).toEqual(attendu);
    expect(classer({ httpCode: String(c), message: c + ' - {"message":"' + corps + '"}' })).toEqual(attendu);
  });

  it("le message générique de n8n ne compte pas : seul le texte de Mistral décide", () => {
    // 'please check your parameters' is n8n's, on every 400: it must not make a document
    // refusal look like a bad request, nor the reverse.
    expect(classer(NODE_API_ERROR(400, 'Bad request - the document parameter', 'stub 400'))).toEqual({
      erreur: 'service de lecture indisponible',
      detail: 'Mistral HTTP 400',
    });
  });

  it("ne renvoie jamais le document ni la clé de l'élément en erreur", () => {
    const sortie = executer("Classer l'échec", {
      corps: { document: { document_url: 'data:application/pdf;base64,SECRETDOC' } },
      error: { httpCode: '401', message: '401', config: { headers: { Authorization: 'Bearer cle-secrete' } } },
    });
    expect(Object.keys(sortie[0]!.json).sort()).toEqual(['detail', 'erreur']);
    expect(JSON.stringify(sortie)).not.toMatch(/SECRETDOC|cle-secrete|Bearer/);
  });

  it('Format CRM : une réponse 2xx sans annotation reste illisible, une bonne se lit', () => {
    const demande = { type: 'facture', nom: 'f.pdf' };
    expect(executer('Format CRM', { pages: [] }, demande)[0]!.json).toEqual({
      erreur: 'lecture impossible',
      detail: 'aucune annotation',
    });
    const lu = executer(
      'Format CRM',
      {
        document_annotation: JSON.stringify({
          fournisseur: 'GREEN VALLEY SAS',
          montant_total: 12.5,
          iban: '',
          date_document: '2026-09-01',
          lignes: [{ produit: 'X', quantite_kg: 1, prix_euros_par_gramme: 0.01 }],
        }),
      },
      demande,
    )[0]!.json;
    expect(lu).toMatchObject({
      mode: 'Facture',
      fournisseurLu: 'GREEN VALLEY SAS',
      montant: 12.5,
      dateFacture: '2026-09-01',
    });
  });
});

describe('lecture-document.json : les transporteurs (étape 29)', () => {
  it("le schéma de l'étiquette liste TRANSPORTEURS, plus AUTRE et vide", () => {
    const js = noeud('Préparer la requête').parameters.jsCode as string;
    const m = js.match(/transporteur: \{ type: 'string', enum: \[([^\]]*)\]/);
    expect(m).not.toBeNull();
    const liste = [...(m?.[1] ?? '').matchAll(/'([^']*)'/g)].map((x) => x[1]);
    expect(liste).toEqual([...TRANSPORTEURS, 'AUTRE', '']);
  });
});

// ------------------------------------------------------------------ importer-workflow.sh

const IMPORTER = readFileSync(new URL('../deploy/n8n/importer-workflow.sh', import.meta.url), 'utf8');

describe('deploy/n8n/importer-workflow.sh', () => {
  it('sauvegarde la version en service avant tout import', () => {
    const avant = IMPORTER.indexOf('n8n export:workflow --id="$ID"');
    const import_ = IMPORTER.indexOf('n8n import:workflow --input="/home/node/files/$(basename "$FICHIER")"');
    expect(avant).toBeGreaterThan(0);
    expect(import_).toBeGreaterThan(avant);
    expect(IMPORTER).toContain('files/backups/$ID-avant-$STAMP.json');
  });

  it('refuse un identifiant de credential inconnu, sans rien déchiffrer', () => {
    expect(IMPORTER).toContain('n8n export:credentials --id="$cid"');
    expect(IMPORTER).not.toContain('--decrypted');
    expect(IMPORTER).toMatch(/does not exist in this n8n[^\n]*Nothing was imported/);
  });

  it('refuse un transporteur que la base rejetterait', () => {
    expect(IMPORTER).toContain("conname = 'reception_transporteur_check'");
    expect(IMPORTER).toMatch(/but the database refuses them/);
  });

  it('publie, redémarre, vérifie le 401/403 sans secret et remet la version précédente sinon', () => {
    expect(IMPORTER).toContain('n8n publish:workflow --id="$ID"');
    expect(IMPORTER).toContain('docker restart "$CONTENEUR"');
    expect(IMPORTER).toMatch(/401\|403\) log "Done/);
    expect(IMPORTER).toMatch(/remettre\(\) \{\n\s*n8n import:workflow --input="\/home\/node\/files\/backups\//);
  });

  it("n'a pas de tiret cadratin et est du bash valide", () => {
    expect(IMPORTER.includes('\u2014')).toBe(false);
    const sortie = execFileSync('docker', ['exec', '-i', 'supabase_db_Lumecav', 'bash', '-n'], {
      input: IMPORTER,
      encoding: 'utf8',
    });
    expect(sortie).toBe('');
  });
});

/**
 * The importer run for real in a throwaway container of the database image (bash, python3,
 * install), with docker, curl and sleep replaced by stubs that record what n8n is asked to
 * do. Each scenario prints its exit code, the sequence of n8n operations, and the output.
 */
function importer(): string {
  const IMAGE_DB = execFileSync('docker', ['inspect', '-f', '{{.Config.Image}}', 'supabase_db_Lumecav'], {
    input: '',
    encoding: 'utf8',
  }).trim();
  const contrainte =
    'CHECK ((transporteur = ANY (ARRAY[' + TRANSPORTEURS.map((t) => `'${t}'::text`).join(', ') + '])))';
  const script = `set -u
mkdir -p /tmp/rel/deploy/n8n/workflows /tmp/n8n/files /tmp/bin
cat > /tmp/rel/deploy/n8n/workflows/lecture-document.json <<'FIN_WF'
${readFileSync(CHEMIN, 'utf8')}
FIN_WF
cat > /tmp/imp.sh <<'FIN_IMP'
${IMPORTER}
FIN_IMP
cat > /tmp/contrainte <<'FIN_C'
${contrainte}
FIN_C
cat > /tmp/bin/docker <<'FIN'
#!/bin/bash
T=/tmp/trace
case "$*" in
  *"import:workflow --input=/home/node/files/backups/"*) echo import-sauvegarde >> $T ;;
  *"import:workflow"*) echo import-nouveau >> $T; [ -n "\${IMPORT_KO:-}" ] && exit 1 ;;
  *"publish:workflow"*) n=$(grep -c '^publish$' $T 2>/dev/null); echo publish >> $T
                        [ -n "\${PUBLICATION_KO:-}" ] && [ "\${n:-0}" = 0 ] && exit 1 ;;
  "restart n8n") echo restart >> $T ;;
  *"export:workflow"*) [ -n "\${PREMIER:-}" ] && exit 1
                       a="$*"; touch "/tmp/n8n/files/\${a##*--output=/home/node/files/}"; echo export >> $T ;;
  *pg_get_constraintdef*) cat /tmp/contrainte ;;
esac
exit 0
FIN
cat > /tmp/bin/curl <<'FIN'
#!/bin/bash
case "$*" in
  *healthz*) [ -n "\${REDEMARRAGE_KO:-}" ] && exit 7; exit 0 ;;
  *) printf '%s' "\${SMOKE:-403}" ;;
esac
FIN
printf '#!/bin/bash\\nexit 0\\n' > /tmp/bin/sleep
chmod +x /tmp/bin/*
export PATH=/tmp/bin:$PATH LUMECAV_RELEASE=/tmp/rel LUMECAV_N8N_DIR=/tmp/n8n
scenario() {
  nom=$1; shift
  rm -f /tmp/trace; rm -rf /tmp/n8n/files/*
  env "$@" bash /tmp/imp.sh > /tmp/sortie 2>&1
  echo "$nom CODE=$?"
  echo "$nom TRACE=$(paste -sd, /tmp/trace)"
  echo "$nom SORTIE=$(tr '\\n' ' ' < /tmp/sortie)"
}
scenario OK X=1
scenario PUBLICATION PUBLICATION_KO=1
scenario FUMEE SMOKE=404
scenario REDEMARRAGE REDEMARRAGE_KO=1
scenario PREMIER PREMIER=1 PUBLICATION_KO=1
scenario IMPORT IMPORT_KO=1
`;
  return execFileSync('docker', ['run', '--rm', '-i', '--network', 'none', '--entrypoint', 'bash', IMAGE_DB, '-s'], {
    input: script,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  } as { input: string; encoding: 'utf8' });
}

describe('deploy/n8n/importer-workflow.sh (ex\u00e9cut\u00e9, n8n simul\u00e9)', () => {
  it('remet la version pr\u00e9c\u00e9dente apr\u00e8s tout \u00e9chec qui suit un import, et dit ce qui s est pass\u00e9', { timeout: 120_000 }, () => {
    const sortie = importer();
    const v = (nom: string, cle: string) => sortie.match(new RegExp('^' + nom + ' ' + cle + '=(.*)$', 'm'))?.[1] ?? '';

    expect(v('OK', 'CODE')).toBe('0');
    expect(v('OK', 'TRACE')).toBe('export,import-nouveau,publish,restart');
    expect(v('OK', 'SORTIE')).toContain('refuses a call without the secret (HTTP 403)');

    // Publish refused after the import replaced the live workflow: the saved one goes back.
    expect(v('PUBLICATION', 'CODE')).toBe('1');
    expect(v('PUBLICATION', 'TRACE')).toBe('export,import-nouveau,publish,import-sauvegarde,publish,restart');
    expect(v('PUBLICATION', 'SORTIE')).toMatch(
      /refused to publish it\. The previous version was imported back from \/tmp\/n8n\/files\/backups\/LumecavLectureOC-avant-/,
    );

    expect(v('FUMEE', 'CODE')).toBe('1');
    expect(v('FUMEE', 'TRACE')).toBe('export,import-nouveau,publish,restart,import-sauvegarde,publish,restart');
    expect(v('FUMEE', 'SORTIE')).toContain('answers HTTP 404 instead of 401 or 403. The previous version was imported back');

    // n8n not back after the restart: the saved version is tried, and the message says it failed too.
    expect(v('REDEMARRAGE', 'CODE')).toBe('1');
    expect(v('REDEMARRAGE', 'TRACE')).toBe('export,import-nouveau,publish,restart,import-sauvegarde,publish,restart');
    expect(v('REDEMARRAGE', 'SORTIE')).toContain('putting the previous version back failed too');

    // A first import has nothing to put back, and says so.
    expect(v('PREMIER', 'CODE')).toBe('1');
    expect(v('PREMIER', 'TRACE')).toBe('import-nouveau,publish');
    expect(v('PREMIER', 'SORTIE')).toContain('This was a first import: there is no previous version to put back.');

    // A refused import changed nothing: nothing to put back.
    expect(v('IMPORT', 'CODE')).toBe('1');
    expect(v('IMPORT', 'TRACE')).toBe('export,import-nouveau');
    expect(v('IMPORT', 'SORTIE')).toContain('The live workflow is unchanged.');
  });
});

// ------------------------------------------------------- opt-in: a real n8n, offline

const IMAGE_N8N = 'docker.n8n.io/n8nio/n8n:latest';

/** The shell script run inside the throwaway n8n container (sh -s, fixed content). */
function harnais(workflow: Workflow): string {
  const w = JSON.parse(JSON.stringify(workflow)) as Workflow;
  const ocr = w.nodes.find((n) => n.name === 'Mistral OCR') as Noeud;
  ocr.parameters.url = 'http://127.0.0.1:9999/v1/ocr';
  (ocr.parameters.options as Record<string, unknown>).timeout = 3000;
  // Mistral stand-in: the document's base64 payload names the answer to give.
  const stub = [
    "const http = require('http');",
    'http.createServer((req, res) => {',
    "  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {",
    "    let cas = 'ok';",
    "    try { const d = JSON.parse(b).document; const u = d.document_url || d.image_url; cas = Buffer.from(u.split(',')[1], 'base64').toString(); } catch (e) {}",
    "    if (cas === 'lent') return setTimeout(() => res.end('{}'), 20000);",
    "    if (cas === 'coupe') return req.socket.destroy();",
    // '400doc' answers 400 with a message naming the document, '422schema' 422 with one
    // naming the request; a bare status answers an unspecific 'stub <status>'.
    "    const m = cas.match(/^([0-9]{3})([a-z]*)$/);",
    "    const textes = { doc: 'Invalid document: the PDF could not be decoded', schema: 'Invalid document_annotation_format: unsupported json_schema' };",
    "    if (m) { res.writeHead(Number(m[1]), { 'content-type': 'application/json' }); return res.end(JSON.stringify({ message: textes[m[2]] || 'stub ' + m[1], echo: req.headers.authorization || '' })); }",
    "    res.writeHead(200, { 'content-type': 'application/json' });",
    "    res.end(JSON.stringify({ pages: [], document_annotation: JSON.stringify({ fournisseur: 'GREEN VALLEY SAS', montant_total: 12.5, iban: '', date_document: '2026-09-01', lignes: [{ produit: 'X', quantite_kg: 1, prix_euros_par_gramme: 0.01 }] }) }));",
    '  });',
    "}).listen(9999, '127.0.0.1');",
  ].join('\n');
  // Waits for the webhook (n8n activates published workflows after it answers /healthz),
  // then posts every case once.
  const requetes = [
    "const URL = 'http://127.0.0.1:5678/webhook/lumecav/lecture';",
    "const b64 = (s) => Buffer.from(s).toString('base64');",
    "const envoyer = (secret, corps) => fetch(URL, { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, secret ? { 'x-lumecav-secret': secret } : {}), body: JSON.stringify(corps) });",
    '(async () => {',
    '  for (let i = 0; i < 300; i++) {',
    '    try { const r = await envoyer(null, {}); if (r.status !== 404) break; } catch (e) {}',
    '    await new Promise((f) => setTimeout(f, 1000));',
    '  }',
    "  const cas = [['sans-secret', null, { type: 'devis', mime: 'application/pdf', data: b64('ok') }],",
    "    ['invalide', 'secret-essai', { type: 'autre', mime: 'application/pdf', data: b64('ok') }],",
    "    ['ok', 'secret-essai', { type: 'devis', nom: 'd.pdf', mime: 'application/pdf', data: b64('ok') }]];",
    "  for (const c of ['401', '403', '429', '500', '503', '400', '400doc', '413', '422', '422schema', 'lent', 'coupe']) cas.push([c, 'secret-essai', { type: 'facture', nom: 'f.pdf', mime: 'application/pdf', data: b64(c) }]);",
    '  for (const [nom, secret, corps] of cas) {',
    "    try { const r = await envoyer(secret, corps); console.log('CAS ' + nom + ' ' + r.status + ' ' + JSON.stringify(await r.text())); }",
    "    catch (e) { console.log('CAS ' + nom + ' ERR ' + JSON.stringify(e.message)); }",
    '  }',
    '})();',
  ].join('\n');
  const creds = [
    { id: 'LumecavWebhook01', name: 'lumecav-webhook', type: 'httpHeaderAuth', data: { name: 'X-Lumecav-Secret', value: 'secret-essai' } },
    { id: 'rOgdG71UIZToc9bp', name: 'mistral-key', type: 'mistralCloudApi', data: { apiKey: 'cle-factice-essai' } },
  ];
  return [
    'cd /tmp',
    "cat > stub.js <<'FIN_STUB'",
    stub,
    'FIN_STUB',
    "cat > requetes.js <<'FIN_REQ'",
    requetes,
    'FIN_REQ',
    "cat > creds.json <<'FIN_CREDS'",
    JSON.stringify(creds),
    'FIN_CREDS',
    "cat > wf.json <<'FIN_WF'",
    JSON.stringify(w),
    'FIN_WF',
    'export N8N_DIAGNOSTICS_ENABLED=false N8N_VERSION_NOTIFICATIONS_ENABLED=false N8N_PERSONALIZATION_ENABLED=false',
    'node stub.js &',
    'n8n import:credentials --input=creds.json > imp.log 2>&1 || { cat imp.log; exit 1; }',
    'n8n import:workflow --input=wf.json >> imp.log 2>&1 || { cat imp.log; exit 1; }',
    // What deploy/n8n/importer-workflow.sh relies on: a known id exports, an unknown one fails,
    // and a credential export stays encrypted.
    'n8n export:workflow --id=LumecavLectureOC --output=/tmp/sauvegarde.json > /dev/null 2>&1; echo "EXPORT_WORKFLOW_CONNU=$?"',
    'n8n export:workflow --id=Inexistant01 --output=/tmp/x.json > /dev/null 2>&1; echo "EXPORT_WORKFLOW_INCONNU=$?"',
    'n8n export:credentials --id=LumecavWebhook01 --output=/tmp/c.json > /dev/null 2>&1; echo "EXPORT_CRED_CONNU=$?"',
    'echo "CRED_EN_CLAIR=$(grep -c secret-essai /tmp/c.json)"',
    'n8n export:credentials --id=Inexistant01 --output=/tmp/d.json > /dev/null 2>&1; echo "EXPORT_CRED_INCONNU=$?"',
    'n8n publish:workflow --id=LumecavLectureOC >> imp.log 2>&1 || { cat imp.log; exit 1; }',
    'n8n start > n8n.log 2>&1 &',
    'node requetes.js',
    'echo FIN',
  ].join('\n');
}

// @types/node is not installed (tests/node-shim.d.ts): process is read through globalThis.
const ENV = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};

describe.skipIf(ENV.LUMECAV_TEST_N8N !== '1')('n8n 2.40.5 jetable, Mistral simulé', () => {
  it('répond 502 aux pannes, 200 illisible aux documents refusés, 422 aux entrées invalides', { timeout: 900_000 }, () => {
    const source = ENV.LUMECAV_TEST_N8N_JSON ? new URL('file:///' + ENV.LUMECAV_TEST_N8N_JSON.replace(/^\/+/, '')) : CHEMIN;
    const w = JSON.parse(readFileSync(source, 'utf8')) as Workflow;
    const sortie = execFileSync(
      'docker',
      ['run', '-i', '--rm', '--network', 'none', '--entrypoint', 'sh', IMAGE_N8N, '-s'],
      { input: harnais(w), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 } as { input: string; encoding: 'utf8' },
    );
    const cas: Record<string, { statut: string; corps: string }> = {};
    for (const m of sortie.matchAll(/^CAS (\S+) (\S+) (.*)$/gm)) {
      cas[m[1] as string] = { statut: m[2] as string, corps: JSON.parse(m[3] as string) as string };
    }
    const json = (nom: string) => JSON.parse(cas[nom]?.corps ?? 'null') as Record<string, unknown>;

    // What the importer relies on.
    expect(sortie).toContain('EXPORT_WORKFLOW_CONNU=0');
    expect(sortie).not.toContain('EXPORT_WORKFLOW_INCONNU=0');
    expect(sortie).toContain('EXPORT_CRED_CONNU=0');
    expect(sortie).toContain('CRED_EN_CLAIR=0');
    expect(sortie).not.toContain('EXPORT_CRED_INCONNU=0');

    // One table for every case, so a failure shows all the differences at once.
    const resume = (nom: string): string => {
      const c = cas[nom];
      if (!c) return 'absent';
      if (nom === 'sans-secret') return ['401', '403'].includes(c.statut) ? 'refusé' : c.statut;
      let corps: Record<string, unknown> = {};
      try {
        corps = JSON.parse(c.corps) as Record<string, unknown>;
      } catch {
        corps = {};
      }
      const quoi = typeof corps.erreur === 'string' ? corps.erreur : typeof corps.fournisseurLu === 'string' ? 'lu' : '?';
      return `${c.statut} ${quoi}${typeof corps.detail === 'string' ? ' (' + corps.detail + ')' : ''}`;
    };
    const panne = (d: string) => '502 service de lecture indisponible (' + d + ')';
    const refuse = (d: string) => '200 document refusé par le service de lecture (' + d + ')';
    expect(Object.fromEntries(Object.keys(cas).sort().map((n) => [n, resume(n)]))).toEqual(
      Object.fromEntries(
        Object.entries({
          'sans-secret': 'refusé',
          invalide: "422 type inconnu : autre",
          ok: '200 lu',
          '401': panne('Mistral HTTP 401'),
          '403': panne('Mistral HTTP 403'),
          '429': panne('Mistral HTTP 429'),
          '500': panne('Mistral HTTP 500'),
          '503': panne('Mistral HTTP 503'),
          // 400 and 422 are a refused document only when Mistral names the document.
          '400': panne('Mistral HTTP 400'),
          '400doc': refuse('Mistral HTTP 400'),
          '413': refuse('Mistral HTTP 413'),
          '422': panne('Mistral HTTP 422'),
          '422schema': panne('Mistral HTTP 422'),
          lent: panne('délai dépassé'),
          coupe: panne('Mistral injoignable'),
        }).sort(([a], [b]) => (a < b ? -1 : 1)),
      ),
    );
    expect(json('ok')).toMatchObject({ mode: 'Devis', fournisseurLu: 'GREEN VALLEY SAS', montant: 12.5 });
    // The stub echoes the Authorization header in its error bodies: none of it comes back.
    expect(sortie).not.toMatch(/cle-factice-essai|Bearer/);
  });
});
