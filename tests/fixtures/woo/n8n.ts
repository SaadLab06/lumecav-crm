/**
 * Runs an n8n Code node's `jsCode` the way n8n does ("Run Once for All Items"): the body of a
 * function that sees `$input` and `$('Node name')`, in a separate V8 context, so the tests
 * exercise the very code the workflow file ships. Test helper, not a test file.
 *
 * Only what the woo lane's workflows use is provided: `$input.first()`, `$input.all()` and
 * `$('Name').first()`. A node the code asks for that the test did not supply throws, as n8n
 * does for a node that did not run.
 */
import { readFileSync } from 'node:fs';

// @types/node is not installed (tests/node-shim.d.ts declares the Node APIs the tests use);
// node:vm is loaded through a non-literal specifier, with the one signature needed.
const NODE_VM = 'node:vm';
const { runInNewContext } = (await import(/* @vite-ignore */ NODE_VM)) as {
  runInNewContext: (code: string, contexte: Record<string, unknown>, options: { timeout: number }) => unknown;
};

export interface Noeud {
  id: string;
  name: string;
  type: string;
  typeVersion: number;
  onError?: string;
  alwaysOutputData?: boolean;
  notes?: string;
  webhookId?: string;
  parameters: Record<string, unknown> & { options?: Record<string, unknown> };
  credentials?: Record<string, { id: string; name: string }>;
}

export interface Workflow {
  id: string;
  name: string;
  active: boolean;
  settings: Record<string, unknown>;
  nodes: Noeud[];
  connections: Record<string, { main: { node: string }[][] }>;
}

export function lireWorkflow(nom: string): { brut: string; wf: Workflow } {
  const brut = readFileSync(new URL('../../../deploy/n8n/workflows/' + nom, import.meta.url), 'utf8');
  return { brut, wf: JSON.parse(brut) as Workflow };
}

export function noeud(wf: Workflow, nom: string): Noeud {
  const n = wf.nodes.find((x) => x.name === nom);
  if (!n) throw new Error('noeud absent : ' + nom);
  return n;
}

/** The nodes an output of `nom` leads to. */
export function suite(wf: Workflow, nom: string, sortie = 0): string[] {
  return wf.connections[nom]?.main[sortie]?.map((c) => c.node) ?? [];
}

export function codeDe(wf: Workflow, nom: string): string {
  const n = noeud(wf, nom);
  if (n.type !== 'n8n-nodes-base.code') throw new Error(nom + " n'est pas un noeud Code");
  return String(n.parameters.jsCode);
}

type Json = Record<string, unknown>;

/**
 * Runs `jsCode` with `$input` holding `entree` and `$('X')` answering from `noeuds`. Returns the
 * items' `json`, round-tripped through JSON so the values belong to this realm.
 */
export function executerCode(jsCode: string, entree: unknown[], noeuds: Record<string, unknown[]> = {}): Json[] {
  const items = (liste: unknown[]) => liste.map((json) => ({ json }));
  const $input = { first: () => items(entree)[0], all: () => items(entree) };
  const $ = (nom: string) => {
    const donnees = noeuds[nom];
    if (!donnees) throw new Error('noeud non exécuté dans le test : ' + nom);
    return { first: () => items(donnees)[0], all: () => items(donnees) };
  };
  const sortie = runInNewContext('(function () {\n' + jsCode + '\n})()', { $input, $ }, { timeout: 2000 });
  return (JSON.parse(JSON.stringify(sortie)) as { json: Json }[]).map((i) => i.json);
}

export function fixture(nom: string): string {
  return readFileSync(new URL('./' + nom, import.meta.url), 'utf8');
}
