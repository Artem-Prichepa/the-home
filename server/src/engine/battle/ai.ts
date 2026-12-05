/**
 * Strategy pattern for enemy behaviour on the grid. Each behaviour only proposes the next command; the command
 * then goes through the same checks as the hero's (checkCommand / act), so a strategy cannot break the rules.
 * Decisions use no dice: the same battle state always gives the same choice.
 */
import { objectAt, type Point } from '../../battlemap/core';
import type { CellInfo } from '../../battlemap/core';
import { checkCommand, rangePenaltyOf, strikeOf } from './commands';
import { battleGrid, costMap, coverBetween, COVER_RANK, distance, hasLineOfSight, liveMap, pathTo, samePoint, type CostMap } from './field';
import { isAlive, occupantAt, opponentsOf } from './state';
import type { AttackProfile, BattleEnv, BattleState, BehaviorId, Combatant, CommandInput } from './types';

export interface EnemyBehavior {
  readonly id: BehaviorId;
  /** The next command for `self` on its turn, or null to end the turn. */
  decide(env: BattleEnv, battle: BattleState, self: Combatant): CommandInput | null;
}

// ---------- Shared planning ----------

/** The nearest living opponent; ties go to the one listed first. */
export function nearestOpponent(battle: BattleState, self: Combatant): Combatant | null {
  let best: Combatant | null = null;
  for (const c of opponentsOf(battle, self)) if (!best || distance(self, c) < distance(self, best)) best = c;
  return best;
}

/** Range and sight from a cell, whatever stands where (actions and ammo are the command's business). */
export function canAttackFrom(grid: CellInfo[][], profile: AttackProfile, cell: Point, target: Point): boolean {
  const d = distance(cell, target);
  return d >= profile.range.min && d <= profile.range.max && hasLineOfSight(grid, cell, target);
}

/** The attack on `target` if the rules accept it now; a reload when only an empty magazine stands in the way. */
function attackOrReload(env: BattleEnv, battle: BattleState, self: Combatant, target: Combatant): CommandInput | null {
  const attack: CommandInput = { type: 'attack', target: target.id };
  const check = checkCommand(env, battle, self.id, attack);
  if (check.ok) return attack;
  if (check.code === 'reload_needed' && typeof check.params.ammo === 'string') {
    const reload: CommandInput = { type: 'useItem', item: check.params.ammo };
    if (checkCommand(env, battle, self.id, reload).ok) return reload;
  }
  return null;
}

const isFreeFor = (battle: BattleState, self: Combatant, p: Point): boolean => {
  const c = occupantAt(battle, p);
  return !c || c.id === self.id;
};

function costsFrom(env: BattleEnv, battle: BattleState, self: Combatant, grid: CellInfo[][], throughClosed: boolean): CostMap {
  return costMap(grid, self, {
    difficultCost: env.grid.rules.difficultCost,
    blocked: (x, y) => battle.combatants.some((c) => isAlive(c) && c.side !== self.side && c.x === x && c.y === y),
    // Opening a closed door costs an action: about as much as walking `speed` cells.
    closedExtra: throughClosed ? self.speed : undefined,
  });
}

/**
 * The best free cell (other than its own) that `self` can reach with one move action and that passes `fits`;
 * `rank` orders them (smaller first), then the cheaper way, then the upper row and the left column.
 */
function bestWithinOneMove(
  env: BattleEnv,
  battle: BattleState,
  self: Combatant,
  grid: CellInfo[][],
  fits: (p: Point) => boolean,
  rank: (p: Point) => number[],
): Point | null {
  const costs = costsFrom(env, battle, self, grid, false);
  let best: { p: Point; key: number[] } | null = null;
  for (let y = 0; y < grid.length; y++) {
    for (let x = 0; x < grid[y].length; x++) {
      const p = { x, y };
      const cost = costs.dist[y][x];
      if (cost === 0 || cost > self.speed || !isFreeFor(battle, self, p) || !fits(p)) continue;
      const key = [...rank(p), cost];
      if (!best || lexLess(key, best.key)) best = { p, key };
    }
  }
  return best?.p ?? null;
}

function lexLess(a: number[], b: number[]): boolean {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

/**
 * One step of the way to the cheapest free cell that passes `goal`: a move as far along the way as one action
 * allows (it stops before a closed object and only on a free cell), or opening the closed object right ahead.
 * Null when no such cell can be reached or `self` already stands on the best one.
 */
function travel(env: BattleEnv, battle: BattleState, self: Combatant, goal: (p: Point) => boolean): CommandInput | null {
  const grid = battleGrid(env, battle);
  const costs = costsFrom(env, battle, self, grid, true);
  let best: Point | null = null;
  let bestCost = Infinity;
  for (let y = 0; y < grid.length; y++) {
    for (let x = 0; x < grid[y].length; x++) {
      const p = { x, y };
      if (costs.dist[y][x] < bestCost && isFreeFor(battle, self, p) && goal(p)) {
        best = p;
        bestCost = costs.dist[y][x];
      }
    }
  }
  if (!best || samePoint(best, self)) return null;
  const path = pathTo(costs, best);
  const next = path[1];
  if (next && !grid[next.y][next.x].passable) {
    const object = objectAt(liveMap(env, battle), env.catalog, next.x, next.y);
    return object >= 0 ? { type: 'openObject', object, open: true } : null;
  }
  let spent = 0;
  let stop: Point | null = null;
  for (const p of path.slice(1)) {
    const cell = grid[p.y][p.x];
    if (!cell.passable) break;
    spent += cell.difficult ? env.grid.rules.difficultCost : 1;
    if (spent > self.speed) break;
    if (isFreeFor(battle, self, p)) stop = p;
  }
  return stop ? { type: 'move', x: stop.x, y: stop.y } : null;
}

// ---------- Behaviours ----------

/** Runs at the nearest opponent and strikes as soon as it can (melee enemies: until it stands next to the target). */
class RushBehavior implements EnemyBehavior {
  readonly id = 'rush';

  decide(env: BattleEnv, battle: BattleState, self: Combatant): CommandInput | null {
    const target = nearestOpponent(battle, self);
    if (!target) return null;
    const strike = attackOrReload(env, battle, self, target);
    if (strike) return strike;
    const grid = battleGrid(env, battle);
    const { profile } = strikeOf(env, self);
    // In position, but the attack is refused (not enough actions): wait for the next turn.
    if (canAttackFrom(grid, profile, self, target)) return null;
    return travel(env, battle, self, (p) => canAttackFrom(grid, profile, p, target));
  }
}

/**
 * Keeps at least `ai.keepDistanceMin` cells away (never beyond its range) and shoots: steps back when someone
 * comes too close, comes closer when out of range or sight; shoots from where it stands when there is nowhere to go.
 */
class KeepDistanceBehavior implements EnemyBehavior {
  readonly id = 'keepDistance';

  decide(env: BattleEnv, battle: BattleState, self: Combatant): CommandInput | null {
    const target = nearestOpponent(battle, self);
    if (!target) return null;
    const grid = battleGrid(env, battle);
    const { profile } = strikeOf(env, self);
    const keep = Math.min(env.grid.rules.ai.keepDistanceMin, profile.range.max);
    const fires = (p: Point) => canAttackFrom(grid, profile, p, target);
    const good = (p: Point) => fires(p) && distance(p, target) >= keep;
    const strike = attackOrReload(env, battle, self, target);
    if (good(self)) return strike;
    // The firing spot with the smallest range penalty, then the farther one.
    const spot = bestWithinOneMove(env, battle, self, grid, good, (p) => [rangePenaltyOf(profile, distance(p, target)), -distance(p, target)]);
    if (spot) return { type: 'move', x: spot.x, y: spot.y };
    if (strike) return strike;
    return travel(env, battle, self, good) ?? travel(env, battle, self, fires);
  }
}

/**
 * Wants to shoot from cover: stays and shoots while the target sees it only behind half or full cover; otherwise
 * moves to such a spot if one move reaches it, shoots from the open if it cannot, and walks towards the nearest
 * covered spot when it cannot shoot either. With no covered spot on the map it keeps its distance instead.
 */
class SeekCoverBehavior implements EnemyBehavior {
  readonly id = 'seekCover';

  decide(env: BattleEnv, battle: BattleState, self: Combatant): CommandInput | null {
    const target = nearestOpponent(battle, self);
    if (!target) return null;
    const grid = battleGrid(env, battle);
    const { profile } = strikeOf(env, self);
    const coverAt = (p: Point) => COVER_RANK[coverBetween(grid, target, p) ?? 'none'];
    const shielded = (p: Point) => coverAt(p) > 0 && canAttackFrom(grid, profile, p, target);
    const strike = attackOrReload(env, battle, self, target);
    if (shielded(self)) return strike;
    const spot = bestWithinOneMove(env, battle, self, grid, shielded, (p) => [-coverAt(p), rangePenaltyOf(profile, distance(p, target))]);
    if (spot) return { type: 'move', x: spot.x, y: spot.y };
    if (strike) return strike;
    return travel(env, battle, self, shielded) ?? behaviors.keepDistance.decide(env, battle, self);
  }
}

export const behaviors: Record<BehaviorId, EnemyBehavior> = {
  rush: new RushBehavior(),
  keepDistance: new KeepDistanceBehavior(),
  seekCover: new SeekCoverBehavior(),
};
