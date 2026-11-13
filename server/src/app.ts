import express, { type Express } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { CLIENT_DIST, GAME_TITLE } from './config';

export interface AppDeps {
  /** Mounts API routers under /api. Kept as a callback so the skeleton can run without a database. */
  mountApi?: (api: express.Router) => void;
}

export function createApp(deps: AppDeps = {}): Express {
  const app = express();
  app.use(express.json({ limit: '100kb' }));

  const api = express.Router();
  api.get('/health', (_req, res) => {
    res.json({ ok: true, title: GAME_TITLE });
  });
  deps.mountApi?.(api);
  app.use('/api', api);

  // Serve the built client (production / `npm start`).
  if (fs.existsSync(path.join(CLIENT_DIST, 'index.html'))) {
    app.use(express.static(CLIENT_DIST));
    app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(CLIENT_DIST, 'index.html')));
  }
  return app;
}
