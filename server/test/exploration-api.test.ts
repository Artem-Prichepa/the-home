import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it as vitestIt } from 'vitest';
import { seedCatalog } from '../src/db/seed';
import type { SearchResult, TakeResult } from '../src/engine/explore/containers';
import type { ExplorationView } from '../src/engine/explore/explore';
import type { UnlockResult } from '../src/engine/explore/locks';
import type { MoveResult } from '../src/engine/explore/move';
import type { RunView } from '../src/engine/view';
import type { Repositories } from '../src/repo/interfaces';
import { createMemoryRepositories } from '../src/repo/memory';
import { createPrismaRepositories } from '../src/repo/prisma';
import { createServer } from '../src/server';
import { createTestDatabase, insertOldRunRow, TEST_DATABASE_URL, type TestDatabase } from './db';
import { exploreEngine, HALL1, HALL1_CONTAINERS, inHall1, mapModeRaw, placePlayer, TEST_LOCATION, YARD } from './explore-fixture';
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

  it('searched containers, opened locks and alerted enemies come back from storage', async () => {
    let run = inHall1({ x: 11, y: 2 });
    run.userId = (await repos.users.create('searcher', 'x')).id;
    run = await repos.runs.create(run);
    run = exploreEngine.search(run, HALL1_CONTAINERS.crate, 'quick').run;
    placePlayer(run, 4, 2);
    run.inventory.key_tag = 1;
    run = exploreEngine.unlock(run, { type: 'container', id: HALL1_CONTAINERS.safe }, 'key').run;
    run = exploreEngine.search(run, HALL1_CONTAINERS.safe, 'normal').run;
    run = exploreEngine.take(run, HALL1_CONTAINERS.safe, 'all').run;
    await repos.runs.save(run);
    const back = (await repos.runs.findById(run.id))!;
    expect(back).toEqual(run);
    expect(back.mapStates['test-hall-1'].containers[HALL1_CONTAINERS.crate]).toMatchObject({ searched: 'quick', opened: true });
    expect(back.mapStates['test-hall-1'].containers[HALL1_CONTAINERS.safe]).toMatchObject({ unlocked: true, unlockedBy: 'key', searched: 'normal', items: [] });
    // The noise woke the sleeper; behind the locked door it could not get to it, searched where it stood and calmed
    // down (step 6: enemies act), and that too comes back from storage.
    expect(back.mapStates['test-hall-1'].enemies['2'].enemies[0].mode).toBe('idle');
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
    // A run row of that time (str..cha 0, misc_json without `exploration`), written in plain SQL.
    const userId = (await db.db.user.create({ data: { login: 'old-timer', loginKey: 'old-timer', passwordHash: 'x' } })).id;
    const legacy = { id: await insertOldRunRow(db, userId, plain) };
    await db.migrateRest();
    const repos = createPrismaRepositories(db.db);
    const loaded = (await repos.runs.findById(legacy.id))!;
    expect(loaded.exploration).toBeNull();
    expect(loaded.mapStates).toEqual({});
    expect(loaded.locationId).toBe(plain.locationId);
    // The world seed migration: a run made before it is `legacy`, its world seed is its own seed.
    expect([loaded.season, loaded.worldSeed]).toEqual(['legacy', plain.rngSeed]);
    // It plays on (and a save writes the new table).
    await repos.runs.save(loaded);

    let run = makeRun({ engine: exploreEngine, empty: true });
    placeAt(run, TEST_LOCATION);
    run.mode = 'map';
    // Another player: one player may have only one active run (uq_runs_one_active), and the legacy one still is.
    const other = await repos.users.create('newcomer', 'x');
    run = await repos.runs.create({ ...exploreEngine.enterPlan(run).run, userId: other.id });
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
  search: SearchResult;
  take: TakeResult;
  unlock: UnlockResult;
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
    expect((await call('POST', `/runs/${runId}/exploration/search`, { containerId: 'x', mode: 'quick' }, false)).status).toBe(401);
    expect((await call('POST', `/runs/${runId}/exploration/take`, { containerId: 'x', all: true }, false)).status).toBe(401);
    expect((await call('POST', `/runs/${runId}/exploration/unlock`, { target: { type: 'door', id: 0 }, method: 'force' }, false)).status).toBe(401);
  });

  it('outside an exploration (the start hub, a plan location) every route answers not_in_exploration', async () => {
    const get = await call('GET', `/runs/${runId}/exploration`);
    expect(get.status).toBe(409);
    expect(get.body.error.code).toBe('not_in_exploration');
    expect((await call('POST', `/runs/${runId}/exploration/portal`, { portalId: 'exit' })).body.error.code).toBe('not_in_exploration');
    expect((await call('POST', `/runs/${runId}/exploration/toggle`, { objectRef: 0 })).body.error.code).toBe('not_in_exploration');
    expect((await call('POST', `/runs/${runId}/exploration/move`, { x: 1, y: 1 })).body.error.code).toBe('not_in_exploration');
    expect((await call('POST', `/runs/${runId}/exploration/search`, { containerId: 'yard-box', mode: 'quick' })).body.error.code).toBe('not_in_exploration');
    expect((await call('POST', `/runs/${runId}/exploration/take`, { containerId: 'yard-box', index: 0 })).body.error.code).toBe('not_in_exploration');
    const unlockOutside = await call('POST', `/runs/${runId}/exploration/unlock`, { target: { type: 'portal', id: 'exit' }, method: 'force' });
    expect(unlockOutside.body.error.code).toBe('not_in_exploration');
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

  it('containers: search, take, locks with a key and a lockpick; the view never shows unfound things', async () => {
    await patch((run) => {
      placeAt(run, TEST_LOCATION);
      run.mode = 'map';
      // A fixed seed and a quiet world: the same loot and rolls every time, no encounter interrupts a search.
      run.rngSeed = 42;
      run.camps = [];
      run.units = [];
    });
    expect((await call('POST', `/runs/${runId}/plan`, { open: true })).status).toBe(200);
    await patch((run) => placePlayer(run, 12, 6));
    expect((await call('POST', `/runs/${runId}/exploration/portal`, { portalId: 'to-hall' })).body.exploration!.mapId).toBe('test-hall-1');
    const crate = HALL1_CONTAINERS.crate;
    const safe = HALL1_CONTAINERS.safe;

    await patch((run) => placePlayer(run, 11, 2));
    const before = (await call('GET', `/runs/${runId}/exploration`)).body.exploration!;
    expect(before.containers.find((c) => c.id === crate)).toMatchObject({ searched: null, items: [], locked: false });
    expect('containers' in before.state).toBe(false);
    const quick = await call('POST', `/runs/${runId}/exploration/search`, { containerId: crate, mode: 'quick' });
    expect(quick.status).toBe(200);
    expect(quick.body.search).toMatchObject({ containerId: crate, mode: 'quick', interrupted: false });
    expect(quick.body.search.noise).toBeGreaterThan(0);
    const seenCrate = quick.body.exploration!.containers.find((c) => c.id === crate)!;
    expect(seenCrate.items).toEqual(quick.body.search.found);
    const stored = (await repos.runs.findById(runId))!.mapStates['test-hall-1'].containers[crate];
    expect(seenCrate.items).toHaveLength(stored.items!.filter((l) => l.found).length);
    expect((await call('POST', `/runs/${runId}/exploration/search`, { containerId: crate, mode: 'quick' })).body.error.code).toBe('already_searched');
    const normal = await call('POST', `/runs/${runId}/exploration/search`, { containerId: crate, mode: 'normal' });
    expect(normal.body.search.noise).toBe(0);
    const all = normal.body.exploration!.containers.find((c) => c.id === crate)!;
    expect(all).toMatchObject({ searched: 'normal', exhausted: true });
    expect(all.items).toHaveLength(stored.items!.length);
    const took = await call('POST', `/runs/${runId}/exploration/take`, { containerId: crate, all: true });
    expect(took.status).toBe(200);
    expect(took.body.take.taken.map((t) => t.itemId)).toEqual(all.items.map((t) => t.itemId));
    expect(took.body.exploration!.containers.find((c) => c.id === crate)!.items).toEqual([]);
    const none = await call('POST', `/runs/${runId}/exploration/take`, { containerId: crate, index: 0 });
    expect([none.status, none.body.error.code]).toEqual([404, 'item_not_found']);

    await patch((run) => {
      placePlayer(run, 4, 2);
      // The crate may have held the key of the safe (key_tag is household junk).
      delete run.inventory.key_tag;
    });
    const locked = await call('POST', `/runs/${runId}/exploration/search`, { containerId: safe, mode: 'normal' });
    expect([locked.status, locked.body.error.code, locked.body.error.params.methods]).toEqual([409, 'locked', ['lockpick', 'knife', 'force', 'hands', 'key']]);
    const noKey = await call('POST', `/runs/${runId}/exploration/unlock`, { target: { type: 'container', id: safe }, method: 'key' });
    expect([noKey.status, noKey.body.error.code]).toEqual([409, 'no_tool']);
    await patch((run) => {
      run.inventory.key_tag = 1;
    });
    const opened = await call('POST', `/runs/${runId}/exploration/unlock`, { target: { type: 'container', id: safe }, method: 'key' });
    expect(opened.status).toBe(200);
    expect(opened.body.unlock).toMatchObject({ unlocked: true, roll: null, method: 'key' });
    expect(opened.body.exploration!.containers.find((c) => c.id === safe)).toMatchObject({ locked: false, methods: [] });
    expect((await call('POST', `/runs/${runId}/exploration/search`, { containerId: safe, mode: 'normal' })).status).toBe(200);

    await patch((run) => {
      placePlayer(run, 9, 5);
      run.inventory.tools = 1;
    });
    const picked = await call('POST', `/runs/${runId}/exploration/unlock`, { target: { type: 'door', id: HALL1.lockedDoor }, method: 'lockpick' });
    expect(picked.status).toBe(200);
    expect(picked.body.unlock.roll).toMatchObject({ stat: 'dex', target: 15, note: 'lock:lockpick' });
    expect(picked.body.exploration!.locks.find((l) => l.objectRef === HALL1.lockedDoor)!.locked).toBe(!picked.body.unlock.unlocked);
    const wrong = await call('POST', `/runs/${runId}/exploration/unlock`, { target: { type: 'door', id: HALL1.lockedDoor }, method: 'hands' });
    expect(wrong.body.error.code).toBe(picked.body.unlock.unlocked ? 'not_locked' : 'method_not_allowed');

    for (const bad of [
      ['search', { containerId: crate, mode: 'deep' }],
      ['search', { containerId: crate }],
      ['take', { containerId: crate }],
      ['take', { containerId: crate, index: 0, all: true }],
      ['take', { containerId: crate, all: false }],
      ['unlock', { target: { type: 'container', id: 3 }, method: 'force' }],
      ['unlock', { target: { type: 'door', id: HALL1.lockedDoor }, method: 'magic' }],
      ['unlock', { target: { type: 'window', id: 'w' }, method: 'force' }],
    ] as const) {
      expect((await call('POST', `/runs/${runId}/exploration/${bad[0]}`, bad[1])).body.error.code, JSON.stringify(bad)).toBe('invalid_input');
    }
  });

  it('a fight on the map: the fight carries the fog; POST combat escape leaves through a portal next to the hero', async () => {
    await patch((run) => {
      const hall = inHall1({ x: 1, y: 4 });
      Object.assign(hall.mapStates['test-hall-1'].enemies['1'].enemies[0], { x: 3, y: 5, mode: 'idle' });
      Object.assign(run, { ...hall, id: run.id, userId: run.userId });
    });
    const engaged = await call('POST', `/runs/${runId}/exploration/engage`, { enemyUid: 'g1-0' });
    expect(engaged.status).toBe(200);
    expect(engaged.body.run.battle).toMatchObject({ status: 'active', turn: 'hero' });
    expect(engaged.body.run.battle!.explored).not.toBe('');
    expect(engaged.body.run.battle!.visible).not.toBe('');
    const far = await call('POST', `/runs/${runId}/combat`, { action: 'escape', portalId: 'stairs-up' });
    expect(far.body.error.code).toBe('too_far');
    const fled = await call('POST', `/runs/${runId}/combat`, { action: 'escape', portalId: 'to-yard' });
    expect(fled.status).toBe(200);
    expect(fled.body.run.battle ?? null).toBeNull();
    expect(fled.body.run.exploration).toEqual({ mapId: 'test-yard' });
  });
});
