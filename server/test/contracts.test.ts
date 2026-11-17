import { describe, expect, it } from 'vitest';
import { loadRawContent } from '../src/content/loader';
import { openDatabase } from '../src/db/database';
import { seedCatalog } from '../src/db/seed';
import { commandFor, startCommand, TravelCommand } from '../src/engine/actions/commands';
import { GameEngine } from '../src/engine/game';
import { Rng } from '../src/engine/rng';
import type { RunState } from '../src/engine/types';
import { stepChance } from '../src/engine/world/zones';
import type { Repositories } from '../src/repo/interfaces';
import { createMemoryRepositories } from '../src/repo/memory';
import { createSqliteRepositories } from '../src/repo/sqlite';
import { addCamp, advance, content, ctxOf, engine, makeRun, placeAt } from './helpers';

const raw = loadRawContent();

/** The same contract for both Repository implementations. */
describe.each<[string, () => Repositories]>([
  [
    'sqlite',
    () => {
      const db = openDatabase(':memory:');
      seedCatalog(db, raw);
      return createSqliteRepositories(db);
    },
  ],
  ['memory', () => createMemoryRepositories(raw)],
])('Repository contract: %s', (_name, make) => {
  function finished(repos: Repositories, userId: number, patch: Partial<RunState>): RunState {
    const run = repos.runs.create({ ...engine.createRun(userId, userId * 7), ...patch });
    const dead = engine.abandon(run).run;
    repos.runs.save(dead);
    return dead;
  }

  it('users: create, find by login (case-insensitive) and id, reject duplicates', () => {
    const repos = make();
    const u = repos.users.create('Walker', 'hash');
    expect(repos.users.findByLogin('walker')?.id).toBe(u.id);
    expect(repos.users.findById(u.id)?.login).toBe('Walker');
    expect(repos.users.findByLogin('nobody')).toBeNull();
    expect(() => repos.users.create('WALKER', 'x')).toThrow();
  });

  it('catalog: returns exactly the seeded content', () => {
    expect(make().catalog.loadAll()).toEqual(raw);
  });

  it('runs: create assigns an id, save replaces the aggregate, find* return copies', () => {
    const repos = make();
    const user = repos.users.create('runner', 'h');
    let run = repos.runs.create(makeRun({ seed: 3 }));
    run = { ...run, userId: user.id };
    repos.runs.save(run);
    expect(run.id).toBeGreaterThan(0);
    expect(repos.runs.findById(run.id)).toEqual(run);

    let next = engine.travel(engine.leavePlan(run).run, 'tower').run;
    next = advance(next, 90);
    repos.runs.save(next);
    const loaded = repos.runs.findActiveByUser(user.id) as RunState;
    expect(loaded).toEqual(next);
    loaded.food = -100;
    expect(repos.runs.findById(run.id)?.food).toBe(next.food);

    const dead = engine.abandon(next).run;
    repos.runs.save(dead);
    expect(repos.runs.findActiveByUser(user.id)).toBeNull();
    expect(repos.runs.findLatestByUser(user.id)?.status).toBe('dead');
    expect(repos.runs.findById(9999)).toBeNull();
  });

  it('leaderboard: only finished runs, ordered by each metric, login only', () => {
    const repos = make();
    const a = repos.users.create('alpha', 'h');
    const b = repos.users.create('beta', 'h');
    finished(repos, a.id, { elapsedMinutes: 5 * 1440, kills: 2, couponsEarnedTotal: 300, clearScore: 1 });
    finished(repos, b.id, { elapsedMinutes: 2 * 1440, kills: 9, couponsEarnedTotal: 50, clearScore: 7 });
    repos.runs.create(engine.createRun(a.id, 1)); // still active: never on the board
    expect(repos.leaderboard.top('days', 10).map((e) => e.login)).toEqual(['alpha', 'beta']);
    expect(repos.leaderboard.top('kills', 10).map((e) => e.login)).toEqual(['beta', 'alpha']);
    expect(repos.leaderboard.top('coupons', 10).map((e) => e.login)).toEqual(['alpha', 'beta']);
    expect(repos.leaderboard.top('clears', 10).map((e) => e.login)).toEqual(['beta', 'alpha']);
    const top = repos.leaderboard.top('days', 1);
    expect(top).toEqual([{ rank: 1, login: 'alpha', days: 6, coupons: 300, kills: 2, clears: 0, clearScore: 1 }]);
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
    expect(() => startCommand(ctx, TravelCommand.create(ctx, ['north', 'east']))).toThrow('action_in_progress');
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
  it('has exactly the 22 roads listed in the brief', () => {
    const names: Record<string, string> = {
      Північ: 'north', Схід: 'east', Оранжерея: 'greenhouse', Вежа: 'tower', Насосна: 'pump', Мілина: 'shoal',
      Склад: 'depot', Лісосмуга: 'grove', Колія: 'rail', Лігво: 'den', Док: 'dock', Шахта: 'mine',
    };
    const brief =
      'Північ–Схід, Північ–Оранжерея, Північ–Вежа, Схід–Вежа, Схід–Насосна, Насосна–Вежа, Насосна–Мілина, Вежа–Мілина, ' +
      'Вежа–Склад, Оранжерея–Склад, Оранжерея–Вежа, Склад–Лісосмуга, Склад–Колія, Колія–Мілина, Колія–Лігво, ' +
      'Лісосмуга–Лігво, Мілина–Док, Насосна–Док, Док–Шахта, Шахта–Лігво, Склад–Мілина, Лісосмуга–Колія';
    const expected = brief.split(', ').map((pair) => pair.split('–').map((n) => names[n]).sort().join('~')).sort();
    const actual = raw.links.map((l) => [l.a, l.b].sort().join('~')).sort();
    expect(actual).toEqual(expected);
  });

  it('saving throws in content cover Constitution, Dexterity and Perception', () => {
    const saves = new Set<string>();
    for (const e of raw.events) for (const c of e.choices) if (c.check?.save) saves.add(c.check.stat);
    expect([...saves].sort()).toEqual(['con', 'dex', 'per']);
  });
});
