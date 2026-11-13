import express, { type ErrorRequestHandler, type Express } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { ZodError } from 'zod';
import { CLIENT_DIST, GAME_TITLE } from './config';
import { GameError } from './engine/types';

export interface AppDeps {
  /** Mounts API routers under /api. Kept as a callback so the skeleton can run without a database. */
  mountApi?: (api: express.Router) => void;
}

/** Errors always leave as `{ error: { code, params } }`; the client translates the code. */
const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof GameError) {
    res.status(err.status).json({ error: { code: err.code, params: err.params } });
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({ error: { code: 'invalid_input', params: { issues: err.issues.map((i) => i.path.join('.')) } } });
    return;
  }
  if (err instanceof SyntaxError) {
    res.status(400).json({ error: { code: 'invalid_json', params: {} } });
    return;
  }
  console.error(err);
  res.status(500).json({ error: { code: 'internal_error', params: {} } });
};

export function createApp(deps: AppDeps = {}): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  const api = express.Router();
  api.get('/health', (_req, res) => {
    res.json({ ok: true, title: GAME_TITLE });
  });
  deps.mountApi?.(api);
  api.use((_req, res) => {
    res.status(404).json({ error: { code: 'not_found', params: {} } });
  });
  app.use('/api', api);

  // Serve the built client (production / `npm start`).
  if (fs.existsSync(path.join(CLIENT_DIST, 'index.html'))) {
    app.use(express.static(CLIENT_DIST));
    app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(CLIENT_DIST, 'index.html')));
  }
  app.use(errorHandler);
  return app;
}
