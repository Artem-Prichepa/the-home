import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lockProblem, type BattleCatalog, type BattleMap, type ContainerCatalog } from '../src/battlemap/core';
import { createMap, eraseCell, moveObject, placeObject, resizeMap, toggleZone } from '../src/battlemap/edit';
import { checkLocationGraph, graphDiagram, DIAGRAM, ZONE_NODE, type GraphMap } from '../src/battlemap/graph';
import {
  canLock,
  cellPatchAt,
  containerProblem,
  containerRect,
  duplicateIds,
  duplicatePart,
  enemyGroups,
  fillCells,
  groupSettings,
  issueTarget,
  moveContainer,
  moveEntry,
  nextId,
  normalizeLock,
  partAt,
  placeContainer,
  placeEntry,
  placePortal,
  pruneParts,
  rectProblem,
  removeEntry,
  removePartsAt,
  resizeLosses,
  rotateContainer,
  setCell,
  setEntryId,
  setGroupSettings,
  setLock,
  setPortalInfo,
  setPortalRect,
  totalLosses,
  validPartId,
} from '../src/battlemap/parts';
import { serializeBattleMap } from '../src/battlemap/serialize';
import { BATTLEMAPS_DIR, BattleMapStore, CATALOG_FILE, CONTAINERS_FILE, LOOT_TABLES_FILE } from '../src/battlemap/store';
import { validateBattleMap, validateCatalog, validateContainerCatalog, validateLootTables } from '../src/battlemap/validate';

const readJson = (file: string): unknown => JSON.parse(fs.readFileSync(file, 'utf8'));
const catalogResult = validateCatalog(readJson(path.join(BATTLEMAPS_DIR, CATALOG_FILE)));
if (!catalogResult.ok) throw new Error('objects.json is broken');
const catalog: BattleCatalog = catalogResult.catalog;
const loot = validateLootTables(readJson(LOOT_TABLES_FILE));
if (!loot.ok) throw new Error('loot-tables.json is broken');
const containersResult = validateContainerCatalog(readJson(path.join(BATTLEMAPS_DIR, CONTAINERS_FILE)), loot.tables);
if (!containersResult.ok) throw new Error('containers.json is broken');
const containers: ContainerCatalog = containersResult.catalog;

/** An empty 10x8 map of asphalt. */
const blank = (): BattleMap => createMap({ id: 'parts-map', name: 'Parts', width: 10, height: 8, texture: 'asphalt' });

describe('editor parts: ids', () => {
  it('the next free id fills gaps; duplicates are found; ids are slugs', () => {
    expect(nextId('entry-', [])).toBe('entry-1');
    expect(nextId('entry-', ['entry-1', 'entry-3'])).toBe('entry-2');
    expect(nextId('c', ['c1', 'c2'])).toBe('c3');
    expect([...duplicateIds([{ id: 'a' }, { id: 'b' }, { id: 'a' }])]).toEqual(['a']);
    expect(validPartId('stairs-up')).toBe(true);
    expect(validPartId('')).toBe(false);
    expect(validPartId('Stairs')).toBe(false);
    expect(validPartId('a'.repeat(65))).toBe(false);
  });
});

describe('editor parts: entries', () => {
  it('placing gives unique ids; not twice on a cell, not outside; moving and removing', () => {
    let m = placeEntry(blank(), 1, 1);
    m = placeEntry(m, 2, 1);
    expect(m.entries).toEqual([
      { id: 'entry-1', x: 1, y: 1 },
      { id: 'entry-2', x: 2, y: 1 },
    ]);
    expect(placeEntry(m, 1, 1)).toBe(m);
    expect(placeEntry(m, 10, 0)).toBe(m);
    expect(moveEntry(m, 0, 2, 1)).toBe(m); // the other entry is there
    expect(moveEntry(m, 0, 5, 5).entries![0]).toEqual({ id: 'entry-1', x: 5, y: 5 });
    m = removeEntry(m, 0);
    expect(placeEntry(m, 0, 0).entries!.map((e) => e.id)).toEqual(['entry-2', 'entry-1']);
    expect(setEntryId(m, 0, 'gate').entries![0].id).toBe('gate');
  });
});

describe('editor parts: portals', () => {
  it('a w x h portal leads to the Zone until a target is chosen; refused on a solid object or outside', () => {
    const wall = placeObject(blank(), catalog, 'crate-wood', 4, 4);
    const m = placePortal(wall, catalog, containers, 0, 0, 2, 3);
    expect(m.portals).toEqual([{ id: 'portal-1', x: 0, y: 0, w: 2, h: 3, to: { map: '$zone', entry: 'zone' } }]);
    expect(placePortal(wall, catalog, containers, 4, 4)).toBe(wall);
    expect(rectProblem(wall, catalog, containers, { x: 4, y: 4, w: 1, h: 1 })).toBe('overlap');
    expect(placePortal(wall, catalog, containers, 9, 7, 2, 1)).toBe(wall);
    expect(rectProblem(wall, catalog, containers, { x: 9, y: 7, w: 2, h: 1 })).toBe('out_of_bounds');
    expect(placePortal(wall, catalog, containers, 0, 0, 9, 1)).toBe(wall); // wider than PORTAL_MAX
  });

  it('target, label and rectangle; the Zone target forces the entry `zone`', () => {
    let m = placePortal(blank(), catalog, containers, 1, 1);
    m = setPortalInfo(m, 0, { label: '  Нагору ', to: { map: 'floor-2', entry: 'stairs' } });
    expect(m.portals![0]).toMatchObject({ label: 'Нагору', to: { map: 'floor-2', entry: 'stairs' } });
    m = setPortalInfo(m, 0, { label: '', to: { map: '$zone', entry: 'whatever' } });
    expect(m.portals![0]).toEqual({ id: 'portal-1', x: 1, y: 1, w: 1, h: 1, to: { map: '$zone', entry: 'zone' } });
    expect(setPortalRect(m, catalog, containers, 0, { w: 3 }).portals![0].w).toBe(3);
    expect(setPortalRect(m, catalog, containers, 0, { x: 9, w: 2 })).toBe(m);
  });
});

describe('editor parts: containers', () => {
  it('ids c<n>, the type lock by default, collisions with objects and other containers', () => {
    let m = placeContainer(blank(), catalog, containers, 'wardrobe', 0, 0);
    expect(m.containers).toEqual([{ id: 'c1', type: 'wardrobe', x: 0, y: 0, rot: 0, lock: { dc: 15, methods: ['lockpick', 'knife', 'force', 'hands'] } }]);
    expect(placeContainer(m, catalog, containers, 'box-small', 1, 0)).toBe(m); // on the wardrobe
    expect(placeContainer(m, catalog, containers, 'no-such', 5, 5)).toBe(m);
    m = placeContainer(m, catalog, containers, 'box-small', 2, 0);
    expect(m.containers![1]).toEqual({ id: 'c2', type: 'box-small', x: 2, y: 0, rot: 0 });
    const withWall = placeObject(m, catalog, 'crate-wood', 5, 5);
    expect(containerProblem(withWall, catalog, containers, { id: 'x', type: 'safe', x: 5, y: 5, rot: 0 })).toBe('overlap');
    expect(containerProblem(withWall, catalog, containers, { id: 'x', type: 'safe', x: 6, y: 5, rot: 0 })).toBeNull();
  });

  it('R turns a 2x1 container into 1x2; refused when the turned footprint is taken or outside', () => {
    let m = placeContainer(blank(), catalog, containers, 'wardrobe', 3, 3);
    expect(containerRect(m.containers![0], containers)).toEqual({ x: 3, y: 3, w: 2, h: 1 });
    m = rotateContainer(m, catalog, containers, 0);
    expect(containerRect(m.containers![0], containers)).toEqual({ x: 3, y: 3, w: 1, h: 2 });
    const blocked = placeContainer(rotateContainer(m, catalog, containers, 0), catalog, containers, 'box-small', 3, 4);
    expect(rotateContainer(blocked, catalog, containers, 0)).toBe(blocked);
    const corner = placeContainer(blank(), catalog, containers, 'wardrobe', 3, 7);
    expect(rotateContainer(corner, catalog, containers, 0)).toBe(corner); // 1x2 would leave the map
  });

  it('moving skips its own cells; partAt finds the topmost part', () => {
    let m = placeContainer(blank(), catalog, containers, 'wardrobe', 3, 3);
    m = moveContainer(m, catalog, containers, 0, 4, 3); // overlaps its old place: fine
    expect(m.containers![0]).toMatchObject({ x: 4, y: 3 });
    m = placePortal(m, catalog, containers, 0, 0, 3, 3);
    m = placeEntry(m, 1, 1);
    expect(partAt(m, catalog, containers, 1, 1)).toEqual({ kind: 'entry', index: 0 });
    expect(partAt(m, catalog, containers, 2, 2)).toEqual({ kind: 'portal', index: 0 });
    expect(partAt(m, catalog, containers, 5, 3)).toEqual({ kind: 'container', index: 0 });
    expect(partAt(m, catalog, containers, 9, 7)).toBeNull();
  });
});

describe('editor parts: objects keep or drop their uid', () => {
  it('a move keeps the uid; a duplicate has none (saving gives it one); a container copy gets a new id', () => {
    let m = placeObject(blank(), catalog, 'door-wood', 2, 2);
    m = { ...m, objects: [{ ...m.objects[0], uid: 'o-door-1', lock: { dc: 15, methods: ['lockpick'] } }] };
    expect(moveObject(m, catalog, 0, 4, 4).objects[0].uid).toBe('o-door-1');
    const dup = duplicatePart(m, catalog, containers, { kind: 'object', index: 0 });
    expect(dup.objects).toHaveLength(2);
    expect(dup.objects[1].uid).toBeUndefined();
    expect(dup.objects[1].lock).toEqual({ dc: 15, methods: ['lockpick'] });
    expect(dup.objects[1].lock).not.toBe(dup.objects[0].lock);
    const boxes = placeContainer(blank(), catalog, containers, 'safe', 0, 0);
    const twin = duplicatePart(boxes, catalog, containers, { kind: 'container', index: 0 });
    expect(twin.containers!.map((c) => [c.id, c.x, c.y])).toEqual([
      ['c1', 0, 0],
      ['c2', 1, 0],
    ]);
  });
});

describe('editor parts: locks', () => {
  it('normalized: standard method order, no repeats, key id only with the key', () => {
    expect(normalizeLock({ dc: 20, methods: ['key', 'force', 'force', 'lockpick'], keyId: ' key_safe ' })).toEqual({ dc: 20, methods: ['lockpick', 'force', 'key'], keyId: 'key_safe' });
    expect(normalizeLock({ dc: 20, methods: ['force'], keyId: 'key_safe' })).toEqual({ dc: 20, methods: ['force'] });
  });

  it('valid and invalid locks', () => {
    expect(lockProblem({ dc: 15, methods: ['lockpick'] })).toBeNull();
    expect(lockProblem({ dc: 4, methods: ['lockpick'] })).toBe('dc');
    expect(lockProblem({ dc: 15, methods: [] })).toBe('no_methods');
    expect(lockProblem({ dc: 15, methods: ['key'] })).toBe('key_without_id');
    expect(lockProblem({ dc: 15, methods: ['key'], keyId: 'Key Safe' })).toBe('key_id');
  });

  it('doors, portals and containers can be locked; crates and entries cannot; null removes the lock', () => {
    let m = placeObject(blank(), catalog, 'door-wood', 2, 2);
    m = placeObject(m, catalog, 'crate-wood', 5, 5);
    m = placePortal(m, catalog, containers, 0, 0);
    m = placeContainer(m, catalog, containers, 'box-small', 8, 0);
    m = placeEntry(m, 9, 7);
    expect(canLock(m, catalog, { kind: 'object', index: 1 })).toBe(false);
    expect(canLock(m, catalog, { kind: 'entry', index: 0 })).toBe(false);
    expect(setLock(m, catalog, { kind: 'object', index: 1 }, { dc: 15, methods: ['force'] })).toBe(m);
    const lock = { dc: 18, methods: ['force' as const, 'lockpick' as const] };
    const locked = setLock(setLock(setLock(m, catalog, { kind: 'object', index: 0 }, lock), catalog, { kind: 'portal', index: 0 }, lock), catalog, { kind: 'container', index: 0 }, lock);
    expect(locked.objects[0].lock).toEqual({ dc: 18, methods: ['lockpick', 'force'] });
    expect(locked.portals![0].lock).toEqual({ dc: 18, methods: ['lockpick', 'force'] });
    expect(locked.containers![0].lock).toEqual({ dc: 18, methods: ['lockpick', 'force'] });
    expect(setLock(locked, catalog, { kind: 'object', index: 0 }, lock)).toBe(locked); // the same lock: no undo step
    expect('lock' in setLock(locked, catalog, { kind: 'portal', index: 0 }, null).portals![0]).toBe(false);
  });
});

describe('editor parts: enemy groups', () => {
  it('behaviour and alert radius are the same on every mark of a group, new marks included', () => {
    let m = toggleZone(toggleZone(blank(), 'enemySpawn', 1, 1, 1), 'enemySpawn', 2, 1, 1);
    m = toggleZone(m, 'enemySpawn', 5, 5, 2);
    m = setGroupSettings(m, 1, { behavior: 'guard', alertRadius: 7 });
    expect(m.zones.enemySpawn.filter((s) => s.group === 1).every((s) => s.behavior === 'guard' && s.alertRadius === 7)).toBe(true);
    expect(m.zones.enemySpawn.find((s) => s.group === 2)).toEqual({ x: 5, y: 5, group: 2 });
    m = toggleZone(m, 'enemySpawn', 3, 1, 1);
    expect(m.zones.enemySpawn.at(-1)).toEqual({ x: 3, y: 1, group: 1, behavior: 'guard', alertRadius: 7 });
    expect(groupSettings(m, 1)).toEqual({ behavior: 'guard', alertRadius: 7 });
    expect(enemyGroups(m)).toEqual([
      { group: 1, spawns: 3 },
      { group: 2, spawns: 1 },
    ]);
    // Absent settings go back to the defaults; a bad radius or behaviour is refused.
    expect(groupSettings(setGroupSettings(m, 1, {}), 1)).toEqual({});
    expect(setGroupSettings(m, 1, { alertRadius: 0 })).toBe(m);
    expect(setGroupSettings(m, 1, { behavior: 'dance' as never })).toBe(m);
  });
});

describe('editor parts: cell overrides', () => {
  it('a brush cell and a rectangle; an empty patch removes overrides; the same patch twice changes nothing', () => {
    let m = setCell(blank(), 1, 1, { passable: false, blocksLos: true, cover: 'full' });
    expect(m.cells).toEqual([{ x: 1, y: 1, passable: false, blocksLos: true, cover: 'full' }]);
    expect(setCell(m, 1, 1, { passable: false, blocksLos: true, cover: 'full' })).toBe(m);
    m = fillCells(m, { x: 3, y: 2 }, { x: 2, y: 1 }, { difficult: true, hazard: ' acid ' });
    expect(m.cells).toHaveLength(5);
    expect(cellPatchAt(m, 3, 2)).toEqual({ difficult: true, hazard: 'acid' });
    m = fillCells(m, { x: 0, y: 0 }, { x: 20, y: 1 }, {});
    expect(m.cells.map((c) => [c.x, c.y])).toEqual([
      [2, 2],
      [3, 2],
    ]);
  });
});

describe('editor parts: the map stays consistent', () => {
  /** 10x8 with a part of every kind near the bottom right corner. */
  const crowded = () => {
    let m = placeObject(blank(), catalog, 'crate-wood', 8, 6);
    m = placeContainer(m, catalog, containers, 'wardrobe', 6, 7);
    m = placePortal(m, catalog, containers, 2, 5, 2, 2);
    m = placeEntry(m, 9, 0);
    m = placeEntry(m, 1, 1);
    m = toggleZone(toggleZone(m, 'enemySpawn', 9, 7, 1), 'exit', 9, 3);
    return setCell(m, 7, 2, { passable: false });
  };

  it('resize counts and removes what ends up outside; growing loses nothing', () => {
    const m = crowded();
    const losses = resizeLosses(m, catalog, containers, 7, 6);
    expect(losses).toEqual({ objects: 1, containers: 1, portals: 1, entries: 1, spawns: 1, marks: 1, cells: 1 });
    expect(totalLosses(losses)).toBe(7);
    const small = resizeMap(m, catalog, 7, 6, 'asphalt', containers);
    expect(small.objects).toEqual([]);
    expect(small.containers).toEqual([]);
    expect(small.portals).toEqual([]);
    expect(small.entries).toEqual([{ id: 'entry-2', x: 1, y: 1 }]);
    expect(small.cells).toEqual([]);
    expect(totalLosses(resizeLosses(m, catalog, containers, 12, 10))).toBe(0);
    // A portal half outside goes; one that still fits stays.
    expect(pruneParts(m, containers, 4, 7).portals).toHaveLength(1);
    expect(pruneParts(m, containers, 3, 7).portals).toHaveLength(0);
  });

  it('the eraser takes entries, portals and containers on the cell along with objects and marks', () => {
    const m = crowded();
    expect(eraseCell(m, catalog, 7, 7, containers).containers).toEqual([]);
    expect(eraseCell(m, catalog, 3, 6, containers).portals).toEqual([]);
    expect(eraseCell(m, catalog, 9, 0, containers).entries).toEqual([{ id: 'entry-2', x: 1, y: 1 }]);
    expect(removePartsAt(m, containers, 0, 7)).toBe(m);
  });

  it('a validator issue points at the cell and the part', () => {
    const m = crowded();
    expect(issueTarget(m, { path: 'portals.0.to' })).toEqual({ cell: { x: 2, y: 5 }, part: { kind: 'portal', index: 0 } });
    expect(issueTarget(m, { path: 'containers.0', params: { x: 7, y: 7 } })).toEqual({ cell: { x: 7, y: 7 }, part: { kind: 'container', index: 0 } });
    expect(issueTarget(m, { path: 'zones.exit.0' })).toEqual({ cell: { x: 9, y: 3 }, part: null });
    expect(issueTarget(m, { path: 'cells.0' })).toEqual({ cell: { x: 7, y: 2 }, part: null });
    expect(issueTarget(m, { path: 'ground.3.4' })).toEqual({ cell: { x: 4, y: 3 }, part: null });
    expect(issueTarget(m, { path: 'entries' })).toEqual({ cell: null, part: null });
  });

  it('everything the tools make passes the validator', () => {
    const m = crowded();
    const r = validateBattleMap(m, catalog, { containers });
    expect(r.issues).toEqual([]);
  });
});

describe('location graph diagram', () => {
  const maps = new Map<string, GraphMap | null>([
    ['yard', { id: 'yard', entries: ['gate'], portals: [{ id: 'in', to: { map: 'hall', entry: 'door' } }, { id: 'out', to: { map: '$zone', entry: 'zone' } }] }],
    ['hall', { id: 'hall', entries: ['door'], portals: [{ id: 'back', to: { map: 'yard', entry: 'gate' } }, { id: 'roof', to: { map: 'roof', entry: 'hatch' } }] }],
    ['cellar', { id: 'cellar', entries: ['ladder'], portals: [] }],
    ['attic', null],
  ]);
  const location = { id: 'depot', maps: ['yard', 'hall', 'cellar', 'attic'], startMap: 'yard', startEntry: 'gate' };

  it('columns by distance from the start; unreachable, missing, outside targets and the Zone after them', () => {
    const report = checkLocationGraph(location, maps);
    const d = graphDiagram(location, maps, report);
    const at = (id: string) => d.nodes.find((n) => n.id === id)!;
    const col = (id: string) => (at(id).x - DIAGRAM.pad) / (DIAGRAM.nodeW + DIAGRAM.gapX);
    expect(d.nodes.map((n) => [n.id, n.status, col(n.id)])).toEqual([
      ['yard', 'start', 0],
      ['hall', 'ok', 1],
      ['cellar', 'unreachable', 2],
      ['attic', 'missing', 2],
      ['roof', 'missing', 3],
      [ZONE_NODE, 'zone', 4],
    ]);
    expect(at('cellar').y).toBeLessThan(at('attic').y);
    expect(d.edges).toEqual([
      { from: 'yard', to: 'hall', portal: 'in', entry: 'door', problem: null },
      { from: 'yard', to: ZONE_NODE, portal: 'out', entry: '', problem: null },
      { from: 'hall', to: 'yard', portal: 'back', entry: 'gate', problem: null },
      { from: 'hall', to: 'roof', portal: 'roof', entry: 'hatch', problem: 'outside' },
    ]);
    expect(d.width).toBe(DIAGRAM.pad * 2 + 5 * DIAGRAM.nodeW + 4 * DIAGRAM.gapX);
    expect(d.height).toBe(DIAGRAM.pad * 2 + 2 * DIAGRAM.nodeH + DIAGRAM.gapY);
  });

  it('without a start map nothing is reachable', () => {
    const lost = { ...location, startMap: 'attic' };
    const d = graphDiagram(lost, maps, checkLocationGraph(lost, maps));
    expect(d.nodes.filter((n) => n.status === 'start' || n.status === 'ok')).toEqual([]);
  });
});

describe('the test maps survive the editor', () => {
  let dir: string;
  let store: BattleMapStore;
  const TEST_MAPS = ['test-yard', 'test-hall-1', 'test-hall-2'];

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'battlemaps-roundtrip-'));
    for (const f of [CATALOG_FILE, CONTAINERS_FILE, ...TEST_MAPS.map((id) => `${id}.json`)]) fs.copyFileSync(path.join(BATTLEMAPS_DIR, f), path.join(dir, f));
    store = new BattleMapStore(dir);
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('saving a test map unchanged writes the same bytes', async () => {
    for (const id of TEST_MAPS) {
      const before = fs.readFileSync(path.join(dir, `${id}.json`), 'utf8');
      const r = await store.save(await store.read(id));
      expect(r.issues, id).toEqual([]);
      expect(fs.readFileSync(path.join(dir, `${id}.json`), 'utf8'), id).toBe(before);
    }
  });

  it('an edit keeps every v2 field: entries, portals, containers, locks, uids, spawn settings', async () => {
    const id = 'test-hall-1';
    const original = (await store.read(id)) as BattleMap;
    expect(original.entries?.length).toBeGreaterThan(0);
    expect(original.portals?.length).toBeGreaterThan(0);
    let m = placeEntry(original, 0, 0);
    if (!m.entries?.some((e) => e.x === 0 && e.y === 0)) m = placeEntry(original, 1, 1);
    m = setPortalInfo(m, 0, { label: 'Змінено' });
    const saved = await store.save(m);
    expect(saved.issues).toEqual([]);
    const back = (await store.read(id)) as BattleMap;
    expect(back.entries).toHaveLength(original.entries!.length + 1);
    expect(back.portals![0].label).toBe('Змінено');
    expect(back.portals!.slice(1)).toEqual(original.portals!.slice(1));
    expect(back.containers).toEqual(original.containers);
    expect(back.zones.enemySpawn).toEqual(original.zones.enemySpawn);
    expect(back.objects.map((o) => o.uid)).toEqual(original.objects.map((o) => o.uid));
    // The key order is the serializer's, whatever order the editor built the objects in.
    expect(fs.readFileSync(path.join(dir, `${id}.json`), 'utf8')).toBe(serializeBattleMap(back));
  });
});
