/**
 * How the simulated hero plays a grid battle. A policy only proposes the next command, like an enemy strategy: every
 * command goes through the engine's own checks (checkCommand / heroCommand), and every roll, cost and range is the
 * engine's. Nothing here repeats a combat formula; the policies only choose.
 *
 * - `attack`: shoots (or strikes) the nearest enemy, reloads when the magazine is empty, walks up when out of range
 *   or sight; never heals, never looks for cover.
 * - `smart`: focuses one enemy (the weakest it can hit) until it falls; heals with a bandage or a medkit at or below
 *   `healAt` of its HP; on a map with cover steps (once per turn, with a full turn ahead) to a cell where the ranged
 *   enemies see it behind better cover; closes an open door next to it when that hides it from every enemy, and then
 *   waits for them to come (at most two turns in a row) instead of walking out.
 * - `retreat`: as `smart`, but at or below `retreatAt` of its HP it walks to the nearest exit cell (an escape).
 */
import { catalogIndex, objectCells, type CellInfo, type Point } from '../../battlemap/core';
import { canAttackFrom, nearestOpponent } from '../../engine/battle/ai';
import { checkCommand, heroWeapon, strikeOf } from '../../engine/battle/commands';
import { battleGrid, costMap, coverBetween, COVER_RANK, distance, hasLineOfSight, pathTo, samePoint, touching } from '../../engine/battle/field';
import { heroOf, isAlive, occupantAt, opponentsOf } from '../../engine/battle/state';
import type { BattleEnv, BattleState, Combatant, CommandInput } from '../../engine/battle/types';
import { countItem } from '../../engine/hero/inventory';

export const POLICIES = ['attack', 'smart', 'retreat'] as const;
export type PolicyId = (typeof POLICIES)[number];

export interface PolicyOptions {
  healing: boolean;
  /** Share of max HP at or below which `smart` and `retreat` heal. */
  healAt: number;
  /** Share of max HP at or below which `retreat` runs for the exit. */
  retreatAt: number;
}

export const DEFAULT_POLICY_OPTIONS: PolicyOptions = { healing: true, healAt: 0.5, retreatAt: 0.35 };

/** What a policy remembers during one battle. */
export interface PolicyMemory {
  focus: string | null;
  doorClosed: boolean;
  /** Turns in a row the hero waited for the enemies to come. */
  waited: number;
  /** The round of the last cover step (one per turn). */
  coverRound: number;
  /** The round in which the hero last chose to wait. */
  waitRound: number;
}

export const freshMemory = (): PolicyMemory => ({ focus: null, doorClosed: false, waited: 0, coverRound: 0, waitRound: 0 });

const END: CommandInput = { type: 'endTurn' };

const accepted = (env: BattleEnv, battle: BattleState, input: CommandInput): boolean => checkCommand(env, battle, 'hero', input).ok;

/** No rounds left in the magazine and none in the bag: the firearm is only a club now. */
function outOfAmmo(env: BattleEnv, battle: BattleState): boolean {
  const weapon = heroWeapon(env);
  return !!weapon?.ammo && battle.loaded < weapon.ammoPerShot && countItem(env.ctx.run, weapon.ammo) < weapon.ammoPerShot;
}

/** The attack the hero would make now (a shot, or a blow once the ammo is gone), as the engine describes it. */
const strikeProfile = (env: BattleEnv, battle: BattleState) => strikeOf(env, heroOf(battle), outOfAmmo(env, battle)).profile;

/** An attack on `target` the rules accept now, a reload when only the empty magazine stands in the way, or null. */
function attackCommand(env: BattleEnv, battle: BattleState, target: Combatant): CommandInput | null {
  const melee = outOfAmmo(env, battle);
  const attack: CommandInput = melee ? { type: 'attack', target: target.id, melee: true } : { type: 'attack', target: target.id };
  const check = checkCommand(env, battle, 'hero', attack);
  if (check.ok) return attack;
  if (check.code === 'reload_needed' && typeof check.params.ammo === 'string') {
    const reload: CommandInput = { type: 'useItem', item: check.params.ammo };
    if (accepted(env, battle, reload)) return reload;
  }
  return null;
}

function heroCosts(env: BattleEnv, battle: BattleState, grid: CellInfo[][]) {
  const hero = heroOf(battle);
  return costMap(grid, hero, {
    difficultCost: env.grid.rules.difficultCost,
    blocked: (x, y) => battle.combatants.some((c) => isAlive(c) && c.side === 'enemy' && c.x === x && c.y === y),
  });
}

/**
 * One move along the cheapest way to the nearest free cell that passes `goal`: as far as one move action goes,
 * stopping on a free cell. Null when there is no such cell or the hero stands on it.
 */
function moveToward(env: BattleEnv, battle: BattleState, goal: (p: Point) => boolean): CommandInput | null {
  const hero = heroOf(battle);
  const grid = battleGrid(env, battle);
  const costs = heroCosts(env, battle, grid);
  let best: Point | null = null;
  for (let y = 0; y < grid.length; y++) {
    for (let x = 0; x < grid[y].length; x++) {
      const p = { x, y };
      const free = !occupantAt(battle, p) || samePoint(p, hero);
      if (free && goal(p) && Number.isFinite(costs.dist[y][x]) && (!best || costs.dist[y][x] < costs.dist[best.y][best.x])) best = p;
    }
  }
  if (!best || samePoint(best, hero)) return null;
  let stop: Point | null = null;
  for (const p of pathTo(costs, best).slice(1)) {
    if (costs.dist[p.y][p.x] > hero.speed) break;
    if (!occupantAt(battle, p)) stop = p;
  }
  const move: CommandInput | null = stop ? { type: 'move', x: stop.x, y: stop.y } : null;
  return move && accepted(env, battle, move) ? move : null;
}

/** How well a cell hides the hero from the living ranged enemies: the worst cover among them (no sight counts best). */
function coverScore(env: BattleEnv, battle: BattleState, grid: CellInfo[][], cell: Point): number {
  let worst = Infinity;
  for (const e of opponentsOf(battle, heroOf(battle))) {
    if (!env.grid.enemies.get(e.templateId)?.attack.tags.includes('ranged')) continue;
    const cover = coverBetween(grid, e, cell);
    worst = Math.min(worst, cover === null ? COVER_RANK.full + 1 : COVER_RANK[cover]);
  }
  return worst;
}

/** A cell within one move action with better cover from which the target can still be hit, or null. */
function coverStep(env: BattleEnv, battle: BattleState, target: Combatant): CommandInput | null {
  const hero = heroOf(battle);
  const grid = battleGrid(env, battle);
  if (!grid.some((row) => row.some((c) => c.cover !== 'none' && !c.passable))) return null;
  const here = coverScore(env, battle, grid, hero);
  if (here === Infinity || here > COVER_RANK.none) return null;
  const profile = strikeProfile(env, battle);
  const costs = heroCosts(env, battle, grid);
  let best: { p: Point; score: number; cost: number } | null = null;
  for (let y = 0; y < grid.length; y++) {
    for (let x = 0; x < grid[y].length; x++) {
      const p = { x, y };
      const cost = costs.dist[y][x];
      if (cost === 0 || cost > hero.speed || occupantAt(battle, p) || !canAttackFrom(grid, profile, p, target)) continue;
      const score = coverScore(env, battle, grid, p);
      if (score <= here) continue;
      if (!best || score > best.score || (score === best.score && cost < best.cost)) best = { p, score, cost };
    }
  }
  const move: CommandInput | null = best ? { type: 'move', x: best.p.x, y: best.p.y } : null;
  return move && accepted(env, battle, move) ? move : null;
}

/** Close an open door next to the hero when that hides the hero from every living enemy and none stands next to it. */
function doorToClose(env: BattleEnv, battle: BattleState): CommandInput | null {
  const hero = heroOf(battle);
  const enemies = opponentsOf(battle, hero);
  if (enemies.some((e) => touching(e, hero))) return null;
  const index = catalogIndex(env.catalog);
  for (let i = 0; i < env.map.objects.length; i++) {
    const obj = env.map.objects[i];
    const def = index.objects.get(obj.id);
    if (!def?.openable || !battle.open[String(i)]) continue;
    if (!objectCells(obj, def).some((c) => touching(c, hero))) continue;
    const closed = battleGrid(env, { open: { ...battle.open, [String(i)]: false } });
    if (enemies.some((e) => hasLineOfSight(closed, e, hero))) continue;
    const input: CommandInput = { type: 'openObject', object: i, open: false };
    if (accepted(env, battle, input)) return input;
  }
  return null;
}

/** The healing item that fits the missing HP best (the smaller one on a tie). */
function healItem(env: BattleEnv, battle: BattleState): string | null {
  const { run, content } = env.ctx;
  const hero = heroOf(battle);
  const missing = hero.maxHp - hero.hp;
  let best: { id: string; heal: number } | null = null;
  for (const [id, qty] of Object.entries(run.inventory)) {
    const heal = content.items.get(id)?.heal;
    if (!heal || qty < 1) continue;
    const better = !best || Math.abs(heal - missing) < Math.abs(best.heal - missing) || (Math.abs(heal - missing) === Math.abs(best.heal - missing) && heal < best.heal);
    if (better) best = { id, heal };
  }
  return best?.id ?? null;
}

function attackPolicy(env: BattleEnv, battle: BattleState): CommandInput {
  const target = nearestOpponent(battle, heroOf(battle));
  if (!target) return END;
  const attack = attackCommand(env, battle, target);
  if (attack) return attack;
  const grid = battleGrid(env, battle);
  const profile = strikeProfile(env, battle);
  if (canAttackFrom(grid, profile, heroOf(battle), target)) return END;
  return moveToward(env, battle, (p) => canAttackFrom(grid, profile, p, target)) ?? END;
}

/** The focused enemy while it lives; otherwise the weakest one the hero can hit from here (or at all), the nearest on a tie. */
function focusTarget(env: BattleEnv, battle: BattleState, memory: PolicyMemory): Combatant | null {
  const hero = heroOf(battle);
  const enemies = opponentsOf(battle, hero);
  const kept = enemies.find((e) => e.id === memory.focus);
  if (kept) return kept;
  const grid = battleGrid(env, battle);
  const profile = strikeProfile(env, battle);
  const inReach = enemies.filter((e) => canAttackFrom(grid, profile, hero, e));
  const pool = inReach.length ? inReach : enemies;
  const target = [...pool].sort((a, b) => a.hp - b.hp || distance(hero, a) - distance(hero, b))[0] ?? null;
  memory.focus = target?.id ?? null;
  return target;
}

function smartPolicy(env: BattleEnv, battle: BattleState, memory: PolicyMemory, opts: PolicyOptions): CommandInput {
  const hero = heroOf(battle);
  const full = battle.actionsLeft === env.grid.rules.actionsPerTurn;

  if (opts.healing && hero.hp <= opts.healAt * hero.maxHp) {
    const item = healItem(env, battle);
    const use: CommandInput | null = item ? { type: 'useItem', item } : null;
    if (use && accepted(env, battle, use)) return use;
  }
  if (!memory.doorClosed) {
    const door = doorToClose(env, battle);
    if (door) {
      memory.doorClosed = true;
      return door;
    }
  }
  const target = focusTarget(env, battle, memory);
  if (!target) return END;
  if (full && memory.coverRound !== battle.round) {
    const step = coverStep(env, battle, target);
    if (step) {
      memory.coverRound = battle.round;
      return step;
    }
  }
  const attack = attackCommand(env, battle, target);
  if (attack) {
    memory.waited = 0;
    return attack;
  }
  const grid = battleGrid(env, battle);
  const profile = strikeProfile(env, battle);
  if (canAttackFrom(grid, profile, hero, target)) return END;
  // Nothing to hit from here: behind a closed door (or out of sight) let them come, but not forever.
  if (memory.doorClosed && memory.waited < 2) {
    if (memory.waitRound !== battle.round) memory.waited += 1;
    memory.waitRound = battle.round;
    return END;
  }
  memory.focus = null;
  return moveToward(env, battle, (p) => canAttackFrom(grid, profile, p, target)) ?? END;
}

function retreatPolicy(env: BattleEnv, battle: BattleState, memory: PolicyMemory, opts: PolicyOptions): CommandInput {
  const hero = heroOf(battle);
  if (hero.hp <= opts.retreatAt * hero.maxHp && env.map.zones.exit.length) {
    const exits = env.map.zones.exit;
    const run = moveToward(env, battle, (p) => exits.some((e) => samePoint(e, p)));
    if (run) return run;
  }
  return smartPolicy(env, battle, memory, opts);
}

/** The hero's next command under `policy`. */
export function decide(policy: PolicyId, env: BattleEnv, battle: BattleState, memory: PolicyMemory, opts: PolicyOptions): CommandInput {
  if (policy === 'attack') return attackPolicy(env, battle);
  if (policy === 'smart') return smartPolicy(env, battle, memory, opts);
  return retreatPolicy(env, battle, memory, opts);
}
