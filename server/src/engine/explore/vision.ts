/**
 * What the hero sees on a battle map in exploration, and the fog of war: a cell is unknown, explored (seen once, out of
 * sight now) or visible now. Sight is the grid battle's own line of sight (Bresenham both ways, `blocksLos` of the
 * cells between) over the live grid: doors and windows in their state in the run, containers by their catalog.
 */
import { deriveGrid, inBounds, type BattleMap, type CellInfo, type Point } from '../../battlemap/core';
import { distance, hasLineOfSight } from '../battle/field';
import type { ExplorationLibrary } from './explore';
import { decodeExplored, isObjectOpen, markExplored, type MapRunState } from './state';

/** The map with every openable object as it stands in the run. */
export function liveMap(map: BattleMap, state: MapRunState): BattleMap {
  return { ...map, objects: map.objects.map((o, i) => ({ ...o, open: isObjectOpen(map, state, i) })) };
}

/** The derived grid `[y][x]` right now: closed doors block movement and sight, open ones do not (as in the catalog). */
export function exploreGrid(map: BattleMap, state: MapRunState, library: Pick<ExplorationLibrary, 'catalog' | 'containers'>): CellInfo[][] {
  return deriveGrid(liveMap(map, state), library.catalog, library.containers);
}

/**
 * Cells seen from `from` on this grid: within `radius` (the battle distance: diagonals count 1 and 2 in turn) and with
 * a line of sight. A wall or a closed door is itself visible, what is behind it is not. Row by row, left to right.
 */
export function visibleCells(grid: CellInfo[][], from: Point, radius: number): Point[] {
  const out: Point[] = [];
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  for (let y = Math.max(0, from.y - radius); y <= Math.min(height - 1, from.y + radius); y++) {
    for (let x = Math.max(0, from.x - radius); x <= Math.min(width - 1, from.x + radius); x++) {
      const p = { x, y };
      if (distance(from, p) <= radius && hasLineOfSight(grid, from, p)) out.push(p);
    }
  }
  return out;
}

/** Visible cells of a map for the hero at `from` (the run state gives the doors). */
export function computeVisibility(
  map: BattleMap,
  state: MapRunState,
  from: Point,
  radius: number,
  library: Pick<ExplorationLibrary, 'catalog' | 'containers'>,
): Point[] {
  if (!inBounds(map, from.x, from.y)) return [];
  return visibleCells(exploreGrid(map, state, library), from, radius);
}

/** Adds the visible cells to the explored ones (kept in `state.explored`). */
export function updateExplored(state: MapRunState, map: Pick<BattleMap, 'width' | 'height'>, visible: Iterable<Point>): void {
  markExplored(state, map, visible);
}

/** A set of cells keyed `y * width + x`, for quick look-ups. */
export function cellSet(cells: Iterable<Point>, width: number): Set<number> {
  const set = new Set<number>();
  for (const c of cells) set.add(c.y * width + c.x);
  return set;
}

export function isExplored(state: MapRunState, map: Pick<BattleMap, 'width' | 'height'>, p: Point): boolean {
  return decodeExplored(state.explored, map.width, map.height).some((c) => c.x === p.x && c.y === p.y);
}
