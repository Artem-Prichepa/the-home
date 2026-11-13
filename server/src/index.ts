import { config, GAME_TITLE } from './config';
import { openDatabase } from './db/database';
import { seedFromFiles } from './db/seed';
import { createSqliteRepositories } from './repo/sqlite';
import { createServer } from './server';

const db = openDatabase(config.dbPath);
// The catalog always mirrors the JSON content, so a fresh clone works without a separate seed step.
seedFromFiles(db);

const app = createServer(createSqliteRepositories(db), { jwtSecret: config.jwtSecret });
app.listen(config.port, () => {
  console.log(`${GAME_TITLE} server: http://localhost:${config.port}`);
});
