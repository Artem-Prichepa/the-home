import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** The page title comes from the `app.title` locale key, so the game name lives in one place on the client. */
function appTitle(): Plugin {
  const ui = JSON.parse(readFileSync(new URL('./src/locales/uk/ui.json', import.meta.url), 'utf8')) as { app: { title: string } };
  return {
    name: 'app-title',
    transformIndexHtml: (html) => html.replace('%APP_TITLE%', ui.app.title),
  };
}

export default defineConfig({
  plugins: [react(), appTitle()],
  // One .env for the whole repository (it lives in the root, next to client/ and server/).
  envDir: '..',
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
    proxy: {
      '/api': 'http://localhost:3000',
    },
  },
});
