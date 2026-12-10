/**
 * Geometry of the battlefield on top of the battle-map core: the live grid (objects in their current open/closed
 * state), distances, the cheapest way over passable cells, line of sight and cover. Pure functions.
 */
import { deriveGrid, type BattleMap, type CellInfo, type Cover, type Point } from '../../battlemap/core';
import type { BattleEnv, BattleState } from './types';

export const COVER_RANK: Record<Cover, number> = { none: 0, half: 1, full: 2 };

/** The map with every openable object in its current state. */
export function liveMap(env: Pick<BattleEnv, 'map'>, battle: Pick<BattleState, 'open'>): BattleMap {
  return {
    ...env.map,
    objects: env.map.objects.map((obj, i) => (String(i) in battle.open ? { ...obj, open: battle.open[String(i)] } : obj)),
  };
}

/** The derived grid `[y][x]` right now (opened doors are passable, closed ones are not). */
export function battleGrid(env: Pick<BattleEnv, 'map' | 'catalog' | 'containers'>, battle: Pick<BattleState, 'open'>): CellInfo[][] {
  return deriveGrid(liveMap(env, battle), env.catalog, env.containers);
}

export const samePoint = (a: Point, b: Point): boolean => a.x === b.x && a.y === b.y;

/**
 * Distance for ranges, in cells: diagonals count 1 and 2 in turn (as in PF2e), so it stays close to the real
 * distance on a square grid: max(dx, dy) + floor(min(dx, dy) / 2). Neighbours, diagonal ones too, are at 1.
 */
export function distance(a: Point, b: Point): number {
  const dx = Math.abs(a.x - b.x);
  const dy = Math.abs(a.y - b.y);
  return Math.max(dx, dy) + Math.floor(Math.min(dx, dy) / 2);
}

/** Within one cell in any direction (the eight neighbours or the same cell). */
export const touching = (a: Point, b: Point): boolean => Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1;

// ---------- Movement ----------

/** Moves go to the four side neighbours only, in this fixed order (results never depend on anything else). */
const STEPS: readonly Point[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
];

/** With `diagonal` (exploration): the four diagonal neighbours too, after the side ones. */
const DIAGONALS: readonly Point[] = [
  { x: 1, y: 1 },
  { x: -1, y: 1 },
  { x: 1, y: -1 },
  { x: -1, y: -1 },
];

export interface CostOptions {
  /** Cost of entering a difficult cell (a plain one costs 1). */
  difficultCost: number;
  /** Cells nobody may pass through (opponents). */
  blocked?: (x: number, y: number) => boolean;
  /**
   * Planning only (enemy strategies): a closed door, gate or other object that becomes passable when opened counts
   * as passable at this extra cost. Real moves never pass a closed object.
   */
  closedExtra?: number;
  /**
   * Exploration: diagonal steps too, at the same cost as side steps. A diagonal step never cuts a corner: both side
   * cells it passes between must be enterable. The grid battle moves on side neighbours only.
   */
  diagonal?: boolean;
}

export interface CostMap {
  /** Cheapest cost from the start to every cell, `Infinity` when there is no way. */
  dist: number[][];
  prev: (Point | null)[][];
}

/** Cost of entering a cell, `Infinity` when it cannot be entered. */
export function stepCost(cell: CellInfo | undefined, opts: CostOptions): number {
  if (!cell) return Infinity;
  const base = cell.difficult ? opts.difficultCost : 1;
  if (cell.passable) return base;
  if (opts.closedExtra !== undefined && cell.traversable) return base + opts.closedExtra;
  return Infinity;
}

const canEnter = (grid: CellInfo[][], x: number, y: number, opts: CostOptions): boolean =>
  !opts.blocked?.(x, y) && Number.isFinite(stepCost(grid[y]?.[x], opts));

/**
 * Dijkstra over the four side neighbours (eight with `diagonal`) from `from`. Costs are small integers, so a list
 * of buckets is the queue; cells of one bucket are taken in the order they were reached, which keeps every result deterministic.
 */
export function costMap(grid: CellInfo[][], from: Point, opts: CostOptions): CostMap {
  const dist = grid.map((row) => row.map(() => Infinity));
  const prev: (Point | null)[][] = grid.map((row) => row.map(() => null));
  if (!grid[from.y]?.[from.x]) return { dist, prev };
  dist[from.y][from.x] = 0;
  // A copy: `from` may be a combatant, and paths end up in the battle log.
  const buckets: Point[][] = [[{ x: from.x, y: from.y }]];
  for (let d = 0; d < buckets.length; d++) {
    const bucket = buckets[d];
    if (!bucket) continue;
    for (let i = 0; i < bucket.length; i++) {
      const p = bucket[i];
      if (dist[p.y][p.x] !== d) continue;
      for (const s of opts.diagonal ? [...STEPS, ...DIAGONALS] : STEPS) {
        const nx = p.x + s.x;
        const ny = p.y + s.y;
        if (opts.blocked?.(nx, ny)) continue;
        if (s.x !== 0 && s.y !== 0 && !(canEnter(grid, nx, p.y, opts) && canEnter(grid, p.x, ny, opts))) continue;
        const cost = stepCost(grid[ny]?.[nx], opts);
        if (!Number.isFinite(cost)) continue;
        const nd = d + cost;
        if (nd < dist[ny][nx]) {
          dist[ny][nx] = nd;
          prev[ny][nx] = p;
          (buckets[nd] ??= []).push({ x: nx, y: ny });
        }
      }
    }
  }
  return { dist, prev };
}

/** The way from the start of `map` to `to`, both ends included; empty when `to` cannot be reached. */
export function pathTo(map: CostMap, to: Point): Point[] {
  if (!Number.isFinite(map.dist[to.y]?.[to.x] ?? Infinity)) return [];
  const path: Point[] = [];
  for (let p: Point | null = to; p; p = map.prev[p.y][p.x]) path.push({ x: p.x, y: p.y });
  return path.reverse();
}

// ---------- Line of sight and cover ----------

/** Cells of the Bresenham line from `a` to `b`, both ends included. */
export function lineCells(a: Point, b: Point): Point[] {
  const cells: Point[] = [];
  const dx = Math.abs(b.x - a.x);
  const dy = -Math.abs(b.y - a.y);
  const sx = a.x < b.x ? 1 : -1;
  const sy = a.y < b.y ? 1 : -1;
  let err = dx + dy;
  let { x, y } = a;
  for (;;) {
    cells.push({ x, y });
    if (x === b.x && y === b.y) return cells;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y += sy;
    }
  }
}

const blocks = (grid: CellInfo[][], x: number, y: number): boolean => grid[y]?.[x]?.blocksLos ?? true;

/** The cells a shot along the line passes by: the line between the ends and the two side cells of a diagonal step. */
function lineIsClear(grid: CellInfo[][], line: Point[]): boolean {
  for (let i = 1; i < line.length; i++) {
    const p = line[i - 1];
    const q = line[i];
    if (i < line.length - 1 && blocks(grid, q.x, q.y)) return false;
    // A diagonal step squeezes between two corners: blocked when both side cells block sight.
    if (p.x !== q.x && p.y !== q.y && blocks(grid, q.x, p.y) && blocks(grid, p.x, q.y)) return false;
  }
  return true;
}

/**
 * The line from `a` to `b` that sight can follow, or null. Only cells between the ends count (who stands where
 * does not matter; creatures never block sight). Bresenham is not symmetric, so the line is tried both ways and
 * sight is mutual: if A sees B, B sees A.
 */
export function sightLine(grid: CellInfo[][], a: Point, b: Point): Point[] | null {
  const forward = lineCells(a, b);
  if (lineIsClear(grid, forward)) return forward;
  const back = lineCells(b, a).reverse();
  return lineIsClear(grid, back) ? back : null;
}

export const hasLineOfSight = (grid: CellInfo[][], a: Point, b: Point): boolean => sightLine(grid, a, b) !== null;

/**
 * Cover of a target at `to` against an attack from `from`, or null without line of sight. What counts: the target's
 * own cell and every cell the line passes (side cells of diagonal steps too) that touches the target, except the
 * attacker's cell. The best cover wins. An obstacle next to the attacker or in the middle of the way gives none.
 */
export function coverBetween(grid: CellInfo[][], from: Point, to: Point): Cover | null {
  const line = sightLine(grid, from, to);
  if (!line) return null;
  let best: Cover = grid[to.y][to.x].cover;
  const consider = (x: number, y: number) => {
    if ((x === from.x && y === from.y) || (x === to.x && y === to.y) || !touching({ x, y }, to)) return;
    const cover = grid[y]?.[x]?.cover ?? 'none';
    if (COVER_RANK[cover] > COVER_RANK[best]) best = cover;
  };
  for (let i = 1; i < line.length; i++) {
    const p = line[i - 1];
    const q = line[i];
    consider(q.x, q.y);
    if (p.x !== q.x && p.y !== q.y) {
      consider(q.x, p.y);
      consider(p.x, q.y);
    }
  }
  return best;
}
