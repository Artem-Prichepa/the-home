/**
 * A group of the living world walks into the `map` location the hero is exploring. The old standoff (`encounter`, the
 * clock stopped, the text fight) is not opened there: the group comes in through the way from the Zone (the start
 * entry of the location's start map) and stands there as enemies of the map, under the same rules as the map's own
 * (fog, sight, noise, `engage`). The clock goes on; the journal gets one line. Mercenaries arriving on the map the
 * hero stands on open a standoff first (./standoff): the clock stops until the player answers.
 */
import type { Point } from '../../battlemap/core';
import { isNight } from '../clock';
import { EnemyFactory } from '../combat/enemyFactory';
import type { Ctx } from '../events';
import type { Rng } from '../rng';
import type { Unit } from '../types';
import { effectiveDanger, setCooldown } from '../world/common';
import { enemyAt } from './enemies';
import { activeExploration, distanceToRect } from './explore';
import { findEntry } from './state';
import { exploreGrid } from './vision';

/** Map enemy groups of arrived world groups are numbered from here (`unit.id` added): the map's own groups are small. */
export const ARRIVED_GROUP_BASE = 1000;

export const arrivedGroupKey = (unit: Pick<Unit, 'id'>): string => String(ARRIVED_GROUP_BASE + unit.id);

/** Whether the hero is exploring a `map` location now: then a group arriving there comes onto the map. */
export function exploringMap(ctx: Ctx): boolean {
  const pos = activeExploration(ctx.run);
  return !!pos && ctx.content.locations.get(pos.locationId)?.mode === 'map';
}

/** Whether this group already came onto the map (or came while that was impossible): it comes once. */
export function alreadyArrived(ctx: Ctx, unit: Unit): boolean {
  const location = ctx.content.locations.get(ctx.run.locationId);
  const state = location?.startMap ? ctx.run.mapStates[location.startMap] : undefined;
  return !!state?.enemies[arrivedGroupKey(unit)];
}

/**
 * Free cells for `count` enemies nearest to `from` (by steps over passable cells): no enemy, not the hero, not on a
 * portal (the way out stays open).
 */
function freeCellsNear(ctx: Ctx, mapId: string, from: Point, count: number): Point[] {
  const { run, content } = ctx;
  const library = content.exploration!;
  const map = library.maps.get(mapId)!;
  const state = run.mapStates[mapId];
  const grid = exploreGrid(map, state, library);
  const heroHere = activeExploration(run)?.mapId === mapId;
  const portals = map.portals ?? [];
  const free = (p: Point): boolean =>
    !enemyAt(state, p) && !(heroHere && p.x === state.player.x && p.y === state.player.y) && !portals.some((r) => distanceToRect(p, r) === 0);
  const out: Point[] = [];
  const seen = new Set([from.y * map.width + from.x]);
  const queue: Point[] = [from];
  for (let i = 0; i < queue.length && out.length < count; i++) {
    const c = queue[i];
    if (grid[c.y]?.[c.x]?.passable && free(c)) out.push(c);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const x = c.x + dx;
      const y = c.y + dy;
      if (x < 0 || y < 0 || x >= map.width || y >= map.height || seen.has(y * map.width + x) || !grid[y][x].passable) continue;
      seen.add(y * map.width + x);
      queue.push({ x, y });
    }
  }
  return out;
}

/**
 * The hostile `unit` arrives on the location the hero explores. Its members (as many as there are free cells near the
 * entry, up to its size) stand at the start entry as a patrolling group of the start map. When the map cannot take
 * them (no map, no state, no free cell), only the journal line is written and the group is put on cooldown, so the
 * old standoff is never opened on a map location either way.
 */
export function groupArrivesOnMap(ctx: Ctx, rng: Rng, unit: Unit, arrivedBy: 'player' | 'unit'): void {
  const { run, content } = ctx;
  const location = content.locations.get(run.locationId)!;
  const map = location.startMap ? content.exploration?.maps.get(location.startMap) : undefined;
  const state = map ? run.mapStates[map.id] : undefined;
  const entry = map && location.startEntry ? findEntry(map, location.startEntry) : undefined;
  const cells = map && state && entry ? freeCellsNear(ctx, map.id, entry, unit.size) : [];
  const data = { unitId: unit.id, kind: unit.kind, size: unit.size, locationId: run.locationId, arrivedBy, noticed: false, onMap: true };
  if (!map || !state || !cells.length) {
    setCooldown(run, `unit:${unit.id}`, content.balance.world.encounter.cooldownHours);
    ctx.emit('GroupArrivedAtPlayer', { ...data, mapId: null });
    return;
  }
  const factory = new EnemyFactory(content);
  const danger = effectiveDanger(run, content, location.id);
  const night = isNight(run.elapsedMinutes, content.balance);
  const group = ARRIVED_GROUP_BASE + unit.id;
  state.enemies[String(group)] = {
    group,
    enemies: cells.map((c) => ({ type: factory.create({ kind: unit.kind, danger, night }, rng).templateId, x: c.x, y: c.y, alive: true })),
    behavior: 'patrol',
    alertRadius: content.balance.exploration.defaultAlertRadius,
    alerted: false,
  };
  // Mercenaries talk first: with the hero on this map they stop them ("Oh, stop!") and the clock waits for the answer.
  // Mutants do not talk; neither does a group that comes while another standoff waits (one at a time).
  const standoff = unit.kind === 'mercs' && activeExploration(run)?.mapId === map.id && !Object.values(run.mapStates).some((s) => s.standoff);
  if (standoff) state.standoff = { group, startedAt: run.elapsedMinutes };
  ctx.emit('GroupArrivedAtPlayer', { ...data, mapId: map.id, ...(standoff ? { standoff: true } : {}) });
}
