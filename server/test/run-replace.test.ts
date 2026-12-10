import { afterAll, beforeAll, describe, expect, it as vitestIt } from 'vitest';
import { seedFromFiles } from '../src/db/seed';
import type { RunState } from '../src/engine/types';
import { GameService } from '../src/http/game';
import { ActiveRunExistsError, type Repositories } from '../src/repo/interfaces';
import { createMemoryRepositories } from '../src/repo/memory';
import { createPrismaRepositories } from '../src/repo/prisma';
import { createTestDatabase, insertOldRunRow, TEST_DATABASE_URL, type TestDatabase } from './db';
import { content, engine } from './helpers';

let pgDb: TestDatabase | null = null;

const failure = async (p: Promise<unknown>): Promise<unknown> => {
  try {
    await p;
  } catch (e) {
    return e;
  }
  return null;
};
const codeOf = async (p: Promise<unknown>) => ((await failure(p)) as { code?: string } | null)?.code ?? null;

describe.each<[string, () => Promise<Repositories>, () => Promise<void>, boolean]>([
  ['memory', async () => createMemoryRepositories(), async () => {}, true],
  [
    'prisma (PostgreSQL)',
    async () => {
      pgDb = await createTestDatabase('run_replace');
      await seedFromFiles(pgDb.db);
      return createPrismaRepositories(pgDb.db);
    },
    async () => pgDb?.drop(),
    TEST_DATABASE_URL !== null,
  ],
])('one active run per player, replaced atomically: %s', (name, makeRepos, dropRepos, enabled) => {
  const it = enabled ? vitestIt : vitestIt.skip;
  let repos: Repositories;
  let userSeq = 0;
  const newUser = async () => (await repos.users.create(`replacer${++userSeq}`, 'hash')).id;
  const activeOf = async (userId: number) => {
    // Every active run of the player, not only the latest one.
    const all: RunState[] = [];
    for (let id = 1; id <= 40; id++) {
      const r = await repos.runs.findById(id);
      if (r && r.userId === userId && r.status === 'active') all.push(r);
    }
    return all;
  };

  beforeAll(async () => {
    if (enabled) repos = await makeRepos();
  }, 60_000);
  afterAll(async () => {
    if (enabled) await dropRepos();
  });

  it('replaces: the old run ends as abandoned, the new one is the only active one', async () => {
    const userId = await newUser();
    const first = await repos.runs.replaceActiveRun(null, engine.createRun(userId, 1));
    const second = await repos.runs.replaceActiveRun(engine.abandon(first).run, engine.createRun(userId, 2));
    expect(second.id).not.toBe(first.id);
    expect((await repos.runs.findById(first.id))?.deathCause).toBe('abandoned');
    expect((await activeOf(userId)).map((r) => r.id)).toEqual([second.id]);
  });

  it('a second active run is refused; a stale "abandoned" (already ended elsewhere) is not overwritten', async () => {
    const userId = await newUser();
    const first = await repos.runs.replaceActiveRun(null, engine.createRun(userId, 1));
    expect(await failure(repos.runs.replaceActiveRun(null, engine.createRun(userId, 2)))).toBeInstanceOf(ActiveRunExistsError);
    // Another request already ended `first` and started its own run.
    const theirs = await repos.runs.replaceActiveRun(engine.abandon(first).run, engine.createRun(userId, 3));
    const mine = engine.abandon(first).run;
    mine.kills = 99; // a different (older) picture of the ended run
    expect(await failure(repos.runs.replaceActiveRun(mine, engine.createRun(userId, 4)))).toBeInstanceOf(ActiveRunExistsError);
    expect((await repos.runs.findById(first.id))?.kills).toBe(first.kills);
    expect((await activeOf(userId)).map((r) => r.id)).toEqual([theirs.id]);
  });

  it('a failed insert keeps the old run active (nothing half-done)', async () => {
    const userId = await newUser();
    const old = await repos.runs.replaceActiveRun(null, engine.createRun(userId, 1));
    const broken = engine.createRun(userId, 2);
    if (name === 'memory') (broken as unknown as { bad: () => void }).bad = () => undefined; // cannot be cloned
    else broken.userId = 999_999; // no such user: the foreign key fails inside the transaction
    expect(await failure(repos.runs.replaceActiveRun(engine.abandon(old).run, broken))).not.toBeNull();
    const still = await repos.runs.findById(old.id);
    expect(still?.status).toBe('active');
    expect((await activeOf(userId)).map((r) => r.id)).toEqual([old.id]);
  });

  it('two POST /runs at once, even from two server processes, leave exactly one active run', async () => {
    const userId = await newUser();
    // Two services on one storage: their per-player queues do not know about each other, like two processes.
    const a = new GameService(repos, content);
    const b = new GameService(repos, content);
    const results = await Promise.allSettled([a.create(userId, undefined, false), b.create(userId, undefined, false)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await codeOf(Promise.reject((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason))).toBe('run_exists');
    expect(await activeOf(userId)).toHaveLength(1);
    // With force both may try to end the same run: still one active run at the end.
    await Promise.allSettled([a.create(userId, undefined, true), b.create(userId, undefined, true)]);
    expect(await activeOf(userId)).toHaveLength(1);
  });

  it('a refused new run (bad class) with force leaves the current one active', async () => {
    const userId = await newUser();
    const service = new GameService(repos, content);
    const current = (await service.create(userId, undefined, false)).run!;
    // A new run is made in the current season's world, and the storage keeps both (the seed never reaches the view).
    const stored = (await repos.runs.findById(current.id))!;
    expect([stored.season, stored.worldSeed]).toEqual([service.world.season, service.world.seed]);
    expect(current.season).toBe(service.world.season);
    expect(await codeOf(service.create(userId, undefined, true, 'wizard'))).toBe('unknown_class');
    expect((await activeOf(userId)).map((r) => r.id)).toEqual([current.id]);
  });
});

describe.skipIf(!TEST_DATABASE_URL)('migration one_active_run in PostgreSQL', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase('one_active_migration', { until: '20261210120000_one_active_run' });
    await seedFromFiles(db.db);
  }, 60_000);
  afterAll(async () => db?.drop());

  vitestIt('ends the older of two active runs as abandoned, keeps the newest; then a second active run is refused', async () => {
    const repos = createPrismaRepositories(db.db);
    const userId = (await repos.users.create('racer', 'hash')).id;
    // Before the index a race could leave two active runs (rows of that schema: no world seed yet).
    const older = { id: await insertOldRunRow(db, userId, engine.createRun(userId, 1)) };
    const newer = { id: await insertOldRunRow(db, userId, engine.createRun(userId, 2)) };
    await db.migrateRest();
    const a = await repos.runs.findById(older.id);
    expect([a?.status, a?.mode, a?.deathCause]).toEqual(['dead', 'dead', 'abandoned']);
    expect((await repos.runs.findById(newer.id))?.status).toBe('active');
    expect(await failure(repos.runs.create(engine.createRun(userId, 3)))).not.toBeNull();
  });
});
