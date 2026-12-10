import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { SERVER_ROOT } from '../src/config';
import { createPrismaClient, type Db } from '../src/db/prisma';
import type { RunState } from '../src/engine/types';

/**
 * Tests of the Prisma repositories need a PostgreSQL database: set TEST_DATABASE_URL (in .env or the shell),
 * for example the local `npx prisma dev` database or a separate Neon branch. Without it these tests are skipped
 * and the same contracts run on the in-memory repositories only.
 *
 * Every test file gets its own schema with all migrations of server/prisma/migrations applied, so files can
 * run in parallel and the real tables are never touched.
 */
export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL?.trim() || null;

const MIGRATIONS = path.join(SERVER_ROOT, 'prisma', 'migrations');

export interface TestDatabase {
  db: Db;
  /** The schema of this test file (raw SQL must name it: the client's search path does not reach raw queries). */
  schema: string;
  /** Empties players' tables (users, runs and their child rows); the catalog stays. */
  clearPlayers(): Promise<void>;
  /** Applies the migrations left out by `until`. */
  migrateRest(): Promise<void>;
  /** Disconnects and drops the schema. */
  drop(): Promise<void>;
}

/**
 * `until`: apply only the migrations before this one (a folder name of server/prisma/migrations); the rest is applied
 * later with `migrateRest` (to check that a migration keeps the rows written before it).
 */
export async function createTestDatabase(name: string, options: { until?: string } = {}): Promise<TestDatabase> {
  if (!TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL is not set');
  const schema = `test_${name}_${process.pid}`.toLowerCase().replace(/[^a-z0-9_]/g, '_');
  const admin = new pg.Client({ connectionString: TEST_DATABASE_URL });
  await admin.connect();
  try {
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE; CREATE SCHEMA "${schema}";`);
  } finally {
    await admin.end();
  }
  const all = fs.readdirSync(MIGRATIONS).filter((d) => fs.statSync(path.join(MIGRATIONS, d)).isDirectory()).sort();
  const cut = options.until ? all.indexOf(options.until) : -1;
  if (options.until && cut < 0) throw new Error(`No migration ${options.until}`);
  // SET LOCAL: the search path lasts only for this transaction, so it never leaks into other sessions
  // (the local `prisma dev` server shares one PostgreSQL session between all connections).
  const migrate = async (dirs: string[]) => {
    const c = new pg.Client({ connectionString: TEST_DATABASE_URL });
    await c.connect();
    try {
      await c.query(`BEGIN; SET LOCAL search_path TO "${schema}";`);
      for (const dir of dirs) await c.query(fs.readFileSync(path.join(MIGRATIONS, dir, 'migration.sql'), 'utf8'));
      await c.query('COMMIT');
    } finally {
      await c.end();
    }
  };
  await migrate(cut < 0 ? all : all.slice(0, cut));
  const db = createPrismaClient(TEST_DATABASE_URL, { schema });
  return {
    db,
    schema,
    migrateRest: async () => {
      if (cut >= 0) await migrate(all.slice(cut));
    },
    clearPlayers: async () => {
      await db.$executeRawUnsafe(`TRUNCATE TABLE "${schema}"."users", "${schema}"."runs" RESTART IDENTITY CASCADE`);
    },
    drop: async () => {
      await db.$disconnect();
      const c = new pg.Client({ connectionString: TEST_DATABASE_URL });
      await c.connect();
      await c.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await c.end();
    },
  };
}

/**
 * Inserts a run row the way the schema before the world seed migration had it (no world_seed, no season): the
 * Prisma client of today cannot write such a row any more. Only the run row; child rows are empty. Returns its id.
 */
export async function insertOldRunRow(test: TestDatabase, userId: number, run: RunState, status: 'active' | 'dead' = 'active'): Promise<number> {
  const rows = await test.db.$queryRawUnsafe<{ id: number }[]>(
    `INSERT INTO "${test.schema}"."runs" ("user_id", "status", "mode", "elapsed_minutes", "paused", "speed", "rng_seed", "tick_counter", "level", "xp", "hp",
       "pending_level_ups", "str", "dex", "con", "per", "cha", "food", "coupons", "coupons_earned_total", "kills", "clears", "clear_score",
       "location_id", "visited_json", "misc_json")
     VALUES ($1, '${status}', $2, $3, true, 1, $4, 0, 1, 0, $5, 0, 0, 0, 0, 0, 0, $6, $7, 0, 0, 0, 0, $8, $9, $10) RETURNING "id"`,
    userId,
    run.mode,
    run.elapsedMinutes,
    run.rngSeed,
    run.hero.hp,
    run.food,
    run.coupons,
    run.locationId,
    JSON.stringify(run.visited),
    JSON.stringify({ ...run.misc, encounter: null }),
  );
  return rows[0]!.id;
}
