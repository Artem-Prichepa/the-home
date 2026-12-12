/**
 * A group of the living world arriving at a `map` location the hero explores (the depot): no standoff, no text fight,
 * the clock goes on; the group stands at the way in from the Zone as enemies of the map. On a `plan` location the
 * standoff opens as before (encounter.test.ts covers it in full).
 */
import { describe, expect, it } from 'vitest';
import { deriveGrid } from '../src/battlemap/core';
import { ARRIVED_GROUP_BASE } from '../src/engine/explore/arrivals';
import { explorationView } from '../src/engine/explore/explore';
import type { RunState } from '../src/engine/types';
import { DEPOT, depotContent, depotEngine, inDepot } from './depot-fixture';
import { addUnit, placeAt } from './helpers';

const library = depotContent.exploration!;
const ENTRY = { x: 1, y: 6 };

/** In the depot yard, with its own enemies gone (no fight with them) and the hero away from the way in. */
function quietYard(): RunState {
  const run = inDepot();
  for (const g of Object.values(run.mapStates['depot-yard'].enemies)) for (const e of g.enemies) e.alive = false;
  run.mapStates['depot-yard'].player = { x: 14, y: 12 };
  // Entered long ago: past the grace time of `exploration.standoff.arrivalGraceMinutes`.
  run.misc.mapEnteredMinute = run.elapsedMinutes - 120;
  return run;
}

describe('a group arriving at a map location', () => {
  it('opens no standoff and stops no clock: the group stands at the way in as patrolling enemies of the start map', () => {
    const run = quietYard();
    // Mutants do not talk (mercenaries open the "Oh, stop!" standoff, see standoff.test.ts).
    const unit = addUnit(run, 'mutants', DEPOT, { size: 3 });
    const start = run.elapsedMinutes;
    const r = depotEngine.advance(run, 10);
    expect(r.run.encounter).toBeNull();
    expect(r.run.combat).toBeNull();
    expect(r.run.mode).toBe('plan');
    expect(r.run.autoPause).toBeNull();
    expect(r.run.elapsedMinutes).toBe(start + 10);
    const arrived = r.events.filter((e) => e.type === 'GroupArrivedAtPlayer');
    expect(arrived).toHaveLength(1);
    expect(arrived[0].data).toMatchObject({ unitId: unit.id, kind: 'mutants', size: 3, locationId: DEPOT, onMap: true, mapId: 'depot-yard' });

    const state = r.run.mapStates['depot-yard'];
    const group = state.enemies[String(ARRIVED_GROUP_BASE + unit.id)];
    expect(group).toMatchObject({ group: ARRIVED_GROUP_BASE + unit.id, behavior: 'patrol', alerted: false });
    expect(group.enemies).toHaveLength(3);
    const grid = deriveGrid(library.maps.get('depot-yard')!, library.catalog, library.containers);
    const portals = library.maps.get('depot-yard')!.portals ?? [];
    for (const e of group.enemies) {
      expect(e.alive).toBe(true);
      expect(depotContent.enemies.some((t) => t.id === e.type), e.type).toBe(true);
      expect(grid[e.y][e.x].passable).toBe(true);
      expect(portals.some((p) => e.x >= p.x && e.x < p.x + p.w && e.y >= p.y && e.y < p.y + p.h)).toBe(false);
      // Near the entry: a few steps at most.
      expect(Math.abs(e.x - ENTRY.x) + Math.abs(e.y - ENTRY.y)).toBeLessThanOrEqual(4);
    }
    expect(new Set(group.enemies.map((e) => `${e.x}:${e.y}`)).size).toBe(3);

    // The group comes once: more time passes without a second arrival, and the clock is never blocked.
    const later = depotEngine.advance(r.run, 30);
    expect(later.events.some((e) => e.type === 'GroupArrivedAtPlayer')).toBe(false);
    expect(later.run.encounter).toBeNull();
    expect(Object.keys(later.run.mapStates['depot-yard'].enemies).filter((k) => Number(k) >= ARRIVED_GROUP_BASE)).toEqual([String(ARRIVED_GROUP_BASE + unit.id)]);
  });

  it('the arrived enemies are seen like the map’s own: in the view when the hero looks at the way in', () => {
    const run = quietYard();
    const unit = addUnit(run, 'mutants', DEPOT, { size: 2 });
    const r = depotEngine.advance(run, 10);
    r.run.mapStates['depot-yard'].player = { x: 3, y: 6 };
    const seen = explorationView(r.run, depotContent).enemies.filter((e) => e.group === ARRIVED_GROUP_BASE + unit.id);
    expect(seen.map((e) => e.uid)).toEqual([`g${ARRIVED_GROUP_BASE + unit.id}-0`, `g${ARRIVED_GROUP_BASE + unit.id}-1`]);
  });

  it('on another map of the location the group still comes to the start map, and the hero there sees no standoff', () => {
    const run = quietYard();
    // As the depot test walks it: through the steel door to the hall.
    run.mapStates['depot-yard'].player = { x: 11, y: 4 };
    let moved = depotEngine.toggleObject(run, 'door-steel-h-1').run;
    moved = depotEngine.move(moved, 11, 3).run;
    moved = depotEngine.usePortal(moved, 'to-hall').run;
    expect(moved.exploration?.mapId).toBe('depot-hall');
    for (const g of Object.values(moved.mapStates['depot-hall'].enemies)) for (const e of g.enemies) e.alive = false;
    const unit = addUnit(moved, 'mercs', DEPOT, { size: 2 });
    const r = depotEngine.advance(moved, 10);
    expect(r.run.encounter).toBeNull();
    expect(r.run.exploration?.mapId).toBe('depot-hall');
    expect(r.run.mapStates['depot-yard'].enemies[String(ARRIVED_GROUP_BASE + unit.id)]?.enemies).toHaveLength(2);
    expect(r.run.mapStates['depot-hall'].enemies[String(ARRIVED_GROUP_BASE + unit.id)]).toBeUndefined();
  });

  it('on a plan location of the same content the old standoff opens as before', () => {
    const run = inDepot();
    placeAt(run, 'tower');
    run.exploration = null;
    const unit = addUnit(run, 'mercs', 'tower', { size: 3 });
    const r = depotEngine.advance(run, 10);
    expect(r.run.mode).toBe('encounter');
    expect(r.run.encounter).toMatchObject({ unitId: unit.id, kind: 'mercs' });
    expect(r.events.find((e) => e.type === 'GroupArrivedAtPlayer')?.data).not.toHaveProperty('onMap');
  });
});
