import fs from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { collectSprites, deriveGrid, footprint, objectAt, objectCells, reachableCells, type BattleCatalog, type BattleMap } from '../src/battlemap/core';
import { createMap, eraseCell, floodFill, moveObject, paintCell, placeObject, removeObject, rotateObject, toggleOpen, toggleZone } from '../src/battlemap/edit';
import { record, redo, startHistory, undo } from '../src/battlemap/history';
import { assignObjectUids, normalizeBattleMap, serializeBattleMap } from '../src/battlemap/serialize';
import { BATTLEMAPS_DIR, BattleMapStore, CATALOG_FILE, CONTAINERS_FILE } from '../src/battlemap/store';
import { validateBattleMap, validateCatalog, type MapIssue } from '../src/battlemap/validate';
import { battleMapEditorEnabled } from '../src/config';
import { createMemoryRepositories } from '../src/repo/memory';
import { createServer } from '../src/server';
import { FIXTURE_MAPS_DIR } from './fixtures';

const catalogResult = validateCatalog(JSON.parse(fs.readFileSync(path.join(BATTLEMAPS_DIR, CATALOG_FILE), 'utf8')));
if (!catalogResult.ok) throw new Error(`objects.json: ${JSON.stringify(catalogResult.issues)}`);
const catalog: BattleCatalog = catalogResult.catalog;

/** A valid 8x6 asphalt map: start on the left, exit on the right edge. */
function baseMap(patch: Partial<BattleMap> = {}): BattleMap {
  let map = createMap({ id: 'test-map', name: 'Test', width: 8, height: 6, texture: 'asphalt', tags: ['test'] });
  map = toggleZone(map, 'playerStart', 1, 2);
  map = toggleZone(map, 'exit', 7, 2);
  return { ...map, ...patch };
}

/** A vertical wall of crates in column `x` (rows 0..5), optionally leaving one row for `gapObject`. */
function walled(map: BattleMap, x: number, gap?: { y: number; id: string; open?: boolean }): BattleMap {
  for (let y = 0; y < map.height; y++) {
    if (gap && y === gap.y) {
      map = placeObject(map, catalog, gap.id, x, y);
      if (gap.open) map = toggleOpen(map, catalog, map.objects.length - 1);
    } else map = placeObject(map, catalog, 'crate-wood', x, y);
  }
  return map;
}

/** Codes of the errors (they block saving). */
const codes = (input: unknown, cat: BattleCatalog = catalog): string[] => {
  const r = validateBattleMap(input, cat);
  return r.issues.map((i: MapIssue) => i.code);
};
/** Codes of the warnings (they never block saving). */
const warns = (input: unknown, cat: BattleCatalog = catalog): string[] => validateBattleMap(input, cat).warnings.map((i: MapIssue) => i.code);

describe('battle map: footprints and the derived grid', () => {
  it('rotation by 90 or 270 swaps the footprint, 0 and 180 keep it', () => {
    const car = { footprint: { w: 3, h: 2 } };
    expect(footprint(car, 0)).toEqual({ w: 3, h: 2 });
    expect(footprint(car, 90)).toEqual({ w: 2, h: 3 });
    expect(footprint(car, 180)).toEqual({ w: 3, h: 2 });
    expect(footprint(car, 270)).toEqual({ w: 2, h: 3 });
    expect(objectCells({ id: 'car-wreck', x: 4, y: 1, rot: 90 }, car)).toEqual([
      { x: 4, y: 1 },
      { x: 5, y: 1 },
      { x: 4, y: 2 },
      { x: 5, y: 2 },
      { x: 4, y: 3 },
      { x: 5, y: 3 },
    ]);
  });

  it('the whole footprint blocks; mud is difficult; doors and windows follow their state; overrides win', () => {
    let map = baseMap();
    map = paintCell(map, 0, 0, 'mud');
    map = placeObject(map, catalog, 'rock-large-1', 3, 1);
    map = placeObject(map, catalog, 'door-wood', 6, 0);
    map = placeObject(map, catalog, 'window-frame', 6, 5);
    map = toggleOpen(map, catalog, 2);
    map = { ...map, cells: [{ x: 0, y: 5, passable: false, cover: 'half', hazard: 'anomaly' }] };
    const grid = deriveGrid(map, catalog);
    expect(grid[0][0].difficult).toBe(true);
    expect(grid[0][1].difficult).toBe(false);
    for (const [x, y] of [
      [3, 1],
      [4, 1],
      [3, 2],
      [4, 2],
    ]) {
      expect(grid[y][x]).toMatchObject({ passable: false, traversable: false, blocksLos: true, cover: 'full' });
    }
    // A closed door: impassable now, but it can be opened (reachability goes through it).
    expect(grid[0][6]).toMatchObject({ passable: false, traversable: true, blocksLos: true });
    // An open window: one sees and shoots through it, but never walks.
    expect(grid[5][6]).toMatchObject({ passable: false, traversable: false, blocksLos: false, cover: 'half' });
    expect(grid[5][0]).toMatchObject({ passable: false, traversable: false, cover: 'half', hazard: 'anomaly' });
    expect(objectAt(map, catalog, 4, 2)).toBe(0);
    expect(objectAt(map, catalog, 5, 2)).toBe(-1);
  });

  it('reachability moves only between side neighbours', () => {
    let map = baseMap();
    // Two crates touching only at a corner: the diagonal squeeze does not count as a way.
    map = placeObject(map, catalog, 'crate-wood', 1, 0);
    map = placeObject(map, catalog, 'crate-wood', 0, 1);
    const reach = reachableCells(deriveGrid(map, catalog), [{ x: 0, y: 0 }]);
    expect(reach[0][0]).toBe(true);
    expect(reach[1][1]).toBe(false);
  });
});

describe('battle map: editing functions (no UI)', () => {
  it('the brush paints one cell and never changes its input', () => {
    const map = baseMap();
    const painted = paintCell(map, 2, 3, 'grass');
    expect(painted.ground[3][2]).toBe('grass');
    expect(map.ground[3][2]).toBe('asphalt');
    expect(painted.ground.flat().filter((t) => t === 'grass')).toHaveLength(1);
    expect(paintCell(painted, 2, 3, 'grass')).toBe(painted); // no change, no undo step
    expect(paintCell(map, 99, 0, 'grass')).toBe(map);
  });

  it('fill covers only the connected area of the same texture', () => {
    let map = baseMap();
    for (let y = 0; y < map.height; y++) map = paintCell(map, 4, y, 'cobble'); // a cobble stripe splits the map
    const filled = floodFill(map, 0, 0, 'grass');
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const expected = x < 4 ? 'grass' : x === 4 ? 'cobble' : 'asphalt';
        expect(filled.ground[y][x], `${x},${y}`).toBe(expected);
      }
    }
    expect(map.ground[0][0]).toBe('asphalt');
    expect(floodFill(map, 0, 0, 'asphalt')).toBe(map);
  });

  it('placing, rotating, moving and removing objects keep the footprint inside the map', () => {
    let map = baseMap();
    expect(placeObject(map, catalog, 'car-wreck', 6, 0)).toBe(map); // 3 wide from column 6 does not fit in 8
    expect(placeObject(map, catalog, 'no-such-thing', 0, 0)).toBe(map);
    map = placeObject(map, catalog, 'car-wreck', 5, 4);
    expect(map.objects[0]).toEqual({ id: 'car-wreck', x: 5, y: 4, rot: 0 });
    // 90 degrees: 2x3 from row 4 would leave the map, so the corner moves up.
    map = rotateObject(map, catalog, 0);
    expect(map.objects[0]).toEqual({ id: 'car-wreck', x: 5, y: 3, rot: 90 });
    for (let i = 0; i < 3; i++) map = rotateObject(map, catalog, 0);
    expect(map.objects[0].rot).toBe(0);
    map = moveObject(map, catalog, 0, 7, 7);
    expect(map.objects[0]).toMatchObject({ x: 5, y: 4 });
    map = moveObject(map, catalog, 0, 1, 0);
    expect(map.objects[0]).toMatchObject({ x: 1, y: 0 });
    map = placeObject(map, catalog, 'gate-metal', 0, 4);
    expect(map.objects[1]).toEqual({ id: 'gate-metal', x: 0, y: 4, rot: 0, open: false });
    expect(toggleOpen(map, catalog, 0)).toBe(map); // a car does not open
    expect(toggleOpen(map, catalog, 1).objects[1].open).toBe(true);
    expect(removeObject(map, 0).objects).toEqual([map.objects[1]]);
  });

  it('the eraser clears objects, zone marks and the override of a cell, but not its ground', () => {
    let map = placeObject(baseMap(), catalog, 'rock-large-1', 0, 2);
    map = { ...map, cells: [{ x: 1, y: 3, cover: 'half' }] };
    const erased = eraseCell(map, catalog, 1, 3);
    expect(erased.objects).toEqual([]);
    expect(erased.cells).toEqual([]);
    expect(eraseCell(erased, catalog, 1, 2).zones.playerStart).toEqual([]);
    expect(erased.ground).toEqual(map.ground);
    expect(eraseCell(erased, catalog, 5, 5)).toBe(erased);
  });

  it('zone tools toggle marks; an enemy spawn takes the group number', () => {
    let map = baseMap();
    map = toggleZone(map, 'exit', 7, 3);
    expect(map.zones.exit).toEqual([
      { x: 7, y: 2 },
      { x: 7, y: 3 },
    ]);
    map = toggleZone(map, 'exit', 7, 2);
    expect(map.zones.exit).toEqual([{ x: 7, y: 3 }]);
    map = toggleZone(map, 'enemySpawn', 6, 1, 2);
    map = toggleZone(map, 'enemySpawn', 6, 1, 3);
    expect(map.zones.enemySpawn).toEqual([{ x: 6, y: 1, group: 3 }]);
    expect(toggleZone(map, 'enemySpawn', 6, 1, 3).zones.enemySpawn).toEqual([]);
  });

  it('undo and redo walk a stack of states; one stroke is one step', () => {
    const a = baseMap();
    let h = startHistory(a);
    const b = paintCell(a, 0, 0, 'grass');
    h = record(h, b);
    const c = paintCell(b, 1, 0, 'grass');
    h = record(h, c, true); // the same brush stroke
    expect(h.past).toEqual([a]);
    expect(record(h, h.present)).toBe(h);
    h = undo(h);
    expect(h.present).toBe(a);
    h = redo(h);
    expect(h.present).toBe(c);
    h = undo(h);
    h = record(h, paintCell(a, 5, 5, 'mud'));
    expect(h.future).toEqual([]);
    expect(undo(startHistory(a)).present).toBe(a);
  });
});

describe('battle map: validation', () => {
  it('the catalog and every map in server/content/battlemaps are valid and stored in the canonical form', async () => {
    const containers = await new BattleMapStore(BATTLEMAPS_DIR).containers();
    const files = fs.readdirSync(BATTLEMAPS_DIR).filter((f) => f.endsWith('.json') && f !== CATALOG_FILE && f !== CONTAINERS_FILE);
    expect(files.length).toBeGreaterThan(0);
    expect(catalog.objects.length).toBeGreaterThanOrEqual(5);
    for (const file of files) {
      const text = fs.readFileSync(path.join(BATTLEMAPS_DIR, file), 'utf8').replace(/\r\n/g, '\n');
      const json = JSON.parse(text) as BattleMap;
      const r = validateBattleMap(json, catalog, { containers });
      expect(r.issues, file).toEqual([]);
      if (r.ok) {
        expect(`${r.map.id}.json`).toBe(file);
        const canonical = serializeBattleMap(normalizeBattleMap(r.map, catalog, containers));
        // A version 2 file is exactly its canonical form; a version 1 file (no migration) becomes version 2 with
        // empty exploration lists and object uids at its first save, and nothing else changes.
        if (json.version === 2) expect(canonical, file).toBe(text);
        else expect(JSON.parse(canonical), file).toEqual({ ...json, version: 2, objects: assignObjectUids(json.objects), entries: [], portals: [], containers: [] });
      }
    }
  });

  it('a correct map passes, closed doors included (they can be opened)', () => {
    expect(validateBattleMap(baseMap(), catalog)).toMatchObject({ ok: true, issues: [], warnings: [] });
    expect(warns(walled(baseMap(), 4, { y: 2, id: 'door-wood' }))).toEqual([]);
    expect(warns(walled(baseMap(), 3, { y: 2, id: 'gate-metal' }))).toEqual([]);
  });

  it('an unreachable exit is a warning, not an error (a window never lets anyone through)', () => {
    expect(validateBattleMap(walled(baseMap(), 4), catalog)).toMatchObject({ ok: true, issues: [] });
    expect(warns(walled(baseMap(), 4))).toEqual(['exit_unreachable']);
    expect(warns(walled(baseMap(), 4, { y: 2, id: 'window-frame', open: true }))).toEqual(['exit_unreachable']);
    // A second start that is walled in alone.
    let map = toggleZone(baseMap(), 'playerStart', 0, 5);
    map = placeObject(map, catalog, 'crate-wood', 0, 4);
    map = placeObject(map, catalog, 'crate-wood', 1, 5);
    const r = validateBattleMap(map, catalog);
    expect(r.ok).toBe(true);
    expect(r.warnings).toEqual([{ code: 'exit_unreachable', path: 'zones.playerStart.1', params: { x: 0, y: 5 } }]);
  });

  it('no start, no exit, a mark on a blocked cell and an enemy without a group are warnings; the map stays valid', () => {
    const map = baseMap();
    const empty = { ...map, zones: { playerStart: [], enemySpawn: [], exit: [] } };
    expect(validateBattleMap(empty, catalog)).toMatchObject({ ok: true, issues: [] });
    expect(validateBattleMap(empty, catalog).warnings).toEqual([
      { code: 'zone_empty', path: 'zones.playerStart' },
      { code: 'zone_empty', path: 'zones.exit' },
    ]);
    // Starts but no exit: only "no exit", no extra "unreachable" per start.
    expect(warns({ ...map, zones: { ...map.zones, exit: [] } })).toEqual(['zone_empty']);
    // A start anywhere, even on a crate, and as many as wanted.
    const onCrate = toggleZone(placeObject(map, catalog, 'crate-wood', 4, 4), 'playerStart', 4, 4);
    expect(codes(onCrate)).toEqual([]);
    expect(warns(onCrate)).toEqual(['zone_blocked', 'exit_unreachable']);
    expect(warns(toggleZone(placeObject(map, catalog, 'crate-wood', 5, 5), 'enemySpawn', 5, 5, 1))).toEqual(['zone_blocked']);
    const noGroup = { ...map, zones: { ...map.zones, enemySpawn: [{ x: 5, y: 1 }] } };
    expect(codes(noGroup)).toEqual([]);
    expect(validateBattleMap(noGroup, catalog).warnings).toEqual([{ code: 'enemy_no_group', path: 'zones.enemySpawn.0', params: { x: 5, y: 1 } }]);
    // A group, when given, is still 1..9.
    expect(codes({ ...map, zones: { ...map.zones, enemySpawn: [{ x: 5, y: 1, group: 0 }] } })).toEqual(['schema']);
    // Errors still block, and the zone warnings come with them.
    const broken = validateBattleMap({ ...empty, objects: [{ id: 'tank-1', x: 2, y: 2, rot: 0 }] }, catalog);
    expect(broken.ok).toBe(false);
    expect(broken.issues.map((i) => i.code)).toEqual(['unknown_object']);
    expect(broken.warnings.map((i) => i.code)).toEqual(['zone_empty', 'zone_empty']);
  });

  it('solid objects must not overlap (passable ones may)', () => {
    const map = baseMap();
    const overlapping = { ...map, objects: [{ id: 'rock-large-1', x: 2, y: 2, rot: 0 as const }, { id: 'car-wreck', x: 3, y: 3, rot: 0 as const }] };
    expect(codes(overlapping)).toEqual(['overlap']);
    const withRug: BattleCatalog = {
      ...catalog,
      objects: [...catalog.objects, { id: 'rug', footprint: { w: 2, h: 2 }, passable: true, blocksLos: false, cover: 'none', sprite: '/art/battle/objects/rug.webp' }],
    };
    expect(codes({ ...map, objects: [{ id: 'rock-large-1', x: 2, y: 2, rot: 0 }, { id: 'rug', x: 3, y: 3, rot: 0 }] }, withRug)).toEqual([]);
  });

  it('unknown object and texture ids are refused', () => {
    const map = baseMap();
    expect(codes({ ...map, objects: [{ id: 'tank-1', x: 2, y: 2, rot: 0 }] })).toEqual(['unknown_object']);
    expect(codes(paintCell(map, 3, 3, 'lava'))).toEqual(['unknown_texture']);
  });

  it('objects, overrides and zone marks outside the map are refused', () => {
    const map = baseMap();
    expect(codes({ ...map, objects: [{ id: 'car-wreck', x: 6, y: 0, rot: 0 }] })).toEqual(['out_of_bounds']);
    expect(codes({ ...map, objects: [{ id: 'car-wreck', x: 5, y: 4, rot: 90 }] })).toEqual(['out_of_bounds']);
    expect(codes({ ...map, cells: [{ x: 8, y: 0, cover: 'half' }] })).toEqual(['out_of_bounds']);
    expect(codes({ ...map, zones: { ...map.zones, exit: [{ x: 3, y: 6 }] } })).toEqual(['out_of_bounds']);
    expect(codes({ ...map, objects: [{ id: 'crate-wood', x: 2, y: 49, rot: 0 }] })).toEqual(['schema']);
  });

  it('items placed in a container (a key): 1-8 lines of 1-99 pieces, kept by the serializer after the lock', () => {
    const boxes = JSON.parse(fs.readFileSync(path.join(BATTLEMAPS_DIR, CONTAINERS_FILE), 'utf8'));
    const withItems = (items: unknown) => ({ ...baseMap(), containers: [{ id: 'c1', type: 'box-small', x: 3, y: 3, rot: 0, items }] });
    const issueCodes = (m: object) => validateBattleMap(m, catalog, { containers: boxes }).issues.map((i) => i.code);
    expect(issueCodes(withItems([{ itemId: 'key_tag', qty: 1 }]))).toEqual([]);
    for (const bad of [[], [{ itemId: 'key_tag', qty: 0 }], [{ itemId: '', qty: 1 }], [{ itemId: 'key_tag', qty: 100 }], new Array(9).fill({ itemId: 'ration', qty: 1 })]) {
      expect(issueCodes(withItems(bad)), JSON.stringify(bad)).toContain('schema');
    }
    const shuffled = { ...baseMap(), containers: [{ items: [{ qty: 2, itemId: 'ration' }], lock: { dc: 15, methods: ['lockpick'] }, rot: 0, y: 3, x: 3, type: 'box-small', id: 'c1' }] } as BattleMap;
    const text = serializeBattleMap(normalizeBattleMap(shuffled, catalog, boxes));
    expect(text).toContain('{ "id": "c1", "type": "box-small", "x": 3, "y": 3, "rot": 0, "lock": { "dc": 15, "methods": ["lockpick"] }, "items": [{ "itemId": "ration", "qty": 2 }] }');
  });

  it('a patrol route of an enemy mark: points inside the map, a warning on a blocked one, kept by the serializer', () => {
    const map = baseMap();
    const withRoute = (patrol: { x: number; y: number }[]) => ({ ...map, zones: { ...map.zones, enemySpawn: [{ x: 1, y: 1, group: 1, behavior: 'patrol' as const, patrol }] } });
    expect(codes(withRoute([{ x: 4, y: 1 }, { x: 4, y: 4 }]))).toEqual([]);
    expect(validateBattleMap(withRoute([{ x: 4, y: 1 }, { x: 9, y: 1 }]), catalog).issues).toEqual([
      expect.objectContaining({ code: 'out_of_bounds', path: 'zones.enemySpawn.0.patrol.1' }),
    ]);
    expect(codes(withRoute([]))).toEqual(['schema']);
    const blocked = { ...withRoute([{ x: 5, y: 5 }]), objects: [{ id: 'crate-wood', x: 5, y: 5, rot: 0 as const }] };
    expect(warns(blocked)).toContain('zone_blocked');
    const text = serializeBattleMap(withRoute([{ x: 4, y: 1 }, { x: 4, y: 4 }]));
    expect(JSON.parse(text).zones.enemySpawn[0].patrol).toEqual([{ x: 4, y: 1 }, { x: 4, y: 4 }]);
  });

  it('the other errors: ground size, duplicates, `open` on a plain object, reserved id, shape', () => {
    const map = baseMap();
    expect(codes({ ...map, ground: map.ground.slice(1) })).toEqual(['ground_size']);
    expect(codes({ ...map, ground: map.ground.map((r, y) => (y === 2 ? r.slice(1) : r)) })).toEqual(['ground_size']);
    expect(codes({ ...map, zones: { ...map.zones, exit: [{ x: 7, y: 2 }, { x: 7, y: 2 }] } })).toEqual(['duplicate_cell']);
    expect(codes({ ...map, cells: [{ x: 1, y: 1 }, { x: 1, y: 1, cover: 'full' }] })).toEqual(['duplicate_cell']);
    expect(codes({ ...map, objects: [{ id: 'crate-wood', x: 2, y: 2, rot: 0, open: true }] })).toEqual(['not_openable']);
    expect(codes({ ...map, id: 'objects' })).toEqual(['reserved_id']);
    expect(codes({ ...map, id: '../evil' })).toEqual(['schema']);
    expect(codes({ ...map, objects: [{ id: 'crate-wood', x: 2, y: 2, rot: 45 }] })).toEqual(['schema']);
    expect(codes({ ...map, extra: 1 })).toEqual(['schema']);
    expect(codes(null)).toEqual(['schema']);
  });

  it('the catalog takes objects with and without `folder` and `label`; a bad folder is refused', () => {
    const crate = catalog.objects.find((o) => o.id === 'crate-wood')!;
    const { folder: _f, label: _l, ...bare } = crate;
    expect(validateCatalog({ ...catalog, objects: [bare] }).ok).toBe(true);
    expect(validateCatalog({ ...catalog, objects: [{ ...bare, folder: 'props', label: 'Ящик' }] }).ok).toBe(true);
    expect(validateCatalog({ ...catalog, objects: [{ ...bare, folder: 'props/containers/small_1' }] }).ok).toBe(true);
    for (const folder of ['', '/props', 'props/', 'props//boxes', '../props', 'props/..', 'props/./boxes', 'Props', 'props\boxes']) {
      expect(validateCatalog({ ...catalog, objects: [{ ...bare, folder }] }).ok, folder).toBe(false);
    }
    expect(validateCatalog({ ...catalog, objects: [{ ...bare, label: '   ' }] }).ok).toBe(false);
    expect(catalog.objects.every((o) => o.folder && o.label)).toBe(true);
  });

  it('the catalog checks openable objects and duplicates', () => {
    const door = catalog.objects.find((o) => o.id === 'door-wood')!;
    expect(validateCatalog({ ...catalog, objects: [...catalog.objects, door] }).issues.map((i) => i.code)).toEqual(['duplicate_id']);
    const { openSprite: _drop, ...noOpenSprite } = door;
    expect(validateCatalog({ ...catalog, objects: [noOpenSprite] }).issues).toMatchObject([{ code: 'schema', path: 'objects.0.openSprite' }]);
    const crate = catalog.objects.find((o) => o.id === 'crate-wood')!;
    expect(validateCatalog({ ...catalog, objects: [{ ...crate, openCover: 'none' }] }).ok).toBe(false);
    expect(validateCatalog({ ...catalog, objects: [{ ...crate, sprite: '../../etc/passwd' }] }).ok).toBe(false);
  });
});

describe('battle map: saving', () => {
  let dir: string;
  let store: BattleMapStore;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'battlemaps-'));
    fs.copyFileSync(path.join(BATTLEMAPS_DIR, CATALOG_FILE), path.join(dir, CATALOG_FILE));
    store = new BattleMapStore(dir);
  });
  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('write and read back give the same map; sprites and textures are recomputed with both door states', async () => {
    let map = placeObject(baseMap(), catalog, 'gate-metal', 3, 0, 90);
    map = paintCell(map, 0, 0, 'grass');
    const stale = { ...map, sprites: ['old-thing'], textures: ['lava'] };
    const saved = await store.save(stale);
    expect(saved.issues).toEqual([]);
    expect(saved.warnings).toEqual([]);
    expect(saved.map?.sprites).toEqual(['gate-metal', 'gate-metal-open']);
    expect(saved.map?.textures).toEqual(['asphalt', 'grass']);
    const back = await store.read('test-map');
    expect(back).toEqual(saved.map);
    // Saving what was read changes nothing in the file; no temporary files stay behind.
    const before = fs.readFileSync(path.join(dir, 'test-map.json'), 'utf8');
    await store.save(back);
    expect(fs.readFileSync(path.join(dir, 'test-map.json'), 'utf8')).toBe(before);
    expect(fs.readdirSync(dir).sort()).toEqual([CATALOG_FILE, 'test-map.json']);
    // Removing the gate removes its sprites at the next save.
    expect((await store.save({ ...(back as BattleMap), objects: [] })).map?.sprites).toEqual([]);
  });

  it('the key order of the file does not depend on the order of the input', async () => {
    const map = placeObject(baseMap(), catalog, 'door-wood', 3, 3);
    const shuffled = Object.fromEntries(Object.entries(map).reverse());
    (shuffled as { objects: unknown[] }).objects = [{ open: false, rot: 0, y: 3, x: 3, id: 'door-wood' }];
    const a = serializeBattleMap(normalizeBattleMap(map, catalog));
    const b = serializeBattleMap(normalizeBattleMap(shuffled as unknown as BattleMap, catalog));
    expect(b).toBe(a);
    expect(Object.keys(JSON.parse(a))).toEqual([
      'version',
      'id',
      'name',
      'tags',
      'width',
      'height',
      'ground',
      'objects',
      'entries',
      'portals',
      'containers',
      'cells',
      'zones',
      'sprites',
      'textures',
    ]);
    expect(a).toContain('\n    { "id": "door-wood", "uid": "door-wood-1", "x": 3, "y": 3, "rot": 0, "open": false }\n');
    expect(collectSprites(map, catalog).sprites).toEqual(['door-wood', 'door-wood-open']);
  });

  it('an invalid map is not written; a map with warnings is; ids are plain file names only', async () => {
    const r = await store.save({ ...baseMap(), id: 'bad-map', objects: [{ id: 'tank-1', x: 2, y: 2, rot: 0 }] });
    expect(r.map).toBeNull();
    const walledIn = await store.save(walled({ ...baseMap(), id: 'walled-map' }, 4));
    expect(walledIn.map?.id).toBe('walled-map');
    expect(walledIn.warnings.map((w) => w.code)).toEqual(['exit_unreachable']);
    expect(fs.existsSync(path.join(dir, 'walled-map.json'))).toBe(true);
    fs.rmSync(path.join(dir, 'walled-map.json'));
    expect(fs.existsSync(path.join(dir, 'bad-map.json'))).toBe(false);
    for (const id of ['../x', '..', 'a/b', 'a\\b', 'Depot', 'objects', 'x.json', '']) expect(() => store.fileOf(id), id).toThrow('invalid_map_id');
    expect(store.fileOf('depot-1')).toBe(path.join(dir, 'depot-1.json'));
  });
});

describe('battle map dev API (HTTP)', () => {
  let dir: string;
  let on: Server;
  let off: Server;
  const base = (s: Server) => `http://localhost:${(s.address() as AddressInfo).port}/api/dev/battlemaps`;
  const listen = (app: Awaited<ReturnType<typeof createServer>>) =>
    new Promise<Server>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
  const call = async (s: Server, method: string, p: string, body?: unknown) => {
    const res = await fetch(`${base(s)}${p}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> & { error?: { code: string; params: { issues?: MapIssue[] } } } };
  };

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'battlemaps-api-'));
    fs.copyFileSync(path.join(BATTLEMAPS_DIR, CATALOG_FILE), path.join(dir, CATALOG_FILE));
    fs.copyFileSync(path.join(FIXTURE_MAPS_DIR, 'depot-1.json'), path.join(dir, 'depot-1.json'));
    on = await listen(await createServer(createMemoryRepositories(), { jwtSecret: 'test', battleMapsDir: dir }));
    off = await listen(await createServer(createMemoryRepositories(), { jwtSecret: 'test', battleMapsDir: null }));
  });
  afterAll(() => {
    for (const s of [on, off]) {
      s.closeAllConnections();
      s.close();
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('is on only outside production and with ENABLE_DEV_TOOLS=true', () => {
    expect(battleMapEditorEnabled({})).toBe(false);
    expect(battleMapEditorEnabled({ ENABLE_DEV_TOOLS: 'false' })).toBe(false);
    expect(battleMapEditorEnabled({ ENABLE_DEV_TOOLS: 'true', NODE_ENV: 'production' })).toBe(false);
    // No test user needed for the editor.
    expect(battleMapEditorEnabled({ ENABLE_DEV_TOOLS: 'true', NODE_ENV: 'development' })).toBe(true);
  });

  it('without the switch (and so in production) every route is 404, with no token at all', async () => {
    for (const p of ['', '/objects', '/depot-1']) expect((await call(off, 'GET', p)).status, p).toBe(404);
    expect((await call(off, 'PUT', '/test-map', baseMap())).status).toBe(404);
  });

  it('lists, opens and saves maps; the catalog comes from objects.json', async () => {
    const list = await call(on, 'GET', '');
    expect(list.body.maps).toEqual([{ id: 'depot-1', name: 'Склад 1', tags: ['depot'] }]);
    expect(((await call(on, 'GET', '/objects')).body.catalog as BattleCatalog).objects.map((o) => o.id)).toEqual(catalog.objects.map((o) => o.id));
    const depot = await call(on, 'GET', '/depot-1');
    expect(depot.status).toBe(200);
    expect(depot.body.issues).toEqual([]);
    expect(depot.body.warnings).toEqual([]);
    expect((depot.body.map as BattleMap).width).toBe(24);
    const saved = await call(on, 'PUT', '/test-map', baseMap());
    expect(saved.status).toBe(200);
    expect(saved.body.warnings).toEqual([]);
    expect((saved.body.map as BattleMap).textures).toEqual(['asphalt']);
    expect(fs.existsSync(path.join(dir, 'test-map.json'))).toBe(true);
    expect((await call(on, 'GET', '/missing')).status).toBe(404);
  });

  it('refuses an invalid map with its issues and writes nothing', async () => {
    const bad = { ...baseMap(), id: 'bad', objects: [{ id: 'rock-large-1', x: 2, y: 2, rot: 0 }, { id: 'car-wreck', x: 3, y: 3, rot: 0 }] };
    const r = await call(on, 'PUT', '/bad', bad);
    expect(r.status).toBe(422);
    expect(r.body.error?.code).toBe('battlemap_invalid');
    expect(r.body.error?.params.issues?.map((i) => i.code)).toEqual(['overlap']);
    expect(fs.existsSync(path.join(dir, 'bad.json'))).toBe(false);
    expect((await call(on, 'PUT', '/other-id', baseMap())).body.error?.code).toBe('battlemap_id_mismatch');
  });

  it('saves a map without start and exit, or with an unreachable exit, and returns the warnings', async () => {
    const empty = { ...baseMap(), id: 'no-zones', zones: { playerStart: [], enemySpawn: [], exit: [] } };
    const r = await call(on, 'PUT', '/no-zones', empty);
    expect(r.status).toBe(200);
    expect(r.body.issues).toEqual([]);
    expect((r.body.warnings as MapIssue[]).map((w) => w.code)).toEqual(['zone_empty', 'zone_empty']);
    expect(fs.existsSync(path.join(dir, 'no-zones.json'))).toBe(true);
    const opened = await call(on, 'GET', '/no-zones');
    expect((opened.body.warnings as MapIssue[]).map((w) => w.path)).toEqual(['zones.playerStart', 'zones.exit']);
    const walledIn = await call(on, 'PUT', '/walled', walled({ ...baseMap(), id: 'walled' }, 4));
    expect(walledIn.status).toBe(200);
    expect((walledIn.body.warnings as MapIssue[]).map((w) => w.code)).toEqual(['exit_unreachable']);
    fs.rmSync(path.join(dir, 'no-zones.json'));
    fs.rmSync(path.join(dir, 'walled.json'));
  });

  it('an id with ../ (or any path) is refused; nothing is written outside the folder', async () => {
    expect((await call(on, 'PUT', '/objects', { ...baseMap(), id: 'objects' })).status).toBe(400);
    for (const p of ['/..%2F..%2Fpackage', '/..%2Fevil', '/a%5Cb', '/Depot-1']) {
      const r = await call(on, 'GET', p);
      expect(r.status, p).toBe(400);
      expect(r.body.error?.code).toBe('invalid_map_id');
      expect((await call(on, 'PUT', p, { ...baseMap(), id: '../evil' })).status, p).toBe(400);
    }
    expect(fs.existsSync(path.join(dir, '..', 'evil.json'))).toBe(false);
  });
});
