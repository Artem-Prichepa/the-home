import { BATTLEMAPS_DIR } from './battlemap/store';
import { GAME_TITLE, loadServerConfig, type ServerConfig } from './config';
import { loadWorldConfig } from './content/world';
import { createPrismaClient } from './db/prisma';
import { ensureDevTester } from './dev/tester';
import { seedFromFiles } from './db/seed';
import type { Repositories } from './repo/interfaces';
import { createMemoryRepositories } from './repo/memory';
import { createPrismaRepositories } from './repo/prisma';
import type { WorldConfig } from './engine/worldSeed';
import { createServer } from './server';

let config: ServerConfig;
let world: WorldConfig;
try {
  config = loadServerConfig();
  world = loadWorldConfig();
} catch (e) {
  // A missing or wrong variable: one clear line instead of a stack trace.
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}

let repos: Repositories;
let close = async (): Promise<void> => {};
if (config.databaseUrl) {
  const db = createPrismaClient(config.databaseUrl);
  try {
    // The catalog always mirrors the JSON content of this build (players' data is not touched).
    await seedFromFiles(db);
  } catch (e) {
    // P2021: a table does not exist, i.e. the migrations have not been applied to this database yet.
    if ((e as { code?: string }).code === 'P2021') {
      console.error('The database has no tables yet: run `npm run db:deploy` (applies server/prisma/migrations) and start again.');
      process.exit(1);
    }
    throw e;
  }
  repos = createPrismaRepositories(db);
  close = () => db.$disconnect();
} else {
  console.warn('DATABASE_URL is not set: players and runs are kept in memory and are lost when the server stops.');
  repos = createMemoryRepositories();
}

if (config.devToolsWarning) console.warn(config.devToolsWarning);
if (config.devTools) {
  // Local developer tools: the test user exists in every storage (the in-memory one is empty after each start).
  const result = await ensureDevTester(repos.users, config.devTools);
  console.warn(`Developer tools ON (ENABLE_DEV_TOOLS): test user "${config.devTools.login}" ${result}. Never enable this in production.`);
}

if (config.battleMapEditor) console.warn(`Battle map editor ON (ENABLE_DEV_TOOLS): /api/dev/battlemaps writes to ${BATTLEMAPS_DIR}.`);

console.log(`World: season "${world.season}" (new runs are made in it; the seed is never sent to clients).`);
const app = await createServer(repos, {
  world,
  jwtSecret: config.jwtSecret,
  corsOrigins: config.corsOrigins,
  production: config.production,
  trustProxy: config.trustProxy,
  devTools: config.devTools,
  battleMapsDir: config.battleMapEditor ? BATTLEMAPS_DIR : null,
});
const server = app.listen(config.port, () => {
  console.log(`${GAME_TITLE} server: http://localhost:${config.port} (${config.databaseUrl ? 'PostgreSQL' : 'in-memory storage'})`);
});

// Hosts (Render, Fly) stop the process with SIGTERM: finish the requests in flight and close the pool.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    server.close(() => void close().then(() => process.exit(0)));
  });
}
