/**
 * The depot: the first real location of the `map` mode (step 7 of the sublocations). Its three maps, their graph,
 * what lies on them and the way in and out between the yard and the hall.
 */
import { describe, expect, it } from 'vitest';
import { containerIndex, deriveGrid, objectCells, reachableCells, ZONE_EXIT, type BattleMap, type Point } from '../src/battlemap/core';
import { checkLocationGraph } from '../src/battlemap/graph';
import { BATTLEMAPS_DIR, BattleMapStore } from '../src/battlemap/store';
import { validateBattleMap } from '../src/battlemap/validate';
import { explorationView } from '../src/engine/explore/explore';
import { buildRunView } from '../src/engine/view';
import { DEPOT, DEPOT_MAPS, depotContent, depotEngine, inDepot } from './depot-fixture';

const library = depotContent.exploration!;
const store = new BattleMapStore(BATTLEMAPS_DIR);
const mapOf = (id: string): BattleMap => library.maps.get(id)!;

describe('the depot location', () => {
  it('is the one map location; its three maps load with the server and form a graph without unreachable maps', async () => {
    const location = depotContent.locations.get(DEPOT)!;
    expect(location).toMatchObject({ mode: 'map', maps: [...DEPOT_MAPS], startMap: 'depot-yard', startEntry: 'entry-zone' });
    expect(depotContent.locationList.filter((l) => l.mode === 'map').map((l) => l.id)).toEqual([DEPOT]);
    expect([...library.maps.keys()].sort()).toEqual([...DEPOT_MAPS].sort());
    const graph = checkLocationGraph({ id: DEPOT, maps: [...DEPOT_MAPS], startMap: 'depot-yard', startEntry: 'entry-zone' }, await store.graphMaps([...DEPOT_MAPS]));
    expect(graph).toEqual({ locationId: DEPOT, ok: true, missingMaps: [], startEntryMissing: false, unreachableMaps: [], missingTargets: [] });
    // yard <-> hall <-> office, and out to the Zone from the yard.
    const edges = DEPOT_MAPS.flatMap((id) => (mapOf(id).portals ?? []).map((p) => `${id} -> ${p.to.map}`));
    expect(edges.sort()).toEqual(['depot-hall -> depot-office', 'depot-hall -> depot-yard', 'depot-office -> depot-hall', `depot-yard -> ${ZONE_EXIT}`, 'depot-yard -> depot-hall'].sort());
  });

  it('every map passes the validator without errors or warnings', async () => {
    const targets = new Map(DEPOT_MAPS.map((id) => [id, (mapOf(id).entries ?? []).map((e) => e.id)]));
    for (const id of DEPOT_MAPS) {
      const result = validateBattleMap(await store.read(id), library.catalog, { containers: library.containers, targets });
      expect(result.issues, id).toEqual([]);
      expect(result.warnings, id).toEqual([]);
    }
  });

  it('every container is reachable from the map’s entries (doors open on the way), so from the way in to the depot', () => {
    const types = containerIndex(library.containers);
    for (const id of DEPOT_MAPS) {
      const map = mapOf(id);
      const reach = reachableCells(deriveGrid(map, library.catalog, library.containers), map.entries ?? []);
      const reached = (c: Point) => !!reach[c.y]?.[c.x];
      for (const box of map.containers ?? []) {
        const near = objectCells(box, types.get(box.type)!).flatMap((c) => [c, { x: c.x + 1, y: c.y }, { x: c.x - 1, y: c.y }, { x: c.x, y: c.y + 1 }, { x: c.x, y: c.y - 1 }]);
        expect(near.some(reached), `${id}/${box.id}`).toBe(true);
      }
      // Every entry of the map is reachable from every other one (one walkable area per map).
      for (const e of map.entries ?? []) expect(reached(e), `${id}/${e.id}`).toBe(true);
    }
  });

  it('6-12 containers a map, 2-3 of them locked with their type’s lock; two groups of enemies or more, sleeping and patrolling', () => {
    const types = containerIndex(library.containers);
    const groups: { behavior?: string; alertRadius?: number }[] = [];
    for (const id of DEPOT_MAPS) {
      const boxes = mapOf(id).containers ?? [];
      expect(boxes.length, id).toBeGreaterThanOrEqual(6);
      expect(boxes.length, id).toBeLessThanOrEqual(12);
      const locked = boxes.filter((b) => b.lock);
      expect(locked.length, id).toBeGreaterThanOrEqual(2);
      expect(locked.length, id).toBeLessThanOrEqual(3);
      // The dc of a container's lock is its type's (lockDefault, by the type's rarity).
      for (const b of locked) expect(b.lock, `${id}/${b.id}`).toEqual(types.get(b.type)?.lockDefault);
      const spawns = mapOf(id).zones.enemySpawn;
      for (const g of new Set(spawns.map((s) => s.group))) groups.push(spawns.find((s) => s.group === g)!);
    }
    expect(groups.length).toBeGreaterThanOrEqual(2);
    expect(groups.map((g) => g.behavior)).toEqual(expect.arrayContaining(['sleep', 'patrol']));
    for (const g of groups) expect(g.alertRadius).toBeGreaterThan(0);
  });

  it('a key: a door of the hall opens with it, and it lies in a container of the yard (on the dead worker)', () => {
    const keyed = DEPOT_MAPS.flatMap((id) => mapOf(id).objects.filter((o) => o.lock?.methods.includes('key')).map((o) => ({ map: id, uid: o.uid, keyId: o.lock!.keyId })));
    expect(keyed).toEqual([{ map: 'depot-hall', uid: 'door-oak-v-2', keyId: 'key_tag' }]);
    const placed = DEPOT_MAPS.flatMap((id) => (mapOf(id).containers ?? []).flatMap((b) => (b.items ?? []).map((i) => ({ map: id, container: b.id, ...i }))));
    expect(placed).toEqual([{ map: 'depot-yard', container: 'yard-worker', itemId: 'key_tag', qty: 1 }]);
    // Every placed item is an item of the game.
    for (const p of placed) expect(depotContent.items.has(p.itemId), p.itemId).toBe(true);
  });

  it('entering the depot puts the hero on the yard at the way in from the Zone; the exploration view is the yard', () => {
    const run = inDepot();
    expect(run.mode).toBe('plan');
    expect(run.exploration?.mapId).toBe('depot-yard');
    expect(run.mapStates['depot-yard'].player).toEqual({ x: 1, y: 6 });
    expect(buildRunView(run, depotContent).exploration).toEqual({ mapId: 'depot-yard' });
    const view = explorationView(run, depotContent);
    expect(view.breadcrumbs).toEqual([
      { kind: 'location', id: DEPOT },
      { kind: 'map', id: 'depot-yard', name: mapOf('depot-yard').name },
    ]);
    // Next to the way out (the gate is open) and the dead worker far off in the fog.
    expect(view.portals.map((p) => p.id)).toContain('exit');
  });

  it('yard -> hall -> yard keeps the doors as the hero left them', () => {
    let run = inDepot();
    // No fights here: the patrol of the yard is elsewhere (the depot-run test meets the enemies).
    for (const g of Object.values(run.mapStates['depot-yard'].enemies)) for (const e of g.enemies) e.alive = false;
    run.mapStates['depot-yard'].player = { x: 11, y: 4 };
    run = depotEngine.toggleObject(run, 'door-steel-h-1').run;
    run = depotEngine.move(run, 11, 3).run;
    run = depotEngine.usePortal(run, 'to-hall').run;
    expect(run.exploration?.mapId).toBe('depot-hall');
    expect(run.mapStates['depot-hall'].player).toEqual({ x: 9, y: 11 });
    for (const g of Object.values(run.mapStates['depot-hall'].enemies)) for (const e of g.enemies) e.alive = false;
    run = depotEngine.toggleObject(run, 'door-steel-h-1').run;
    run = depotEngine.move(run, 9, 12).run;
    run = depotEngine.usePortal(run, 'to-yard').run;
    expect(run.exploration?.mapId).toBe('depot-yard');
    expect(run.mapStates['depot-yard'].player).toEqual({ x: 11, y: 4 });
    expect(run.mapStates['depot-yard'].objects['door-steel-h-1']).toMatchObject({ open: true });
    expect(run.mapStates['depot-hall'].objects['door-steel-h-1']).toMatchObject({ open: true });
    // Back into the hall: its door is still open, the hero comes in where they came in before.
    run = depotEngine.move(run, 11, 3).run;
    run = depotEngine.usePortal(run, 'to-hall').run;
    expect(run.mapStates['depot-hall'].objects['door-steel-h-1']).toMatchObject({ open: true });
  });
});
