import type { Express } from 'express';
import { createApp } from './app';
import { buildContent, loadBalance } from './content/loader';
import { AuthService, authRouter } from './http/auth';
import { GameService, gameRouter } from './http/game';
import type { Repositories } from './repo/interfaces';

export interface ServerOptions {
  jwtSecret: string;
  /** See AppDeps: browser origins allowed to call the API, and whether this is production. */
  corsOrigins?: string[];
  production?: boolean;
}

/** Composition root of the HTTP layer: wires repositories into services and routers. */
export async function createServer(repos: Repositories, options: ServerOptions): Promise<Express> {
  const auth = new AuthService(repos.users, options.jwtSecret);
  // The catalog comes through the repository (read once at start-up); numbers come from the single balance file.
  const content = buildContent(await repos.catalog.loadAll(), loadBalance());
  const game = new GameService(repos, content);
  return createApp({
    corsOrigins: options.corsOrigins,
    production: options.production,
    mountApi: (api) => {
      api.use('/auth', authRouter(auth));
      api.use(auth.middleware, gameRouter(game));
    },
  });
}
