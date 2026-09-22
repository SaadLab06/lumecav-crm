import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import { builtinModules } from 'node:module';

/**
 * Role literals may appear in exactly two files. Everywhere else a screen or a panel is
 * gated on `peutVoir(ecran)` / `peutModifier(ecran)` against the runtime editable `acces`
 * table, never on a person's name. This is decision C2 in PLAN.md section 9.
 *
 * The selectors below target a comparison whose operand is named `role`, which is the
 * exact shape the wave 4 grep gate looks for. They deliberately do not flag every string
 * comparison against a role name, because `tache.pour === 'Lukasz'` is ordinary data
 * filtering rather than a permission check, and a rule that cried wolf there would be
 * turned off within a day.
 */
const REGLE_ROLE = [
  {
    selector: "BinaryExpression[operator=/^[!=]==?$/][left.name='role'][right.type='Literal']",
    message:
      "Gate on peutVoir(ecran) / peutModifier(ecran) from src/lib/acces.ts, never on a role name. PLAN.md decision C2.",
  },
  {
    selector: "BinaryExpression[operator=/^[!=]==?$/][left.property.name='role'][right.type='Literal']",
    message:
      "Gate on peutVoir(ecran) / peutModifier(ecran) from src/lib/acces.ts, never on a role name. PLAN.md decision C2.",
  },
  {
    selector: "BinaryExpression[operator=/^[!=]==?$/][right.name='role'][left.type='Literal']",
    message:
      "Gate on peutVoir(ecran) / peutModifier(ecran) from src/lib/acces.ts, never on a role name. PLAN.md decision C2.",
  },
  {
    selector: "BinaryExpression[operator=/^[!=]==?$/][right.property.name='role'][left.type='Literal']",
    message:
      "Gate on peutVoir(ecran) / peutModifier(ecran) from src/lib/acces.ts, never on a role name. PLAN.md decision C2.",
  },
  {
    selector: "SwitchStatement[discriminant.name='role']",
    message:
      "Gate on peutVoir(ecran) / peutModifier(ecran) from src/lib/acces.ts, never on a role name. PLAN.md decision C2.",
  },
  {
    selector: "SwitchStatement[discriminant.property.name='role']",
    message:
      "Gate on peutVoir(ecran) / peutModifier(ecran) from src/lib/acces.ts, never on a role name. PLAN.md decision C2.",
  },
];

export default tseslint.config(
  // `docs/reference/**` holds verbatim slices of the mockup HTML, kept unedited so they
  // stay a faithful reference. Linting them is meaningless: they are 2016-era browser
  // globals and dead-by-design helpers, not code we ship.
  {
    ignores: [
      'dist',
      'node_modules',
      'supabase/.temp',
      'src/lib/types.generated.ts',
      'docs/reference/**',
    ],
  },

  js.configs.recommended,
  ...tseslint.configs.recommended,

  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      globals: { ...globals.browser, ...globals.es2021 },
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports' }],
    },
  },

  /**
   * Risk R2 in PLAN.md. `src/domain/**` is imported by a Supabase Edge Function running on
   * Deno, so it must stay free of React, supabase-js, TanStack Query and every node
   * builtin. An accidental import there breaks the Edge Function at runtime and not at
   * `tsc`, which is why it has to be caught by lint.
   */
  {
    files: ['src/domain/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            'react',
            'react-dom',
            'react-dom/client',
            'react-dom/server',
            'react-router-dom',
            '@supabase/supabase-js',
            '@tanstack/react-query',
            'zustand',
            ...builtinModules,
          ].map((name) => ({
            name,
            message:
              'src/domain must stay dependency free: a Supabase Edge Function on Deno imports it. PLAN.md risk R2.',
          })),
          patterns: [
            {
              group: ['react/*', 'react-dom/*', '@supabase/*', '@tanstack/*', 'node:*', '@/lib/*', '@/components/*', '@/adapters/*', '@/screens/*', '@/hooks/*'],
              message:
                'src/domain must stay dependency free: a Supabase Edge Function on Deno imports it. PLAN.md risk R2.',
            },
          ],
        },
      ],
    },
  },

  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/lib/acces.ts', 'src/lib/session.ts'],
    rules: {
      'no-restricted-syntax': ['error', ...REGLE_ROLE],
    },
  },

  {
    files: ['*.config.{ts,js}', 'eslint.config.js'],
    languageOptions: { globals: { ...globals.node } },
  },
);
