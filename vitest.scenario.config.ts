import { defineConfig } from 'vitest/config';

/**
 * `npm run test:scenario`: steps 1-70 end to end. Reset the database before and after.
 * Standalone on purpose: mergeConfig would concatenate `include` and `exclude` with the base.
 */
export default defineConfig({
  resolve: { alias: { '@': '/src' } },
  test: { environment: 'node', include: ['tests/scenario-*.test.ts'] },
});
