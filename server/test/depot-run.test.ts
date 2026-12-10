/**
 * The depot end to end, on the engine without a client (step 7 of the sublocations): into the depot, yard -> hall ->
 * office and back, doors, a quick and a normal search, the key from the dead worker for the store room's lock, a
 * sleeper woken by a noise and a fight, and out to the Zone. Enemies are made weak (one hit) so the fights end the same
 * way for any dice; everything else is the game's own rules.
 */
import { describe, expect, it } from 'vitest';
import { explorationBattle, explorationCombatView } from '../src/engine/explore/combat';
import type { MoveResult } from '../src/engine/explore/move';
import { GameError, type CombatEnemy, type RunState } from '../src/engine/types';
import type { SearchDepth } from '../src/engine/explore/state';
import { depotEngine as engine, inDepot } from './depot-fixture';

const here = (run: RunState) => run.mapStates[run.exploration!.mapId];

/** Every living enemy of the current map gets a weak stat block (one hit kills it, it hardly hits). */
function weaken(run: RunState): void {
  for (const g of Object.values(here(run).enemies)) {
    for (const e of g.enemies) {
      const stats: CombatEnemy = { templateId: e.type, kind: 'mutants', level: 1, hp: 1, maxHp: 1, ac: 5, attackBonus: -5, damageDice: '1d2', damageBonus: 0, fleeDc: 10, xp: 5, icon: 'x' };
      e.stats = stats;
    }
  }
}

/** Plays a fight of the exploration to its end: shoots the first enemy in sight, else ends the turn. */
function fightOut(run: RunState): RunState {
  for (let i = 0; i < 80 && explorationBattle(run); i++) {
    const target = explorationCombatView(run, engine.content)!.combatants.find((c) => c.side === 'enemy');
    try {
      run = target ? engine.combat(run, 'attack', undefined, { target: target.id }).run : engine.combat(run, 'endTurn').run;
    } catch (e) {
      if (!(e instanceof GameError)) throw e;
      run = engine.combat(run, 'endTurn').run;
    }
  }
  expect(explorationBattle(run), 'the fight is over').toBeNull();
  expect(run.status).toBe('active');
  return run;
}

/** Walks to a cell, going on after an enemy came into sight and fighting whatever fight the walk ran into. */
function walk(run: RunState, x: number, y: number, fights: string[]): RunState {
  for (let i = 0; i < 12; i++) {
    const p = here(run).player;
    if (p.x === x && p.y === y) return run;
    let r: ReturnType<typeof engine.move>;
    try {
      r = engine.move(run, x, y);
    } catch (e) {
      // A cell still in the fog: one step at a time toward it through the seen ones.
      if (!(e instanceof GameError) || e.code !== 'target_unknown_or_blocked') throw e;
      const step = { x: p.x + Math.sign(x - p.x), y: p.y + Math.sign(y - p.y) };
      r = engine.move(run, step.x, step.y);
    }
    run = r.run;
    const stop: MoveResult['stop'] = r.move.stop;
    if (explorationBattle(run)) {
      fights.push(here(run).pendingCombat!.trigger);
      run = fightOut(run);
    } else if (stop === 'blocked' || stop === 'time_cap') throw new Error(`walk to ${x},${y}: ${stop}`);
  }
  expect(here(run).player).toEqual({ x, y });
  return run;
}

/** Searches a container; a search an enemy interrupted (a fight began) is fought out and done again. */
function search(run: RunState, containerId: string, mode: SearchDepth, fights: string[]): { run: RunState; search: ReturnType<typeof engine.search>['search'] } {
  for (let i = 0; i < 4; i++) {
    const r = engine.search(run, containerId, mode);
    if (!r.search.interrupted) return r;
    expect(explorationBattle(r.run), 'only a fight interrupts a search here').not.toBeNull();
    fights.push(here(r.run).pendingCombat!.trigger);
    run = fightOut(r.run);
  }
  throw new Error(`search ${containerId}: interrupted again and again`);
}

describe('the depot, end to end', () => {
  it('in, yard -> hall -> office -> hall -> yard, doors, searches, a key, a noise and fights, out to the Zone', () => {
    const fights: string[] = [];
    let run = inDepot(7);
    expect(run.exploration?.mapId).toBe('depot-yard');
    weaken(run);

    // The yard: to the dead worker, a quick search, then a normal one, the key into the bag.
    run = walk(run, 11, 11, fights);
    const quick = search(run, 'yard-worker', 'quick', fights);
    expect(quick.search).toMatchObject({ mode: 'quick', interrupted: false });
    run = quick.run;
    const normal = search(run, 'yard-worker', 'normal', fights);
    expect(normal.search).toMatchObject({ mode: 'normal', interrupted: false });
    run = normal.run;
    expect(here(run).containers['yard-worker']).toMatchObject({ searched: 'normal' });
    run = engine.take(run, 'yard-worker', 'all').run;
    expect(run.inventory.key_tag).toBe(1);

    // Into the warehouse: open the steel door, step into the doorway, through the portal.
    run = walk(run, 11, 4, fights);
    run = engine.toggleObject(run, 'door-steel-h-1').run;
    run = walk(run, 11, 3, fights);
    run = engine.usePortal(run, 'to-hall').run;
    expect(run.exploration?.mapId).toBe('depot-hall');
    weaken(run);

    // A noise wakes the sleepers of the back room: a quick search of the locker by its closed door, out of their
    // sight (a noise does not mark the enemies the hero sees). They open the door, see the hero: a fight.
    run = walk(run, 12, 10, fights);
    run = walk(run, 12, 5, fights);
    run = walk(run, 12, 2, fights);
    const sleepers = here(run).enemies['1'].enemies;
    expect(sleepers.every((e) => e.alive && !e.alerted)).toBe(true);
    const noisy = engine.search(run, 'hall-locker', 'quick');
    expect(noisy.search.noise).toBeGreaterThan(0);
    run = noisy.run;
    expect(here(run).enemies['1'].enemies.every((e) => e.alerted)).toBe(true);
    // The noise came at the end of the search; while the hero goes on with a normal one the sleepers come to look.
    const caught = engine.search(run, 'hall-locker', 'normal');
    expect(caught.search.interrupted).toBe(true);
    run = caught.run;
    expect(explorationBattle(run)?.pendingCombat?.trigger).toBe('noise');
    fights.push('noise');
    run = fightOut(run);
    expect(here(run).enemies['1'].enemies.filter((e) => !e.alive).length).toBeGreaterThan(0);
    expect((here(run).corpses ?? []).length).toBeGreaterThan(0);

    // The store room: its lock opens with the key from the yard; its guard sees the hero when the door opens.
    run = walk(run, 12, 8, fights);
    const unlocked = engine.unlock(run, { type: 'door', id: 'door-oak-v-2' }, 'key');
    expect(unlocked.unlock).toMatchObject({ method: 'key', unlocked: true });
    run = unlocked.run;
    run = engine.toggleObject(run, 'door-oak-v-2').run;
    if (explorationBattle(run)) {
      fights.push(here(run).pendingCombat!.trigger);
      run = fightOut(run);
    }
    expect(here(run).objects['door-oak-v-2']).toMatchObject({ open: true, unlocked: true, unlockedBy: 'key' });

    // Up the stairs to the office block and back down.
    run = walk(run, 2, 2, fights);
    run = engine.usePortal(run, 'stairs-up').run;
    expect(run.exploration?.mapId).toBe('depot-office');
    run = walk(run, 3, 6, fights);
    run = engine.toggleObject(run, 'door-wood-1').run;
    run = walk(run, 3, 4, fights);
    run = walk(run, 2, 2, fights);
    run = search(run, 'office-files-2', 'normal', fights).run;
    expect(here(run).containers['office-files-2']).toMatchObject({ searched: 'normal' });
    run = walk(run, 2, 7, fights);
    run = engine.usePortal(run, 'stairs-down').run;
    expect(run.exploration?.mapId).toBe('depot-hall');
    expect(here(run).player).toEqual({ x: 2, y: 2 });
    // The hall is as the hero left it: the store room open, the corpses where the sleepers fell.
    expect(here(run).objects['door-oak-v-2']).toMatchObject({ open: true });

    // Out the way the hero came: the hall's front door, the yard (its door still open), the gate, the Zone.
    run = walk(run, 9, 11, fights);
    run = engine.toggleObject(run, 'door-steel-h-1').run;
    run = walk(run, 9, 12, fights);
    run = engine.usePortal(run, 'to-yard').run;
    expect(run.exploration?.mapId).toBe('depot-yard');
    expect(here(run).objects['door-steel-h-1']).toMatchObject({ open: true });
    run = walk(run, 1, 6, fights);
    run = engine.usePortal(run, 'exit').run;
    expect(run.mode).toBe('map');
    expect(run.exploration).toBeNull();
    expect(run.status).toBe('active');
    // At least the noise fight and the store room's guard; the yard's patrol may have met the hero on the way too.
    expect(fights).toContain('noise');
    expect(fights.length).toBeGreaterThanOrEqual(2);
  });
});
