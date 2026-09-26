// ponytail: @types/node is not installed and the app never needs it; this covers the two
// Node APIs the tests use (tests/ref-a-proposer.test.ts, tests/telephone.test.ts). Install @types/node if tests grow more.
declare module 'node:child_process' {
  export function execFileSync(file: string, args: string[], options: { input: string; encoding: 'utf8' }): string;
}
// tests/telephone.test.ts reads the stylesheets as text: Vitest turns a `.css?raw` import into ''.
declare module 'node:fs' {
  export function readFileSync(path: URL, encoding: 'utf8'): string;
}
