/**
 * Simple enemy moves in exploration (no battle AI): minute by minute, after the hero's own action spent the time.
 *
 * - `sleep`: wakes only from a noise it heard (./noise sets `alerted`), or when the hero comes within the group's
 *   `alertRadius` without full cover between them (then it has noticed the hero).
 * - `idle` (`guard`, or a patrol without a route): stands. Having heard a noise it goes to where the noise came from,
 *   one cell per `minutesPerStep`, by the shortest way (closed doors it opens on the way, locked ones stop it); there it
 *   searches for `searchMinutes` and calms down (`idle` again, not alerted).
 * - `patrol`: walks its group's route (`patrol` points of the map's spawn marks), round and round.
 * - Any enemy awake that sees the hero (within `visionRadius`, with a line of sight) or stands next to the hero has
 *   spotted the hero: the caller starts a fight. A `peaceful` group (talked down) and the group of an open standoff
 *   never do.
 *
 * Nothing here rolls dice: enemies act in a fixed order (by group, then index) and the way-finding breaks ties by a
 * fixed order of steps, so the same run and the same actions always give the same moves.
 */
import { catalogIndex, deriveGrid, objectAt, type BattleMap, type CellInfo, type Point } from '../../battlemap/core';
import { costMap, coverBetween, distance, hasLineOfSight, pathTo, samePoint, touching } from '../battle/field';
import type { Content } from '../types';
import type { ExplorationLibrary } from './explore';
import { isObjectOpen, objectKey, setObjectOpen, type EnemyGroupRunState, type EnemyMode, type MapEnemyRunState, type MapRunState } from './state';
import { exploreGrid, liveMap } from './vision';

export type EnemySettings = Content['balance']['exploration']['enemies'];

/** An enemy of the map by its group and its place in the group. */
export interface EnemyRef {
  group: number;
  index: number;
}

/** What it is doing now: its own mode, or what its group's behaviour starts it with (a noise wakes anyone). */
export function enemyMode(group: Pick<EnemyGroupRunState, 'behavior'>, enemy: MapEnemyRunState): EnemyMode {
  if (enemy.mode) return enemy.mode;
  if (enemy.alerted && enemy.heard) return 'investigate';
  return group.behavior === 'sleep' ? 'sleep' : group.behavior === 'patrol' ? 'patrol' : 'idle';
}

/** The patrol route of a group: the points of the first spawn mark of the group that has them (empty: none). */
export function patrolRoute(map: Pick<BattleMap, 'zones'>, group: number): Point[] {
  return map.zones.enemySpawn.find((s) => (s.group ?? 0) === group && s.patrol?.length)?.patrol ?? [];
}

/** Whether an enemy awake at `from` sees the hero: within its vision radius with a line of sight, or right next to it. */
export function seesHero(grid: CellInfo[][], from: Point, hero: Point, cfg: EnemySettings): boolean {
  if (touching(from, hero)) return true;
  return distance(from, hero) <= cfg.visionRadius && hasLineOfSight(grid, from, hero);
}

/** Whether a sleeper at `from` notices the hero: within the alert radius, seen, and not behind full cover. */
export function wakesToHero(grid: CellInfo[][], from: Point, hero: Point, alertRadius: number): boolean {
  if (distance(from, hero) > alertRadius || !hasLineOfSight(grid, from, hero)) return false;
  return coverBetween(grid, from, hero) !== 'full';
}

/** A door is locked for enemies when it has a lock the hero has not opened. */
function lockedFor(map: BattleMap, state: MapRunState, index: number): boolean {
  return !!map.objects[index]?.lock && !state.objects[objectKey(map, index)]?.unlocked;
}

/**
 * The grid enemies plan their way on: a closed door or gate counts as open unless it is locked (they open what they
 * reach), containers and solid objects block as for the hero.
 */
function walkGrid(map: BattleMap, state: MapRunState, library: Pick<ExplorationLibrary, 'catalog' | 'containers'>): CellInfo[][] {
  const index = catalogIndex(library.catalog);
  const live = liveMap(map, state);
  const objects = live.objects.map((o, i) => (index.objects.get(o.id)?.openable && !o.open && !lockedFor(map, state, i) ? { ...o, open: true } : o));
  return deriveGrid({ ...live, objects }, library.catalog, library.containers);
}

export interface TickResult {
  /** The enemy that spotted the hero (the fight starts with it), or null. */
  spotted: EnemyRef | null;
  /** Whether it had come to look after a noise (the fight's trigger is then `noise`). */
  byNoise: boolean;
  /** Minutes the enemies acted (fewer than asked when one spotted the hero). */
  minutes: number;
}

/**
 * Lets the enemies of the map act for `minutes` (0: only look whether someone sees the hero now). Changes their
 * places and modes in `state`, may open doors on their way; stops at the first enemy that spots the hero.
 */
export function tickEnemies(content: Pick<Content, 'balance' | 'exploration'>, map: BattleMap, state: MapRunState, minutes: number): TickResult {
  const cfg = content.balance.exploration.enemies;
  const library = content.exploration!;
  const groups = Object.values(state.enemies).sort((a, b) => a.group - b.group);
  const hero = state.player;
  // A group talked down, or one standing in a standoff, does not start a fight by seeing the hero.
  const watching = groups.filter((g) => !g.peaceful && state.standoff?.group !== g.group);
  let sight = exploreGrid(map, state, library);

  /** The first living enemy, in the fixed order, that has noticed the hero where it stands now. */
  const look = (): TickResult['spotted'] => {
    for (const g of watching) {
      for (let i = 0; i < g.enemies.length; i++) {
        const e = g.enemies[i];
        if (!e.alive) continue;
        const asleep = enemyMode(g, e) === 'sleep' && !(e.alerted && e.heard);
        if (asleep ? wakesToHero(sight, e, hero, g.alertRadius) : seesHero(sight, e, hero, cfg)) return { group: g.group, index: i };
      }
    }
    return null;
  };
  const found = (ref: EnemyRef, spent: number): TickResult => {
    const e = state.enemies[String(ref.group)].enemies[ref.index];
    return { spotted: ref, byNoise: enemyMode(state.enemies[String(ref.group)], e) === 'investigate' || !!e.alerted, minutes: spent };
  };

  const first = look();
  if (first) return found(first, 0);
  const step = Math.max(1, cfg.minutesPerStep);
  for (let minute = 1; minute <= minutes; minute++) {
    const moves = minute % step === 0;
    for (const g of groups) {
      g.enemies.forEach((e, i) => {
        if (e.alive) act(content, map, state, g, e, i, moves);
      });
    }
    sight = exploreGrid(map, state, library);
    const spotted = look();
    if (spotted) return found(spotted, minute);
  }
  return { spotted: null, byNoise: false, minutes };
}

/** One minute of one enemy (`moves`: this minute it may take a step). */
function act(content: Pick<Content, 'balance' | 'exploration'>, map: BattleMap, state: MapRunState, g: EnemyGroupRunState, e: MapEnemyRunState, i: number, moves: boolean): void {
  const cfg = content.balance.exploration.enemies;
  let mode = enemyMode(g, e);
  // A noise wakes a sleeper and stirs one that stands or walks its round.
  if ((mode === 'sleep' || mode === 'idle' || mode === 'patrol') && e.alerted && e.heard) mode = 'investigate';
  switch (mode) {
    case 'investigate': {
      const target = e.heard ?? { x: e.x, y: e.y };
      const arrived = samePoint(e, target) || (moves && !stepToward(content, map, state, g, i, target)) || samePoint(e, target);
      e.mode = arrived ? 'search' : 'investigate';
      if (arrived) e.searchLeft = cfg.searchMinutes;
      break;
    }
    case 'search': {
      e.searchLeft = Math.max(0, (e.searchLeft ?? cfg.searchMinutes) - 1);
      if (e.searchLeft === 0) {
        e.mode = 'idle';
        delete e.searchLeft;
        delete e.alerted;
        delete e.heard;
      } else e.mode = 'search';
      break;
    }
    case 'patrol': {
      const route = patrolRoute(map, g.group);
      e.mode = 'patrol';
      if (!route.length || !moves) break;
      let index = (e.patrolIndex ?? 0) % route.length;
      if (samePoint(e, route[index])) index = (index + 1) % route.length;
      e.patrolIndex = index;
      stepToward(content, map, state, g, i, route[index]);
      if (samePoint(e, route[index])) e.patrolIndex = (index + 1) % route.length;
      break;
    }
    default:
      break;
  }
}

/**
 * One step of enemy `i` of group `g` toward `target` by the shortest way (diagonals allowed, no corner cutting,
 * nobody's cell entered); a closed door on the next cell is opened as the enemy steps into it. False when there is no
 * way (a locked door, a wall, someone in the way) or the enemy is next to a target someone stands on: it is as near as
 * it can get.
 */
function stepToward(content: Pick<Content, 'balance' | 'exploration'>, map: BattleMap, state: MapRunState, g: EnemyGroupRunState, i: number, target: Point): boolean {
  const e = g.enemies[i];
  const library = content.exploration!;
  const others = new Set<string>([`${state.player.x},${state.player.y}`]);
  for (const og of Object.values(state.enemies)) og.enemies.forEach((o, j) => o.alive && (og !== g || j !== i) && others.add(`${o.x},${o.y}`));
  const grid = walkGrid(map, state, library);
  const costs = costMap(grid, e, { difficultCost: 1, diagonal: true, blocked: (x, y) => others.has(`${x},${y}`) });
  let path = pathTo(costs, target);
  if (!path.length) {
    // The target is taken (the hero stands where the noise was): the free neighbour of it nearest to the enemy.
    if (touching(e, target)) return false;
    let best: Point | null = null;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const p = { x: target.x + dx, y: target.y + dy };
        const d = costs.dist[p.y]?.[p.x];
        if (d !== undefined && Number.isFinite(d) && (!best || d < costs.dist[best.y][best.x])) best = p;
      }
    }
    if (!best || samePoint(best, e)) return false;
    path = pathTo(costs, best);
  }
  const next = path[1];
  if (!next) return false;
  const door = objectAt(liveMap(map, state), library.catalog, next.x, next.y);
  if (door >= 0 && catalogIndex(library.catalog).objects.get(map.objects[door].id)?.openable && !isObjectOpen(map, state, door)) {
    setObjectOpen(map, state, door, true);
  }
  e.x = next.x;
  e.y = next.y;
  return true;
}
