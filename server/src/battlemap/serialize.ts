/**
 * The file form of a battle map: a fixed key order and indentation, one ground row / object / mark per line,
 * so that a change in the editor is a small readable diff in Git. `sprites` and `textures` are recomputed here.
 */
import { collectSprites, type BattleCatalog, type BattleMap, type CellOverride, type MapObject, type Point, type SpawnPoint } from './core';

const pick = <T extends object>(obj: T, keys: readonly (keyof T)[]): T => {
  const out = {} as T;
  for (const key of keys) if (obj[key] !== undefined) out[key] = obj[key];
  return out;
};

const OBJECT_KEYS: readonly (keyof MapObject)[] = ['id', 'x', 'y', 'rot', 'open'];
const CELL_KEYS: readonly (keyof CellOverride)[] = ['x', 'y', 'passable', 'cover', 'difficult', 'hazard'];
const POINT_KEYS: readonly (keyof Point)[] = ['x', 'y'];
const SPAWN_KEYS: readonly (keyof SpawnPoint)[] = ['x', 'y', 'group'];

/** The map with keys in the file order and freshly computed `sprites` and `textures`. */
export function normalizeBattleMap(map: BattleMap, catalog: BattleCatalog): BattleMap {
  const { sprites, textures } = collectSprites(map, catalog);
  return {
    version: map.version,
    id: map.id,
    name: map.name,
    tags: [...map.tags],
    width: map.width,
    height: map.height,
    ground: map.ground.map((row) => [...row]),
    objects: map.objects.map((o) => pick(o, OBJECT_KEYS)),
    cells: map.cells.map((c) => pick(c, CELL_KEYS)),
    zones: {
      playerStart: map.zones.playerStart.map((p) => pick(p, POINT_KEYS)),
      enemySpawn: map.zones.enemySpawn.map((p) => pick(p, SPAWN_KEYS)),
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

/** JSON text of a normalized map (see normalizeBattleMap), ending with a newline. */
export function serializeBattleMap(map: BattleMap): string {
  const m = map as unknown as Record<string, Json>;
  const body: string[] = [];
  for (const [key, value] of Object.entries(m)) {
    let text: string;
    if (key === 'ground' || key === 'objects' || key === 'cells') text = lines(value as Json[], '  ');
    else if (key === 'zones') {
      const zones = Object.entries(value as Record<string, Json[]>).map(([zone, list]) => `    ${JSON.stringify(zone)}: ${lines(list, '    ')}`);
      text = `{\n${zones.join(',\n')}\n  }`;
    } else text = inline(value);
    body.push(`  ${JSON.stringify(key)}: ${text}`);
  }
  return `{\n${body.join(',\n')}\n}\n`;
}
