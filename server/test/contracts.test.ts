import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadRawContent } from '../src/content/loader';
import { seedCatalog } from '../src/db/seed';
import { commandFor, startCommand, TravelCommand } from '../src/engine/actions/commands';
import { GameEngine } from '../src/engine/game';
import { Graph } from '../src/engine/graph';
import { Rng } from '../src/engine/rng';
import type { RunState } from '../src/engine/types';
import { stepChance } from '../src/engine/world/zones';
import { DuplicateLoginError, type Repositories } from '../src/repo/interfaces';
import { createMemoryRepositories } from '../src/repo/memory';
import { createPrismaRepositories } from '../src/repo/prisma';
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from './db';
import { addCamp, advance, content, ctxOf, engine, makeRun, placeAt } from './helpers';

const raw = loadRawContent();

/**
 * The same contract for both Repository implementations. The Prisma one runs on PostgreSQL when
 * TEST_DATABASE_URL is set (see test/db.ts) and is skipped otherwise.
 */
interface Impl {
  setup(): Promise<void>;
  make(): Promise<Repositories>;
  teardown(): Promise<void>;
}

const memory: Impl = { setup: async () => {}, make: async () => createMemoryRepositories(raw), teardown: async () => {} };

let pgDb: TestDatabase | null = null;
const prisma: Impl = {
  setup: async () => {
    pgDb = await createTestDatabase('contracts');
    await seedCatalog(pgDb.db, raw);
  },
  make: async () => {
    await pgDb!.clearPlayers();
    return createPrismaRepositories(pgDb!.db);
  },
  teardown: async () => pgDb?.drop(),
};

describe.each<[string, Impl, boolean]>([
  ['memory', memory, true],
  ['prisma (PostgreSQL)', prisma, TEST_DATABASE_URL !== null],
])('Repository contract: %s', (_name, impl, enabled) => {
  beforeAll(async () => {
    if (enabled) await impl.setup();
  }, 60_000);
  afterAll(async () => {
    if (enabled) await impl.teardown();
  });
  const test = enabled ? it : it.skip;

  async function finished(repos: Repositories, userId: number, patch: Partial<RunState>): Promise<RunState> {
    const run = await repos.runs.create({ ...engine.createRun(userId, userId * 7), ...patch });
    const dead = engine.abandon(run).run;
    await repos.runs.save(dead);
    return dead;
  }

  test('users: create, find by login (case-insensitive) and id, reject duplicates', async () => {
    const repos = await impl.make();
    const u = await repos.users.create('Walker', 'hash');
    expect((await repos.users.findByLogin('walker'))?.id).toBe(u.id);
    expect((await repos.users.findById(u.id))?.login).toBe('Walker');
    expect(await repos.users.findByLogin('nobody')).toBeNull();
    await expect(repos.users.create('WALKER', 'x')).rejects.toBeInstanceOf(DuplicateLoginError);
    // Not only ASCII: Cyrillic logins differ in case too.
    await repos.users.create('Сталкер', 'h');
    expect((await repos.users.findByLogin('сталкер'))?.login).toBe('Сталкер');
    await expect(repos.users.create('СТАЛКЕР', 'x')).rejects.toBeInstanceOf(DuplicateLoginError);
  });

  test('catalog: returns exactly the seeded content', async () => {
    expect(await (await impl.make()).catalog.loadAll()).toEqual(raw);
  });

  test('runs: create assigns an id, save replaces the aggregate, find* return copies', async () => {
    const repos = await impl.make();
    const user = await repos.users.create('runner', 'h');
    let run = await repos.runs.create({ ...makeRun({ seed: 3 }), userId: user.id });
    run = { ...run, userId: user.id };
    await repos.runs.save(run);
    expect(run.id).toBeGreaterThan(0);
    expect(await repos.runs.findById(run.id)).toEqual(run);

    let next = engine.travel(engine.leavePlan(run).run, 'tower').run;
    next = advance(next, 90);
    await repos.runs.save(next);
    const loaded = (await repos.runs.findActiveByUser(user.id)) as RunState;
    expect(loaded).toEqual(next);
    loaded.food = -100;
    expect((await repos.runs.findById(run.id))?.food).toBe(next.food);

    const dead = engine.abandon(next).run;
    await repos.runs.save(dead);
    expect(await repos.runs.findActiveByUser(user.id)).toBeNull();
    expect((await repos.runs.findLatestByUser(user.id))?.status).toBe('dead');
    expect(await repos.runs.findById(9999)).toBeNull();
  });

  test('leaderboard: only finished runs of the season asked for, ordered by each metric, login and season only', async () => {
    const repos = await impl.make();
    const a = await repos.users.create('alpha', 'h');
    const b = await repos.users.create('beta', 'h');
    await finished(repos, a.id, { elapsedMinutes: 5 * 1440, kills: 2, couponsEarnedTotal: 300, clearScore: 1 });
    await finished(repos, b.id, { elapsedMinutes: 2 * 1440, kills: 9, couponsEarnedTotal: 50, clearScore: 7 });
    await repos.runs.create(engine.createRun(a.id, 1)); // still active: never on the board
    // Another season's run: only on that season's board.
    await finished(repos, b.id, { season: 's2', worldSeed: 5, kills: 99 });
    const logins = async (type: 'days' | 'kills' | 'coupons' | 'clears') => (await repos.leaderboard.top(type, 10, 'legacy')).map((e) => e.login);
    expect(await logins('days')).toEqual(['alpha', 'beta']);
    expect(await logins('kills')).toEqual(['beta', 'alpha']);
    expect(await logins('coupons')).toEqual(['alpha', 'beta']);
    expect(await logins('clears')).toEqual(['beta', 'alpha']);
    const top = await repos.leaderboard.top('days', 1, 'legacy');
    expect(top).toEqual([{ rank: 1, login: 'alpha', season: 'legacy', days: 6, coupons: 300, kills: 2, clears: 0, clearScore: 1 }]);
    expect((await repos.leaderboard.top('kills', 10, 's2')).map((e) => [e.login, e.kills, e.season])).toEqual([['beta', 99, 's2']]);
    expect(await repos.leaderboard.top('kills', 10, 's3')).toEqual([]);
  });
});

describe('Command: interrupt', () => {
  it('every lasting action can be interrupted and announces it', () => {
    const check = (run: RunState, reason: string) => {
      const ctx = ctxOf(run);
      const state = run.action;
      expect(state).not.toBeNull();
      commandFor(state!).interrupt(ctx, reason);
      expect(ctx.collected.some((e) => e.type === 'ActionInterrupted' && e.data.reason === reason)).toBe(true);
      return { run, ctx };
    };

    // Rest
    const rest = makeRun({ empty: true });
    rest.hero.hp = 3;
    const resting = engine.rest(rest).run;
    expect(check(resting, 'cancel').run.action).toBeNull();

    // Camp: also breaks the camp
    const camp = makeRun({ empty: true });
    placeAt(camp, 'tower');
    const camping = engine.camp(camp, 4).run;
    const camped = check(camping, 'attack');
    expect(camped.ctx.collected.some((e) => e.type === 'CampBroken' && e.data.reason === 'attack')).toBe(true);

    // Search: the point stays started
    const search = makeRun({ empty: true });
    placeAt(search, 'depot');
    const searching = engine.searchSpot(search, 'crates').run;
    expect(check(searching, 'encounter').run.points.depot.state).toBe('in_progress');

    // Travel: "return" turns around instead of stopping, any other reason stops on the road
    const travel = advance(engine.travel(engine.leavePlan(makeRun({ empty: true })).run, 'tower').run, 30);
    const turned = structuredClone(travel);
    commandFor(turned.action!).interrupt(ctxOf(turned), 'return');
    expect(turned.action?.type).toBe('travel');
    expect(turned.edge).toMatchObject({ from: 'tower', to: 'north' });
    expect(check(travel, 'stop').run.edge).toMatchObject({ from: 'north', to: 'tower', elapsed: 30 });
  });

  it('a new command cannot start while another one runs', () => {
    const run = engine.travel(engine.leavePlan(makeRun({ empty: true })).run, 'tower').run;
    const ctx = ctxOf(run);
    expect(() => startCommand(ctx, TravelCommand.create(ctx, ['north', 'greenhouse']))).toThrow('action_in_progress');
  });

  it('a route saved before the map changed stops at the waypoint whose next road is gone', () => {
    const start = engine.leavePlan(makeRun({ empty: true })).run;
    const hours = (a: string, b: string): number => content.links.find((l) => [l.a, l.b].sort().join() === [a, b].sort().join())!.hours;
    // A live route goes on through the waypoint...
    const through = engine.travel(start, 'shoal').run;
    expect(through.action?.payload.route).toEqual(['shoal']);
    const arrived = advance(through, (hours('north', 'tower') + hours('tower', 'shoal')) * 60);
    expect(arrived.locationId).toBe('shoal');
    // ...but a saved one that goes on along a road no longer on the map ends the trip at the waypoint.
    const old = engine.travel(start, 'shoal').run;
    old.action!.payload.route = ['den'];
    const stopped = advance(old, hours('north', 'tower') * 60);
    expect(stopped.locationId).toBe('tower');
    expect(stopped.edge).toBeNull();
    expect(stopped.action).toBeNull();
  });
});

describe('Zone event chance and the step size', () => {
  it('over many simulated hours the event rate matches the hourly rate for any step size', () => {
    const pHour = 0.2;
    const trials = 20000;
    for (const step of [5, 10, 15, 20, 30, 60]) {
      const rng = new Rng(step * 101);
      let hits = 0;
      for (let i = 0; i < trials; i++) {
        let happened = false;
        for (let m = 0; m < 60 && !happened; m += step) happened = rng.chance(stepChance(pHour, step));
        if (happened) hits++;
      }
      expect(hits / trials, `step ${step}`).toBeGreaterThan(pHour - 0.015);
      expect(hits / trials, `step ${step}`).toBeLessThan(pHour + 0.015);
    }
  });

  it('the engine produces about the same number of road events with 5- and 20-minute world steps', () => {
    const count = (stepMinutes: number): number => {
      const e = new GameEngine({ ...content, balance: { ...content.balance, time: { ...content.balance.time, stepMinutes } } });
      let events = 0;
      for (let seed = 1; seed <= 120; seed++) {
        let run = e.createRun(1, seed);
        run.paused = false;
        run.camps = [];
        run.units = [];
        addCamp(run, 'mercs', 'tower', 10);
        run.misc.nextId += 1;
        run = e.travel(e.leavePlan(run).run, 'tower').run;
        for (let i = 0; i < 8 && run.mode === 'travel'; i++) {
          const r = e.advance(run, 20);
          run = r.run;
          if (r.events.some((x) => x.type === 'RoadEncounter')) events++;
        }
      }
      return events;
    };
    const fine = count(5);
    const coarse = count(20);
    expect(fine).toBeGreaterThan(10);
    expect(Math.abs(fine - coarse) / Math.max(fine, coarse)).toBeLessThan(0.35);
  });
});

describe('Road zones: entering and leaving', () => {
  it('the player is told when the road enters a zone and when it leaves it', () => {
    let run = makeRun({ empty: true });
    run.food = 99;
    const camp = addCamp(run, 'mutants', 'tower', 10);
    run.cooldowns.push({ sourceKey: `camp:${camp.id}`, until: 1e9 });
    placeAt(run, 'tower');
    run = engine.travel(engine.leavePlan(run).run, 'north').run;
    const types: string[] = [];
    for (let i = 0; i < 8 && run.locationId !== 'north'; i++) {
      const r = engine.advance(run, 20);
      run = r.run;
      types.push(...r.events.filter((e) => e.type.startsWith('RoadZone')).map((e) => e.type));
    }
    expect(run.locationId).toBe('north');
    expect(types).toEqual(['RoadZoneEntered', 'RoadZoneLeft']);
  });
});

describe('Map from the brief', () => {
  // The brief's roads, with the second hub moved to the south end (agent-task-hubs-1): its three roads
  // (to the north hub, the tower and the pump station) became roads to the den, the mine and the rails.
  it('has exactly the 22 roads listed in the brief', () => {
    const names: Record<string, string> = {
      Північ: 'north', Південь: 'south', Оранжерея: 'greenhouse', Вежа: 'tower', Насосна: 'pump', Мілина: 'shoal',
      Склад: 'depot', Лісосмуга: 'grove', Колія: 'rail', Лігво: 'den', Док: 'dock', Шахта: 'mine',
    };
    const brief =
      'Південь–Лігво, Північ–Оранжерея, Північ–Вежа, Південь–Шахта, Південь–Колія, Насосна–Вежа, Насосна–Мілина, Вежа–Мілина, ' +
      'Вежа–Склад, Оранжерея–Склад, Оранжерея–Вежа, Склад–Лісосмуга, Склад–Колія, Колія–Мілина, Колія–Лігво, ' +
      'Лісосмуга–Лігво, Мілина–Док, Насосна–Док, Док–Шахта, Шахта–Лігво, Склад–Мілина, Лісосмуга–Колія';
    const expected = brief.split(', ').map((pair) => pair.split('–').map((n) => names[n]).sort().join('~')).sort();
    const actual = raw.links.map((l) => [l.a, l.b].sort().join('~')).sort();
    expect(actual).toEqual(expected);
  });

  it('the two hubs stand at opposite ends of the map and a road leads from one to the other', () => {
    const at = (id: string) => content.locations.get(id) as NonNullable<ReturnType<typeof content.locations.get>>;
    const hubs = content.locationList.filter((l) => l.kind === 'hub');
    expect(hubs.map((h) => h.id).sort()).toEqual(['north', 'south']);
    const ys = content.locationList.map((l) => l.y);
    expect(at('north').y).toBe(Math.min(...ys));
    expect(at('south').y).toBe(Math.max(...ys));
    expect(content.balance.start.hubId).toBe('north');

    const graph = new Graph(content);
    // Every location is reachable from the start, and the hubs are no longer neighbours.
    expect(graph.hopsFrom('north').size).toBe(content.locationList.length);
    expect(graph.isAdjacent('north', 'south')).toBe(false);
    expect(graph.neighbors('south').map((n) => n.to).sort()).toEqual(['den', 'mine', 'rail']);
    expect(graph.neighbors('tower').map((n) => n.to).sort()).toEqual(['depot', 'greenhouse', 'north', 'pump', 'shoal']);
    // The south hub is not reached only through the most dangerous points.
    expect(graph.neighbors('south').some((n) => at(n.to).danger < 4)).toBe(true);

    // The fastest road between the hubs takes well under a day.
    const route = graph.path('north', 'south');
    expect(route).not.toBeNull();
    expect(graph.routeHours(route as string[])).toBeLessThan(24);
  });

  it('saving throws in content cover Constitution, Dexterity and Perception', () => {
    const saves = new Set<string>();
    for (const e of raw.events) for (const c of e.choices) if (c.check?.save) saves.add(c.check.stat);
    expect([...saves].sort()).toEqual(['con', 'dex', 'per']);
  });
});
