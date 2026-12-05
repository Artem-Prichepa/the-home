import { readFileSync } from 'node:fs';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** The page title comes from the `app.title` locale key, so the game name lives in one place on the client. */
function appTitle(): Plugin {
  const ui = JSON.parse(readFileSync(new URL('./src/locales/uk/ui.json', import.meta.url), 'utf8')) as { app: { title: string } };
  return {
    name: 'app-title',
    transformIndexHtml: (html) => html.replace('%APP_TITLE%', ui.app.title),
  };
}

// One .env for the whole repository (it lives in the root, next to client/ and server/).
const ENV_DIR = '..';

export default defineConfig(({ mode }) => ({
  plugins: [react(), appTitle()],
  envDir: ENV_DIR,
  build: {
    rollupOptions: {
      output: {
        // Libraries change far less often than the game: separate chunks stay in the browser cache between releases.
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          i18n: ['i18next', 'react-i18next'],
        },
      },
    },
  },
  server: {
    port: 5173,
    // `npm run dev`: the client calls /api (see src/api.ts) and this proxy sends it to the local server,
    // on the same PORT the server reads from .env (3000 when empty).
    proxy: {
      '/api': `http://localhost:${loadEnv(mode, ENV_DIR, '').PORT?.trim() || 3000}`,
    },
  },
}));
