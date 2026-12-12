import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import bcrypt from 'bcryptjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadDevTools, type DevToolsConfig } from '../src/config';
import { ensureDevTester } from '../src/dev/tester';
import {
  AdjustStatCommand,
  DEV_LIMITS,
  GiveItemCommand,
  SetResourcesCommand,
  SkipTimeCommand,
  TesterKitCommand,
  TESTER_KIT,
} from '../src/engine/dev/devCommands';
import { heroSheet } from '../src/engine/hero/stats';
import type { RunState } from '../src/engine/types';
import type { RunView } from '../src/engine/view';
import { MemoryUserRepository, createMemoryRepositories } from '../src/repo/memory';
import { PrismaUserRepository } from '../src/repo/prisma';
import { createServer } from '../src/server';
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from './db';
import { codeOf, content, engine, makeRun } from './helpers';

const TOOLS: DevToolsConfig = { login: 'tester_1', password: 'admin123' };

describe('dev tools: switched on only outside production and only on request', () => {
  const on = { ENABLE_DEV_TOOLS: 'true', DEV_TESTER_LOGIN: 'tester_1', DEV_TESTER_PASSWORD: 'admin123' };

  it('needs ENABLE_DEV_TOOLS=true, a login and a password, and never works in production', () => {
    expect(loadDevTools({}).tools).toBeNull();
    expect(loadDevTools({ ...on, ENABLE_DEV_TOOLS: 'false' }).tools).toBeNull();
    expect(loadDevTools({ ...on, ENABLE_DEV_TOOLS: '1' }).tools).toBeNull();
    const prod = loadDevTools({ ...on, NODE_ENV: 'production' });
    expect(prod.tools).toBeNull();
    expect(prod.warning).toMatch(/production/);
    expect(loadDevTools({ ...on, DEV_TESTER_PASSWORD: '' }).tools).toBeNull();
    expect(loadDevTools({ ...on, DEV_TESTER_LOGIN: ' ' }).warning).toMatch(/empty/);
    expect(loadDevTools({ ...on, NODE_ENV: 'development' }).tools).toEqual(TOOLS);
  });
});

describe('test user', () => {
  it('is created once with a bcrypt hash; a second call changes nothing', async () => {
    const users = new MemoryUserRepository();
    expect(await ensureDevTester(users, TOOLS)).toBe('created');
    expect(await ensureDevTester(users, TOOLS)).toBe('exists');
    const user = await users.findByLogin('tester_1');
    expect(user?.passwordHash).not.toContain('admin123');
    expect(bcrypt.getRounds(user!.passwordHash)).toBeGreaterThanOrEqual(10);
    expect(await bcrypt.compare('admin123', user!.passwordHash)).toBe(true);
    await expect(ensureDevTester(new MemoryUserRepository(), { login: 'x', password: 'admin123' })).rejects.toThrow(/login rules/);
  });

  describe.skipIf(!TEST_DATABASE_URL)('in PostgreSQL', () => {
    let pgDb: TestDatabase;
    beforeAll(async () => {
      pgDb = await createTestDatabase('dev_tools');
    });
    afterAll(async () => {
      await pgDb?.drop();
    });

    it('is idempotent there too (one row)', async () => {
      const users = new PrismaUserRepository(pgDb.db);
      expect(await ensureDevTester(users, TOOLS)).toBe('created');
      expect(await ensureDevTester(users, TOOLS)).toBe('exists');
      expect(await pgDb.db.user.count({ where: { loginKey: 'tester_1' } })).toBe(1);
    });
  });
});

describe('dev commands (engine)', () => {
  const maxHp = (run: RunState) => heroSheet(run, content).maxHp;

  it('stats: any amount within 1..99, HP never above the new maximum; announced in the journal', () => {
    let run = makeRun();
    run = engine.dev(run, new AdjustStatCommand('str', 40)).run;
    expect(run.hero.stats.str).toBe(50);
    run = engine.dev(run, new AdjustStatCommand('str', 99)).run;
    expect(run.hero.stats.str).toBe(DEV_LIMITS.stat);
    run = engine.dev(run, new AdjustStatCommand('con', 60)).run;
    run.hero.hp = maxHp(run);
    run = engine.dev(run, new AdjustStatCommand('con', -99)).run;
    expect(run.hero.stats.con).toBe(1);
    expect(run.hero.hp).toBeLessThanOrEqual(maxHp(run));
    expect(run.journal.filter((e) => e.type === 'DevAdjusted' && e.data.what === 'stat')).toHaveLength(4);
    expect(codeOf(() => engine.dev(run, new AdjustStatCommand('strength', 1)))).toBe('dev_unknown_stat');
    expect(codeOf(() => engine.dev(run, new AdjustStatCommand('dex', 0.5)))).toBe('dev_bad_value');
  });

  it('give: through the inventory rules (food to the food counter), never above the limits', () => {
    let run = makeRun();
    const had = run.inventory.medkit ?? 0;
    run = engine.dev(run, new GiveItemCommand('medkit', 5)).run;
    expect(run.inventory.medkit).toBe(had + 5);
    run = engine.dev(run, new GiveItemCommand('medkit', DEV_LIMITS.items)).run;
    expect(run.inventory.medkit).toBe(DEV_LIMITS.items);
    run = engine.dev(run, new GiveItemCommand('ration', 5000)).run;
    expect(run.inventory.ration).toBeUndefined();
    expect(run.food).toBeLessThanOrEqual(DEV_LIMITS.food);
    expect(codeOf(() => engine.dev(run, new GiveItemCommand('no_such_item', 1)))).toBe('unknown_item');
    expect(codeOf(() => engine.dev(run, new GiveItemCommand('medkit', 0)))).toBe('dev_bad_value');
  });

  it('set: coupons, ammo, food, HP and level within their limits', () => {
    let run = makeRun();
    run = engine.dev(run, new SetResourcesCommand({ coupons: 1234, ammo: 77, food: 50, level: 99 })).run;
    expect(run.coupons).toBe(1234);
    expect(run.couponsEarnedTotal).toBe(0); // not earned: the leaderboard stays honest
    for (const def of content.items.values()) if (def.type === 'ammo') expect(run.inventory[def.id]).toBe(77);
    expect(run.food).toBe(50);
    expect(run.hero.level).toBe(content.balance.hero.levelCap);
    expect(run.hero.hp).toBe(maxHp(run));
    run = engine.dev(run, new SetResourcesCommand({ hp: 1_000_000 - 1 })).run;
    expect(run.hero.hp).toBe(maxHp(run));
    run = engine.dev(run, new SetResourcesCommand({ ammo: 0, coupons: -5 })).run;
    expect(run.coupons).toBe(0);
    expect(run.inventory.ammo_light).toBeUndefined();
    expect(codeOf(() => engine.dev(run, new SetResourcesCommand({})))).toBe('dev_bad_value');
  });

  it('kit: every weapon and armour once, ammo 999, consumables and artifacts 99, coupons 9999, full HP', () => {
    const run = engine.dev(makeRun(), new TesterKitCommand()).run;
    for (const def of content.items.values()) {
      const held = (run.inventory[def.id] ?? 0) + (Object.values(run.equipment).includes(def.id) ? 1 : 0);
      if (def.type === 'weapon' || def.type === 'armor') expect(held, def.id).toBe(1);
      else if (def.type === 'ammo') expect(held, def.id).toBe(TESTER_KIT.ammo);
      else if (def.type !== 'food') expect(held, def.id).toBe(TESTER_KIT.stock);
    }
    expect(run.coupons).toBe(TESTER_KIT.coupons);
    expect(run.food).toBe(TESTER_KIT.food);
    expect(run.hero.hp).toBe(maxHp(run));
    // Applying it again does not stack above the kit.
    const again = engine.dev(run, new TesterKitCommand()).run;
    expect(again.inventory).toEqual(run.inventory);
  });

  it('time: the usual advance (hunger, world) even on pause; refused while a decision holds the clock', () => {
    const run = makeRun({ empty: true });
    run.paused = true;
    const r = engine.dev(run, new SkipTimeCommand(180));
    expect(r.run.elapsedMinutes).toBe(run.elapsedMinutes + 180);
    expect(r.run.paused).toBe(true);
    expect(r.run.food).toBeLessThanOrEqual(run.food);
    const held = { ...makeRun(), autoPause: 'scene' };
    expect(codeOf(() => engine.dev(held, new SkipTimeCommand(10)))).toBe('clock_blocked');
    expect(codeOf(() => engine.dev(run, new SkipTimeCommand(DEV_LIMITS.skipMinutes + 1)))).toBe('dev_bad_value');
  });

  it('a finished run refuses dev commands too', () => {
    const dead = engine.abandon(makeRun()).run;
    expect(codeOf(() => engine.dev(dead, new TesterKitCommand()))).toBe('run_over');
  });
});

interface Body {
  token: string;
  run: RunView;
  error: { code: string };
  tester: boolean;
}

async function startServer(devTools: DevToolsConfig | null): Promise<{ server: Server; base: string }> {
  const repos = createMemoryRepositories();
  if (devTools) await ensureDevTester(repos.users, devTools);
  const app = await createServer(repos, { jwtSecret: 'test', devTools });
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  return { server, base: `http://localhost:${(server.address() as AddressInfo).port}/api` };
}

const call = async (base: string, method: string, path: string, token = '', body?: unknown) => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Body };
};

describe('dev routes (HTTP)', () => {
  let on: { server: Server; base: string };
  let off: { server: Server; base: string };
  beforeAll(async () => {
    on = await startServer(TOOLS);
    off = await startServer(null);
  });
  afterAll(() => {
    for (const s of [on.server, off.server]) {
      s.closeAllConnections();
      s.close();
    }
  });

  it('the test user signs in, starts with everything and changes stats, items and resources', async () => {
    const { token } = (await call(on.base, 'POST', '/auth/login', '', { login: 'Tester_1', password: 'admin123' })).body;
    expect(token).toBeTruthy();
    const created = await call(on.base, 'POST', '/runs', token, {});
    expect(created.status).toBe(201);
    const run = created.body.run;
    expect(run.resources.coupons).toBe(TESTER_KIT.coupons);
    expect(run.inventory.find((i) => i.id === 'medkit')?.qty).toBe(TESTER_KIT.stock);
    expect((await call(on.base, 'GET', '/dev/status', token)).body.tester).toBe(true);

    const stats = await call(on.base, 'POST', `/dev/runs/${run.id}/stats`, token, { stat: 'str', delta: 5 });
    expect(stats.status).toBe(200);
    expect(stats.body.run.hero.baseStats.str).toBe(run.hero.baseStats.str + 5);
    const give = await call(on.base, 'POST', `/dev/runs/${run.id}/give`, token, { itemId: 'echo_ember', count: 3 });
    expect(give.body.run.inventory.find((i) => i.id === 'echo_ember')?.qty).toBe(TESTER_KIT.stock + 3);
    const set = await call(on.base, 'POST', `/dev/runs/${run.id}/set`, token, { coupons: 10, level: 5 });
    expect(set.body.run.resources.coupons).toBe(10);
    expect(set.body.run.hero.level).toBe(5);
    const time = await call(on.base, 'POST', `/dev/runs/${run.id}/time`, token, { minutes: 60 });
    expect(time.body.run.clock.elapsedMinutes).toBe(run.clock.elapsedMinutes + 60);

    // zod: unknown stat, out-of-range numbers, unknown fields.
    expect((await call(on.base, 'POST', `/dev/runs/${run.id}/stats`, token, { stat: 'strength', delta: 1 })).status).toBe(400);
    expect((await call(on.base, 'POST', `/dev/runs/${run.id}/give`, token, { itemId: 'medkit', count: 100000 })).status).toBe(400);
    expect((await call(on.base, 'POST', `/dev/runs/${run.id}/set`, token, { gold: 5 })).status).toBe(400);
  });

  it('answers 404 to an ordinary player (his new run gets nothing extra)', async () => {
    const { token } = (await call(on.base, 'POST', '/auth/register', '', { login: 'walker', password: 'walker-1' })).body;
    const run = (await call(on.base, 'POST', '/runs', token, {})).body.run;
    expect(run.resources.coupons).toBe(content.balance.start.coupons);
    expect((await call(on.base, 'GET', '/dev/status', token)).status).toBe(404);
    const r = await call(on.base, 'POST', `/dev/runs/${run.id}/give`, token, { itemId: 'medkit', count: 5 });
    expect(r.status).toBe(404);
    expect(r.body.error.code).toBe('not_found');
  });

  it('the tester cannot touch somebody else\'s run', async () => {
    const other = (await call(on.base, 'POST', '/auth/register', '', { login: 'other', password: 'other-12' })).body.token;
    const otherRun = (await call(on.base, 'POST', '/runs', other, {})).body.run;
    const tester = (await call(on.base, 'POST', '/auth/login', '', TOOLS)).body.token;
    expect((await call(on.base, 'POST', `/dev/runs/${otherRun.id}/kit`, tester)).status).toBe(404);
  });

  it('without the dev tools (production) every /dev route is 404, even with no token', async () => {
    expect((await call(off.base, 'GET', '/dev/status')).status).toBe(404);
    const { token } = (await call(off.base, 'POST', '/auth/register', '', TOOLS)).body;
    const run = (await call(off.base, 'POST', '/runs', token, {})).body.run;
    // A user named like the tester gets no kit and no tools when the tools are off.
    expect(run.resources.coupons).toBe(content.balance.start.coupons);
    expect((await call(off.base, 'POST', `/dev/runs/${run.id}/stats`, token, { stat: 'str', delta: 1 })).status).toBe(404);
  });

  it('createServer refuses the tools and the editor in production, whatever the caller passes', async () => {
    const repos = createMemoryRepositories();
    await expect(createServer(repos, { jwtSecret: 't', production: true, devTools: TOOLS })).rejects.toThrow(/never mounted in production/);
    await expect(createServer(repos, { jwtSecret: 't', production: true, battleMapsDir: 'C:/maps' })).rejects.toThrow(/never mounted in production/);
    await expect(createServer(repos, { jwtSecret: 't', production: true, devTools: null, battleMapsDir: null })).resolves.toBeTruthy();
  });
});
