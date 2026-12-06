import { describe, expect, it } from 'vitest';
import { type BattleMap, type Point } from '../src/battlemap/core';
import { assignObjectUids } from '../src/battlemap/serialize';
import { validateBattleMap } from '../src/battlemap/validate';
import { enemiesOn, placeEnemies } from '../src/engine/explore/enemies';
import { explorationView } from '../src/engine/explore/explore';
import { moveTo, walk } from '../src/engine/explore/move';
import { createMapRunState, decodeExplored, isObjectOpen, objectKey, setObjectOpen } from '../src/engine/explore/state';
import { cellSet, computeVisibility } from '../src/engine/explore/vision';
import { GameEngine } from '../src/engine/game';
import type { Content, RunState } from '../src/engine/types';
import { exploreContent, exploreEngine, HALL1, HALL1_INDEX, placePlayer, TEST_LOCATION, YARD } from './explore-fixture';
import { codeOf, engine as planEngine, makeRun, placeAt } from './helpers';

const lib = exploreContent.exploration!;
const yard = lib.maps.get('test-yard')!;
const hall1 = lib.maps.get('test-hall-1')!;
const hall2 = lib.maps.get('test-hall-2')!;
const location = exploreContent.locations.get(TEST_LOCATION)!;
const RADIUS = exploreContent.balance.exploration.visionRadius;

const has = (cells: Point[], x: number, y: number) => cells.some((c) => c.x === x && c.y === y);

function exploringRun(seed = 42, engine: GameEngine = exploreEngine): RunState {
  const run = makeRun({ engine, empty: true, seed });
  placeAt(run, TEST_LOCATION);
  run.mode = 'map';
  return engine.enterPlan(run).run;
}

/** On the first floor's second floor, at the stairs (the sleeping enemy is not in sight yet). */
function onFloor2(seed = 42): RunState {
  let run = exploringRun(seed);
  placePlayer(run, 12, 6);
  run = exploreEngine.usePortal(run, 'to-hall').run;
  placePlayer(run, 10, 5);
  return exploreEngine.usePortal(run, 'stairs-up').run;
}

describe('stable object uids', () => {
  it('are assigned on save as <id>-<n>, existing ones stay, taken numbers are skipped', () => {
    const objects = assignObjectUids([
      { id: 'door-wood', x: 1, y: 1, rot: 0 },
      { id: 'door-wood', uid: 'door-wood-1', x: 2, y: 1, rot: 0 },
      { id: 'crate-wood', x: 3, y: 1, rot: 0 },
      { id: 'door-wood', x: 4, y: 1, rot: 0 },
    ]);
    expect(objects.map((o) => o.uid)).toEqual(['door-wood-2', 'door-wood-1', 'crate-wood-1', 'door-wood-3']);
    expect(hall1.objects.map((o) => o.uid)).toEqual([HALL1.doorA, HALL1.lockedDoor, HALL1.crate]);
  });

  it('must be unique on a map', () => {
    const map = { ...hall1, objects: hall1.objects.map((o) => ({ ...o, uid: 'same' })) };
    const r = validateBattleMap(map, lib.catalog, { containers: lib.containers });
    expect(r.issues.filter((i) => i.code === 'duplicate_id').map((i) => i.path)).toEqual(['objects.1.uid', 'objects.2.uid']);
  });

  it('key the door state, so an object added before the door does not move it; a map without uids falls back to indices', () => {
    const s = createMapRunState(hall1, { x: 1, y: 4 });
    setObjectOpen(hall1, s, HALL1_INDEX.doorA, true);
    expect(s.objects).toEqual({ [HALL1.doorA]: { open: true } });
    const shifted: BattleMap = { ...hall1, objects: [{ id: 'crate-wood', uid: 'crate-wood-9', x: 7, y: 8, rot: 0 }, ...hall1.objects] };
    expect(isObjectOpen(shifted, s, HALL1_INDEX.doorA + 1)).toBe(true);
    expect(isObjectOpen(shifted, s, HALL1_INDEX.doorA)).toBe(false);
    const legacy: BattleMap = { ...hall1, objects: hall1.objects.map(({ uid: _uid, ...o }) => o) };
    expect(objectKey(legacy, 1)).toBe('1');
    const old = createMapRunState(legacy, { x: 1, y: 4 });
    setObjectOpen(legacy, old, 0, true);
    expect(old.objects).toEqual({ '0': { open: true } });
  });
});

describe('sight and the fog of war', () => {
  const at = (x: number, y: number) => ({ ...createMapRunState(yard, { x, y }) });

  it('a wall hides what is behind it, the wall itself is seen', () => {
    const s = at(10, 4);
    const seen = computeVisibility(yard, s, s.player, RADIUS, lib);
    expect(has(seen, 11, 4)).toBe(true);
    expect(has(seen, 12, 4)).toBe(false);
  });

  it('a closed door hides the room, an open one shows it', () => {
    const s = at(10, 5);
    const closed = computeVisibility(yard, s, s.player, RADIUS, lib);
    expect(has(closed, 11, 5)).toBe(true);
    expect(has(closed, 12, 5)).toBe(false);
    setObjectOpen(yard, s, 0, true);
    const open = computeVisibility(yard, s, s.player, RADIUS, lib);
    expect(has(open, 12, 5)).toBe(true);
    expect(has(open, 14, 5)).toBe(true);
  });

  it('reaches the vision radius (diagonals count 1 and 2 in turn) and stays inside the map', () => {
    const s = at(1, 6);
    const seen = computeVisibility(yard, s, s.player, RADIUS, lib);
    expect(has(seen, 9, 6)).toBe(true);
    expect(has(seen, 10, 6)).toBe(false);
    // 5 + 5 diagonal = 7, 6 + 6 diagonal = 9.
    expect(has(seen, 6, 1)).toBe(true);
    expect(has(seen, 7, 0)).toBe(false);
    expect(seen.every((c) => c.x >= 0 && c.y >= 0 && c.x < yard.width && c.y < yard.height)).toBe(true);
    const corner = at(0, 0);
    const fromCorner = computeVisibility(yard, corner, corner.player, RADIUS, lib);
    expect(has(fromCorner, 0, 0)).toBe(true);
    expect(fromCorner.every((c) => c.x >= 0 && c.y >= 0)).toBe(true);
  });

  it('opening a door shows the room at once (the answer of toggle carries the new sight)', () => {
    let run = exploringRun();
    placePlayer(run, 10, 5);
    run = exploreEngine.toggleObject(run, YARD.door).run;
    const view = explorationView(run, exploreContent);
    expect(has(decodeExplored(view.visible, yard.width, yard.height), 13, 5)).toBe(true);
    expect(has(decodeExplored(view.explored, yard.width, yard.height), 13, 5)).toBe(true);
    run = exploreEngine.toggleObject(run, YARD.door).run;
    const closed = explorationView(run, exploreContent);
    expect(has(decodeExplored(closed.visible, yard.width, yard.height), 13, 5)).toBe(false);
    expect(has(decodeExplored(closed.explored, yard.width, yard.height), 13, 5)).toBe(true);
  });

  it('entering a map explores what the hero sees from the entry', () => {
    const run = exploringRun();
    const explored = decodeExplored(run.mapStates['test-yard'].explored, yard.width, yard.height);
    expect(has(explored, 1, 6)).toBe(true);
    expect(has(explored, 9, 6)).toBe(true);
    expect(has(explored, 13, 5)).toBe(false);
  });
});

describe('walking', () => {
  it('costs a minute per cell, diagonals too, and the clock passes even while it is paused', () => {
    const run = exploringRun();
    run.paused = true;
    const before = run.elapsedMinutes;
    const r = exploreEngine.move(run, 5, 6);
    expect(r.move).toMatchObject({ from: { x: 1, y: 6 }, to: { x: 5, y: 6 }, minutes: 4, stop: 'arrived', spotted: false });
    expect(r.move.path).toHaveLength(4);
    expect(r.run.elapsedMinutes).toBe(before + 4);
    expect(r.run.mapStates['test-yard'].player).toEqual({ x: 5, y: 6 });
    const diagonal = exploreEngine.move(r.run, 8, 3);
    expect(diagonal.move).toMatchObject({ minutes: 3, stop: 'arrived' });
    expect(diagonal.move.path).toEqual([
      { x: 6, y: 5 },
      { x: 7, y: 4 },
      { x: 8, y: 3 },
    ]);
  });

  it('difficult ground (mud) costs twice as much, and the way avoids it when that is quicker', () => {
    let run = exploringRun();
    run = exploreEngine.move(run, 1, 10).run;
    // Along the mud: three cells of mud, 2 minutes each.
    const through = structuredClone(run);
    const spent: number[] = [];
    const r = walk(through, exploreContent, [{ x: 1, y: 10 }, { x: 2, y: 10 }, { x: 3, y: 10 }, { x: 4, y: 10 }], (m) => (spent.push(m), m));
    expect(r).toMatchObject({ minutes: 6, stop: 'arrived' });
    expect(spent).toEqual([2, 2, 2]);
    // The server's own way goes round it on the grass: 1 + 1 + 2 (only the last cell is mud).
    const quick = exploreEngine.move(run, 4, 10);
    expect(quick.move).toMatchObject({ minutes: 4, stop: 'arrived' });
    expect(quick.run.elapsedMinutes).toBe(run.elapsedMinutes + 4);
  });

  it('time and hunger go on as in the rest of the game', () => {
    let run = exploringRun();
    const acc = run.misc.hungerAcc;
    run = exploreEngine.move(run, 9, 6).run;
    expect(run.misc.hungerAcc).not.toBe(acc);
  });

  it('stops on a portal (the passage itself is a separate command)', () => {
    let run = exploringRun();
    placePlayer(run, 10, 5);
    run = exploreEngine.toggleObject(run, YARD.door).run;
    const r = exploreEngine.move(run, 12, 5);
    expect(r.move).toMatchObject({ stop: 'portal', to: { x: 12, y: 5 }, minutes: 2 });
    expect(r.run.exploration?.mapId).toBe('test-yard');
  });

  it('stops when a new enemy comes into sight, and a fight does not start', () => {
    const run = onFloor2();
    expect(explorationView(run, exploreContent).enemies).toEqual([]);
    const r = exploreEngine.move(run, 5, 1);
    expect(r.move).toMatchObject({ stop: 'enemy_spotted', spotted: true, to: { x: 2, y: 1 }, minutes: 1 });
    expect(r.run.mode).toBe('plan');
    expect(r.run.combat).toBeNull();
    const seen = explorationView(r.run, exploreContent).enemies;
    expect(seen.map((e) => [e.x, e.y, e.behavior])).toEqual([[8, 5, 'sleep']]);
    // Already in sight: walking on does not stop for it again.
    expect(exploreEngine.move(r.run, 4, 1).move.stop).toBe('arrived');
  });

  it('a way planned before a door closed on it stops with blocked', () => {
    let run = exploringRun();
    placePlayer(run, 10, 5);
    run = exploreEngine.toggleObject(run, YARD.door).run;
    run = exploreEngine.toggleObject(run, YARD.door).run;
    const path = [
      { x: 10, y: 5 },
      { x: 11, y: 5 },
      { x: 12, y: 5 },
    ];
    const r = walk(run, exploreContent, path, (m) => m);
    expect(r).toMatchObject({ stop: 'blocked', path: [], minutes: 0, to: { x: 10, y: 5 } });
  });

  it('a request never spends more than maxAdvanceMinutes; the next one goes on', () => {
    const tight: Content = { ...exploreContent, balance: { ...exploreContent.balance, time: { ...exploreContent.balance.time, maxAdvanceMinutes: 3 } } };
    const e = new GameEngine(tight);
    const run = exploringRun(42, e);
    const first = e.move(run, 8, 6);
    expect(first.move).toMatchObject({ stop: 'time_cap', minutes: 3, to: { x: 4, y: 6 } });
    const second = e.move(first.run, 8, 6);
    expect(second.move).toMatchObject({ stop: 'time_cap', minutes: 3, to: { x: 7, y: 6 } });
    expect(e.move(second.run, 8, 6).move).toMatchObject({ stop: 'arrived', minutes: 1 });
  });

  it('when the world stops the clock the hero stays where they were', () => {
    const run = exploringRun();
    const r = moveTo(run, exploreContent, { x: 5, y: 6 }, () => 0);
    expect(r).toMatchObject({ stop: 'interrupted', path: [], to: { x: 1, y: 6 } });
  });

  it('is deterministic', () => {
    const a = exploreEngine.move(exploringRun(7), 8, 3);
    const b = exploreEngine.move(exploringRun(7), 8, 3);
    expect(a.run).toEqual(b.run);
    expect(a.move).toEqual(b.move);
  });

  it('refuses unknown, solid and unreachable targets', () => {
    let run = exploringRun();
    expect(codeOf(() => exploreEngine.move(run, 13, 5))).toBe('target_unknown_or_blocked');
    expect(codeOf(() => exploreEngine.move(run, 40, 5))).toBe('target_unknown_or_blocked');
    expect(codeOf(() => exploreEngine.move(run, 8, 8))).toBe('target_unknown_or_blocked');
    placePlayer(run, 10, 5);
    run = exploreEngine.toggleObject(run, YARD.door).run;
    run = exploreEngine.toggleObject(run, YARD.door).run;
    // The hall behind the door was seen while it was open; now the door is closed (and doors do not open by walking).
    expect(codeOf(() => exploreEngine.move(run, 13, 5))).toBe('no_path');
    expect(exploreEngine.move(run, 10, 5).move).toMatchObject({ stop: 'arrived', minutes: 0, path: [] });
  });

  it('is refused outside an exploration', () => {
    const run = makeRun({ engine: exploreEngine });
    placeAt(run, 'tower');
    expect(codeOf(() => exploreEngine.move(run, 1, 1))).toBe('not_in_exploration');
  });
});

describe('enemies on the map', () => {
  it('are placed at the first visit from enemies.json, the same for the same seed', () => {
    const a = onFloor2(5).mapStates['test-hall-2'].enemies;
    const b = onFloor2(5).mapStates['test-hall-2'].enemies;
    expect(a).toEqual(b);
    expect(a['1']).toMatchObject({ group: 1, behavior: 'sleep', alertRadius: 3, alerted: false });
    expect(a['1'].enemies).toHaveLength(1);
    expect(a['1'].enemies[0]).toMatchObject({ x: 8, y: 5, alive: true });
    expect(exploreContent.enemies.some((e) => e.id === a['1'].enemies[0].type)).toBe(true);
    // A map without spawns has none; the placement does not touch the run's own random stream.
    const run = exploringRun();
    expect(run.mapStates['test-yard'].enemies).toEqual({});
    const counter = run.tickCounter;
    placeEnemies(run, exploreContent, location, hall2);
    expect(run.tickCounter).toBe(counter);
  });

  it('are not shown in the fog, nor on explored cells out of sight', () => {
    let run = onFloor2();
    const state = run.mapStates['test-hall-2'];
    expect(Object.keys(state.enemies)).toEqual(['1']);
    expect(explorationView(run, exploreContent).enemies).toEqual([]);
    run = exploreEngine.move(run, 2, 1).run;
    expect(explorationView(run, exploreContent).enemies).toHaveLength(1);
    run = exploreEngine.move(run, 1, 1).run;
    const view = explorationView(run, exploreContent);
    const explored = decodeExplored(view.explored, hall2.width, hall2.height);
    expect(has(explored, 8, 5)).toBe(true);
    expect(view.enemies).toEqual([]);
    expect('enemies' in view.state).toBe(false);
    expect(enemiesOn(run.mapStates['test-hall-2'], cellSet([{ x: 8, y: 5 }], hall2.width), hall2.width)).toHaveLength(1);
  });
});

describe('the explored cells and the place on every map', () => {
  it('survive passages between maps', () => {
    let run = exploringRun();
    run = exploreEngine.move(run, 9, 6).run;
    const yardExplored = run.mapStates['test-yard'].explored;
    run = exploreEngine.move(run, 10, 5).run;
    run = exploreEngine.toggleObject(run, YARD.door).run;
    run = exploreEngine.move(run, 12, 5).run;
    run = exploreEngine.usePortal(run, 'to-hall').run;
    run = exploreEngine.move(run, 5, 4).run;
    run = exploreEngine.move(run, 1, 4).run;
    run = exploreEngine.usePortal(run, 'to-yard').run;
    const yardState = run.mapStates['test-yard'];
    expect(decodeExplored(yardState.explored, yard.width, yard.height).length).toBeGreaterThan(decodeExplored(yardExplored, yard.width, yard.height).length);
    expect(yardState.player).toEqual({ x: 12, y: 6 });
    expect(has(decodeExplored(run.mapStates['test-hall-1'].explored, hall1.width, hall1.height), 5, 4)).toBe(true);
    expect(run.mapStates['test-hall-1'].player).toEqual({ x: 1, y: 4 });
  });
});

describe('plan locations stay as they were', () => {
  it('closing the plan of a plan location works as before; of a map location it is exit_via_portal', () => {
    const plain = makeRun({ empty: true });
    placeAt(plain, 'tower');
    const withMaps = structuredClone(plain);
    expect(exploreEngine.leavePlan(withMaps).run).toEqual(planEngine.leavePlan(plain).run);
    expect(codeOf(() => exploreEngine.leavePlan(exploringRun()))).toBe('exit_via_portal');
  });
});
