import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The single place where the game title lives on the server (clients use the `app.title` locale key). */
export const GAME_TITLE = 'The Home';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_ROOT = path.resolve(here, '..');
export const REPO_ROOT = path.resolve(SERVER_ROOT, '..');
export const CONTENT_DIR = path.join(SERVER_ROOT, 'content');
export const CLIENT_DIST = path.join(REPO_ROOT, 'client', 'dist');

// `.env` lives in the repository root, whatever folder the server is started from.
dotenv.config({ path: path.join(REPO_ROOT, '.env') });

/** A required variable: without it the process stops at start-up (secrets have no fallback values in the code). */
export function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not set: add it to .env in the repository root (see .env.example) or to the host's environment.`);
  return value;
}

/** The local test user of the developer tools (see loadDevTools). */
export interface DevToolsConfig {
  login: string;
  password: string;
}

/**
 * Developer tools (the test user, /api/dev/*) are on only when NODE_ENV is not production AND ENABLE_DEV_TOOLS=true,
 * and only with DEV_TESTER_LOGIN and DEV_TESTER_PASSWORD set: there are no built-in credentials.
 * `warning` explains why the tools stay off although they were asked for.
 */
export function loadDevTools(env: NodeJS.ProcessEnv = process.env): { tools: DevToolsConfig | null; warning?: string } {
  if (env.ENABLE_DEV_TOOLS?.trim() !== 'true') return { tools: null };
  if (env.NODE_ENV === 'production') return { tools: null, warning: 'ENABLE_DEV_TOOLS is ignored in production: the developer tools stay off.' };
  const login = env.DEV_TESTER_LOGIN?.trim() ?? '';
  const password = env.DEV_TESTER_PASSWORD ?? '';
  if (!login || !password) {
    return {
      tools: null,
      warning: 'ENABLE_DEV_TOOLS=true, but DEV_TESTER_LOGIN or DEV_TESTER_PASSWORD is empty: the test user and its tools stay off.',
    };
  }
  return { tools: { login, password } };
}

/**
 * The local battle map editor (/api/dev/battlemaps) needs no test user, only the same switch: NODE_ENV is not
 * production AND ENABLE_DEV_TOOLS=true.
 */
export function battleMapEditorEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ENABLE_DEV_TOOLS?.trim() === 'true' && env.NODE_ENV !== 'production';
}

export interface ServerConfig {
  port: number;
  jwtSecret: string;
  /** PostgreSQL connection string; null = in-memory storage (local runs only, refused in production). */
  databaseUrl: string | null;
  /** Origins allowed to call the API from a browser (CORS_ORIGIN, comma-separated); empty = same origin only. */
  corsOrigins: string[];
  production: boolean;
  /** Developer tools: null unless switched on for a local run (never in production). */
  devTools: DevToolsConfig | null;
  devToolsWarning?: string;
  /** Local battle map editor: whether /api/dev/battlemaps is mounted (never in production). */
  battleMapEditor: boolean;
  /** How many proxies in front of the server set X-Forwarded-For (TRUST_PROXY; 1 on Render); 0 = none. */
  trustProxy: number;
}

/** TRUST_PROXY: a number of proxy hops (never `true`: the client could then pick its own IP for the rate limits). */
export function parseTrustProxy(value: string | undefined): number {
  const raw = value?.trim() ?? '';
  if (!raw) return 0;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 10) throw new Error(`TRUST_PROXY must be a number of proxies (0..10), got "${value}"`);
  return n;
}

/** Reads the environment once, at start-up (src/index.ts). Tests pass their own options instead. */
export function loadServerConfig(): ServerConfig {
  const production = process.env.NODE_ENV === 'production';
  // An empty value (as in .env.example) means "not set".
  const port = Number(process.env.PORT?.trim() || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`PORT must be a port number, got "${process.env.PORT}"`);
  const databaseUrl = process.env.DATABASE_URL?.trim() || null;
  if (production && !databaseUrl) requireEnv('DATABASE_URL');
  const corsOrigins = (process.env.CORS_ORIGIN ?? '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const dev = loadDevTools();
  return {
    port,
    jwtSecret: requireEnv('JWT_SECRET'),
    databaseUrl,
    corsOrigins,
    production,
    devTools: dev.tools,
    devToolsWarning: dev.warning,
    battleMapEditor: battleMapEditorEnabled(),
    trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  };
}
