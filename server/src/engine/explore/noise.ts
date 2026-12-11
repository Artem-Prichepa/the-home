/**
 * Noise in exploration: a quick search, forcing a lock and failed lock attempts make a noise with a radius in cells
 * (balance.exploration). The simple model: the radius is counted in cells (Chebyshev: a diagonal step is one cell),
 * walls and closed doors do not muffle it. An enemy on the same map that is out of the hero's sight and within the
 * radius becomes `alerted` and remembers the cell the noise came from; enemies the hero sees are not marked (noticing
 * the hero is a later step), and nothing moves or attacks yet (no enemy AI).
 */
import type { BattleMap, Point } from '../../battlemap/core';
import { heroSheet } from '../hero/stats';
import type { Content, RunState } from '../types';
import { visibleNow } from './explore';
import type { MapRunState } from './state';
import { cellSet } from './vision';

/** The radius of a noise the hero makes, with the specializations' `noise` bonus (negative is quieter, never below 0). */
export function quieter(run: RunState, content: Content, radius: number): number {
  return Math.max(0, radius + heroSheet(run, content).bonuses.noise);
}

/** Chebyshev distance in cells. */
const cells = (a: Point, b: Point): number => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

/**
 * Marks living enemies out of sight (not on `visible`, cell numbers `y * width + x`) within `radius` of `source` as
 * alerted. Returns how many were marked now (a radius of 0 or less is silence).
 */
export function emitNoise(state: MapRunState, source: Point, radius: number, visible: ReadonlySet<number>, width: number): number {
  if (radius <= 0) return 0;
  let marked = 0;
  for (const group of Object.values(state.enemies)) {
    for (const e of group.enemies) {
      if (!e.alive || visible.has(e.y * width + e.x) || cells(source, e) > radius) continue;
      e.alerted = true;
      e.heard = { x: source.x, y: source.y };
      marked++;
    }
  }
  return marked;
}

/** A noise the hero makes where they stand on the current map; what the hero sees now is computed here. */
export function heroNoise(content: Pick<Content, 'balance' | 'exploration'>, map: BattleMap, state: MapRunState, radius: number): number {
  if (radius <= 0) return 0;
  return emitNoise(state, state.player, radius, cellSet(visibleNow(content, map, state), map.width), map.width);
}
