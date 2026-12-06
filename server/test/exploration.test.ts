import { describe, expect, it } from 'vitest';
import { ZONE_EXIT, type BattleMap } from '../src/battlemap/core';
import { checkLocationGraph } from '../src/battlemap/graph';
import { validateBattleMap } from '../src/battlemap/validate';
import {
  activeExploration,
  distanceToRect,
  enterLocation,
  explorationView,
  toggleObject,
  usePortal,
  type ExplorationLibrary,
} from '../src/engine/explore/explore';
import {
  createMapRunState,
  decodeExplored,
  encodeExplored,
  isObjectOpen,
  markExplored,
  parseExplorationPos,
  parseMapRunState,
  setObjectOpen,
} from '../src/engine/explore/state';
import type { GameEngine } from '../src/engine/game';
import type { Content, RunState } from '../src/engine/types';
import { exploreContent, exploreEngine, HALL1, HALL1_INDEX, placePlayer, TEST_LOCATION, YARD } from './explore-fixture';
import { codeOf, content as planContent, engine as planEngine, makeRun, placeAt } from './helpers';

const maps = exploreContent.exploration!.maps;
const yard = maps.get('test-yard')!;
const hall1 = maps.get('test-hall-1')!;
const location = exploreContent.locations.get(TEST_LOCATION)!;

/** A run that has just opened the test location from the Zone map (through the engine, as the API does). */
function exploringRun(): RunState {
  const run = makeRun({ engine: exploreEngine, empty: true });
  placeAt(run, TEST_LOCATION);
  run.mode = 'map';
  return exploreEngine.enterPlan(run).run;
}

/** Arrives at `to` from the start hub by road; stops on arrival. */
function travelTo(engine: GameEngine, to: string): { run: RunState; events: string[] } {
  let run = engine.travel(engine.leavePlan(makeRun({ engine, empty: true })).run, to).run;
  const events: string[] = [];
  for (let i = 0; i < 200 && run.edge; i++) {
    run.paused = false;
    run.autoPause = null;
    const r = engine.advance(run, 30);
    run = r.run;
    events.push(...r.events.map((e) => e.type));
  }
  expect(run.edge).toBeNull();
  expect(run.locationId).toBe(to);
  return { run, events };
}

describe('map run state', () => {
  it('starts from the map: the hero on the entry, nothing changed yet, the map visited', () => {
    const s = createMapRunState(yard, { x: 1, y: 6 });
    expect(s).toEqual({
      mapId: 'test-yard',
      objects: {},
      portals: {},
      containers: {},
      enemies: {},
      explored: '',
      player: { x: 1, y: 6 },
      cleared: false,
      visited: true,
    });
  });

  it('stores only what differs from the map', () => {
    const s = createMapRunState(hall1, { x: 1, y: 4 });
    expect(isObjectOpen(hall1, s, HALL1_INDEX.doorA)).toBe(false);
    setObjectOpen(hall1, s, HALL1_INDEX.doorA, true);
    expect(s.objects).toEqual({ [HALL1.doorA]: { open: true } });
    expect(isObjectOpen(hall1, s, HALL1_INDEX.doorA)).toBe(true);
    // Back as drawn: nothing is stored any more.
    setObjectOpen(hall1, s, HALL1_INDEX.doorA, false);
    expect(s.objects).toEqual({});
    // A door drawn open and closed in the run is a deviation too; an unlocked lock is kept even as drawn.
    const drawnOpen: BattleMap = { ...hall1, objects: hall1.objects.map((o, i) => (i === HALL1_INDEX.doorA ? { ...o, open: true } : o)) };
    setObjectOpen(drawnOpen, s, HALL1_INDEX.doorA, false);
    expect(s.objects).toEqual({ [HALL1.doorA]: { open: false } });
    s.objects[HALL1.lockedDoor] = { open: true, unlocked: true };
    setObjectOpen(hall1, s, HALL1_INDEX.lockedDoor, false);
    expect(s.objects[HALL1.lockedDoor]).toEqual({ open: false, unlocked: true });
  });

  it('keeps the explored cells as a compact bit set', () => {
    expect(encodeExplored([], 48, 48)).toBe('');
    const all = Array.from({ length: 48 * 48 }, (_, i) => ({ x: i % 48, y: Math.floor(i / 48) }));
    expect(encodeExplored(all, 48, 48).length).toBe(384);
    const cells = [
      { x: 0, y: 0 },
      { x: 15, y: 11 },
      { x: 3, y: 6 },
    ];
    const encoded = encodeExplored(cells, 16, 12);
    expect(decodeExplored(encoded, 16, 12)).toEqual([cells[0], cells[2], cells[1]]);
    // Cells outside the map are ignored.
    expect(encodeExplored([{ x: 16, y: 0 }, { x: -1, y: 2 }], 16, 12)).toBe('');
    const s = createMapRunState(yard, { x: 1, y: 6 });
    markExplored(s, yard, [{ x: 1, y: 6 }]);
    markExplored(s, yard, [{ x: 2, y: 6 }, { x: 1, y: 6 }]);
    expect(decodeExplored(s.explored, yard.width, yard.height)).toEqual([{ x: 1, y: 6 }, { x: 2, y: 6 }]);
  });

  it('reads a stored state leniently: broken entries and unknown fields are dropped, a state without a position is dropped whole', () => {
    const good = { ...createMapRunState(hall1, { x: 1, y: 4 }), objects: { '0': { open: true } } };
    expect(parseMapRunState(JSON.parse(JSON.stringify(good)))).toEqual(good);
    const messy = {
      ...good,
      extra: 1,
      objects: { '0': { open: true }, 'Door!': { open: true }, '1': { open: 'yes' } },
      containers: {
        'yard-box': { searched: 'quick', taken: ['food-can'], items: [{ itemId: 'scrap', qty: 2, rarity: 'common', found: true }], closed: ['knife'] },
        bad: { searched: 'deep' },
        worse: { items: [{ itemId: 'scrap', qty: 0, rarity: 'common', found: true }] },
      },
      enemies: {
        '1': { group: 1, enemies: [{ type: 'rat', x: 3, y: 2, alive: false }], behavior: 'sleep', alertRadius: 3, alerted: false },
        '2': { alive: false, position: { x: 3, y: 2 } },
      },
      explored: '***',
      cleared: 'no',
    };
    expect(parseMapRunState(messy)).toEqual({
      ...good,
      containers: { 'yard-box': { searched: 'quick', items: [{ itemId: 'scrap', qty: 2, rarity: 'common', found: true }], closed: ['knife'] } },
      enemies: { '1': { group: 1, enemies: [{ type: 'rat', x: 3, y: 2, alive: false }], behavior: 'sleep', alertRadius: 3, alerted: false } },
      explored: '',
      cleared: false,
    });
    expect(parseMapRunState({ ...good, player: null })).toBeNull();
    expect(parseMapRunState({ ...good, mapId: '../x' })).toBeNull();
    expect(parseMapRunState('garbage')).toBeNull();
    expect(parseExplorationPos({ locationId: TEST_LOCATION, mapId: 'test-yard' })).toEqual({ locationId: TEST_LOCATION, mapId: 'test-yard' });
    expect(parseExplorationPos(undefined)).toBeNull();
    expect(parseExplorationPos({ locationId: TEST_LOCATION })).toBeNull();
  });

  it('distance to a rectangle is the larger of the two axis gaps (diagonal neighbours are next to it)', () => {
    const r = { x: 11, y: 4, w: 2, h: 1 };
    expect(distanceToRect({ x: 12, y: 4 }, r)).toBe(0);
    expect(distanceToRect({ x: 10, y: 5 }, r)).toBe(1);
    expect(distanceToRect({ x: 13, y: 3 }, r)).toBe(1);
    expect(distanceToRect({ x: 9, y: 4 }, r)).toBe(2);
  });
});

describe('entering a location', () => {
  it('a map location puts the hero on the start entry of the start map', () => {
    const run = exploringRun();
    expect(run.exploration).toEqual({ locationId: TEST_LOCATION, mapId: 'test-yard' });
    expect(run.mode).toBe('plan');
    expect(Object.keys(run.mapStates)).toEqual(['test-yard']);
    expect(run.mapStates['test-yard'].player).toEqual({ x: 1, y: 6 });
    expect(activeExploration(run)).toEqual(run.exploration);
  });

  it('arriving by road enters the exploration too (the MapEntered event)', () => {
    const { run, events } = travelTo(exploreEngine, TEST_LOCATION);
    expect(run.exploration).toEqual({ locationId: TEST_LOCATION, mapId: 'test-yard' });
    expect(events).toContain('MapEntered');
    // The event is not written to the journal.
    expect(run.journal.some((e) => e.type === 'MapEntered')).toBe(false);
  });

  it('a plan location changes nothing: the same journey gives the same run with or without map locations', () => {
    const withMaps = travelTo(exploreEngine, 'tower');
    const plain = travelTo(planEngine, 'tower');
    expect(withMaps.run).toEqual(plain.run);
    expect(withMaps.run.exploration).toBeNull();
    expect(withMaps.run.mapStates).toEqual({});
    const run = makeRun();
    expect(enterLocation(run, planContent.locations.get('tower')!, exploreContent)).toBe(false);
    expect(run.exploration).toBeNull();
  });

  it('inside the same location the hero stays where they were; a location with missing maps is entered as a plan', () => {
    const run = exploringRun();
    placePlayer(run, 12, 6);
    usePortal(run, exploreContent, 'to-hall');
    expect(enterLocation(run, location, exploreContent)).toBe(true);
    expect(run.exploration?.mapId).toBe('test-hall-1');
    const fresh = makeRun();
    placeAt(fresh, TEST_LOCATION);
    const empty: ExplorationLibrary = { ...exploreContent.exploration!, maps: new Map() };
    expect(enterLocation(fresh, location, { ...exploreContent, exploration: empty })).toBe(false);
    expect(enterLocation(fresh, location, { ...exploreContent, exploration: undefined })).toBe(false);
    expect(fresh.exploration).toBeNull();
  });

  it('closing the plan is refused (exit_via_portal); the way out ends the visit; the next visit starts at the start entry, the maps keep their state', () => {
    let run = exploringRun();
    placePlayer(run, 12, 6);
    run = exploreEngine.usePortal(run, 'to-hall').run;
    run = exploreEngine.toggleObject(run, HALL1.doorA).run;
    expect(codeOf(() => exploreEngine.leavePlan(run))).toBe('exit_via_portal');
    run = exploreEngine.usePortal(run, 'to-yard').run;
    placePlayer(run, 1, 6);
    run = exploreEngine.usePortal(run, 'exit').run;
    expect(run.mode).toBe('map');
    expect(run.exploration).toBeNull();
    expect(codeOf(() => exploreEngine.usePortal(run, 'to-yard'))).toBe('not_in_exploration');
    run = exploreEngine.enterPlan(run).run;
    expect(run.exploration).toEqual({ locationId: TEST_LOCATION, mapId: 'test-yard' });
    expect(run.mapStates['test-yard'].player).toEqual({ x: 1, y: 6 });
    expect(run.mapStates['test-hall-1'].objects).toEqual({ [HALL1.doorA]: { open: true } });
  });

  it('setting out on a road ends the visit (only after the way out: the plan of a map location cannot be closed)', () => {
    let run = exploringRun();
    expect(codeOf(() => exploreEngine.travel(run, 'north'))).toBe('action_not_allowed');
    run = exploreEngine.usePortal(run, 'exit').run;
    run = exploreEngine.enterPlan(run).run;
    run.mode = 'map';
    run = exploreEngine.travel(run, 'north').run;
    expect(run.exploration).toBeNull();
    expect(Object.keys(run.mapStates)).toEqual(['test-yard']);
  });
});

describe('portals', () => {
  it('lead to the entry of another map of the location', () => {
    let run = exploringRun();
    placePlayer(run, 12, 6);
    const r = exploreEngine.usePortal(run, 'to-hall');
    run = r.run;
    expect(r.events.map((e) => e.type)).toContain('MapEntered');
    expect(run.exploration).toEqual({ locationId: TEST_LOCATION, mapId: 'test-hall-1' });
    expect(run.mapStates['test-hall-1'].player).toEqual({ x: 1, y: 4 });
    // The yard keeps the place the hero left it from.
    expect(run.mapStates['test-yard'].player).toEqual({ x: 12, y: 6 });
    // Up the stairs and back.
    placePlayer(run, 10, 5);
    run = exploreEngine.usePortal(run, 'stairs-up').run;
    expect(run.exploration?.mapId).toBe('test-hall-2');
    run = exploreEngine.usePortal(run, 'stairs-down').run;
    expect(run.exploration?.mapId).toBe('test-hall-1');
    expect(run.mapStates['test-hall-1'].player).toEqual({ x: 10, y: 5 });
  });

  it('work from the portal itself and from a neighbouring cell, not from further away', () => {
    const run = exploringRun();
    expect(codeOf(() => exploreEngine.usePortal(run, 'to-hall'))).toBe('too_far');
    placePlayer(run, 12, 5);
    expect(codeOf(() => exploreEngine.usePortal(run, 'to-hall'))).toBe('none');
    placePlayer(run, 13, 7);
    expect(codeOf(() => exploreEngine.usePortal(run, 'to-hall'))).toBe('too_far');
  });

  it('a locked portal refuses until it is unlocked', () => {
    let run = exploringRun();
    placePlayer(run, 12, 6);
    run = exploreEngine.usePortal(run, 'to-hall').run;
    placePlayer(run, 10, 5);
    run = exploreEngine.usePortal(run, 'stairs-up').run;
    expect(run.mapStates['test-hall-2'].player).toEqual({ x: 1, y: 1 });
    expect(codeOf(() => exploreEngine.usePortal(run, 'roof-hatch'))).toBe('locked');
    // Unlocking is the next step; an unlocked portal works (this one leads out to the Zone map).
    run.mapStates['test-hall-2'].portals['roof-hatch'] = { unlocked: true };
    run = exploreEngine.usePortal(run, 'roof-hatch').run;
    expect(run.exploration).toBeNull();
  });

  it('a portal whose target is missing refuses and changes nothing', () => {
    const broken = (to: { map: string; entry: string }): Content => {
      const lib = exploreContent.exploration!;
      const changed = new Map(lib.maps);
      changed.set('test-yard', { ...yard, portals: yard.portals!.map((p) => (p.id === 'to-hall' ? { ...p, to } : p)) });
      return { ...exploreContent, exploration: { ...lib, maps: changed } };
    };
    const run = exploringRun();
    placePlayer(run, 12, 6);
    const before = structuredClone(run);
    for (const to of [
      { map: 'test-hall-1', entry: 'nowhere' },
      { map: 'depot-1', entry: 'gate' },
      { map: 'test-cellar', entry: 'door' },
    ]) {
      expect(codeOf(() => usePortal(run, broken(to), 'to-hall')), to.map).toBe('target_missing');
      expect(run).toEqual(before);
    }
  });

  it('an unknown portal is portal_not_found', () => {
    expect(codeOf(() => exploreEngine.usePortal(exploringRun(), 'chimney'))).toBe('portal_not_found');
  });

  it('the way out to the Zone ends the visit: the hero is on the Zone map at this location', () => {
    const r = exploreEngine.usePortal(exploringRun(), 'exit');
    expect(yard.portals!.find((p) => p.id === 'exit')?.to.map).toBe(ZONE_EXIT);
    expect(r.run.exploration).toBeNull();
    expect(r.run.mode).toBe('map');
    expect(r.run.locationId).toBe(TEST_LOCATION);
    expect(r.events.map((e) => e.type)).toContain('ExplorationLeft');
    expect(r.run.mapStates['test-yard'].visited).toBe(true);
    expect(codeOf(() => explorationView(r.run, exploreContent))).toBe('not_in_exploration');
  });

  it('not in an exploration (a plan location, the Zone map, a road): not_in_exploration', () => {
    const run = makeRun({ engine: exploreEngine });
    placeAt(run, 'tower');
    expect(codeOf(() => exploreEngine.usePortal(run, 'exit'))).toBe('not_in_exploration');
    expect(codeOf(() => exploreEngine.toggleObject(run, 0))).toBe('not_in_exploration');
    expect(codeOf(() => explorationView(run, exploreContent))).toBe('not_in_exploration');
    // A stale position of another location counts as no exploration.
    const stale = exploringRun();
    stale.locationId = 'tower';
    expect(activeExploration(stale)).toBeNull();
    expect(codeOf(() => exploreEngine.usePortal(stale, 'exit'))).toBe('not_in_exploration');
  });

  it('wait while something else is going on (a scene, an action)', () => {
    const run = exploringRun();
    run.mode = 'scene';
    expect(codeOf(() => exploreEngine.usePortal(run, 'exit'))).toBe('action_not_allowed');
  });
});

describe('doors and windows', () => {
  function inHall(): RunState {
    const run = exploringRun();
    placePlayer(run, 12, 6);
    return exploreEngine.usePortal(run, 'to-hall').run;
  }

  it('open and close from a neighbouring cell, at no time cost', () => {
    let run = inHall();
    const minute = run.elapsedMinutes;
    const r = exploreEngine.toggleObject(run, HALL1.doorA);
    run = r.run;
    expect(r.events.map((e) => e.type)).toContain('ObjectToggled');
    expect(run.mapStates['test-hall-1'].objects).toEqual({ [HALL1.doorA]: { open: true } });
    run = exploreEngine.toggleObject(run, HALL1.doorA).run;
    expect(run.mapStates['test-hall-1'].objects).toEqual({});
    expect(run.elapsedMinutes).toBe(minute);
  });

  it('refuse from further away, while standing in the doorway, when locked, and for things that do not open', () => {
    const run = inHall();
    placePlayer(run, 10, 5);
    expect(codeOf(() => exploreEngine.toggleObject(run, HALL1.doorA))).toBe('too_far');
    expect(codeOf(() => exploreEngine.toggleObject(run, HALL1.lockedDoor))).toBe('locked');
    expect(codeOf(() => exploreEngine.toggleObject(run, HALL1.crate))).toBe('not_openable');
    expect(codeOf(() => exploreEngine.toggleObject(run, 99))).toBe('object_not_found');
    run.mapStates['test-hall-1'].objects[HALL1.lockedDoor] = { open: false, unlocked: true };
    expect(exploreEngine.toggleObject(run, HALL1.lockedDoor).run.mapStates['test-hall-1'].objects[HALL1.lockedDoor]).toEqual({
      open: true,
      unlocked: true,
    });
    placePlayer(run, 2, 3);
    expect(codeOf(() => exploreEngine.toggleObject(run, HALL1.doorA))).toBe('occupied');
  });

  it('the pure function only works on the current map', () => {
    const run = inHall();
    expect(codeOf(() => toggleObject(run, exploreContent, 'test-yard', YARD.door))).toBe('not_in_exploration');
  });
});

describe('the state of every map lives through the visit', () => {
  it('into the hall, open a door, back to the yard: both maps keep their state', () => {
    let run = exploringRun();
    placePlayer(run, 12, 6);
    run = exploreEngine.toggleObject(run, YARD.door).run;
    run = exploreEngine.usePortal(run, 'to-hall').run;
    run = exploreEngine.toggleObject(run, HALL1.doorA).run;
    run = exploreEngine.usePortal(run, 'to-yard').run;
    expect(run.exploration).toEqual({ locationId: TEST_LOCATION, mapId: 'test-yard' });
    expect(run.mapStates['test-yard']).toMatchObject({ player: { x: 12, y: 6 }, objects: { [YARD.door]: { open: true } }, visited: true });
    expect(run.mapStates['test-hall-1']).toMatchObject({ player: { x: 1, y: 4 }, objects: { [HALL1.doorA]: { open: true } }, visited: true });
    expect(run.mapStates['test-hall-2']).toBeUndefined();

    const view = explorationView(run, exploreContent);
    expect(view.mapId).toBe('test-yard');
    expect(view.breadcrumbs).toEqual([
      { kind: 'location', id: TEST_LOCATION },
      { kind: 'map', id: 'test-yard', name: yard.name },
    ]);
    expect(view.entries.map((e) => e.id)).toEqual(['gate', 'from-hall']);
    expect(view.portals.map((p) => [p.id, p.locked])).toEqual([
      ['exit', false],
      ['to-hall', false],
    ]);
  });
});

describe('the way out to the Zone in the map format', () => {
  const catalog = exploreContent.exploration!.catalog;
  const withExit = (map: string) => ({ ...yard, containers: [], portals: [{ id: 'out', x: 0, y: 5, w: 1, h: 1, to: { map, entry: 'zone' } }] });

  it('is a valid portal target that needs no map on disk; other `$` names are not', () => {
    const ok = validateBattleMap(withExit(ZONE_EXIT), catalog, { targets: new Map() });
    expect(ok.ok).toBe(true);
    expect(ok.warnings.filter((w) => w.code === 'portal_target_missing')).toEqual([]);
    expect(validateBattleMap(withExit('$town'), catalog).issues.map((i) => i.code)).toContain('schema');
  });

  it('is no edge of the location graph and no missing target', () => {
    const graph = checkLocationGraph(
      { id: 'site', maps: ['test-yard'], startMap: 'test-yard', startEntry: 'gate' },
      new Map([['test-yard', { id: 'test-yard', entries: ['gate'], portals: [{ id: 'out', to: { map: ZONE_EXIT, entry: 'zone' } }] }]]),
    );
    expect(graph.ok).toBe(true);
    expect(graph.missingTargets).toEqual([]);
  });
});
