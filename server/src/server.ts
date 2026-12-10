import type { Express } from 'express';
import { createApp } from './app';
import { loadExplorationLibrary } from './battlemap/exploration';
import { BATTLEMAPS_DIR, BattleMapStore } from './battlemap/store';
import { buildContent, loadBalance, withFileContent } from './content/loader';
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
  /** Folder the maps of `map` locations are read from (server/content/battlemaps when absent). */
  explorationMapsDir?: string;
}

/** Composition root of the HTTP layer: wires repositories into services and routers. */
export async function createServer(repos: Repositories, options: ServerOptions): Promise<Express> {
  const auth = new AuthService(repos.users, options.jwtSecret);
  // The catalog comes through the repository (read once at start-up); numbers come from the single balance file.
  // Classes and the bestiary come from files only (like the battle maps below).
  const content = withFileContent(buildContent(await repos.catalog.loadAll(), loadBalance()));
  // Battle maps of the `map` locations live in files, not in the database (none are read while every location is a plan).
  const exploration = await loadExplorationLibrary(new BattleMapStore(options.explorationMapsDir ?? BATTLEMAPS_DIR), content.locationList);
  for (const problem of exploration.problems) console.warn(`Exploration off (entered as a plan): ${problem}`);
  content.exploration = exploration.library;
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
