import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * `@` maps to the project's `src` folder. The replacement is written root relative
 * (`/src`) on purpose: Vite resolves a leading slash against its own root, which keeps
 * this config free of any node builtin import and therefore free of `@types/node`.
 * The matching compile time mapping lives in `tsconfig.json` under `paths`.
 */
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': '/src' },
  },
  server: {
    port: 5173,
    strictPort: false,
  },
});
