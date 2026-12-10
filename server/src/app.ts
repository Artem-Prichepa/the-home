import compression from 'compression';
import cors from 'cors';
import express, { type ErrorRequestHandler, type Express } from 'express';
import helmet from 'helmet';
import fs from 'node:fs';
import path from 'node:path';
import { ZodError } from 'zod';
import { CLIENT_DIST, GAME_TITLE } from './config';
import { GameError } from './engine/types';

export interface AppDeps {
  /** Mounts API routers under /api. Kept as a callback so the skeleton can run without a database. */
  mountApi?: (api: express.Router) => void;
  /**
   * Browser origins allowed to call /api from another address (CORS_ORIGIN), e.g. the client on Vercel.
   * Empty: no CORS headers at all, so only the same origin (the client served by this server, the Vite proxy) works.
   */
  corsOrigins?: string[];
  /** Production: also ask browsers to upgrade http requests to https (Content-Security-Policy). */
  production?: boolean;
  /**
   * GET /api/ready: what keeps the server from serving the game (the database does not answer, required content is
   * missing); empty = ready. Absent: always ready. /api/health stays a plain "the process is up".
   */
  readiness?: () => Promise<string[]>;
  /**
   * Proxies in front of the server (Render's load balancer: 1). Express then takes the client IP from
   * X-Forwarded-For, counting that many hops from the right, so the rate limits count players and not the proxy.
   */
  trustProxy?: number;
}

/** An error thrown by body-parser (express.json): it carries its HTTP status and a `type`. */
interface BodyParserError {
  type: string;
  status: number;
}
const isBodyParserError = (err: unknown): err is BodyParserError =>
  typeof err === 'object' && err !== null && typeof (err as BodyParserError).type === 'string' && typeof (err as BodyParserError).status === 'number';

/**
 * Errors always leave as `{ error: { code, params } }`; the client translates the code. The request's own faults
 * (bad input, a broken or too large body) are 4xx and not logged; everything else is a 500, logged with the route.
 */
const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof GameError) {
    res.status(err.status).json({ error: { code: err.code, params: err.params } });
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({ error: { code: 'invalid_input', params: { issues: err.issues.map((i) => i.path.join('.')) } } });
    return;
  }
  // Only body-parser's errors are the client's fault; a SyntaxError from our own code stays a 500 below.
  if (isBodyParserError(err) && err.status >= 400 && err.status < 500) {
    const code = err.type === 'entity.parse.failed' ? 'invalid_json' : err.type === 'entity.too.large' ? 'payload_too_large' : 'bad_request';
    res.status(err.status).json({ error: { code, params: {} } });
    return;
  }
  console.error(`${req.method} ${req.originalUrl}:`, err);
  res.status(500).json({ error: { code: 'internal_error', params: {} } });
};

export function createApp(deps: AppDeps = {}): Express {
  const app = express();
  app.disable('x-powered-by');
  if (deps.trustProxy) app.set('trust proxy', deps.trustProxy);
  // Security headers. The default Content-Security-Policy fits the client: scripts, fonts and pictures come from
  // this origin; inline styles (React style attributes, <style> in the inline SVG icons) are allowed by default.
  app.use(
    helmet({
      contentSecurityPolicy: { directives: { upgradeInsecureRequests: deps.production ? [] : null } },
    }),
  );
  // gzip or brotli for JSON and the client files (the encoding the browser prefers).
  app.use(compression());
  if (deps.corsOrigins?.length) {
    app.use(
      '/api',
      cors({ origin: deps.corsOrigins, methods: ['GET', 'POST'], allowedHeaders: ['Content-Type', 'Authorization'], maxAge: 600 }),
    );
  }
  // A larger body is refused with 413 payload_too_large (see errorHandler).
  app.use(express.json({ limit: '100kb' }));

  const api = express.Router();
  api.get('/health', (_req, res) => {
    res.json({ ok: true, title: GAME_TITLE });
  });
  api.get('/ready', (_req, res, next) => {
    (deps.readiness?.() ?? Promise.resolve([])).then((problems) => {
      res.status(problems.length ? 503 : 200).json({ ok: problems.length === 0, problems });
    }, next);
  });
  deps.mountApi?.(api);
  api.use((_req, res) => {
    res.status(404).json({ error: { code: 'not_found', params: {} } });
  });
  app.use('/api', api);

  // Serve the built client (production / `npm start`).
  if (fs.existsSync(path.join(CLIENT_DIST, 'index.html'))) {
    // Files in /assets carry a content hash in their names: they never change, so browsers may keep them for a year.
    app.use('/assets', express.static(path.join(CLIENT_DIST, 'assets'), { immutable: true, maxAge: '365d' }));
    // index.html and the other files are checked on every visit (a new build must reach players at once).
    app.use(express.static(CLIENT_DIST, { maxAge: 0 }));
    app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(CLIENT_DIST, 'index.html')));
  }
  app.use(errorHandler);
  return app;
}
