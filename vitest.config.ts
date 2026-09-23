import { defineConfig } from 'vitest/config';

/**
 * Node environment on purpose: the test surface is the dependency free domain layer
 * (`src/domain/**`) plus the pure helpers, never React components.
 */
export default defineConfig({
  resolve: {
    alias: { '@': '/src' },
  },
  test: {
    environment: 'node',
    // Several files write to the one shared local database (inverses, rls, storage, scenario);
    // in parallel they read each other's rows. Serial costs a few seconds.
    fileParallelism: false,
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx', 'src/**/*.test.ts', 'src/**/*.test.tsx'],
    // The steps 1-70 scenario creates a whole order and leaves it behind: it has its own
    // command, `npm run test:scenario`, on a freshly reset database (see HANDOFF.md).
    exclude: ['**/node_modules/**', 'tests/scenario-*.test.ts'],
  },
});
