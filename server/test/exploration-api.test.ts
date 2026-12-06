import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it as vitestIt } from 'vitest';
import { seedCatalog } from '../src/db/seed';
import type { ExplorationView } from '../src/engine/explore/explore';
import type { MoveResult } from '../src/engine/explore/move';
import type { RunView } from '../src/engine/view';
import type { Repositories } from '../src/repo/interfaces';
import { createMemoryRepositories } from '../src/repo/memory';
import { createPrismaRepositories } from '../src/repo/prisma';
import { createServer } from '../src/server';
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from './db';
import { exploreEngine, HALL1, mapModeRaw, placePlayer, TEST_LOCATION, YARD } from './explore-fixture';
import { makeRun, placeAt } from './helpers';

const raw = mapModeRaw();

// ---------- the run aggregate with map states, in both repositories ----------

let pgDb: TestDatabase | null = null;

describe.each<[string, () => Promise<Repositories>, () => Promise<void>, boolean]>([
  ['memory', async () => createMemoryRepositories(raw), async () => {}, true],
  [
    'prisma (PostgreSQL)',
    async () => {
      pgDb = await createTestDatabase('explore_repo');
      await seedCatalog(pgDb.db, raw);
      return createPrismaRepositories(pgDb.db);
    },
    async () => pgDb?.drop(),
    TEST_DATABASE_URL !== null,
  ],
])('exploration in the run repository: %s', (_name, makeRepos, dropRepos, enabled) => {
  const it = enabled ? vitestIt : vitestIt.skip;
  let repos: Repositories;
  beforeAll(async () => {
    if (enabled) repos = await makeRepos();
  }, 60_000);
  afterAll(async () => {
    if (enabled) await dropRepos();
  });

  it('into the hall, open a door, back to the yard: both map states come back from storage', async () => {
    let run = makeRun({ engine: exploreEngine, empty: true });
    placeAt(run, TEST_LOCATION);
    run.mode = 'map';
    run = exploreEngine.enterPlan(run).run;
    run.userId = (await repos.users.create('walker', 'x')).id;
    run = await repos.runs.create(run);
    run = exploreEngine.move(run, 8, 6).run;
    await repos.runs.save(run);
    const walked = (await repos.runs.findById(run.id))!;
    expect(walked.mapStates['test-yard'].player).toEqual({ x: 8, y: 6 });
    expect(walked.mapStates['test-yard'].explored).toBe(run.mapStates['test-yard'].explored);
    expect(walked.elapsedMinutes).toBe(run.elapsedMinutes);
    placePlayer(run, 12, 6);
    run = exploreEngine.usePortal(run, 'to-hall').run;
    await repos.runs.save(run);
    let loaded = (await repos.runs.findById(run.id))!;
    expect(loaded.exploration).toEqual({ locationId: TEST_LOCATION, mapId: 'test-hall-1' });
    loaded = exploreEngine.toggleObject(loaded, HALL1.doorA).run;
    loaded = exploreEngine.usePortal(loaded, 'to-yard').run;
    await repos.runs.save(loaded);

    const back = (await repos.runs.findById(run.id))!;
    expect(back).toEqual(loaded);
    expect(back.exploration).toEqual({ locationId: TEST_LOCATION, mapId: 'test-yard' });
    expect(back.mapStates['test-hall-1'].objects).toEqual({ [HALL1.doorA]: { open: true } });
    expect(back.mapStates['test-yard'].player).toEqual({ x: 12, y: 6 });
  });
});

describe.skipIf(!TEST_DATABASE_URL)('run_map_states in PostgreSQL', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    // Everything up to the migration before this step: a run saved there must load after it.
    db = await createTestDatabase('explore_migration', { until: '20261207120000_run_map_states' });
    await seedCatalog(db.db, raw);
  }, 60_000);
  afterAll(async () => db?.drop());

  vitestIt('the migration keeps the runs saved before it; broken rows are dropped; deleting a run deletes its map states', async () => {
    const plain = makeRun();
    const legacy = await db.db.run.create({
      data: {
        userId: (await db.db.user.create({ data: { login: 'old-timer', loginKey: 'old-timer', passwordHash: 'x' } })).id,
        status: 'active',
        mode: plain.mode,
        elapsedMinutes: plain.elapsedMinutes,
        paused: true,
        speed: 1,
        rngSeed: plain.rngSeed,
        tickCounter: 0,
        level: 1,
        xp: 0,
        hp: plain.hero.hp,
        pendingLevelUps: 0,
        str: 0,
        dex: 0,
        con: 0,
        per: 0,
        cha: 0,
        food: plain.food,
        coupons: plain.coupons,
        couponsEarnedTotal: 0,
        kills: 0,
        clears: 0,
        clearScore: 0,
        locationId: plain.locationId,
        visitedJson: JSON.stringify(plain.visited),
        // misc_json as it was before this step: no `exploration`.
        miscJson: JSON.stringify({ ...plain.misc, encounter: null }),
      },
      select: { id: true },
    });
    await db.migrateRest();
    const repos = createPrismaRepositories(db.db);
    const loaded = (await repos.runs.findById(legacy.id))!;
    expect(loaded.exploration).toBeNull();
    expect(loaded.mapStates).toEqual({});
    expect(loaded.locationId).toBe(plain.locationId);
    // It plays on (and a save writes the new table).
    await repos.runs.save(loaded);

    let run = makeRun({ engine: exploreEngine, empty: true });
    placeAt(run, TEST_LOCATION);
    run.mode = 'map';
    run = await repos.runs.create({ ...exploreEngine.enterPlan(run).run, userId: loaded.userId });
    expect(await db.db.runMapState.count({ where: { runId: run.id } })).toBe(1);
    // A broken row (bad JSON, or a state of another map) is dropped, the rest loads.
    await db.db.runMapState.createMany({
      data: [
        { runId: run.id, mapId: 'test-hall-1', stateJson: '{ broken' },
        { runId: run.id, mapId: 'test-hall-2', stateJson: JSON.stringify(run.mapStates['test-yard']) },
      ],
    });
    expect(Object.keys((await repos.runs.findById(run.id))!.mapStates)).toEqual(['test-yard']);
    // The unique key is the run and the map.
    await expect(db.db.runMapState.create({ data: { runId: run.id, mapId: 'test-yard', stateJson: '{}' } })).rejects.toThrow();
    await db.db.run.delete({ where: { id: run.id } });
    expect(await db.db.runMapState.count({ where: { runId: run.id } })).toBe(0);
  });
});

// ---------- HTTP ----------

interface Body {
  token: string;
  run: RunView;
  exploration: ExplorationView | null;
  move: MoveResult;
  error: { code: string; params: Record<string, unknown> };
}

let apiDb: TestDatabase | null = null;

describe.each<[string, () => Promise<Repositories>, () => Promise<void>, boolean]>([
  ['memory', async () => createMemoryRepositories(raw), async () => {}, true],
  [
    'prisma (PostgreSQL)',
    async () => {
      apiDb = await createTestDatabase('explore_api');
      await seedCatalog(apiDb.db, raw);
      return createPrismaRepositories(apiDb.db);
    },
    async () => apiDb?.drop(),
    TEST_DATABASE_URL !== null,
  ],
])('exploration API with %s repositories', (_name, makeRepos, dropRepos, enabled) => {
  const it = enabled ? vitestIt : vitestIt.skip;
  let server: Server;
  let repos: Repositories;
  let base = '';
  let token = '';
  let runId = 0;

  const call = async (method: string, path: string, body?: unknown, auth = true) => {
    const res = await fetch(`${base}/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(auth && token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Body };
  };
  /** Changes the stored run directly (what the next steps will do by walking). */
  const patch = async (fn: (run: NonNullable<Awaited<ReturnType<Repositories['runs']['findById']>>>) => void) => {
    const run = (await repos.runs.findById(runId))!;
    fn(run);
    await repos.runs.save(run);
  };

  beforeAll(async () => {
    if (!enabled) return;
    repos = await makeRepos();
    // The server reads the test location from the catalog (memory or the database) and its maps from the files.
    const app = await createServer(repos, { jwtSecret: 'test-secret' });
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    token = (await call('POST', '/auth/register', { login: 'explorer', password: 'secret123' })).body.token;
    runId = (await call('POST', '/runs', {})).body.run.id;
  }, 60_000);
  afterAll(async () => {
    if (!enabled) return;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await dropRepos();
  });

  it('needs a token', async () => {
    expect((await call('GET', `/runs/${runId}/exploration`, undefined, false)).status).toBe(401);
    expect((await call('POST', `/runs/${runId}/exploration/portal`, { portalId: 'exit' }, false)).status).toBe(401);
    expect((await call('POST', `/runs/${runId}/exploration/toggle`, { objectRef: 0 }, false)).status).toBe(401);
    expect((await call('POST', `/runs/${runId}/exploration/move`, { x: 1, y: 1 }, false)).status).toBe(401);
  });

  it('outside an exploration (the start hub, a plan location) every route answers not_in_exploration', async () => {
    const get = await call('GET', `/runs/${runId}/exploration`);
    expect(get.status).toBe(409);
    expect(get.body.error.code).toBe('not_in_exploration');
    expect((await call('POST', `/runs/${runId}/exploration/portal`, { portalId: 'exit' })).body.error.code).toBe('not_in_exploration');
    expect((await call('POST', `/runs/${runId}/exploration/toggle`, { objectRef: 0 })).body.error.code).toBe('not_in_exploration');
    expect((await call('POST', `/runs/${runId}/exploration/move`, { x: 1, y: 1 })).body.error.code).toBe('not_in_exploration');
    // The run view has no exploration field there.
    expect('exploration' in (await call('GET', '/runs/current')).body.run).toBe(false);
    expect((await call('GET', '/runs/9999/exploration')).status).toBe(404);
    expect((await call('POST', `/runs/${runId}/exploration/toggle`, { objectRef: -1 })).body.error.code).toBe('invalid_input');
    expect((await call('POST', `/runs/${runId}/exploration/portal`, {})).body.error.code).toBe('invalid_input');
  });

  it('opening the test location starts the exploration; portals, doors and the way out work', async () => {
    await patch((run) => {
      placeAt(run, TEST_LOCATION);
      run.mode = 'map';
    });
    const opened = await call('POST', `/runs/${runId}/plan`, { open: true });
    expect(opened.status).toBe(200);
    expect(opened.body.run.exploration).toEqual({ mapId: 'test-yard' });

    const view = await call('GET', `/runs/${runId}/exploration`);
    expect(view.status).toBe(200);
    expect(view.body.exploration).toMatchObject({
      locationId: TEST_LOCATION,
      mapId: 'test-yard',
      state: { player: { x: 1, y: 6 }, objects: {}, visited: true },
      breadcrumbs: [
        { kind: 'location', id: TEST_LOCATION },
        { kind: 'map', id: 'test-yard', name: 'Тест: двір' },
      ],
    });
    expect(view.body.exploration!.portals.map((p) => p.id)).toEqual(['exit', 'to-hall']);
    expect(view.body.exploration).toMatchObject({ player: { x: 1, y: 6 }, enemies: [] });
    expect(view.body.exploration!.visible.length).toBeGreaterThan(0);
    expect(view.body.exploration!.explored).toBe(view.body.exploration!.state.explored);
    expect('enemies' in view.body.exploration!.state).toBe(false);

    // The plan of a map location is left only through its way out.
    const close = await call('POST', `/runs/${runId}/plan`, { open: false });
    expect([close.status, close.body.error.code]).toEqual([409, 'exit_via_portal']);

    const minute = opened.body.run.clock.elapsedMinutes;
    const walked = await call('POST', `/runs/${runId}/exploration/move`, { x: 5, y: 6 });
    expect(walked.status).toBe(200);
    expect(walked.body.move).toMatchObject({ from: { x: 1, y: 6 }, to: { x: 5, y: 6 }, minutes: 4, stop: 'arrived', spotted: false });
    expect(walked.body.exploration!.player).toEqual({ x: 5, y: 6 });
    expect(walked.body.run.clock.elapsedMinutes).toBe(minute + 4);
    const fog = await call('POST', `/runs/${runId}/exploration/move`, { x: 14, y: 4 });
    expect([fog.status, fog.body.error.code]).toEqual([409, 'target_unknown_or_blocked']);
    expect((await call('POST', `/runs/${runId}/exploration/move`, { x: -1, y: 4 })).body.error.code).toBe('invalid_input');
    expect((await call('POST', `/runs/${runId}/exploration/move`, { x: 1 })).body.error.code).toBe('invalid_input');

    const far = await call('POST', `/runs/${runId}/exploration/portal`, { portalId: 'to-hall' });
    expect([far.status, far.body.error.code]).toEqual([409, 'too_far']);
    const unknown = await call('POST', `/runs/${runId}/exploration/portal`, { portalId: 'chimney' });
    expect([unknown.status, unknown.body.error.code]).toEqual([404, 'portal_not_found']);

    await patch((run) => placePlayer(run, 12, 6));
    const door = await call('POST', `/runs/${runId}/exploration/toggle`, { objectRef: YARD.door });
    expect(door.status).toBe(200);
    expect(door.body.exploration!.state.objects).toEqual({ [YARD.door]: { open: true } });

    const inside = await call('POST', `/runs/${runId}/exploration/portal`, { portalId: 'to-hall' });
    expect(inside.status).toBe(200);
    expect(inside.body.exploration).toMatchObject({ mapId: 'test-hall-1', state: { player: { x: 1, y: 4 } } });
    expect(inside.body.run.exploration).toEqual({ mapId: 'test-hall-1' });

    expect((await call('POST', `/runs/${runId}/exploration/toggle`, { objectRef: HALL1.doorA })).status).toBe(200);
    await patch((run) => placePlayer(run, 10, 5));
    const locked = await call('POST', `/runs/${runId}/exploration/toggle`, { objectRef: HALL1.lockedDoor });
    expect([locked.status, locked.body.error.code]).toEqual([409, 'locked']);

    await patch((run) => placePlayer(run, 1, 4));
    const yardAgain = await call('POST', `/runs/${runId}/exploration/portal`, { portalId: 'to-yard' });
    expect(yardAgain.body.exploration).toMatchObject({ mapId: 'test-yard', state: { player: { x: 12, y: 6 }, objects: { [YARD.door]: { open: true } } } });
    const stored = (await repos.runs.findById(runId))!;
    expect(stored.mapStates['test-hall-1'].objects).toEqual({ [HALL1.doorA]: { open: true } });

    await patch((run) => placePlayer(run, 1, 6));
    const out = await call('POST', `/runs/${runId}/exploration/portal`, { portalId: 'exit' });
    expect(out.status).toBe(200);
    expect(out.body.exploration).toBeNull();
    expect(out.body.run.mode).toBe('map');
    expect('exploration' in out.body.run).toBe(false);
    expect((await call('GET', `/runs/${runId}/exploration`)).body.error.code).toBe('not_in_exploration');
  });
});
