/**
 * Editing operations of the battle map editor (/dev/editor) as pure functions: each returns a new map and never
 * changes its input, so the editor keeps old states for undo. An operation that cannot apply returns the same map
 * object (the editor then adds no undo step).
 */
import {
  autoWallId,
  BATTLEMAP_VERSION,
  catalogIndex,
  isAutoWall,
  fitsInMap,
  footprint,
  inBounds,
  NO_CONTAINERS,
  objectAt,
  type BattleCatalog,
  type BattleMap,
  type ContainerCatalog,
  type MapObject,
  type Point,
  type Rot,
  type ZoneName,
} from './core';
import { partAt, pruneParts, removePartsAt, spawnOfGroup } from './parts';

export function createMap(opts: { id: string; name: string; width: number; height: number; texture: string; tags?: string[] }): BattleMap {
  return {
    version: BATTLEMAP_VERSION,
    id: opts.id,
    name: opts.name,
    tags: opts.tags ?? [],
    width: opts.width,
    height: opts.height,
    ground: Array.from({ length: opts.height }, () => Array.from({ length: opts.width }, () => opts.texture)),
    objects: [],
    cells: [],
    zones: { playerStart: [], enemySpawn: [], exit: [] },
  };
}

/** Texture brush: one cell. */
export function paintCell(map: BattleMap, x: number, y: number, texture: string): BattleMap {
  if (!inBounds(map, x, y) || map.ground[y][x] === texture) return map;
  const ground = map.ground.map((row, ry) => (ry === y ? row.map((t, rx) => (rx === x ? texture : t)) : row));
  return { ...map, ground };
}

/** Fill: the connected area of the same texture (side neighbours) around the cell gets the new texture. */
export function floodFill(map: BattleMap, x: number, y: number, texture: string): BattleMap {
  if (!inBounds(map, x, y)) return map;
  const from = map.ground[y][x];
  if (from === texture) return map;
  const ground = map.ground.map((row) => [...row]);
  const stack: Point[] = [{ x, y }];
  while (stack.length) {
    const p = stack.pop()!;
    if (!inBounds(map, p.x, p.y) || ground[p.y][p.x] !== from) continue;
    ground[p.y][p.x] = texture;
    stack.push({ x: p.x + 1, y: p.y }, { x: p.x - 1, y: p.y }, { x: p.x, y: p.y + 1 }, { x: p.x, y: p.y - 1 });
  }
  return { ...map, ground };
}

/** Puts a catalog object with its top-left corner on the cell; refused when it is unknown or does not fit. */
export function placeObject(map: BattleMap, catalog: BattleCatalog, id: string, x: number, y: number, rot: Rot = 0): BattleMap {
  const def = catalogIndex(catalog).objects.get(id);
  if (!def) return map;
  const obj: MapObject = def.openable ? { id, x, y, rot, open: false } : { id, x, y, rot };
  if (!fitsInMap(map, obj, def)) return map;
  return { ...map, objects: [...map.objects, obj] };
}

/**
 * Wall brush: an auto-tiled wall of the style (`wall-<style>-auto`) on the cell. A wall of another style there is
 * replaced; a cell taken by any other object or a container is left alone (the brush never stacks things), and so
 * is a cell that already has this wall. Its look follows from the neighbours when it is drawn (./autotile).
 */
export function placeWall(map: BattleMap, catalog: BattleCatalog, style: string, x: number, y: number, containers: ContainerCatalog = NO_CONTAINERS): BattleMap {
  const id = autoWallId(style);
  if (!inBounds(map, x, y) || !catalogIndex(catalog).objects.has(id)) return map;
  const at = objectAt(map, catalog, x, y);
  if (at >= 0) {
    const here = map.objects[at];
    if (here.id === id || !isAutoWall(here.id)) return map;
    return replaceObject(map, at, { id, x, y, rot: 0 });
  }
  if (partAt(map, catalog, containers, x, y)?.kind === 'container') return map;
  return { ...map, objects: [...map.objects, { id, x, y, rot: 0 }] };
}

/** Keeps the whole (rotated) footprint inside the map by shifting the corner back from the right and bottom edges. */
function clampInto(map: BattleMap, catalog: BattleCatalog, obj: MapObject): MapObject {
  const def = catalogIndex(catalog).objects.get(obj.id);
  if (!def) return obj;
  const { w, h } = footprint(def, obj.rot);
  return { ...obj, x: Math.max(0, Math.min(obj.x, map.width - w)), y: Math.max(0, Math.min(obj.y, map.height - h)) };
}

function replaceObject(map: BattleMap, index: number, obj: MapObject): BattleMap {
  return { ...map, objects: map.objects.map((o, i) => (i === index ? obj : o)) };
}

/** Rotates by 90 degrees clockwise around the top-left corner (any object may turn); stays inside the map. */
export function rotateObject(map: BattleMap, catalog: BattleCatalog, index: number): BattleMap {
  const obj = map.objects[index];
  if (!obj) return map;
  const rot = ((obj.rot + 90) % 360) as Rot;
  return replaceObject(map, index, clampInto(map, catalog, { ...obj, rot }));
}

/** Moves the object so that its top-left corner lands on the cell (clamped to the map). */
export function moveObject(map: BattleMap, catalog: BattleCatalog, index: number, x: number, y: number): BattleMap {
  const obj = map.objects[index];
  if (!obj || (obj.x === x && obj.y === y)) return map;
  const moved = clampInto(map, catalog, { ...obj, x, y });
  if (moved.x === obj.x && moved.y === obj.y) return map;
  return replaceObject(map, index, moved);
}

export function removeObject(map: BattleMap, index: number): BattleMap {
  if (!map.objects[index]) return map;
  return { ...map, objects: map.objects.filter((_, i) => i !== index) };
}

/** Initial state of an openable object (door, gate, window): open or closed. */
export function toggleOpen(map: BattleMap, catalog: BattleCatalog, index: number): BattleMap {
  const obj = map.objects[index];
  if (!obj || !catalogIndex(catalog).objects.get(obj.id)?.openable) return map;
  return replaceObject(map, index, { ...obj, open: !obj.open });
}

/**
 * Eraser: everything on the cell except the ground (the objects covering it, zone marks, the cell override) and the
 * exploration parts that touch it (an entry on it, a portal or a container covering it).
 */
export function eraseCell(map: BattleMap, catalog: BattleCatalog, x: number, y: number, containers: ContainerCatalog = NO_CONTAINERS): BattleMap {
  let next = removePartsAt(map, containers, x, y);
  for (let i = objectAt(next, catalog, x, y); i >= 0; i = objectAt(next, catalog, x, y)) next = removeObject(next, i);
  const here = (p: Point) => p.x === x && p.y === y;
  const zones = {
    playerStart: next.zones.playerStart.filter((p) => !here(p)),
    enemySpawn: next.zones.enemySpawn.filter((p) => !here(p)),
    exit: next.zones.exit.filter((p) => !here(p)),
  };
  const cells = next.cells.filter((c) => !here(c));
  const changed =
    next !== map ||
    cells.length !== map.cells.length ||
    (Object.keys(zones) as ZoneName[]).some((z) => zones[z].length !== map.zones[z].length);
  return changed ? { ...next, zones, cells } : map;
}

/**
 * Zone tools: a click on an empty cell marks it, a click on a marked cell removes the mark. For enemy spawns a
 * click with another group number changes the group instead; a new mark takes the group's behaviour and alert radius.
 */
export function toggleZone(map: BattleMap, zone: ZoneName, x: number, y: number, group = 1): BattleMap {
  if (!inBounds(map, x, y)) return map;
  const here = (p: Point) => p.x === x && p.y === y;
  if (zone === 'enemySpawn') {
    const existing = map.zones.enemySpawn.find(here);
    const rest = map.zones.enemySpawn.filter((p) => !here(p));
    const enemySpawn = existing && existing.group === group ? rest : [...rest, spawnOfGroup(map, x, y, group)];
    return { ...map, zones: { ...map.zones, enemySpawn } };
  }
  const list = map.zones[zone];
  const next = list.some(here) ? list.filter((p) => !here(p)) : [...list, { x, y }];
  return { ...map, zones: { ...map.zones, [zone]: next } };
}

/** New id and/or name of the map (the "Map" tab); the same map when nothing changes. */
export function setMapInfo(map: BattleMap, info: { id?: string; name?: string }): BattleMap {
  const id = info.id ?? map.id;
  const name = info.name ?? map.name;
  return id === map.id && name === map.name ? map : { ...map, id, name };
}

/**
 * New size: the ground is cut or extended with `texture` to the right and at the bottom; objects, containers,
 * portals and entries that no longer fit, zone marks and cell overrides outside the new size are dropped
 * (`resizeLosses` in ./parts counts them first).
 */
export function resizeMap(map: BattleMap, catalog: BattleCatalog, width: number, height: number, texture: string, containers: ContainerCatalog = NO_CONTAINERS): BattleMap {
  if (width === map.width && height === map.height) return map;
  const size = { width, height };
  const index = catalogIndex(catalog);
  const inside = (p: Point) => inBounds(size, p.x, p.y);
  const ground = Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => map.ground[y]?.[x] ?? texture));
  const objects = map.objects.filter((o) => {
    const def = index.objects.get(o.id);
    return def ? fitsInMap(size, o, def) : inside(o);
  });
  const zones = {
    playerStart: map.zones.playerStart.filter(inside),
    enemySpawn: map.zones.enemySpawn.filter(inside),
    exit: map.zones.exit.filter(inside),
  };
  return { ...pruneParts(map, containers, width, height), width, height, ground, objects, cells: map.cells.filter(inside), zones };
}
