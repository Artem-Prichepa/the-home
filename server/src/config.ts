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

export const config = {
  port: Number(process.env.PORT ?? 3000),
  jwtSecret: process.env.JWT_SECRET ?? 'dev-secret-the-home',
  dbPath: path.resolve(SERVER_ROOT, process.env.DB_PATH ?? './data/the-home.db'),
};
