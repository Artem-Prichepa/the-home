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
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3000',
    },
  },
});
