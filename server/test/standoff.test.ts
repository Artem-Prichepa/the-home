/**
 * "Oh, stop!": mercenaries that come onto the map the hero stands on stop the clock and wait for an answer
 * (explore/standoff): an ambush that kills the chosen one without a roll, a talk on Charisma, or a step back through
 * a portal. Mutants do not talk; groups come only after the grace time; one standoff at a time.
 */
import { describe, expect, it } from 'vitest';
import { tickEnemies } from '../src/engine/explore/ai';
import { ARRIVED_GROUP_BASE, groupArrivesOnMap } from '../src/engine/explore/arrivals';
import { explorationView } from '../src/engine/explore/explore';
import { answerStandoff, talkDc } from '../src/engine/explore/standoff';
import { createCtx } from '../src/engine/events';
import { heroSheet } from '../src/engine/hero/stats';
import type { RunState, Unit } from '../src/engine/types';
import { DEPOT, depotContent, depotEngine, inDepot } from './depot-fixture';
import { addUnit, codeOf, ScriptedRng } from './helpers';

const YARD = 'depot-yard';
/** Next to the way in from the Zone (the `exit` portal is the cell to the left). */
const AT_ENTRY = { x: 1, y: 6 };

/** In the yard with its own enemies gone, the hero at `at`, entered long before (past the grace time). */
function quietYard(at = AT_ENTRY): RunState {
  const run = inDepot();
  for (const g of Object.values(run.mapStates[YARD].enemies)) for (const e of g.enemies) e.alive = false;
  run.mapStates[YARD].player = { ...at };
  run.misc.mapEnteredMinute = run.elapsedMinutes - 120;
  // A sturdy hero: the fights here must outlive the enemies' first turns to be looked at.
  run.hero.level = 20;
  run.hero.hp = heroSheet(run, depotContent).maxHp;
  return run;
}

/** Mercenaries of `size` arrive in the yard (one world step) and stop the hero. */
function stopped(size = 2, at = AT_ENTRY): { run: RunState; unit: Unit; group: number } {
  const run = quietYard(at);
  const unit = addUnit(run, 'mercs', DEPOT, { size });
  const r = depotEngine.advance(run, 10);
  return { run: r.run, unit, group: ARRIVED_GROUP_BASE + unit.id };
}

const ctxOf = (run: RunState) => createCtx(run, depotContent);
const uid = (group: number, index: number) => `g${group}-${index}`;

describe('standoff: opening', () => {
  it('mercenaries on the hero’s map stop the clock: the standoff is in the state and the view, other actions wait', () => {
    const { run, unit, group } = stopped(2);
    const state = run.mapStates[YARD];
    expect(state.standoff).toMatchObject({ group });
    expect(run.autoPause).toBe('standoff');
    expect(run.mode).toBe('plan');
    expect(run.encounter).toBeNull();
    const view = explorationView(run, depotContent).standoff;
    expect(view?.enemies.map((e) => e.uid)).toEqual([uid(group, 0), uid(group, 1)]);
    expect(view?.backPortal).toBe('exit');
    expect(view?.talkDc).toBeGreaterThanOrEqual(10);
    expect(view?.talkDc).toBeLessThanOrEqual(24);
    // The raw standoff is not repeated in the view's state.
    expect(explorationView(run, depotContent).state).not.toHaveProperty('standoff');
    expect(codeOf(() => depotEngine.move(run, 2, 6))).toBe('in_standoff');
    expect(codeOf(() => depotEngine.advance(run, 10))).toBe('clock_blocked');
    expect(unit.kind).toBe('mercs');
  });

  it('mutants do not talk: they come onto the map with no standoff and the clock goes on', () => {
    const run = quietYard();
    addUnit(run, 'mutants', DEPOT, { size: 2 });
    const r = depotEngine.advance(run, 10);
    expect(r.run.mapStates[YARD].standoff ?? null).toBeNull();
    expect(r.run.autoPause).not.toBe('standoff');
  });

  it('the grace time: no group comes onto a map location sooner than arrivalGraceMinutes after the hero entered', () => {
    const grace = depotContent.balance.exploration.standoff.arrivalGraceMinutes;
    expect(grace).toBe(30);
    const run = quietYard();
    run.misc.mapEnteredMinute = run.elapsedMinutes;
    const unit = addUnit(run, 'mercs', DEPOT, { size: 2 });
    const early = depotEngine.advance(run, 20);
    expect(early.run.mapStates[YARD].enemies[String(ARRIVED_GROUP_BASE + unit.id)]).toBeUndefined();
    expect(early.events.some((e) => e.type === 'GroupArrivedAtPlayer')).toBe(false);
    const later = depotEngine.advance(early.run, 20);
    expect(later.run.mapStates[YARD].enemies[String(ARRIVED_GROUP_BASE + unit.id)]).toBeDefined();
    expect(later.run.mapStates[YARD].standoff).toMatchObject({ group: ARRIVED_GROUP_BASE + unit.id });
  });

  it('a second group that comes while a standoff waits opens no second one', () => {
    const { run, group } = stopped(2);
    const other = addUnit(run, 'mercs', DEPOT, { size: 1 });
    groupArrivesOnMap(ctxOf(run), new ScriptedRng(), other, 'unit');
    expect(run.mapStates[YARD].standoff).toMatchObject({ group });
    expect(run.mapStates[YARD].enemies[String(ARRIVED_GROUP_BASE + other.id)]).toBeDefined();
  });
});

describe('standoff: ambush', () => {
  it('kills the chosen one without a roll, the fight goes on with the hero to act', () => {
    const { run, group } = stopped(2);
    const r = depotEngine.standoff(run, 'ambush', { target: uid(group, 1) });
    const state = r.run.mapStates[YARD];
    expect(state.standoff).toBeNull();
    expect(state.enemies[String(group)].enemies[0].alive).toBe(true);
    const pending = state.pendingCombat!;
    expect(pending.trigger).toBe('ambush');
    const battle = pending.battle;
    expect(battle.order[0]).toBe('hero');
    const sneak = battle.log.find((l) => l.kind === 'sneak');
    expect(sneak).toMatchObject({ who: 'hero', killed: true });
    expect(battle.log.some((l) => l.kind === 'attack')).toBe(false);
    const n = pending.participants.findIndex((p) => p.group === group && p.index === 1);
    expect(battle.combatants.find((c) => c.id === `e${n + 1}`)?.hp).toBe(0);
    expect(battle.status).toBe('active');
    expect(battle.order[battle.turn]).toBe('hero');
    expect(battle.actionsLeft).toBe(depotContent.exploration!.grid!.rules.actionsPerTurn - 1);
    expect(r.run.mode).toBe('combat');
  });

  it('a lone enemy killed from ambush: the fight is won at once', () => {
    const { run, group } = stopped(1);
    const r = depotEngine.standoff(run, 'ambush', { target: uid(group, 0) });
    const state = r.run.mapStates[YARD];
    expect(state.pendingCombat ?? null).toBeNull();
    expect(r.run.mode).toBe('plan');
    expect(state.enemies[String(group)].enemies[0].alive).toBe(false);
    expect(state.corpses?.length).toBe(1);
    expect(r.run.autoPause).toBeNull();
  });

  it('refuses a target that is not of the group', () => {
    const { run } = stopped(2);
    expect(codeOf(() => depotEngine.standoff(run, 'ambush', {}))).toBe('target_required');
    expect(codeOf(() => depotEngine.standoff(run, 'ambush', { target: 'g0-0' }))).toBe('unknown_target');
  });
});

describe('standoff: talk', () => {
  /** The d20 that makes d20 + Charisma modifier equal `total`. */
  function talk(d20: number) {
    const { run, group } = stopped(2, { x: 3, y: 6 });
    const ctx = ctxOf(run);
    const result = answerStandoff(ctx, 'talk', { rng: new ScriptedRng().d20(d20) });
    return { run, group, result, state: run.mapStates[YARD] };
  }
  const base = stopped(2, { x: 3, y: 6 });
  const dc = talkDc(depotContent, base.run.mapStates[YARD].enemies[String(base.group)]);
  const cha = heroSheet(base.run, depotContent).mods.cha;

  it('the DC is base + perLevel x the strongest level, within 10..24', () => {
    const cfg = depotContent.balance.exploration.standoff.talkDc;
    expect(cfg).toEqual({ base: 10, perLevel: 2, min: 10, max: 24 });
    const levels = base.run.mapStates[YARD].enemies[String(base.group)].enemies.map((e) => depotContent.enemies.find((t) => t.id === e.type)!.level);
    expect(dc).toBe(Math.min(24, Math.max(10, 10 + 2 * Math.max(...levels))));
  });

  it('success: the group is peaceful and does not notice the hero even next to them', () => {
    const { run, group, result, state } = talk(dc - cha);
    expect(result).toMatchObject({ outcome: 'peaceful', roll: { degree: 'success', total: dc, target: dc } });
    expect(state.standoff).toBeNull();
    expect(state.enemies[String(group)].peaceful).toBe(true);
    const e = state.enemies[String(group)].enemies[0];
    state.player = { x: e.x + 1, y: e.y };
    const where = depotContent.exploration!.maps.get(YARD)!;
    expect(tickEnemies(depotContent, where, state, 5).spotted).toBeNull();
    expect(run.mode).toBe('plan');
    const view = explorationView(run, depotContent);
    expect(view.enemies.find((x) => x.group === group)?.peaceful).toBe(true);
    // Attacking them makes them hostile again.
    const fight = depotEngine.engage(run, uid(group, 0)).run;
    expect(fight.mapStates[YARD].enemies[String(group)].peaceful).toBeUndefined();
    expect(fight.mapStates[YARD].pendingCombat?.trigger).toBe('engage');
  });

  it('a critical success (natural 20): the group also leaves the map', () => {
    const { result, state, group } = talk(20);
    expect(result).toMatchObject({ outcome: 'left', roll: { degree: 'crit_success' } });
    expect(state.enemies[String(group)].enemies).toEqual([]);
  });

  it('a failure: a fight where the enemies act first, no ambush', () => {
    const d20 = Math.max(2, dc - cha - 1);
    const { result, state, run } = talk(d20);
    expect(result).toMatchObject({ outcome: 'fight' });
    expect(result.roll?.degree).toMatch(/failure/);
    const battle = state.pendingCombat!.battle;
    expect(run.mode).toBe('combat');
    expect(state.pendingCombat!.trigger).toBe('standoff');
    expect(battle.order.at(-1)).toBe('hero');
    // The enemies have had their turns: it is the hero's now.
    expect(battle.order[battle.turn]).toBe('hero');
    expect(battle.log.some((l) => l.kind === 'sneak')).toBe(false);
    expect(battle.log.some((l) => l.kind === 'attack' && l.free)).toBe(false);
  });

  it('a critical failure (natural 1): the same fight, and one enemy strikes once for free first', () => {
    const { result, state, run } = talk(1);
    expect(result).toMatchObject({ outcome: 'fight', roll: { degree: 'crit_failure' } });
    expect(run.mode).toBe('combat');
    const battle = state.pendingCombat!.battle;
    const free = battle.log.filter((l) => l.kind === 'attack' && l.free);
    expect(free).toHaveLength(1);
    expect(free[0]).toMatchObject({ target: 'hero' });
    // Before any enemy turn's own actions.
    const firstFree = battle.log.findIndex((l) => l.kind === 'attack' && l.free);
    expect(battle.log.slice(0, firstFree).some((l) => l.kind === 'attack' || l.kind === 'move')).toBe(false);
  });
});

describe('standoff: back', () => {
  it('next to the way out the hero leaves through it; elsewhere it is refused', () => {
    const { run } = stopped(2);
    const r = depotEngine.standoff(run, 'back');
    expect(r.standoff.portal).toEqual({ kind: 'zone' });
    expect(r.run.exploration).toBeNull();
    expect(r.run.mapStates[YARD].standoff).toBeNull();
    expect(r.run.autoPause).toBeNull();

    const far = stopped(2, { x: 6, y: 9 });
    expect(explorationView(far.run, depotContent).standoff?.backPortal).toBeNull();
    expect(codeOf(() => depotEngine.standoff(far.run, 'back'))).toBe('no_way_back');
  });

  it('without a standoff there is nothing to answer', () => {
    expect(codeOf(() => depotEngine.standoff(quietYard(), 'talk'))).toBe('no_standoff');
  });
});
