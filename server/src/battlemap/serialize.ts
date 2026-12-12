/**
 * The file form of a battle map: a fixed key order and indentation, one ground row / object / container / mark per
 * line, so that a change in the editor is a small readable diff in Git. `sprites` and `textures` are recomputed here.
 * Every map is written in the current version (a version 1 map becomes version 2 at its first save, with empty
 * `entries`, `portals` and `containers`).
 */
import {
  BATTLEMAP_VERSION,
  collectSprites,
  NO_CONTAINERS,
  type BattleCatalog,
  type BattleMap,
  type CellOverride,
  type ContainerCatalog,
  type Lock,
  type MapContainer,
  type MapEntry,
  type MapObject,
  type MapPortal,
  type MapRoof,
  type PlacedItem,
  type Point,
  type SpawnPoint,
} from './core';

const pick = <T extends object>(obj: T, keys: readonly (keyof T)[]): T => {
  const out = {} as T;
  for (const key of keys) if (obj[key] !== undefined) out[key] = obj[key];
  return out;
};

const LOCK_KEYS: readonly (keyof Lock)[] = ['dc', 'methods', 'keyId'];
const OBJECT_KEYS: readonly (keyof MapObject)[] = ['id', 'uid', 'x', 'y', 'rot', 'open', 'lock'];
const ENTRY_KEYS: readonly (keyof MapEntry)[] = ['id', 'x', 'y'];
const PORTAL_KEYS: readonly (keyof MapPortal)[] = ['id', 'x', 'y', 'w', 'h', 'to', 'label', 'lock'];
const CONTAINER_KEYS: readonly (keyof MapContainer)[] = ['id', 'type', 'x', 'y', 'rot', 'lock', 'items'];
const PLACED_KEYS: readonly (keyof PlacedItem)[] = ['itemId', 'qty'];
const ROOF_KEYS: readonly (keyof MapRoof)[] = ['id', 'x', 'y', 'w', 'h', 'texture'];
const CELL_KEYS: readonly (keyof CellOverride)[] = ['x', 'y', 'passable', 'blocksLos', 'cover', 'difficult', 'hazard'];
const POINT_KEYS: readonly (keyof Point)[] = ['x', 'y'];
const SPAWN_KEYS: readonly (keyof SpawnPoint)[] = ['x', 'y', 'group', 'behavior', 'alertRadius', 'patrol'];

/** A copy with the lock (when there is one) in the file order too. */
const withLock = <T extends { lock?: Lock }>(item: T): T => (item.lock ? { ...item, lock: pick(item.lock, LOCK_KEYS) } : item);

/**
 * Every object gets a `uid`: the ones it has stay, an object without one gets `<catalog id>-<n>` with the smallest n
 * not taken on this map (in the order of the objects, so the result never depends on anything else).
 */
export function assignObjectUids(objects: readonly MapObject[]): MapObject[] {
  const taken = new Set(objects.flatMap((o) => (o.uid ? [o.uid] : [])));
  return objects.map((o) => {
    if (o.uid) return o;
    let n = 1;
    while (taken.has(`${o.id}-${n}`)) n++;
    const uid = `${o.id}-${n}`;
    taken.add(uid);
    return { ...o, uid };
  });
}

/** The map with keys in the file order, in the current version, and freshly computed `sprites` and `textures`. */
export function normalizeBattleMap(map: BattleMap, catalog: BattleCatalog, containers: ContainerCatalog = NO_CONTAINERS): BattleMap {
  const { sprites, textures } = collectSprites(map, catalog, containers);
  return {
    version: BATTLEMAP_VERSION,
    id: map.id,
    name: map.name,
    tags: [...map.tags],
    width: map.width,
    height: map.height,
    ground: map.ground.map((row) => [...row]),
    objects: assignObjectUids(map.objects).map((o) => pick(withLock(o), OBJECT_KEYS)),
    entries: (map.entries ?? []).map((e) => pick(e, ENTRY_KEYS)),
    portals: (map.portals ?? []).map((p) => pick(withLock({ ...p, w: p.w ?? 1, h: p.h ?? 1, to: { map: p.to.map, entry: p.to.entry } }), PORTAL_KEYS)),
    containers: (map.containers ?? []).map((c) => pick(withLock(c.items ? { ...c, items: c.items.map((l) => pick(l, PLACED_KEYS)) } : c), CONTAINER_KEYS)),
    // Only a map with roofs has the field: every other map keeps its file exactly as before.
    ...(map.roofs?.length ? { roofs: map.roofs.map((r) => pick(r, ROOF_KEYS)) } : {}),
    cells: map.cells.map((c) => pick(c, CELL_KEYS)),
    zones: {
      playerStart: map.zones.playerStart.map((p) => pick(p, POINT_KEYS)),
      enemySpawn: map.zones.enemySpawn.map((p) => pick(p.patrol ? { ...p, patrol: p.patrol.map((q) => pick(q, POINT_KEYS)) } : p, SPAWN_KEYS)),
      exit: map.zones.exit.map((p) => pick(p, POINT_KEYS)),
    },
    sprites,
    textures,
  };
}

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

const inline = (value: Json): string => {
  if (Array.isArray(value)) return `[${value.map(inline).join(', ')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}: ${inline(v)}`);
    return entries.length ? `{ ${entries.join(', ')} }` : '{}';
  }
  return JSON.stringify(value);
};

/** A list with one inline item per line. */
const lines = (items: Json[], indent: string): string =>
  items.length ? `[\n${items.map((item) => `${indent}  ${inline(item)}`).join(',\n')}\n${indent}]` : '[]';

/** Top-level lists written one item per line. */
const LISTS = new Set(['ground', 'objects', 'entries', 'portals', 'containers', 'roofs', 'cells']);

/** JSON text of a normalized map (see normalizeBattleMap), ending with a newline. */
export function serializeBattleMap(map: BattleMap): string {
  const m = map as unknown as Record<string, Json>;
  const body: string[] = [];
  for (const [key, value] of Object.entries(m)) {
    let text: string;
    if (LISTS.has(key)) text = lines(value as Json[], '  ');
    else if (key === 'zones') {
      const zones = Object.entries(value as Record<string, Json[]>).map(([zone, list]) => `    ${JSON.stringify(zone)}: ${lines(list, '    ')}`);
      text = `{\n${zones.join(',\n')}\n  }`;
    } else text = inline(value);
    body.push(`  ${JSON.stringify(key)}: ${text}`);
  }
  return `{\n${body.join(',\n')}\n}\n`;
}
