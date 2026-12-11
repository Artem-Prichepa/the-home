import fs from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  collectSprites,
  deriveGrid,
  type BattleCatalog,
  type BattleMap,
  type ContainerCatalog,
  type Lock,
  type MapContainer,
  type MapPortal,
} from '../src/battlemap/core';
import { createMap, placeObject, toggleZone } from '../src/battlemap/edit';
import { checkLocationGraph, type GraphMap } from '../src/battlemap/graph';
import type { LootTables } from '../src/battlemap/loot';
import { normalizeBattleMap, serializeBattleMap } from '../src/battlemap/serialize';
import { BATTLEMAPS_DIR, BattleMapStore, CATALOG_FILE, CONTAINERS_FILE, LOOT_TABLES_FILE } from '../src/battlemap/store';
import {
  lockProblem,
  validateBattleMap,
  validateCatalog,
  validateContainerCatalog,
  validateLootTables,
  type MapIssue,
  type MapValidationOptions,
} from '../src/battlemap/validate';
import { CONTENT_DIR } from '../src/config';
import { buildContent, loadBalance, loadRawContent, validateContent, type RawContent } from '../src/content/loader';
import { buildContentView } from '../src/engine/view';
import { createMemoryRepositories } from '../src/repo/memory';
import { createServer } from '../src/server';
import { FIXTURE_MAPS_DIR } from './fixtures';

const readJson = (file: string): unknown => JSON.parse(fs.readFileSync(file, 'utf8'));

const catalogResult = validateCatalog(readJson(path.join(BATTLEMAPS_DIR, CATALOG_FILE)));
if (!catalogResult.ok) throw new Error('objects.json is broken');
const catalog: BattleCatalog = catalogResult.catalog;
const lootResult = validateLootTables(readJson(LOOT_TABLES_FILE));
if (!lootResult.ok) throw new Error(`loot-tables.json: ${JSON.stringify(lootResult.issues)}`);
const loot: LootTables = lootResult.tables;
const containersResult = validateContainerCatalog(readJson(path.join(BATTLEMAPS_DIR, CONTAINERS_FILE)), loot);
if (!containersResult.ok) throw new Error(`containers.json: ${JSON.stringify(containersResult.issues)}`);
const containers: ContainerCatalog = containersResult.catalog;

const LOCK: Lock = { dc: 15, methods: ['lockpick', 'knife', 'force', 'hands'] };
const KEY_LOCK: Lock = { dc: 25, methods: ['lockpick', 'key'], keyId: 'key_safe' };
/** The map `floor-2` exists on "disk" with the entry `stairs`. */
const TARGETS = new Map([['floor-2', ['stairs']]]);

/**
 * A valid version 2 map, 8x6 asphalt: entry `south` (1,2) on the player start, exit (7,2), a portal upstairs (6,4),
 * a wardrobe (3,0)-(4,0) with a lock, a safe with a key lock (0,5), a locked door (5,3), a patrolling enemy.
 */
function exploreMap(patch: Partial<BattleMap> = {}): BattleMap {
  let map = createMap({ id: 'test-map', name: 'Тест', width: 8, height: 6, texture: 'asphalt' });
  map = toggleZone(map, 'playerStart', 1, 2);
  map = toggleZone(map, 'exit', 7, 2);
  map = placeObject(map, catalog, 'door-wood', 5, 3);
  map = { ...map, objects: map.objects.map((o) => ({ ...o, lock: LOCK })) };
  return {
    ...map,
    entries: [{ id: 'south', x: 1, y: 2 }],
    portals: [{ id: 'up', x: 6, y: 4, w: 1, h: 1, to: { map: 'floor-2', entry: 'stairs' }, label: 'Нагору' }],
    containers: [
      { id: 'c1', type: 'wardrobe', x: 3, y: 0, rot: 0, lock: LOCK },
      { id: 'c2', type: 'safe', x: 0, y: 5, rot: 0, lock: KEY_LOCK },
    ],
    zones: { ...map.zones, enemySpawn: [{ x: 6, y: 1, group: 1, behavior: 'patrol', alertRadius: 6 }] },
    ...patch,
  };
}

const OPTS: MapValidationOptions = { containers, targets: TARGETS };
const check = (input: unknown, opts: MapValidationOptions = OPTS) => validateBattleMap(input, catalog, opts);
const codes = (input: unknown, opts?: MapValidationOptions): string[] => check(input, opts).issues.map((i: MapIssue) => i.code);
const warns = (input: unknown, opts?: MapValidationOptions): string[] => check(input, opts).warnings.map((i: MapIssue) => i.code);
const withPortal = (p: Partial<MapPortal>) => exploreMap({ portals: [{ ...exploreMap().portals![0], ...p }] });
const withContainers = (...list: MapContainer[]) => exploreMap({ containers: list });

describe('battle map v2: what passes', () => {
  it('a version 1 map still reads and validates (the depot-1 sample, no migration of the file)', () => {
    const depot = readJson(path.join(FIXTURE_MAPS_DIR, 'depot-1.json')) as BattleMap;
    expect(depot.version).toBe(1);
    expect(check(depot)).toMatchObject({ ok: true, issues: [], warnings: [] });
    expect(check({ ...depot, version: 3 }).issues.map((i) => i.code)).toEqual(['schema']);
  });

  it('a version 2 map with entries, portals, containers, locks and spawn behaviour passes without warnings', () => {
    const r = check(exploreMap());
    expect(r).toMatchObject({ ok: true, issues: [], warnings: [] });
    if (r.ok) expect(r.map.version).toBe(2);
    // A portal into the map itself uses the map's own entries.
    expect(warns(withPortal({ to: { map: 'test-map', entry: 'south' } }))).toEqual([]);
  });

  it('w and h of a portal default to 1; a bigger portal covers its whole rectangle', () => {
    const { w: _w, h: _h, ...small } = exploreMap().portals![0];
    const r = check(exploreMap({ portals: [small as MapPortal] }));
    expect(r.ok && r.map.portals![0]).toMatchObject({ w: 1, h: 1 });
    expect(codes(withPortal({ x: 5, y: 4, w: 3, h: 2 }))).toEqual([]);
  });

  it('containers count in the derived grid: a wardrobe blocks and hides, a body can be walked over', () => {
    const map = withContainers({ id: 'c1', type: 'wardrobe', x: 3, y: 0, rot: 90 }, { id: 'c2', type: 'corpse', x: 6, y: 0, rot: 0 });
    const grid = deriveGrid(map, catalog, containers);
    expect([grid[0][3], grid[1][3]].map((c) => [c.passable, c.traversable, c.blocksLos, c.cover])).toEqual([
      [false, false, true, 'full'],
      [false, false, true, 'full'],
    ]);
    expect(grid[0][4].passable).toBe(true);
    expect(grid[1][6]).toMatchObject({ passable: true, cover: 'none' });
    // Without the container catalog (the battle core) the grid is as before.
    expect(deriveGrid(map, catalog)[0][3].passable).toBe(true);
    // A zone mark on a container is the usual warning.
    expect(warns(toggleZone(map, 'exit', 3, 1))).toEqual(['zone_blocked']);
  });
});

describe('battle map v2: errors (they block saving)', () => {
  it('an unknown container type', () => {
    expect(codes(withContainers({ id: 'c1', type: 'no-such-container', x: 3, y: 0, rot: 0 }))).toEqual(['unknown_container']);
    // Without the container catalog every container is unknown.
    expect(codes(exploreMap(), { targets: TARGETS })).toEqual(['unknown_container', 'unknown_container']);
  });

  it('a container, a portal or an entry outside the map', () => {
    expect(codes(withContainers({ id: 'c1', type: 'wardrobe', x: 7, y: 0, rot: 0 }))).toEqual(['out_of_bounds']);
    expect(codes(withContainers({ id: 'c1', type: 'wardrobe', x: 0, y: 5, rot: 90 }))).toEqual(['out_of_bounds']);
    expect(codes(withPortal({ x: 7, y: 4, w: 2 }))).toEqual(['out_of_bounds']);
    expect(codes(withPortal({ x: 6, y: 5, h: 2 }))).toEqual(['out_of_bounds']);
    expect(codes(exploreMap({ entries: [{ id: 'south', x: 8, y: 2 }] }))).toEqual(['out_of_bounds']);
  });

  it('duplicate ids of entries, portals and containers (each list on its own)', () => {
    const map = exploreMap();
    expect(codes({ ...map, entries: [...map.entries!, { id: 'south', x: 2, y: 2 }] })).toEqual(['duplicate_id']);
    expect(codes({ ...map, portals: [...map.portals!, { ...map.portals![0], x: 7, y: 4 }] })).toEqual(['duplicate_id']);
    expect(codes({ ...map, containers: [...map.containers!, { id: 'c1', type: 'box-small', x: 0, y: 0, rot: 0 }] })).toEqual(['duplicate_id']);
    // The same id in two different lists is fine.
    expect(codes({ ...map, entries: [...map.entries!, { id: 'up', x: 2, y: 2 }] })).toEqual([]);
  });

  it('a container on a solid object or on another container; on a passable spot it is fine', () => {
    const onCrate = placeObject(exploreMap(), catalog, 'crate-wood', 4, 0);
    expect(check(onCrate).issues).toEqual([{ code: 'overlap', path: 'containers.0', params: { id: 'c1', other: 'crate-wood', x: 4, y: 0 } }]);
    expect(codes(withContainers({ id: 'c1', type: 'safe', x: 5, y: 3, rot: 0 }))).toEqual(['overlap']); // a door
    const two = withContainers({ id: 'c1', type: 'wardrobe', x: 3, y: 0, rot: 0 }, { id: 'c2', type: 'corpse', x: 4, y: 0, rot: 0 });
    expect(check(two).issues).toEqual([{ code: 'overlap', path: 'containers.1', params: { id: 'c2', other: 'c1', x: 4, y: 0 } }]);
    expect(codes(withContainers({ id: 'c1', type: 'box-small', x: 2, y: 4, rot: 0 }))).toEqual([]);
  });

  it('a portal on a solid object, on a container or on a cell made impassable', () => {
    expect(codes(withPortal({ x: 5, y: 3 }))).toEqual(['overlap']); // the door
    expect(check(withPortal({ x: 3, y: 0, w: 2 })).issues).toEqual([{ code: 'overlap', path: 'portals.0', params: { id: 'up', other: 'c1', x: 3, y: 0 } }]);
    expect(check(exploreMap({ cells: [{ x: 6, y: 4, passable: false }] })).issues).toEqual([
      { code: 'portal_blocked', path: 'portals.0', params: { id: 'up', x: 6, y: 4 } },
    ]);
  });

  it('an invalid lock on a door, a portal or a container; a lock on something that does not open', () => {
    const bad = (lock: unknown) => [
      check({ ...exploreMap(), objects: [{ id: 'door-wood', x: 5, y: 3, rot: 0, lock }] }).issues,
      check(withPortal({ lock: lock as Lock })).issues,
      check(withContainers({ id: 'c1', type: 'safe', x: 0, y: 5, rot: 0, lock: lock as Lock })).issues,
    ];
    const reasons = (lock: unknown) => bad(lock).map((list) => list.map((i) => `${i.code}:${i.params?.reason}`));
    expect(reasons({ dc: 4, methods: ['lockpick'] })).toEqual([['invalid_lock:dc'], ['invalid_lock:dc'], ['invalid_lock:dc']]);
    expect(reasons({ dc: 41, methods: ['lockpick'] })[0]).toEqual(['invalid_lock:dc']);
    expect(reasons({ dc: 12.5, methods: ['lockpick'] })[0]).toEqual(['invalid_lock:dc']);
    expect(reasons({ dc: 12, methods: [] })[1]).toEqual(['invalid_lock:no_methods']);
    expect(reasons({ dc: 12, methods: ['magic'] })[2]).toEqual(['invalid_lock:unknown_method']);
    expect(reasons({ dc: 12, methods: ['force', 'force'] })[0]).toEqual(['invalid_lock:duplicate_method']);
    expect(reasons({ dc: 12, methods: ['key'] })[1]).toEqual(['invalid_lock:key_without_id']);
    expect(reasons({ dc: 12, methods: ['force'], keyId: 'key_safe' })[2]).toEqual(['invalid_lock:key_id_without_key']);
    expect(reasons({ dc: 12, methods: ['key'], keyId: 'Key Safe' })[0]).toEqual(['invalid_lock:key_id']);
    // Wrong types are format errors.
    expect(bad({ dc: '12', methods: ['force'] }).map((list) => list.map((i) => i.code))).toEqual([['schema'], ['schema'], ['schema']]);
    // A lock on a crate, which never opens.
    const crate = { ...exploreMap(), objects: [{ id: 'crate-wood', x: 2, y: 4, rot: 0, lock: LOCK }] };
    expect(check(crate).issues).toEqual([{ code: 'not_lockable', path: 'objects.0.lock', params: { id: 'crate-wood' } }]);
    expect(lockProblem(KEY_LOCK)).toBeNull();
  });

  it('enemy spawn behaviour and alert radius are checked by the format', () => {
    const spawn = (extra: object) => exploreMap({ zones: { ...exploreMap().zones, enemySpawn: [{ x: 6, y: 1, group: 1, ...extra }] } });
    for (const behavior of ['sleep', 'patrol', 'guard']) expect(codes(spawn({ behavior })), behavior).toEqual([]);
    expect(codes(spawn({ behavior: 'dance' }))).toEqual(['schema']);
    expect(codes(spawn({ alertRadius: 0 }))).toEqual(['schema']);
    expect(codes(spawn({ alertRadius: 2.5 }))).toEqual(['schema']);
  });
});

describe('battle map v2: warnings (they never block saving)', () => {
  it('a portal to a map or an entry that is not on disk; nothing is checked without the list of maps', () => {
    expect(check(withPortal({ to: { map: 'floor-3', entry: 'stairs' } })).warnings).toEqual([
      { code: 'portal_target_missing', path: 'portals.0.to', params: { id: 'up', map: 'floor-3', entry: 'stairs', reason: 'map' } },
    ]);
    expect(check(withPortal({ to: { map: 'floor-2', entry: 'roof' } })).warnings.map((w) => w.params?.reason)).toEqual(['entry']);
    expect(check(withPortal({ to: { map: 'test-map', entry: 'north' } })).warnings.map((w) => w.params?.reason)).toEqual(['entry']);
    expect(check(withPortal({ to: { map: 'floor-3', entry: 'stairs' } })).ok).toBe(true);
    expect(warns(withPortal({ to: { map: 'floor-3', entry: 'stairs' } }), { containers })).toEqual([]);
  });

  it('a map with portals or containers but no entries; a plain battle map needs none', () => {
    expect(check(exploreMap({ entries: [] })).warnings).toEqual([{ code: 'no_entries', path: 'entries' }]);
    expect(warns(exploreMap({ entries: [], portals: [] }))).toEqual(['no_entries']);
    expect(warns(exploreMap({ entries: [], portals: [], containers: [] }))).toEqual([]);
  });

  it('a portal or a container nobody can reach from the entries; an entry on a blocked cell', () => {
    // A wall of crates in column 5 (rows 0..5, the door replaced) cuts off the portal at (6,4).
    let walled = exploreMap({ objects: [] });
    for (let y = 0; y < 6; y++) walled = placeObject(walled, catalog, 'crate-wood', 5, y);
    expect(check(walled).warnings).toEqual([
      { code: 'exit_unreachable', path: 'zones.playerStart.0', params: { x: 1, y: 2 } },
      { code: 'portal_unreachable', path: 'portals.0', params: { id: 'up' } },
    ]);
    // A safe boxed in by crates on every side cannot be searched.
    let boxed = withContainers({ id: 'c1', type: 'safe', x: 3, y: 3, rot: 0 });
    for (const [x, y] of [
      [2, 3],
      [4, 3],
      [3, 2],
      [3, 4],
    ]) boxed = placeObject(boxed, catalog, 'crate-wood', x, y);
    expect(check(boxed).warnings).toEqual([{ code: 'container_unreachable', path: 'containers.0', params: { id: 'c1' } }]);
    // A container is searched from next to it, so one free side is enough.
    expect(warns(withContainers({ id: 'c1', type: 'safe', x: 0, y: 5, rot: 0 }))).toEqual([]);
    const blockedEntry = exploreMap({ entries: [{ id: 'south', x: 1, y: 2 }, { id: 'shelf', x: 3, y: 0 }] });
    expect(check(blockedEntry).warnings).toEqual([{ code: 'entry_blocked', path: 'entries.1', params: { id: 'shelf', x: 3, y: 0 } }]);
  });

  it('an enemy spawn without a group is still a warning on a version 2 map', () => {
    const noGroup = exploreMap({ zones: { ...exploreMap().zones, enemySpawn: [{ x: 6, y: 1, behavior: 'sleep' }] } });
    expect(check(noGroup)).toMatchObject({ ok: true, issues: [] });
    expect(warns(noGroup)).toEqual(['enemy_no_group']);
  });
});

describe('battle map v2: saving', () => {
  it('the key order is stable whatever the input order; locks, portals and spawns included', () => {
    const map = exploreMap();
    const shuffle = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).reverse()) as T;
    const shuffled = shuffle({
      ...map,
      objects: map.objects.map((o) => shuffle({ ...o, lock: shuffle(o.lock!) })),
      portals: map.portals!.map((p) => shuffle({ ...p, to: shuffle(p.to) })),
      containers: map.containers!.map((c) => shuffle({ ...c, lock: c.lock && shuffle(c.lock) })),
      zones: { ...map.zones, enemySpawn: map.zones.enemySpawn.map(shuffle) },
    });
    const a = serializeBattleMap(normalizeBattleMap(map, catalog, containers));
    expect(serializeBattleMap(normalizeBattleMap(shuffled, catalog, containers))).toBe(a);
    expect(a).toContain('\n    { "id": "door-wood", "uid": "door-wood-1", "x": 5, "y": 3, "rot": 0, "open": false, "lock": { "dc": 15, "methods": ["lockpick", "knife", "force", "hands"] } }');
    expect(a).toContain('\n    { "id": "south", "x": 1, "y": 2 }\n');
    expect(a).toContain('\n    { "id": "up", "x": 6, "y": 4, "w": 1, "h": 1, "to": { "map": "floor-2", "entry": "stairs" }, "label": "Нагору" }\n');
    expect(a).toContain('\n    { "id": "c2", "type": "safe", "x": 0, "y": 5, "rot": 0, "lock": { "dc": 25, "methods": ["lockpick", "key"], "keyId": "key_safe" } }\n');
    expect(a).toContain('{ "x": 6, "y": 1, "group": 1, "behavior": "patrol", "alertRadius": 6 }');
  });

  it('sprites include both states of every container (and of doors); version 1 becomes version 2', () => {
    const map = exploreMap();
    expect(collectSprites(map, catalog, containers).sprites).toEqual(['door-wood', 'door-wood-open', 'safe', 'safe-open', 'wardrobe', 'wardrobe-open']);
    const normalized = normalizeBattleMap({ ...map, version: 1 }, catalog, containers);
    expect(normalized.version).toBe(2);
    expect(normalized.sprites).toEqual(['door-wood', 'door-wood-open', 'safe', 'safe-open', 'wardrobe', 'wardrobe-open']);
  });

  describe('in the store', () => {
    let dir: string;
    let store: BattleMapStore;
    beforeAll(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'battlemaps-v2-'));
      for (const f of [CATALOG_FILE, CONTAINERS_FILE]) fs.copyFileSync(path.join(BATTLEMAPS_DIR, f), path.join(dir, f));
      fs.copyFileSync(path.join(FIXTURE_MAPS_DIR, 'depot-1.json'), path.join(dir, 'depot-1.json'));
      store = new BattleMapStore(dir);
    });
    afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

    it('saves a version 2 map with its container sprites; portal targets are checked against the files', async () => {
      const first = await store.save(exploreMap({ id: 'ground-floor' }));
      expect(first.issues).toEqual([]);
      expect(first.warnings.map((w) => [w.code, w.params?.reason])).toEqual([['portal_target_missing', 'map']]);
      expect(first.map?.sprites).toEqual(['door-wood', 'door-wood-open', 'safe', 'safe-open', 'wardrobe', 'wardrobe-open']);
      const upstairs = await store.save({
        ...exploreMap({ id: 'floor-2', containers: [] }),
        entries: [{ id: 'stairs', x: 6, y: 4 }],
        portals: [{ id: 'down', x: 6, y: 4, w: 1, h: 1, to: { map: 'ground-floor', entry: 'south' } }],
      });
      expect(upstairs.warnings).toEqual([]);
      // Now the first map's portal has its target.
      expect((await store.validate(await store.read('ground-floor'))).warnings).toEqual([]);
      // depot-1 (version 1) has no entries: a portal into it gets a warning.
      expect((await store.validate(withPortal({ to: { map: 'depot-1', entry: 'gate' } }))).warnings.map((w) => w.params?.reason)).toEqual(['entry']);
      const back = await store.read('ground-floor');
      await store.save(back);
      expect(store.fileOf('ground-floor')).toBe(path.join(dir, 'ground-floor.json'));
      expect(fs.readFileSync(path.join(dir, 'ground-floor.json'), 'utf8')).toBe(serializeBattleMap(first.map!));
    });

    it('the container catalog is not a map, and its id is reserved', async () => {
      expect((await store.list()).map((m) => m.id)).toEqual(['depot-1', 'floor-2', 'ground-floor']);
      expect(() => store.fileOf('containers')).toThrow('invalid_map_id');
      expect((await store.containers()).containers.map((c) => c.id)).toEqual(containers.containers.map((c) => c.id));
      // A folder without containers.json has no container types.
      const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'battlemaps-bare-'));
      fs.copyFileSync(path.join(BATTLEMAPS_DIR, CATALOG_FILE), path.join(bare, CATALOG_FILE));
      expect((await new BattleMapStore(bare).containers()).containers).toEqual([]);
      fs.rmSync(bare, { recursive: true, force: true });
    });
  });
});

describe('container catalog and loot tables', () => {
  const entry = containers.containers[0];
  const one = (patch: object) => ({ version: 1, containers: [{ ...entry, ...patch }] });
  const issueCodes = (r: { issues: MapIssue[] }) => r.issues.map((i) => i.code);

  it('containers.json has containers of different sizes and rarities, each with a known loot table', () => {
    const list = containers.containers;
    expect(list.length).toBeGreaterThanOrEqual(5);
    expect(new Set(list.map((c) => `${c.footprint.w}x${c.footprint.h}`))).toEqual(new Set(['1x1', '2x1', '1x2']));
    expect(new Set(list.map((c) => c.rarity)).size).toBeGreaterThanOrEqual(3);
    for (const c of list) {
      expect(Object.keys(loot.tables), c.id).toContain(c.lootTable);
      expect(c.sprite.startsWith('/art/battle/objects/'), c.id).toBe(true);
      expect(c.sprite.endsWith(`/${c.id}.webp`), c.id).toBe(true);
      expect(c.openSprite.startsWith('/art/battle/objects/'), c.id).toBe(true);
      expect(c.openSprite.endsWith(`/${c.id}-open.webp`), c.id).toBe(true);
    }
    expect(list.filter((c) => c.lockDefault).length).toBeGreaterThan(0);
    expect(Object.keys(loot.tables).length).toBeGreaterThanOrEqual(2);
  });

  it('passable is false when absent', () => {
    const { passable: _p, ...rest } = entry;
    const r = validateContainerCatalog({ version: 1, containers: [rest] }, loot);
    expect(r.ok && r.catalog.containers[0].passable).toBe(false);
  });

  it('refuses a 2x2 container, an unknown rarity, an unknown loot table, a duplicate id and a bad default lock', () => {
    expect(issueCodes(validateContainerCatalog(one({ footprint: { w: 2, h: 2 } }), loot))).toEqual(['container_size']);
    expect(issueCodes(validateContainerCatalog(one({ footprint: { w: 3, h: 1 } }), loot))).toEqual(['container_size']);
    expect(issueCodes(validateContainerCatalog(one({ rarity: 'mythic' }), loot))).toEqual(['schema']);
    expect(issueCodes(validateContainerCatalog(one({ lootTable: 'dragon-hoard' }), loot))).toEqual(['unknown_loot_table']);
    // Without the tables the name is not checked.
    expect(validateContainerCatalog(one({ lootTable: 'dragon-hoard' })).ok).toBe(true);
    expect(issueCodes(validateContainerCatalog({ version: 1, containers: [entry, entry] }, loot))).toEqual(['duplicate_id']);
    expect(issueCodes(validateContainerCatalog(one({ lockDefault: { dc: 15, methods: ['key'] } }), loot))).toEqual(['invalid_lock']);
    expect(issueCodes(validateContainerCatalog(one({ sprite: 'safe.png' }), loot))).toEqual(['schema']);
  });

  it('loot tables: rolls, weights and rarity bands are checked', () => {
    const table = loot.tables.household;
    const tables = (patch: object) => ({ version: 1, tables: { t: { ...table, ...patch } } });
    expect(validateLootTables(tables({})).ok).toBe(true);
    expect(issueCodes(validateLootTables(tables({ rolls: { min: 3, max: 1 } })))).toEqual(['loot_rolls']);
    expect(issueCodes(validateLootTables(tables({ weights: { food: 0 } })))).toEqual(['loot_weights']);
    expect(issueCodes(validateLootTables(tables({ rarity: { min: 'rare', max: 'common' } })))).toEqual(['loot_rarity']);
    expect(issueCodes(validateLootTables(tables({ weights: { gold: 3 } })))).toEqual(['schema']);
    expect(issueCodes(validateLootTables(tables({ rarity: { min: 'common', max: 'mythic' } })))).toEqual(['schema']);
    expect(issueCodes(validateLootTables(tables({ rolls: { min: 0, max: 11 } })))).toEqual(['schema']);
  });
});

describe('location graph', () => {
  const graphMap = (id: string, entries: string[], ...portals: [string, string, string][]): GraphMap => ({
    id,
    entries,
    portals: portals.map(([pid, map, entry]) => ({ id: pid, to: { map, entry } })),
  });
  const building = { id: 'admin', maps: ['yard', 'admin-1', 'admin-2'], startMap: 'yard', startEntry: 'gate' };
  const maps = new Map<string, GraphMap | null>([
    ['yard', graphMap('yard', ['gate', 'door'], ['to-hall', 'admin-1', 'front'])],
    ['admin-1', graphMap('admin-1', ['front', 'stairs-up'], ['out', 'yard', 'door'], ['up', 'admin-2', 'stairs-down'])],
    ['admin-2', graphMap('admin-2', ['stairs-down'], ['down', 'admin-1', 'stairs-up'])],
  ]);

  it('a building whose every floor is reachable from the yard is fine', () => {
    expect(checkLocationGraph(building, maps)).toEqual({
      locationId: 'admin',
      ok: true,
      missingMaps: [],
      startEntryMissing: false,
      unreachableMaps: [],
      missingTargets: [],
    });
  });

  it('a map no portal leads to is unreachable (one-way portals count one way)', () => {
    const noStairs = new Map(maps).set('admin-1', graphMap('admin-1', ['front', 'stairs-up'], ['out', 'yard', 'door']));
    const r = checkLocationGraph(building, noStairs);
    expect(r).toMatchObject({ ok: false, unreachableMaps: ['admin-2'], missingTargets: [] });
  });

  it('portals to a map outside the location, to a map without a file and to a missing entry', () => {
    const broken = new Map(maps)
      .set('yard', graphMap('yard', ['gate'], ['to-hall', 'admin-1', 'front'], ['sewer', 'sewer-1', 'hatch']))
      .set('admin-1', graphMap('admin-1', ['front'], ['up', 'admin-2', 'stairs-down'], ['roof', 'admin-2', 'roof']))
      .set('admin-2', null);
    const r = checkLocationGraph(building, broken);
    expect(r.ok).toBe(false);
    expect(r.missingMaps).toEqual(['admin-2']);
    expect(r.unreachableMaps).toEqual([]);
    expect(r.missingTargets).toEqual([
      { map: 'yard', portal: 'sewer', to: { map: 'sewer-1', entry: 'hatch' }, reason: 'outside' },
      { map: 'admin-1', portal: 'up', to: { map: 'admin-2', entry: 'stairs-down' }, reason: 'map' },
      { map: 'admin-1', portal: 'roof', to: { map: 'admin-2', entry: 'roof' }, reason: 'map' },
    ]);
    const noEntry = new Map(maps).set('yard', graphMap('yard', ['gate', 'door'], ['to-hall', 'admin-1', 'lobby']));
    expect(checkLocationGraph(building, noEntry)).toMatchObject({
      unreachableMaps: ['admin-1', 'admin-2'],
      missingTargets: [{ map: 'yard', portal: 'to-hall', to: { map: 'admin-1', entry: 'lobby' }, reason: 'entry' }],
    });
  });

  it('a start entry that the start map does not have; a missing start map leaves everything unreachable', () => {
    expect(checkLocationGraph({ ...building, startEntry: 'roof' }, maps)).toMatchObject({ ok: false, startEntryMissing: true, unreachableMaps: [] });
    const r = checkLocationGraph(building, new Map(maps).set('yard', null));
    expect(r).toMatchObject({ missingMaps: ['yard'], startEntryMissing: false, unreachableMaps: ['admin-1', 'admin-2'] });
  });
});

describe('locations: the mode', () => {
  const raw = loadRawContent();
  const balance = loadBalance();
  const errorsOf = (patch: object) => validateContent(buildContent({ ...raw, locations: raw.locations.map((l, i) => (i === 2 ? { ...l, ...patch } : l)) }, balance));

  it('the depot is the one map location (step 7); every other one stays in the plan mode without mode fields in the file', () => {
    expect(raw.locations.length).toBe(12);
    expect(raw.locations.filter((l) => l.mode === 'map').map((l) => l.id)).toEqual(['depot']);
    expect(raw.locations.find((l) => l.id === 'depot')).toMatchObject({ maps: ['depot-yard', 'depot-hall', 'depot-office'], startMap: 'depot-yard', startEntry: 'entry-zone' });
    const file = readJson(path.join(CONTENT_DIR, 'locations.json')) as { locations: { id: string }[] };
    expect(file.locations.filter((l) => 'mode' in l || 'maps' in l).map((l) => l.id)).toEqual(['depot']);
    expect(validateContent(buildContent(raw, balance))).toEqual([]);
  });

  it('the content API carries the mode; everything else about the locations is unchanged', () => {
    const view = buildContentView(buildContent(raw, balance));
    expect(view.locations.map((l) => l.mode)).toEqual(raw.locations.map((l) => (l.id === 'depot' ? 'map' : 'plan')));
    expect(view.locations.map(({ mode: _m, ...rest }) => rest)).toEqual(raw.locations.map((l) => ({ id: l.id, kind: l.kind, type: l.type, danger: l.danger, x: l.x, y: l.y, icon: l.icon })));
  });

  it('the map mode needs maps, a start map among them and a start entry; the plan ignores those fields', () => {
    const id = raw.locations[2].id;
    expect(errorsOf({ mode: 'map', maps: ['yard'], startMap: 'yard', startEntry: 'gate' })).toEqual([]);
    expect(errorsOf({ mode: 'map', maps: [], startMap: 'yard', startEntry: 'gate' })).toEqual([
      `location ${id}: the map mode needs maps`,
      `location ${id}: startMap must be one of maps`,
    ]);
    expect(errorsOf({ mode: 'map', maps: ['yard', 'yard'], startMap: 'yard', startEntry: 'gate' })).toEqual([`location ${id}: a map is listed twice`]);
    expect(errorsOf({ mode: 'map', maps: ['yard'], startMap: 'hall' })).toEqual([`location ${id}: startMap must be one of maps`, `location ${id}: the map mode needs startEntry`]);
    expect(errorsOf({ mode: 'plan', maps: [], startMap: 'hall' })).toEqual([]);
  });

  it('the loader fills in the plan mode and refuses a malformed mode', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'content-mode-'));
    try {
      for (const f of fs.readdirSync(CONTENT_DIR)) if (f.endsWith('.json')) fs.copyFileSync(path.join(CONTENT_DIR, f), path.join(dir, f));
      const file = readJson(path.join(dir, 'locations.json')) as { locations: Record<string, unknown>[] };
      file.locations[2] = { ...file.locations[2], mode: 'map', maps: ['yard'], startMap: 'yard', startEntry: 'gate' };
      fs.writeFileSync(path.join(dir, 'locations.json'), JSON.stringify(file));
      expect(loadRawContent(dir).locations[2]).toMatchObject({ mode: 'map', maps: ['yard'], startMap: 'yard', startEntry: 'gate' });
      expect(loadRawContent(dir).locations[3].mode).toBe('plan');
      file.locations[2] = { ...file.locations[2], mode: 'tunnel' };
      fs.writeFileSync(path.join(dir, 'locations.json'), JSON.stringify(file));
      expect(() => loadRawContent(dir)).toThrow(/locations\.json/);
      file.locations[2] = { ...file.locations[2], mode: 'map', maps: ['../yard'] };
      fs.writeFileSync(path.join(dir, 'locations.json'), JSON.stringify(file));
      expect(() => loadRawContent(dir)).toThrow(/maps/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('dev API: containers and the location graph', () => {
  let dir: string;
  let on: Server;
  let off: Server;
  const raw = loadRawContent();
  const mapped: RawContent = {
    ...raw,
    locations: raw.locations.map((l) => (l.id === 'depot' ? { ...l, mode: 'map', maps: ['yard', 'hall'], startMap: 'yard', startEntry: 'gate' } : l)),
  };
  const listen = (app: Awaited<ReturnType<typeof createServer>>) =>
    new Promise<Server>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
  const get = async (s: Server, p: string) => {
    const res = await fetch(`http://localhost:${(s.address() as AddressInfo).port}/api/dev/battlemaps${p}`);
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'battlemaps-graph-'));
    for (const f of [CATALOG_FILE, CONTAINERS_FILE]) fs.copyFileSync(path.join(BATTLEMAPS_DIR, f), path.join(dir, f));
    const store = new BattleMapStore(dir);
    // The yard leads into the hall, but the hall has no way back and its second portal leads nowhere.
    await store.save({ ...exploreMap({ id: 'yard' }), entries: [{ id: 'gate', x: 1, y: 2 }], portals: [{ id: 'in', x: 6, y: 4, w: 1, h: 1, to: { map: 'hall', entry: 'door' } }] });
    await store.save({ ...exploreMap({ id: 'hall' }), entries: [{ id: 'door', x: 1, y: 2 }], portals: [{ id: 'cellar', x: 6, y: 4, w: 1, h: 1, to: { map: 'hall', entry: 'cellar' } }] });
    expect(raw.locations.some((l) => l.id === 'depot')).toBe(true);
    on = await listen(await createServer(createMemoryRepositories(mapped), { jwtSecret: 'test', battleMapsDir: dir }));
    off = await listen(await createServer(createMemoryRepositories(mapped), { jwtSecret: 'test', battleMapsDir: null }));
  });
  afterAll(() => {
    for (const s of [on, off]) {
      s.closeAllConnections();
      s.close();
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('GET /containers gives the container catalog', async () => {
    const r = await get(on, '/containers');
    expect(r.status).toBe(200);
    expect((r.body.catalog as ContainerCatalog).containers.map((c) => c.id)).toEqual(containers.containers.map((c) => c.id));
  });

  it('GET /graph/:locationId checks a map-mode location; a plan location has no graph; an unknown one is 404', async () => {
    const r = await get(on, '/graph/depot');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      locationId: 'depot',
      mode: 'map',
      graph: {
        locationId: 'depot',
        ok: false,
        missingMaps: [],
        startEntryMissing: false,
        unreachableMaps: [],
        missingTargets: [{ map: 'hall', portal: 'cellar', to: { map: 'hall', entry: 'cellar' }, reason: 'entry' }],
      },
      // What the editor's graph window draws from.
      maps: {
        yard: { id: 'yard', entries: ['gate'], portals: [{ id: 'in', to: { map: 'hall', entry: 'door' } }] },
        hall: { id: 'hall', entries: ['door'], portals: [{ id: 'cellar', to: { map: 'hall', entry: 'cellar' } }] },
      },
      startMap: 'yard',
      startEntry: 'gate',
    });
    expect((await get(on, '/graph/north')).body).toEqual({ locationId: 'north', mode: 'plan', graph: null });
    expect((await get(on, '/graph/atlantis')).status).toBe(404);
    // A map with errors counts as missing.
    fs.writeFileSync(path.join(dir, 'hall.json'), '{ broken');
    expect(((await get(on, '/graph/depot')).body.graph as { missingMaps: string[] }).missingMaps).toEqual(['hall']);
  });

  const post = async (s: Server, p: string, body: unknown) => {
    const res = await fetch(`http://localhost:${(s.address() as AddressInfo).port}/api/dev/battlemaps${p}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  it('GET /locations lists every location with its mode (for the graph window)', async () => {
    const r = await get(on, '/locations');
    expect(r.status).toBe(200);
    const list = r.body.locations as { id: string; mode: string; maps: string[] }[];
    expect(list).toHaveLength(raw.locations.length);
    expect(list.find((l) => l.id === 'depot')).toEqual({ id: 'depot', mode: 'map', maps: ['yard', 'hall'], startMap: 'yard', startEntry: 'gate' });
    expect(list.find((l) => l.id === 'north')).toMatchObject({ mode: 'plan', maps: [] });
  });

  it('POST /graph checks any maps of the folder as a location; a bad body is 400', async () => {
    // The yard alone (the hall file was broken by the test above): its portal into the hall leads outside the set.
    const r = await post(on, '/graph', { maps: ['yard'], startMap: 'yard', startEntry: 'gate' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ locationId: null, mode: 'map', startMap: 'yard', graph: { unreachableMaps: [], missingMaps: [] } });
    expect((r.body.graph as { missingTargets: { reason: string }[] }).missingTargets.map((m) => m.reason)).toEqual(['outside']);
    expect((await post(on, '/graph', { maps: [], startMap: 'hall', startEntry: 'door' })).status).toBe(400);
    expect((await post(on, '/graph', { maps: ['hall'], startMap: 'hall', startEntry: 'door', extra: 1 })).status).toBe(400);
  });

  it('POST /validate checks a map without saving it', async () => {
    const good = await post(on, '/validate', { ...exploreMap({ id: 'draft' }), portals: [] });
    expect(good.status).toBe(200);
    expect(good.body.issues).toEqual([]);
    const bad = await post(on, '/validate', exploreMap({ id: 'draft', containers: [{ id: 'c1', type: 'safe', x: 0, y: 5, rot: 0 }, { id: 'c1', type: 'safe', x: 1, y: 5, rot: 0 }] }));
    expect((bad.body.issues as MapIssue[]).map((i) => i.code)).toContain('duplicate_id');
    expect(fs.existsSync(path.join(dir, 'draft.json'))).toBe(false);
  });

  it('without the switch (and so in production) every route is 404', async () => {
    for (const p of ['/containers', '/graph/depot', '/locations']) expect((await get(off, p)).status, p).toBe(404);
    expect((await post(off, '/graph', { maps: ['hall'], startMap: 'hall', startEntry: 'door' })).status).toBe(404);
    expect((await post(off, '/validate', exploreMap())).status).toBe(404);
  });
});
