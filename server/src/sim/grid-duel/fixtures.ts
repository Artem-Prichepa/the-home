/**
 * Three tiny battle maps for the grid-duel simulator, with their own four-piece catalog: they live here, not in
 * content/battlemaps, so the measurements do not move when the map catalog or the maps of the game change.
 *
 * Symbols: `.` floor, `#` wall (blocks movement and sight, full cover), `c` crate (blocks movement, half cover),
 * `D` / `d` closed / open door, `S` the hero's start, `X` exit (the hero escapes by stepping on it).
 * Enemies stand at fixed cells: `one` for a single enemy, `two` for a pair, about 4 cells from the hero.
 */
import { CATALOG_VERSION, type BattleCatalog, type BattleMap, type MapObject, type MapZones, type Point } from '../../battlemap/core';

export const MAP_IDS = ['open', 'cover', 'corridor'] as const;
export type SimMapId = (typeof MAP_IDS)[number];

export const simCatalog: BattleCatalog = {
  version: CATALOG_VERSION,
  textures: [{ id: 'floor', sprite: '/art/textures/floor.webp', difficult: false }],
  objects: [
    { id: 'wall', footprint: { w: 1, h: 1 }, passable: false, blocksLos: true, cover: 'full', sprite: '/sim/wall.webp' },
    { id: 'crate', footprint: { w: 1, h: 1 }, passable: false, blocksLos: false, cover: 'half', sprite: '/sim/crate.webp' },
    {
      id: 'door',
      footprint: { w: 1, h: 1 },
      passable: false,
      blocksLos: true,
      cover: 'full',
      sprite: '/sim/door.webp',
      openable: true,
      openPassable: true,
      openBlocksLos: false,
      openCover: 'none',
      openSprite: '/sim/door-open.webp',
    },
  ],
};

export interface SimMap {
  map: BattleMap;
  hero: Point;
  /** Where the enemies of a fight stand: the first one alone, the two for a pair. */
  one: Point;
  two: [Point, Point];
}

function mapOf(id: SimMapId, rows: string[]): BattleMap {
  const objects: MapObject[] = [];
  const zones: MapZones = { playerStart: [], enemySpawn: [], exit: [] };
  rows.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      if (ch === '#') objects.push({ id: 'wall', x, y, rot: 0 });
      if (ch === 'c') objects.push({ id: 'crate', x, y, rot: 0 });
      if (ch === 'D' || ch === 'd') objects.push({ id: 'door', x, y, rot: 0, open: ch === 'd' });
      if (ch === 'S') zones.playerStart.push({ x, y });
      if (ch === 'X') zones.exit.push({ x, y });
    }),
  );
  return {
    version: 1,
    id: `sim-${id}`,
    name: `sim ${id}`,
    tags: ['sim'],
    width: rows[0].length,
    height: rows.length,
    ground: rows.map((row) => [...row].map(() => 'floor')),
    objects,
    cells: [],
    zones,
  };
}

/** Bare ground: nothing to hide behind; the exit is the left edge, 6 cells behind the hero. */
const open = mapOf('open', [
  'X.............',
  'X.............',
  'X.............',
  'X.....S.......',
  'X.............',
  'X.............',
  'X.............',
]);

/** The same field with crates: half cover a step away from the hero and near the enemies. */
const cover = mapOf('cover', [
  'X.............',
  'X......c...c..',
  'X......c......',
  'X.....S.......',
  'X......c......',
  'X......c...c..',
  'X.............',
]);

/**
 * A corridor one cell wide (only one enemy can stand next to the hero in it) that opens into a room through an open
 * door the hero stands next to; the only exit is the far end of the corridor.
 */
const corridor = mapOf('corridor', [
  '########......',
  '########......',
  '########......',
  'X.....Sd......',
  '########......',
  '########......',
  '########......',
]);

export const SIM_MAPS: Record<SimMapId, SimMap> = {
  open: { map: open, hero: { x: 6, y: 3 }, one: { x: 10, y: 3 }, two: [{ x: 10, y: 2 }, { x: 10, y: 4 }] },
  cover: { map: cover, hero: { x: 6, y: 3 }, one: { x: 10, y: 3 }, two: [{ x: 10, y: 2 }, { x: 10, y: 4 }] },
  corridor: { map: corridor, hero: { x: 6, y: 3 }, one: { x: 10, y: 3 }, two: [{ x: 10, y: 2 }, { x: 10, y: 4 }] },
};
