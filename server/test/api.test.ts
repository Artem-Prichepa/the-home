import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it as vitestIt } from 'vitest';
import { seedFromFiles } from '../src/db/seed';
import type { Repositories } from '../src/repo/interfaces';
import { createMemoryRepositories } from '../src/repo/memory';
import { createPrismaRepositories } from '../src/repo/prisma';
import { createServer } from '../src/server';
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from './db';
import { loadWorldConfig } from '../src/content/world';
import { fastClock } from './helpers';

const world = loadWorldConfig();

import type { ContentView, RunView } from '../src/engine/view';
import type { LeaderboardEntry } from '../src/repo/interfaces';

/** Shape of every API answer the test reads (each endpoint fills only its part). */
interface ApiBody {
  ok: boolean;
  title: string;
  token: string;
  login: string;
  run: RunView;
  applied: number;
  error: { code: string; params: Record<string, unknown> };
  locations: ContentView['locations'];
  links: ContentView['links'];
  entries: LeaderboardEntry[];
  season: string;
}

function client(base: string) {
  let token = '';
  const call = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: ApiBody }> => {
    const res = await fetch(`${base}/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as ApiBody };
  };
  return {
    get: (p: string) => call('GET', p),
    post: (p: string, b: unknown = {}) => call('POST', p, b),
    setToken: (t: string) => (token = t),
  };
}

let pgDb: TestDatabase | null = null;

describe.each<[string, () => Promise<Repositories>, () => Promise<void>, boolean]>([
  [
    'prisma (PostgreSQL)',
    async () => {
      pgDb = await createTestDatabase('api');
      await seedFromFiles(pgDb.db);
      return createPrismaRepositories(pgDb.db);
    },
    async () => pgDb?.drop(),
    TEST_DATABASE_URL !== null,
  ],
  ['memory', async () => createMemoryRepositories(), async () => {}, true],
])('HTTP API with %s repositories', (_name, makeRepos, dropRepos, enabled) => {
  let server: Server;
  let api: ReturnType<typeof client>;
  // Without TEST_DATABASE_URL the PostgreSQL variant is skipped.
  const it = enabled ? vitestIt : vitestIt.skip;

  beforeAll(async () => {
    if (!enabled) return;
    const app = await createServer(await makeRepos(), { jwtSecret: 'test', now: fastClock() });
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    api = client(`http://localhost:${(server.address() as AddressInfo).port}`);
  }, 60_000);

  afterAll(async () => {
    if (!enabled) return;
    server?.closeAllConnections();
    server?.close();
    await dropRepos();
  });

  it('requires a token for everything except health and auth', async () => {
    expect((await api.get('/health')).status).toBe(200);
    expect((await api.get('/runs/current')).status).toBe(401);
    expect((await api.get('/content')).status).toBe(401);
    expect((await api.get('/nope')).status).toBe(401);
  });

  it('registers, creates a run and plays through the main endpoints', async () => {
    const reg = await api.post('/auth/register', { login: 'tester', password: 'secret123' });
    expect(reg.status).toBe(201);
    api.setToken(reg.body.token);
    expect((await api.post('/auth/register', { login: 'tester', password: 'secret123' })).body.error.code).toBe('login_taken');

    expect((await api.get('/runs/current')).body.run).toBeNull();
    const content = await api.get('/content');
    expect(content.body.locations).toHaveLength(12);
    expect(content.body.links).toHaveLength(22);

    expect((await api.post('/runs', { stats: { str: 9 } })).body.error.code).toBe('bad_stats');
    expect((await api.post('/runs', { stats: { str: -3 } })).body.error.code).toBe('bad_stats');
    expect((await api.post('/runs', { stats: { luck: 1 } })).status).toBe(400);
    const created = await api.post('/runs', { stats: { dex: 2, per: 1 } });
    expect(created.status).toBe(201);
    const id = created.body.run.id as number;
    expect(created.body.run.clock.paused).toBe(true);
    // The run names its season; no seed of any kind leaves the server (the world's could be guessed from it).
    expect(created.body.run.season).toBe(world.season);
    expect(JSON.stringify(created.body)).not.toMatch(/seed/i);
    expect((await api.post('/runs', {})).body.error.code).toBe('run_exists');
    // Characteristic points: the client only asks for "+1"; a new hero has no free points yet.
    expect(created.body.run.hero.statPoints).toBe(0);
    const noPoints = await api.post(`/runs/${id}/stat`, { stat: 'dex' });
    expect([noPoints.status, noPoints.body.error.code]).toEqual([409, 'no_stat_points']);
    expect((await api.post(`/runs/${id}/stat`, { stat: 'luck' })).status).toBe(400);
    expect((await api.post(`/runs/${id}/stat`, { stat: 'dex', amount: 5 })).status).toBe(400);

    // Paused: advance is rejected; after unpausing time moves and the state is persisted.
    expect((await api.post(`/runs/${id}/advance`, { minutes: 5 })).body.error.code).toBe('clock_paused');
    expect((await api.post(`/runs/${id}/clock`, { paused: false, speed: 2 })).body.run.clock).toMatchObject({ paused: false, speed: 2 });
    const adv = await api.post(`/runs/${id}/advance`, { minutes: 10 });
    expect(adv.body.applied).toBe(10);
    expect((await api.get('/runs/current')).body.run.clock.elapsedMinutes).toBe(adv.body.run.clock.elapsedMinutes);

    // Validation and state errors come back as codes.
    expect((await api.post(`/runs/${id}/advance`, { minutes: 'x' })).status).toBe(400);
    expect((await api.post(`/runs/${id}/travel`, { to: 'tower' })).body.error).toMatchObject({ code: 'action_not_allowed' });
    expect((await api.post(`/runs/9999/advance`, { minutes: 1 })).status).toBe(404);

    // Trade, leave the hub, travel.
    const bandages = created.body.run.inventory.find((i) => i.id === 'bandage')?.qty as number;
    await api.post(`/runs/${id}/npc`, { npcId: 'trader', action: 'open' });
    const buy = await api.post(`/runs/${id}/npc`, { npcId: 'trader', action: 'buy', itemId: 'bandage', qty: 1 });
    expect(buy.body.run.inventory.find((i) => i.id === 'bandage')?.qty).toBe(bandages + 1);
    await api.post(`/runs/${id}/npc`, { npcId: 'trader', action: 'close' });
    await api.post(`/runs/${id}/advance`, { minutes: 5 });
    expect((await api.post(`/runs/${id}/plan`, { open: false })).body.run.mode).toBe('map');
    const travel = await api.post(`/runs/${id}/travel`, { to: 'tower' });
    expect(travel.body.run.mode).toBe('travel');
    expect(travel.body.run.action?.type).toBe('travel');
    const back = await api.post(`/runs/${id}/action/cancel`, { how: 'return' });
    expect(back.body.run.position.edge?.to).toBe('north');

    // The view never leaks hidden content or text.
    const view = JSON.stringify(back.body.run);
    expect(view).not.toContain('rngSeed');
    expect(view).not.toContain('"content"');

    // Abandon: the run ends and appears on the boards with the login only.
    const dead = await api.post(`/runs/${id}/abandon`);
    expect(dead.body.run.status).toBe('dead');
    expect((await api.post(`/runs/${id}/advance`, { minutes: 1 })).body.error.code).toBe('run_over');
    for (const type of ['days', 'coupons', 'kills', 'clears']) {
      // Without a season: the current one (server/content/world.json), named in the answer and in every row.
      const board = await api.get(`/leaderboard?type=${type}`);
      expect(board.body.season).toBe(world.season);
      expect(board.body.entries).toEqual([expect.objectContaining({ rank: 1, login: 'tester', days: 1, season: world.season })]);
      expect(Object.keys(board.body.entries[0]).sort()).toEqual(['clearScore', 'clears', 'coupons', 'days', 'kills', 'login', 'rank', 'season']);
    }
    expect((await api.get(`/leaderboard?type=days&season=legacy`)).body.entries).toEqual([]);
    expect((await api.get('/leaderboard?type=hacks')).status).toBe(400);
    expect((await api.get('/leaderboard?type=days&season=Bad%20Season')).status).toBe(400);
    expect((await api.post('/runs', {})).status).toBe(201);
  });

  it('does not let one player touch another player\'s run', async () => {
    const other = client(`http://localhost:${(server.address() as AddressInfo).port}`);
    const reg = await other.post('/auth/register', { login: 'intruder', password: 'secret123' });
    other.setToken(reg.body.token);
    const mine = (await api.get('/runs/current')).body.run.id as number;
    expect((await other.post(`/runs/${mine}/clock`, { paused: false })).status).toBe(404);
  });
});
