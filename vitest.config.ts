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
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx', 'src/**/*.test.ts', 'src/**/*.test.tsx'],
  },
});
