import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { minutesToHour } from '../src/engine/advanceUntil';
import { hourOf, minuteOf } from '../src/engine/clock';
import { heroSheet } from '../src/engine/hero/stats';
import type { RunState } from '../src/engine/types';
import { createMemoryRepositories } from '../src/repo/memory';
import { createServer } from '../src/server';
import { addUnit, codeOf, content, engine, fastClock, makeRun } from './helpers';

const limit = content.balance.time.maxAdvanceMinutes;
const morning = content.balance.time.morningHour;

/** A quiet run in the start hub at `hour:minute` of day 1, no camps or groups in the world. */
function quietRun(hour: number, minute = 0): RunState {
  const run = makeRun({ empty: true });
  run.elapsedMinutes = hour * 60 + minute;
  run.misc.lastNight = hourOf(run.elapsedMinutes) >= content.balance.time.nightStartHour || hourOf(run.elapsedMinutes) < content.balance.time.nightEndHour;
  return run;
}

/** Calls the fast-forward until it stops for a reason other than the per-call limit. */
function skipUntil(run: RunState, mode: 'arrival' | 'danger' | 'morning', calls = 40) {
  let total = 0;
  for (let i = 0; i < calls; i++) {
    const r = engine.advanceUntil(run, mode);
    total += r.minutesAdvanced;
    run = r.run;
    if (r.stoppedBecause !== 'limit') return { ...r, run, total };
  }
  throw new Error('never stopped');
}

describe('advanceUntil: the modes', () => {
  it('morning: to the next 06:00, over several calls of at most maxAdvanceMinutes', () => {
    expect(minutesToHour(5 * 60 + 30, morning)).toBe(30);
    expect(minutesToHour(morning * 60, morning)).toBe(1440);
    const early = engine.advanceUntil(quietRun(5, 30), 'morning');
    expect([early.stoppedBecause, early.minutesAdvanced, hourOf(early.run.elapsedMinutes), minuteOf(early.run.elapsedMinutes)]).toEqual(['morning', 30, morning, 0]);

    const first = engine.advanceUntil(quietRun(22), 'morning');
    // Nightfall is not a stop for the morning mode, and one call passes no more than the limit.
    expect([first.stoppedBecause, first.minutesAdvanced]).toEqual(['limit', limit]);
    const night = skipUntil(quietRun(22), 'morning');
    expect(night.stoppedBecause).toBe('morning');
    expect(night.total).toBe(8 * 60);
    expect(hourOf(night.run.elapsedMinutes)).toBe(morning);
  });

  it('danger: stops at nightfall (autoPause.nightfall); with nothing going on, at the limit', () => {
    const evening = engine.advanceUntil(quietRun(21, 30), 'danger');
    expect([evening.stoppedBecause, evening.detail, evening.minutesAdvanced]).toEqual(['danger', 'night', 30]);
    const day = engine.advanceUntil(quietRun(10), 'danger');
    expect([day.stoppedBecause, day.detail, day.minutesAdvanced]).toEqual(['limit', null, limit]);
  });

  it('arrival: to the end of the travel; no travel is 409 no_travel', () => {
    expect(codeOf(() => engine.advanceUntil(quietRun(9), 'arrival'))).toBe('no_travel');
    let run = engine.travel(engine.leavePlan(quietRun(9)).run, 'tower').run;
    const total = run.action!.duration;
    const r = skipUntil(run, 'arrival');
    expect(r.stoppedBecause).toBe('arrival');
    expect(r.total).toBe(total);
    expect(r.run.locationId).toBe('tower');
    expect(r.run.action).toBeNull();
    run = r.run;
    expect(codeOf(() => engine.advanceUntil(run, 'arrival'))).toBe('no_travel');
  });

  it('danger wins over an arrival in the same minute: a hostile group waits at the destination', () => {
    const run = engine.travel(engine.leavePlan(quietRun(9)).run, 'tower').run;
    addUnit(run, 'mercs', 'tower');
    run.action!.elapsed = run.action!.duration - 1;
    run.edge!.elapsed = run.action!.elapsed;
    // The world checks the player's place on its steps (every stepMinutes of absolute time): arrive on one.
    const step = content.balance.time.stepMinutes;
    run.elapsedMinutes = Math.ceil((run.elapsedMinutes + 1) / step) * step - 1;
    const r = engine.advanceUntil(run, 'arrival');
    expect(r.minutesAdvanced).toBe(1);
    expect(r.run.locationId).toBe('tower');
    expect(r.stoppedBecause).toBe('danger');
    expect(r.detail).toBe(r.run.autoPause);
    expect(r.run.autoPause).not.toBeNull();
  });

  it('hp: stops when health falls below autoPause.hpThreshold of the maximum (starving here)', () => {
    const run = quietRun(10);
    const max = heroSheet(run, content).maxHp;
    run.food = 0;
    run.misc.hungerWarned = true;
    run.hero.hp = Math.ceil(max * content.balance.autoPause.hpThreshold);
    run.misc.starveAcc = content.balance.hunger.starveMinutesPerHp - 2;
    const r = engine.advanceUntil(run, 'danger');
    expect([r.stoppedBecause, r.minutesAdvanced]).toEqual(['hp', 2]);
    expect(r.run.hero.hp).toBe(run.hero.hp - 1);
  });

  it('food: stops at the hunger warning (hunger.warnAt)', () => {
    const run = quietRun(10);
    run.food = content.balance.hunger.warnAt + 1;
    run.misc.hungerAcc = 100 * content.balance.hunger.minutesPerFood - 150;
    const r = engine.advanceUntil(run, 'morning');
    expect(r.stoppedBecause).toBe('food');
    expect(r.run.food).toBe(content.balance.hunger.warnAt);
    expect(r.minutesAdvanced).toBeLessThan(limit);
  });

  it('a blocked clock refuses (clock_blocked); a manual pause does not stop the skip and stays on', () => {
    const blocked = quietRun(10);
    blocked.hero.pendingLevelUps = 1;
    expect(codeOf(() => engine.advanceUntil(blocked, 'danger'))).toBe('clock_blocked');
    const paused = quietRun(10);
    paused.paused = true;
    const r = engine.advanceUntil(paused, 'danger');
    expect(r.minutesAdvanced).toBe(limit);
    expect(r.run.paused).toBe(true);
  });
});

describe('advanceUntil: the same clock as the ordinary ticks', () => {
  it('N minutes of fast-forward are N minutes of advance: food is spent once, the world steps the same', () => {
    const start = quietRun(10);
    start.food = 9;
    start.misc.hungerAcc = 100 * content.balance.hunger.minutesPerFood - 1000;
    const skipped = engine.advanceUntil(start, 'danger').run;
    const ticked = engine.advance(start, limit).run;
    for (const pick of [(r: RunState) => r.elapsedMinutes, (r: RunState) => r.food, (r: RunState) => r.misc.hungerAcc, (r: RunState) => r.hero.hp, (r: RunState) => r.tickCounter])
      expect(pick(skipped)).toBe(pick(ticked));
    expect(skipped.food).toBe(8);
    expect({ ...skipped, journal: [] }).toEqual({ ...ticked, journal: [] });
  });

  it('deterministic: the same state and mode give the same result', () => {
    for (const mode of ['danger', 'morning'] as const) {
      const start = quietRun(20);
      expect(engine.advanceUntil(start, mode)).toEqual(engine.advanceUntil(start, mode));
    }
    const travel = engine.travel(engine.leavePlan(quietRun(9)).run, 'tower').run;
    expect(engine.advanceUntil(travel, 'arrival')).toEqual(engine.advanceUntil(travel, 'arrival'));
  });

  it('one summary event in the journal, not one per minute', () => {
    const r = engine.advanceUntil(quietRun(21, 30), 'danger');
    const skips = r.events.filter((e) => e.type === 'TimeSkipped');
    expect(skips).toHaveLength(1);
    expect(skips[0].data).toEqual({ mode: 'danger', minutes: 30, reason: 'danger', detail: 'night' });
    expect(r.run.journal.filter((e) => e.type === 'TimeSkipped')).toHaveLength(1);
  });
});

describe('POST /runs/:id/advance-until', () => {
  let server: Server;
  let base = '';
  let token = '';
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${base}/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> & { run: { id: number; clock: { elapsedMinutes: number; paused: boolean } }; error: { code: string } } };
  };

  beforeAll(async () => {
    const app = await createServer(createMemoryRepositories(), { jwtSecret: 'test', now: fastClock() });
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    base = `http://localhost:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => {
    server?.closeAllConnections();
    server?.close();
  });

  it('skips time on a paused run and says why it stopped; bad modes and no travel are refused', async () => {
    token = ((await call('POST', '/auth/register', { login: 'skipper', password: 'secret123' })).body.token as string) ?? '';
    const created = await call('POST', '/runs', {});
    const id = created.body.run.id;
    const before = created.body.run.clock.elapsedMinutes;
    const r = await call('POST', `/runs/${id}/advance-until`, { mode: 'danger' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ stoppedBecause: expect.any(String), minutesAdvanced: expect.any(Number) });
    expect(r.body.run.clock.elapsedMinutes).toBe(before + (r.body.minutesAdvanced as number));
    expect(r.body.run.clock.paused).toBe(true);
    expect((await call('GET', '/runs/current')).body.run.clock.elapsedMinutes).toBe(r.body.run.clock.elapsedMinutes);
    const none = await call('POST', `/runs/${id}/advance-until`, { mode: 'arrival' });
    expect([none.status, none.body.error.code]).toEqual([409, 'no_travel']);
    expect((await call('POST', `/runs/${id}/advance-until`, { mode: 'forever' })).status).toBe(400);
    expect((await call('POST', `/runs/${id}/advance-until`, { mode: 'danger', minutes: 600 })).status).toBe(400);
  });
});
