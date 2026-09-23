// ponytail: @types/node is not installed and the app never needs it; this covers the one
// Node API a test uses (tests/ref-a-proposer.test.ts). Install @types/node if tests grow more.
declare module 'node:child_process' {
  export function execFileSync(file: string, args: string[], options: { input: string; encoding: 'utf8' }): string;
}
