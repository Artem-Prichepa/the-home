import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dayOf, hourOf } from '../src/engine/clock';
import { GameEngine } from '../src/engine/game';
import { PrismaRunRepository } from '../src/repo/prisma/runs';
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from './db';
import { advance, codeOf, content, engine, makeContent, makeRun, placeAt } from './helpers';

describe('time and determinism', () => {
  it('advance(60) gives exactly the same state as advance(30) twice', () => {
    const big = new GameEngine(makeContent((b) => (b.time.maxAdvanceMinutes = 60)));
    const a = big.advance(makeRun(), 60).run;
    let b = big.advance(makeRun(), 30).run;
    b = big.advance(b, 30).run;
    expect(b).toEqual(a);
  });

  it('batch size does not matter over three days of a living world', () => {
    const start = makeRun({ seed: 7 });
    start.food = 999;
    const byThirty = advance(start, 3 * 1440, engine, 30);
    const bySeven = advance(start, 3 * 1440, engine, 7);
    const byOne = advance(start, 3 * 1440, engine, 1);
    expect(bySeven).toEqual(byThirty);
    expect(byOne).toEqual(byThirty);
    expect(byThirty.units.length + byThirty.camps.length).toBeGreaterThan(0);
  });

  it('same seed reproduces the same world, another seed does not', () => {
    const a = advance(makeRun({ seed: 5 }), 600);
    const b = advance(makeRun({ seed: 5 }), 600);
    const c = advance(makeRun({ seed: 6 }), 600);
    expect(a).toEqual(b);
    expect(c.camps).not.toEqual(a.camps);
  });

  it('is pure: the input state is not mutated', () => {
    const run = makeRun();
    const snapshot = structuredClone(run);
    engine.advance(run, 30);
    expect(run).toEqual(snapshot);
  });

  it('tracks day, hour and the day/night switch', () => {
    let run = makeRun({ empty: true });
    run.food = 999;
    expect(hourOf(run.elapsedMinutes)).toBe(content.balance.time.startHour);
    expect(dayOf(run.elapsedMinutes)).toBe(1);
    const events: string[] = [];
    for (let i = 0; i < 48; i++) {
      const r = engine.advance(run, 30);
      run = r.run;
      for (const e of r.events) if (e.type === 'DayNightChanged') events.push(`${hourOf(e.minute)}:${String(e.data.night)}`);
    }
    expect(events).toEqual(['22:true', '5:false']);
    expect(dayOf(run.elapsedMinutes)).toBe(2);
  });

  it('caps one call at maxAdvanceMinutes and validates input', () => {
    const r = engine.advance(makeRun(), 500);
    expect(r.applied).toBe(content.balance.time.maxAdvanceMinutes);
    expect(codeOf(() => engine.advance(makeRun(), 0))).toBe('bad_minutes');
    expect(codeOf(() => engine.advance(makeRun(), 1.5))).toBe('bad_minutes');
  });
});

describe('clock state', () => {
  it('rejects advance while paused and resumes after unpausing', () => {
    let run = makeRun();
    run = engine.setClock(run, { paused: true }).run;
    expect(codeOf(() => engine.advance(run, 10))).toBe('clock_paused');
    run = engine.setClock(run, { paused: false, speed: 4 }).run;
    expect(run.speed).toBe(4);
    expect(engine.advance(run, 10).applied).toBe(10);
    expect(codeOf(() => engine.setClock(run, { speed: 3 }))).toBe('bad_speed');
  });

  it('a new run starts paused, in the hub, at full health', () => {
    const run = engine.createRun(1, 1);
    expect(run.paused).toBe(true);
    expect(run.locationId).toBe('north');
    expect(run.mode).toBe('plan');
  });

  it('auto-pause blocks both advance and resume until resolved', () => {
    let run = makeRun();
    run.hero.pendingLevelUps = 1;
    expect(codeOf(() => engine.advance(run, 10))).toBe('clock_blocked');
    expect(codeOf(() => engine.setClock(run, { paused: false }))).toBe('clock_blocked');
    run = engine.levelUp(run, 'str').run;
    expect(run.autoPause).toBeNull();
    expect(engine.advance(run, 10).applied).toBe(10);
  });
});

describe('hunger', () => {
  it('food goes down continuously at the configured rate, in the hub too', () => {
    const run = makeRun({ empty: true });
    const rate = content.balance.hunger.minutesPerFood;
    const after = advance(run, rate * 3);
    expect(after.food).toBe(run.food - 3);
    expect(advance(run, rate - 1).food).toBe(run.food);
  });

  it('warns when food is low, then starves the hero to death', () => {
    let run = makeRun({ empty: true });
    run.food = content.balance.hunger.warnAt + 1;
    const types = new Set<string>();
    for (let i = 0; i < 400 && run.status === 'active'; i++) {
      const r = engine.advance(run, 30);
      run = r.run;
      for (const e of r.events) types.add(e.type);
    }
    expect(types.has('HungerWarning')).toBe(true);
    expect(types.has('PlayerDied')).toBe(true);
    expect(run.status).toBe('dead');
    expect(run.deathCause).toBe('starvation');
    expect(run.autoPause).toBe('dead');
    expect(codeOf(() => engine.advance(run, 10))).toBe('run_over');
  });

  it('an artifact with a hunger penalty makes food go faster (Decorator feeds the clock)', () => {
    const run = makeRun({ empty: true });
    run.equipment.artifact1 = 'echo_hearth';
    const rate = content.balance.hunger.minutesPerFood;
    expect(advance(run, rate * 4).food).toBe(run.food - 6);
  });
});

describe('commands (lasting actions)', () => {
  it('travel: start, tick along the edge, complete on arrival', () => {
    let run = makeRun({ empty: true });
    run = engine.leavePlan(run).run;
    run = engine.travel(run, 'tower').run;
    expect(run.mode).toBe('travel');
    expect(run.action?.type).toBe('travel');
    const total = run.action?.duration ?? 0;
    expect(total).toBe(120);
    run = advance(run, 60);
    expect(run.edge?.elapsed).toBe(60);
    expect(run.locationId).toBe('north');
    const done = engine.advance(advance(run, 59), 1);
    expect(done.events.some((e) => e.type === 'ActionCompleted' && e.data.action === 'travel')).toBe(true);
    expect(done.run.locationId).toBe('tower');
    expect(done.run.prevLocationId).toBe('north');
    expect(done.run.mode).toBe('plan');
    expect(done.run.action).toBeNull();
    expect(done.run.visited).toContain('tower');
  });

  it('travel can be turned back or halted and resumed', () => {
    let run = makeRun({ empty: true });
    run = engine.travel(engine.leavePlan(run).run, 'tower').run;
    run = advance(run, 40);
    const back = engine.cancelAction(run, 'return').run;
    expect(back.edge).toMatchObject({ from: 'tower', to: 'north', elapsed: 80 });
    expect(advance(back, 40).locationId).toBe('north');

    const halted = engine.cancelAction(run, 'stop').run;
    expect(halted.action).toBeNull();
    expect(halted.mode).toBe('travel');
    expect(advance(halted, 60).edge?.elapsed).toBe(40);
    const resumed = engine.travel(halted, 'tower').run;
    expect(advance(resumed, 80).locationId).toBe('tower');
  });

  it('a multi-hop route passes through waypoints', () => {
    let run = makeRun({ empty: true });
    run.food = 99;
    run = engine.travel(engine.leavePlan(run).run, 'shoal').run;
    expect(run.action?.payload.route).toEqual(['shoal']);
    run = advance(run, 120 + 120);
    expect(run.locationId).toBe('shoal');
    expect(run.prevLocationId).toBe('tower');
    expect(run.visited).toEqual(expect.arrayContaining(['tower', 'shoal']));
  });

  it('only one action at a time; a finished or cancelled one frees the slot', () => {
    let run = makeRun({ empty: true });
    run.inventory.knife = 1;
    run = engine.equip(run, 'weapon', 'knife').run;
    expect(codeOf(() => engine.equip(run, 'weapon', null))).toBe('action_in_progress');
    expect(codeOf(() => engine.leavePlan(run))).toBe('action_in_progress');
    const cancelled = engine.cancelAction(run).run;
    expect(cancelled.action).toBeNull();
    expect(cancelled.equipment.weapon).toBe('pistol_worn');
    const done = advance(run, content.balance.actions.equipMinutes);
    expect(done.equipment.weapon).toBe('knife');
    expect(done.inventory.pistol_worn).toBe(1);
    expect(done.inventory.knife).toBeUndefined();
  });

  it('rest in a hub costs a fee, heals over time and stops when healthy', () => {
    let run = makeRun({ empty: true });
    run.hero.hp = 4;
    const coupons = run.coupons;
    run = engine.rest(run).run;
    expect(run.coupons).toBe(coupons - content.balance.rest.hubFee);
    const hour = advance(run, 60);
    expect(hour.hero.hp).toBe(4 + content.balance.rest.hubHpPerHour);
    const done = advance(run, 600);
    expect(done.action).toBeNull();
    expect(codeOf(() => engine.rest(done))).toBe('already_rested');
  });

  it('field camp: costs food and a kit, heals faster than a hub bunk, cannot be made in a hub', () => {
    let run = makeRun({ empty: true });
    expect(codeOf(() => engine.camp(run, 4))).toBe('camp_unavailable');
    placeAt(run, 'tower');
    run.hero.hp = 3;
    expect(codeOf(() => engine.camp(run, 3))).toBe('bad_camp_hours');
    const before = { food: run.food, kits: run.inventory.camp_kit };
    const camped = engine.camp(run, 2);
    run = camped.run;
    expect(camped.events.some((e) => e.type === 'CampMade')).toBe(true);
    expect(run.food).toBe(before.food - 1);
    expect(run.inventory.camp_kit ?? 0).toBe(before.kits - 1);
    expect(codeOf(() => engine.camp(run, 2))).toBe('camp_unavailable');
    const noKit = structuredClone(run);
    noKit.action = null;
    expect(codeOf(() => engine.camp(noKit, 2))).toBe('need_camp_kit');
  });

  it('a camp on the road is possible only outside hostile zones', () => {
    let run = makeRun({ empty: true });
    run.inventory.camp_kit = 3;
    run = engine.travel(engine.leavePlan(run).run, 'tower').run;
    run = advance(run, 100);
    run = engine.cancelAction(run, 'stop').run;
    const blocked = structuredClone(run);
    blocked.camps.push({ id: 99, kind: 'mutants', locationId: 'tower', pop: 10, state: 'active', vacantUntil: 0, spawnReadyAt: 1e9 });
    expect(codeOf(() => engine.camp(blocked, 2))).toBe('camp_unavailable');
    const ok = engine.camp(run, 2).run;
    expect(ok.action?.type).toBe('camp');
    expect(ok.action?.payload.onRoad).toBe(true);
  });
});

describe('run mode state machine', () => {
  it('each mode allows only its own actions and explains refusals', () => {
    const inPlan = makeRun({ empty: true });
    expect(codeOf(() => engine.travel(inPlan, 'tower'))).toBe('action_not_allowed');
    expect(codeOf(() => engine.choice(inPlan, 'x'))).toBe('action_not_allowed');
    expect(codeOf(() => engine.combat(inPlan, 'attack'))).toBe('action_not_allowed');

    const onMap = engine.leavePlan(inPlan).run;
    expect(onMap.mode).toBe('map');
    expect(codeOf(() => engine.searchSpot(onMap, 'base'))).toBe('action_not_allowed');
    expect(codeOf(() => engine.npc(onMap, 'trader', 'open'))).toBe('action_not_allowed');
    expect(codeOf(() => engine.travel(onMap, 'north'))).toBe('bad_destination');
    expect(codeOf(() => engine.travel(onMap, 'nowhere'))).toBe('bad_destination');
    expect(engine.enterPlan(onMap).run.mode).toBe('plan');

    const travelling = engine.travel(onMap, 'tower').run;
    expect(codeOf(() => engine.enterPlan(travelling))).toBe('action_not_allowed');
    expect(codeOf(() => engine.travel(travelling, 'greenhouse'))).toBe('action_in_progress');
    expect(codeOf(() => engine.equip(travelling, 'weapon', null))).toBe('action_not_allowed');

    try {
      engine.travel(inPlan, 'tower');
    } catch (e) {
      expect((e as { params: unknown }).params).toEqual({ mode: 'plan', action: 'travel' });
    }
  });

  it('a dead run refuses everything', () => {
    const dead = engine.abandon(makeRun()).run;
    expect(dead.status).toBe('dead');
    expect(codeOf(() => engine.leavePlan(dead))).toBe('run_over');
    expect(codeOf(() => engine.setClock(dead, { paused: false }))).toBe('run_over');
  });
});

describe.skipIf(!TEST_DATABASE_URL)('run repository (PostgreSQL)', () => {
  let pgDb: TestDatabase;
  beforeAll(async () => {
    pgDb = await createTestDatabase('engine_core');
  }, 60_000);
  afterAll(async () => {
    await pgDb?.drop();
  });

  it('stores and restores the whole aggregate without losses', async () => {
    await pgDb.db.user.create({ data: { login: 'u', loginKey: 'u', passwordHash: 'h' } });
    const repo = new PrismaRunRepository(pgDb.db);
    let run = makeRun({ seed: 11 });
    run.inventory.knife = 1;
    run = engine.equip(run, 'weapon', 'knife').run;
    run = advance(run, 300);
    const created = await repo.create(run);
    expect(await repo.findById(created.id)).toEqual(created);

    let next = engine.travel(engine.leavePlan(created).run, 'tower').run;
    next = advance(next, 200);
    await repo.save(next);
    expect(await repo.findActiveByUser(1)).toEqual(next);
    expect((await repo.findLatestByUser(1))?.id).toBe(created.id);
  });
});
