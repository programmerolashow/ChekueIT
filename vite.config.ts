import { cloudflare } from '@cloudflare/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig, type Plugin } from 'vite';

/**
 * The React plugin asks Vite to pre-bundle the JSX runtime. Ours is source code
 * (src/i18n), so a pre-bundled copy would go stale and hold its own language.
 */
const languageRuntimeFromSource: Plugin = {
  name: 'language-runtime-from-source',
  enforce: 'post',
  config(config) {
    const deps = config.optimizeDeps;
    if (deps?.include) deps.include = deps.include.filter((d) => !d.includes('/i18n/'));
  },
};

export default defineConfig(() => {
  return {
    // cloudflare() runs src/worker/index.ts inside workerd during `vite dev`,
    // so localhost:3000 behaves like the deployed Worker (API + static assets).
    plugins: [react({ jsxImportSource: '@/src/i18n' }), languageRuntimeFromSource, tailwindcss(), cloudflare()],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      port: 3000,
      strictPort: true,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
    preview: {
      port: 3000,
      strictPort: true,
    },
  };
});
