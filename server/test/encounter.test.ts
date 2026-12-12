import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SERVER_ROOT } from '../src/config';
import { EncounterCommand, encounterActionsView, openEncounter } from '../src/engine/encounter/encounter';
import type { Ctx } from '../src/engine/events';
import { GameEngine } from '../src/engine/game';
import { ENCOUNTER_ACTIONS, type Kind, type RunState, type Unit } from '../src/engine/types';
import { buildRunView } from '../src/engine/view';
import type { RunRepository } from '../src/repo/interfaces';
import { createMemoryRepositories } from '../src/repo/memory';
import { PrismaRunRepository } from '../src/repo/prisma/runs';
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from './db';
import { addUnit, codeOf, content, ctxOf, engine, makeContent, makeRun, placeAt, ScriptedRng } from './helpers';

/**
 * A standoff at the Depot (best cover 2, daytime) with a group of 4.
 * The first d20 is the group's look around; 2 means it has not noticed the hero.
 */
function standoff(kind: Kind = 'mercs', look = 2, prev = 'tower'): { run: RunState; ctx: Ctx; unit: Unit } {
  const run = makeRun({ empty: true });
  placeAt(run, 'depot', prev);
  const unit = addUnit(run, kind, 'depot', { size: 4 });
  const ctx = ctxOf(run);
  openEncounter(ctx, new ScriptedRng().d20(look), unit, 'unit');
  return { run, ctx, unit };
}

/** Takes one decision with a scripted d20 (the rest of the rolls default to the middle). */
function act(ctx: Ctx, action: string, d20?: number): void {
  const rng = new ScriptedRng();
  if (d20 !== undefined) rng.d20(d20);
  new EncounterCommand(ctx, () => rng, action).execute();
}

const types = (ctx: Ctx): string[] => ctx.collected.map((e) => e.type);

describe('arrival of a group on the player location', () => {
  it('a hostile group that walks in opens a standoff: pause, event, interrupted action', () => {
    let run = makeRun({ empty: true });
    placeAt(run, 'depot');
    run = engine.searchSpot(run, 'crates').run;
    const unit = addUnit(run, 'mercs', null as unknown as string, {
      at: null,
      edge: { from: 'rail', to: 'depot', elapsed: 110, total: 120 }, // arrives before the search is over
      state: 'moving',
      target: 'depot',
    });
    const r = advanceUntil(run, (x) => x.mode === 'encounter');
    expect(r.run.encounter).toMatchObject({ unitId: unit.id, kind: 'mercs', size: 4, phase: expect.any(String), arrivedBy: 'unit', cover: 0 });
    expect(r.run.autoPause).toBe('encounter');
    expect(r.run.action).toBeNull();
    const arrived = r.events.find((e) => e.type === 'GroupArrivedAtPlayer');
    expect(arrived?.data).toMatchObject({ unitId: unit.id, kind: 'mercs', locationId: 'depot', arrivedBy: 'unit' });
    expect(codeOf(() => engine.advance(r.run, 10))).toBe('clock_blocked');
    expect(codeOf(() => engine.setClock(r.run, { paused: false }))).toBe('clock_blocked');
  });

  it('walking into a location with a group is told apart from a group walking in', () => {
    let run = makeRun({ empty: true });
    run = engine.travel(engine.leavePlan(run).run, 'tower').run;
    addUnit(run, 'mercs', 'tower');
    const r = advanceUntil(run, (x) => x.mode === 'encounter');
    expect(r.run.encounter?.arrivedBy).toBe('player');
  });

  it('the cover of the spot being searched is used, otherwise the best cover of the place', () => {
    const coverWhile = (spotId: string | null): number => {
      let run = makeRun({ empty: true });
      placeAt(run, 'depot');
      if (spotId) run = engine.searchSpot(run, spotId).run;
      const ctx = ctxOf(run);
      openEncounter(ctx, new ScriptedRng().d20(2), addUnit(run, 'mercs', 'depot'), 'unit');
      return run.encounter!.cover;
    };
    expect(coverWhile('office')).toBe(2);
    expect(coverWhile('crates')).toBe(0);
    expect(coverWhile(null)).toBe(2);
  });

  it('under the fog of war or on the road nothing happens', () => {
    // A group arrives at a far location the player cannot see.
    const run = makeRun({ empty: true });
    placeAt(run, 'greenhouse');
    addUnit(run, 'mercs', null as unknown as string, { at: null, edge: { from: 'dock', to: 'mine', elapsed: 110, total: 120 }, state: 'moving', target: 'mine' });
    const far = engine.advance(run, 20);
    expect(far.run.encounter).toBeNull();
    expect(far.events.some((e) => e.type === 'GroupArrivedAtPlayer' || e.type === 'UnitArrived')).toBe(false);

    // The player is on the road when a group arrives at the location just left.
    let road = makeRun({ empty: true });
    placeAt(road, 'depot');
    road = engine.travel(engine.leavePlan(road).run, 'tower').run;
    addUnit(road, 'mercs', null as unknown as string, { at: null, edge: { from: 'rail', to: 'depot', elapsed: 110, total: 120 }, state: 'moving', target: 'depot' });
    const onRoad = engine.advance(road, 30);
    expect(onRoad.run.units[0].at).toBe('depot');
    expect(onRoad.run.encounter).toBeNull();
    expect(onRoad.events.some((e) => e.type === 'GroupArrivedAtPlayer')).toBe(false);
  });

  it('allies never start a standoff: a friendly event instead', () => {
    let run = makeRun({ empty: true });
    placeAt(run, 'depot');
    addUnit(run, 'allies', 'depot');
    const r = engine.advance(run, 10);
    run = r.run;
    expect(run.encounter).toBeNull();
    expect(run.combat).toBeNull();
    expect(run.scene?.context).toBe('friendly');
    expect(r.events.find((e) => e.type === 'GroupArrivedAtPlayer')?.data).toMatchObject({ kind: 'allies', friendly: true });
  });

  it('the group may notice the hero at once (its first look around)', () => {
    expect(standoff('mercs', 2).run.encounter).toMatchObject({ phase: 'arrival', noticed: false });
    expect(standoff('mercs', 20).run.encounter).toMatchObject({ phase: 'noticed', noticed: true });
    expect(standoff('mercs', 2).run.encounter?.log[0]).toMatchObject({ type: 'notice', who: 'enemy', d20: 2 });
  });
});

describe('strategies', () => {
  it('Hide: four degrees of success', () => {
    const crit = standoff();
    act(crit.ctx, 'hide', 20);
    expect(crit.run.encounter).toBeNull();
    expect(crit.run.mode).toBe('plan');
    expect(crit.unit.at).toBeNull(); // the group moved on along a road
    expect(crit.run.cooldowns.some((c) => c.sourceKey === `unit:${crit.unit.id}`)).toBe(true);

    const ok = standoff();
    act(ok.ctx, 'hide', 10);
    expect(ok.run.encounter).toMatchObject({ phase: 'hiding', noticed: false, round: 1, lastKey: 'enc.hide.success' });
    expect(ok.run.encounter?.log.at(-1)).toMatchObject({ type: 'stealth', who: 'player', stat: 'dex', degree: 'success' });
    expect(ok.run.encounter?.log.at(-1)?.parts).toContainEqual({ key: 'cover', value: 8 });

    const fail = standoff();
    act(fail.ctx, 'hide', 2);
    expect(fail.run.encounter).toMatchObject({ phase: 'noticed', noticed: true });

    const crash = standoff();
    act(crash.ctx, 'hide', 1);
    expect(crash.run.encounter).toBeNull();
    expect(crash.run.mode).toBe('combat');
    expect(crash.run.combat?.playerFirst).toBe(false);
    expect(crash.run.combat?.unitId).toBe(crash.unit.id);
  });

  it('Ambush: surprise on success, a wounded enemy on a critical, initiative bonus on a failure', () => {
    const crit = standoff();
    act(crit.ctx, 'ambush', 20);
    expect(crit.run.combat).toMatchObject({ playerFirst: true, aim: true });
    expect(crit.run.combat!.enemy.hp).toBeLessThan(crit.run.combat!.enemy.maxHp);

    const ok = standoff();
    act(ok.ctx, 'ambush', 14);
    expect(ok.run.combat).toMatchObject({ playerFirst: true });
    expect(ok.run.combat!.enemy.hp).toBe(ok.run.combat!.enemy.maxHp);
    expect(ok.run.lastOutcome?.textKey).toBe('enc.ambush.success');

    const miss = standoff();
    act(miss.ctx, 'ambush', 10);
    expect(miss.run.mode).toBe('combat');
    expect(miss.run.combat!.log[0].parts).toContainEqual({ key: 'ambush', value: content.balance.groupEncounter.ambush.initiativeBonus });

    const crash = standoff();
    act(crash.ctx, 'ambush', 1);
    expect(crash.run.combat?.playerFirst).toBe(false);

    const seen = standoff('mercs', 20);
    expect(() => act(seen.ctx, 'ambush', 15)).toThrow('encounter_action_unavailable');
  });

  it('Wait: the group rolls; quiet turns make it move on', () => {
    const gone = standoff();
    act(gone.ctx, 'wait', 1);
    expect(gone.run.encounter).toBeNull();
    expect(gone.run.encounter === null && gone.unit.at === null).toBe(true);

    const quiet = standoff();
    const leaveAfter = content.balance.groupEncounter.waitLeaveAfter;
    for (let i = 1; i < leaveAfter; i++) {
      act(quiet.ctx, 'wait', 5);
      expect(quiet.run.encounter).toMatchObject({ quietWaits: i, noticed: false });
      // The group rolled and failed: the text key carries the group's degree.
      expect(quiet.run.lastOutcome?.textKey).toBe('enc.wait.failure');
    }
    act(quiet.ctx, 'wait', 5);
    expect(quiet.run.encounter).toBeNull();
    expect(quiet.ctx.collected.filter((e) => e.type === 'EncounterResolved').at(-1)?.data.result).toBe('left');

    const spotted = standoff();
    act(spotted.ctx, 'wait', 12);
    expect(spotted.run.encounter).toMatchObject({ noticed: true, phase: 'noticed' });
    expect(spotted.run.lastOutcome?.textKey).toBe('enc.wait.success');
    expect(() => act(spotted.ctx, 'wait', 5)).toThrow('encounter_action_unavailable');

    const jumped = standoff();
    act(jumped.ctx, 'wait', 20);
    expect(jumped.run.combat?.playerFirst).toBe(false);
  });

  it('Flee: back to where the hero came from; a failure costs a wound, a critical one a fight', () => {
    const away = standoff('mercs', 2, 'tower');
    act(away.ctx, 'flee', 15);
    expect(away.run.encounter).toBeNull();
    expect(away.run.mode).toBe('travel');
    expect(away.run.edge).toMatchObject({ from: 'depot', to: 'tower' });
    expect(away.run.action?.type).toBe('travel');

    const chased = standoff('mercs', 2, 'tower');
    const hp = chased.run.hero.hp;
    act(chased.ctx, 'flee', 5);
    expect(chased.run.mode).toBe('travel');
    expect(chased.run.hero.hp).toBeLessThan(hp);
    expect(chased.run.lastOutcome?.deltas.hp).toBeLessThan(0);

    const caught = standoff();
    act(caught.ctx, 'flee', 1);
    expect(caught.run.mode).toBe('combat');
    expect(caught.run.combat?.playerFirst).toBe(false);
  });

  it('Fight: open combat, a little faster when the group has not noticed the hero', () => {
    const unseen = standoff();
    act(unseen.ctx, 'fight');
    expect(unseen.run.mode).toBe('combat');
    expect(unseen.run.combat!.log[0].parts).toContainEqual({ key: 'ambush', value: content.balance.groupEncounter.fightInitiativeBonus });

    const seen = standoff('mercs', 20);
    act(seen.ctx, 'fight');
    expect(seen.run.combat!.log[0].parts.some((p) => p.key === 'ambush')).toBe(false);
  });

  it('Parley: only Lockmen talk; success costs a toll, a critical success costs nothing', () => {
    expect(() => act(standoff('mutants').ctx, 'parley', 15)).toThrow('encounter_action_unavailable');

    const paid = standoff('mercs');
    const coupons = paid.run.coupons;
    act(paid.ctx, 'parley', 15);
    expect(paid.run.encounter).toBeNull();
    expect(paid.run.coupons).toBeLessThan(coupons);
    expect(paid.run.lastOutcome?.deltas.coupons).toBe(paid.run.coupons - coupons);

    const free = standoff('mercs');
    act(free.ctx, 'parley', 20);
    expect(free.run.coupons).toBe(coupons);
    expect(free.run.encounter).toBeNull();

    const broke = standoff('mercs');
    broke.run.coupons = 1;
    expect(() => act(broke.ctx, 'parley', 15)).toThrow('encounter_action_unavailable');

    const angry = standoff('mercs');
    act(angry.ctx, 'parley', 5);
    expect(angry.run.mode).toBe('combat');
  });
});

describe('command, state machine and journal', () => {
  it('validates the request and announces every step on the bus (journal)', () => {
    const s = standoff();
    expect(() => act(s.ctx, 'dance')).toThrow('unknown_encounter_action');
    act(s.ctx, 'hide', 10);
    const resolved = s.ctx.collected.find((e) => e.type === 'EncounterResolved');
    expect(resolved?.data).toMatchObject({ action: 'hide', degree: 'success', result: 'hidden', kind: 'mercs', locationId: 'depot' });
    expect(s.run.journal.some((e) => e.type === 'EncounterResolved')).toBe(true);
    expect(s.run.journal.some((e) => e.type === 'GroupArrivedAtPlayer')).toBe(true);
    expect(types(s.ctx)).toContain('GroupArrivedAtPlayer');
  });

  it('only standoff actions (and healing) are allowed in the encounter mode', () => {
    const { run } = standoff();
    expect(run.mode).toBe('encounter');
    expect(codeOf(() => engine.travel(run, 'tower'))).toBe('action_not_allowed');
    expect(codeOf(() => engine.searchSpot(run, 'crates'))).toBe('action_not_allowed');
    expect(codeOf(() => engine.combat(run, 'attack'))).toBe('action_not_allowed');
    expect(codeOf(() => engine.encounter(makeRun(), 'hide'))).toBe('action_not_allowed');
    run.hero.hp = 3;
    expect(engine.useItem(run, 'bandage').run.hero.hp).toBe(8);
    expect(codeOf(() => engine.encounter(run, 'hide'))).toBe('none');
  });

  it('is deterministic: the same state and the same choice give the same result', () => {
    const { run } = standoff();
    const a = engine.encounter(run, 'hide');
    const b = engine.encounter(run, 'hide');
    expect(b).toEqual(a);
    const flee1 = engine.encounter(run, 'flee').run;
    const flee2 = engine.encounter(run, 'flee').run;
    expect(flee2).toEqual(flee1);
  });

  it('the view gives ids, numbers and keys only, with reasons for blocked actions', () => {
    const { run } = standoff('mutants', 20);
    const view = buildRunView(run, content);
    expect(view.mode).toBe('encounter');
    expect(view.encounter).toMatchObject({ kind: 'mutants', size: 4, phase: 'noticed', noticed: true, arrivedBy: 'unit', cover: 2 });
    const byId = Object.fromEntries(view.encounter!.actions.map((a) => [a.id, a]));
    expect(Object.keys(byId)).toEqual([...ENCOUNTER_ACTIONS]);
    expect(byId.ambush.disabled).toBe('noticed');
    expect(byId.wait.disabled).toBe('noticed');
    expect(byId.parley.disabled).toBe('cannot_talk');
    expect(byId.hide.disabled).toBeNull();
    expect(byId.hide.check).toMatchObject({ stat: 'dex', passive: false });
    expect(byId.fight.check).toBeNull();
    expect(JSON.stringify(view.encounter)).not.toMatch(/[а-яіїє]/i);
    const ctx = ctxOf(run);
    expect(encounterActionsView(ctx)).toHaveLength(ENCOUNTER_ACTIONS.length);
  });
});

describe('persistence', () => {
  let pgDb: TestDatabase | null = null;
  beforeAll(async () => {
    if (TEST_DATABASE_URL) pgDb = await createTestDatabase('encounter');
  }, 60_000);
  afterAll(async () => {
    await pgDb?.drop();
  });

  /** Create, load, one step of the standoff, save, load again. */
  async function roundTrip(repo: RunRepository): Promise<void> {
    const { run } = standoff();
    const created = await repo.create(run);
    expect(created.encounter).not.toBeNull();
    expect(await repo.findById(created.id)).toEqual(created);
    const after = engine.encounter(created, 'hide').run;
    await repo.save(after);
    expect(await repo.findById(created.id)).toEqual(after);
    expect('encounter' in ((await repo.findById(created.id))!.misc as object)).toBe(false);
  }

  it('the standoff survives a save and a load in memory', async () => {
    await roundTrip(createMemoryRepositories().runs);
  });

  it.skipIf(!TEST_DATABASE_URL)('the standoff survives a save and a load in PostgreSQL (inside misc_json, no schema change)', async () => {
    await pgDb!.db.user.create({ data: { login: 'u', loginKey: 'u', passwordHash: 'h' } });
    await roundTrip(new PrismaRunRepository(pgDb!.db));
  });
});

describe('without the auto-pause', () => {
  it('time keeps running and the hero who does not answer keeps still', () => {
    const relaxed = new GameEngine(makeContent((b) => (b.autoPause.encounter = false)));
    const run = makeRun({ empty: true, engine: relaxed });
    placeAt(run, 'depot');
    addUnit(run, 'mercs', 'depot');
    let r = relaxed.advance(run, 10);
    expect(r.run.encounter).not.toBeNull();
    expect(r.run.autoPause).toBeNull();
    for (let i = 0; i < 12 && r.run.encounter && !r.run.combat; i++) r = relaxed.advance(r.run, 10);
    expect(r.run.encounter).toBeNull();
  });
});

describe('localisation of the standoff', () => {
  it('every key the standoff can produce exists in both languages', () => {
    const load = (lang: string): Record<string, unknown> => {
      const dir = path.resolve(SERVER_ROOT, '..', 'client', 'src', 'locales', lang);
      const out: Record<string, unknown> = {};
      const merge = (into: Record<string, unknown>, from: Record<string, unknown>): void => {
        for (const [k, v] of Object.entries(from)) {
          if (v && typeof v === 'object' && into[k] && typeof into[k] === 'object') merge(into[k] as Record<string, unknown>, v as Record<string, unknown>);
          else into[k] = v;
        }
      };
      for (const f of fs.readdirSync(dir)) merge(out, JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
      return out;
    };
    const get = (dict: Record<string, unknown>, key: string): unknown =>
      key.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), dict);
    const degrees = ['crit_success', 'success', 'failure', 'crit_failure'];
    const keys: string[] = [];
    for (const a of ENCOUNTER_ACTIONS) {
      keys.push(`encounter.action.${a}`);
      for (const d of a === 'fight' ? ['default'] : degrees) keys.push(`enc.${a}.${d}`);
    }
    for (const r of ['noticed', 'cannot_talk', 'need_coupons']) keys.push(`encounter.reason.${r}`);
    for (const k of ['unit', 'player']) keys.push(`encounter.arrived.${k}`);
    for (const k of ['arrival', 'hiding', 'noticed']) keys.push(`encounter.phase.${k}`);
    for (const k of ['stealth', 'notice', 'chase']) keys.push(`roll.type.${k}`);
    for (const k of ['ambush', 'cover', 'night', 'hidden', 'noticed', 'walk_in', 'notice', 'ranged', 'first_look']) keys.push(`roll.part.${k}`);
    keys.push('clock.reason.encounter', 'deathCause.chased', 'events.GroupArrivedAtPlayer_unit', 'events.GroupArrivedAtPlayer_player', 'events.GroupArrivedAtPlayer_allies', 'events.GroupArrivedAtPlayer_map');
    for (const r of ['hidden', 'unnoticed', 'noticed', 'combat', 'left', 'escaped', 'paid']) keys.push(`events.EncounterResolved_${r}`);
    for (const lang of ['uk', 'en']) {
      const dict = load(lang);
      expect(keys.filter((k) => typeof get(dict, k) !== 'string'), lang).toEqual([]);
    }
  });
});

/** Advance 10 minutes at a time until the condition holds (max 2 game days). */
function advanceUntil(run: RunState, cond: (r: RunState) => boolean) {
  let r = engine.advance(run, 10);
  const events = [...r.events];
  for (let i = 0; i < 288 && !cond(r.run) && !r.run.autoPause; i++) {
    r = engine.advance(r.run, 10);
    events.push(...r.events);
  }
  expect(cond(r.run)).toBe(true);
  return { run: r.run, events };
}

