/**
 * Walking cell by cell on a map of a `map` location. The server finds the way (the grid battle's Dijkstra, with
 * diagonal steps) over the real live map: closed doors and solid objects stop it, open doors and portals do not,
 * containers by their catalog; a cell the hero has not seen yet does not stop the way. Then the hero walks it one cell
 * at a time: each cell costs game time (spent by the caller through the usual clock, so hunger and the living world go
 * on), moves the hero, and lifts the fog. The walk stops on arrival, on a portal, when a new enemy comes into sight,
 * when the next cell cannot be entered, when the time of one request runs out, or when the world interrupts.
 */
import { inBounds, type BattleMap, type CellInfo, type Point } from '../../battlemap/core';
import { costMap, pathTo, stepCost, touching } from '../battle/field';
import { GameError, type Content, type RunState } from '../types';
import { enemiesOn, enemyAt } from './enemies';
import { activeExploration, currentExploration, lookAround, visibleNow } from './explore';
import type { MapRunState } from './state';
import { cellSet, exploreGrid, isExplored } from './vision';

export const STOP_REASONS = ['arrived', 'portal', 'enemy_spotted', 'blocked', 'time_cap', 'interrupted'] as const;
export type StopReason = (typeof STOP_REASONS)[number];

export interface MoveResult {
  from: Point;
  /** Where the hero stands now. */
  to: Point;
  /** Cells entered, in order (the start cell is not in it). */
  path: Point[];
  /** Game minutes spent. */
  minutes: number;
  stop: StopReason;
  /** A new enemy came into sight (the walk stopped for it); no fight starts in this step. */
  spotted: boolean;
}

/** Spends game minutes and returns how many actually passed (fewer when something stopped the clock). */
export type SpendTime = (minutes: number) => number;

/** Game minutes to enter a cell: `minutesPerCell`, times `difficultMultiplier` on difficult ground; diagonals cost the same. */
export function cellMinutes(cell: CellInfo, cfg: Content['balance']['exploration']): number {
  return cfg.minutesPerCell * (cell.difficult ? cfg.difficultMultiplier : 1);
}

const enterable = (grid: CellInfo[][], p: Point): boolean => Number.isFinite(stepCost(grid[p.y]?.[p.x], { difficultCost: 1 }));

/** Whether one step from `a` to its neighbour `b` can be taken now (no corner cutting on a diagonal, no enemy in `b`). */
function canStep(grid: CellInfo[][], state: MapRunState, a: Point, b: Point): boolean {
  if (!touching(a, b) || (a.x === b.x && a.y === b.y)) return false;
  if (!enterable(grid, b) || enemyAt(state, b)) return false;
  if (a.x !== b.x && a.y !== b.y) return enterable(grid, { x: b.x, y: a.y }) && enterable(grid, { x: a.x, y: b.y });
  return true;
}

const enemyKey = (e: { group: number; index: number }) => `${e.group}:${e.index}`;

function onPortal(map: BattleMap, p: Point): boolean {
  return (map.portals ?? []).some((r) => p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h);
}

/**
 * Walks a path (the first cell is where the hero stands) one cell at a time; see the module comment for the stops.
 * Exported for tests: a path planned before the map changed (a door closed on it) stops with `blocked`.
 */
export function walk(run: RunState, content: Content, path: readonly Point[], spend: SpendTime): MoveResult {
  const { map, state } = currentExploration(run, content);
  const cfg = content.balance.exploration;
  const cap = content.balance.time.maxAdvanceMinutes;
  const grid = exploreGrid(map, state, content.exploration!);
  const from = { ...state.player };
  const known = new Set(enemiesOn(state, cellSet(visibleNow(content, map, state), map.width), map.width).map(enemyKey));
  const entered: Point[] = [];
  let minutes = 0;
  const result = (stop: StopReason, spotted = false): MoveResult => ({ from, to: { ...state.player }, path: entered, minutes, stop, spotted });

  if (!path.length || path[0].x !== from.x || path[0].y !== from.y) return result('blocked');
  for (let i = 1; i < path.length; i++) {
    const next = path[i];
    if (!canStep(grid, state, state.player, next)) return result('blocked');
    const cost = cellMinutes(grid[next.y][next.x], cfg);
    if (minutes + cost > cap) return result('time_cap');
    const applied = spend(cost);
    minutes += applied;
    // The time passed, but a scene, a standoff, a fight or death stopped the clock: the hero stays where they were.
    if (applied < cost || run.status !== 'active' || run.mode !== 'plan' || activeExploration(run)?.mapId !== map.id) return result('interrupted');
    state.player = { x: next.x, y: next.y };
    entered.push(state.player);
    const visible = lookAround(content, map, state);
    if (enemiesOn(state, cellSet(visible, map.width), map.width).some((e) => !known.has(enemyKey(e)))) return result('enemy_spotted', true);
    if (onPortal(map, next)) return result('portal');
  }
  return result('arrived');
}

/**
 * Walks to `target`. It must be a cell the hero has seen (explored) where one can stand and no visible enemy stands
 * (`target_unknown_or_blocked`), and a way must exist (`no_path`). The way avoids visible enemies only: the server
 * never plans around what the hero does not know about.
 */
export function moveTo(run: RunState, content: Content, target: Point, spend: SpendTime): MoveResult {
  const { map, state } = currentExploration(run, content);
  const grid = exploreGrid(map, state, content.exploration!);
  const seenEnemies = cellSet(enemiesOn(state, cellSet(visibleNow(content, map, state), map.width), map.width), map.width);
  if (
    !Number.isInteger(target.x) ||
    !Number.isInteger(target.y) ||
    !inBounds(map, target.x, target.y) ||
    !isExplored(state, map, target) ||
    !enterable(grid, target) ||
    seenEnemies.has(target.y * map.width + target.x)
  ) {
    throw new GameError('target_unknown_or_blocked', { x: target.x, y: target.y });
  }
  if (target.x === state.player.x && target.y === state.player.y) return walk(run, content, [state.player], spend);
  const cfg = content.balance.exploration;
  const costs = costMap(grid, state.player, {
    difficultCost: cfg.difficultMultiplier,
    diagonal: true,
    blocked: (x, y) => seenEnemies.has(y * map.width + x),
  });
  const path = pathTo(costs, target);
  if (!path.length) throw new GameError('no_path', { x: target.x, y: target.y });
  return walk(run, content, path, spend);
}
