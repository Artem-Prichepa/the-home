import type { Express } from 'express';
import { createApp } from './app';
import { BattleMapStore } from './battlemap/store';
import { buildContent, loadBalance } from './content/loader';
import type { DevToolsConfig } from './config';
import { GameError } from './engine/types';
import { AuthService, authRouter } from './http/auth';
import { battleMapRouter } from './http/battlemaps';
import { devRouter } from './http/dev';
import { GameService, gameRouter } from './http/game';
import { loopbackOnly } from './http/loopback';
import type { Repositories } from './repo/interfaces';

export interface ServerOptions {
  jwtSecret: string;
  /** See AppDeps: browser origins allowed to call the API, and whether this is production. */
  corsOrigins?: string[];
  production?: boolean;
  /** Developer tools of a local run (null or absent: /api/dev/* answers 404, as in production). */
  devTools?: DevToolsConfig | null;
  /** Folder of the local battle map editor (null or absent: /api/dev/battlemaps answers 404, as in production). */
  battleMapsDir?: string | null;
}

/** Composition root of the HTTP layer: wires repositories into services and routers. */
export async function createServer(repos: Repositories, options: ServerOptions): Promise<Express> {
  const auth = new AuthService(repos.users, options.jwtSecret);
  // The catalog comes through the repository (read once at start-up); numbers come from the single balance file.
  const content = buildContent(await repos.catalog.loadAll(), loadBalance());
  const game = new GameService(repos, content, options.devTools?.login ?? null);
  return createApp({
    corsOrigins: options.corsOrigins,
    production: options.production,
    mountApi: (api) => {
      api.use('/auth', authRouter(auth));
      // Every developer route answers only requests from this machine (404 otherwise, even with ENABLE_DEV_TOOLS).
      api.use('/dev', loopbackOnly);
      // The editor works without a test user (no accounts at all), so it goes before the /dev guard below.
      if (options.battleMapsDir) api.use('/dev/battlemaps', battleMapRouter(new BattleMapStore(options.battleMapsDir), content.locations));
      if (options.devTools) api.use('/dev', auth.middleware, devRouter(game, options.devTools));
      else api.use('/dev', (_req, _res, next) => next(new GameError('not_found', {}, 404)));
      api.use(auth.middleware, gameRouter(game));
    },
  });
}
