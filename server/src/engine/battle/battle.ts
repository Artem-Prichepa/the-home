/**
 * Turn-based battle on a battle map: start (placement, initiative), the hero's commands and the enemies' turns.
 * Pure engine code: the run comes through the engine context, the map, its catalog and the grid rules are given,
 * dice come from deriveRng(seed, counter). No HTTP and no database here.
 */
import { catalogIndex, inBounds, type Point } from '../../battlemap/core';
import { countItem } from '../hero/inventory';
import { heroSheet } from '../hero/stats';
import { deriveRng, type Rng } from '../rng';
import { GameError, type CombatEnemy } from '../types';
import { behaviors } from './ai';
import { act, heroWeapon } from './commands';
import { battleGrid, costMap } from './field';
import { addLog, beginTurn, currentActor } from './state';
import type { BattleEnv, BattleState, Combatant } from './types';

export interface BattleSetup {
  seed: number;
  /**
   * Enemies (from EnemyFactory) and the spawn group of the map each one appears at; `at` puts one on a given cell
   * instead (a battle that starts where the enemies stand, in exploration), or on the free cell nearest to it.
   */
  enemies: { enemy: CombatEnemy; group?: number; at?: Point }[];
  /** The hero's cell; by default the first free cell of the map's playerStart zone. */
  start?: Point;
  /** Let enemies that won the initiative act at once (default). Tests switch it off to look at the first turn. */
  runEnemies?: boolean;
  /**
   * Who acts first whatever the initiative says (a standoff: the hero strikes first from ambush, or the enemies after a
   * failed talk); the rest keep the initiative order. Absent: the initiative alone.
   */
  first?: 'hero' | 'enemies';
}

/**
 * Initiative order: higher total first; a tie goes to the higher Dexterity modifier, then to the hero, then to the
 * one listed first. Nothing random, so the same rolls always give the same order.
 */
export function initiativeOrder(list: Pick<Combatant, 'id' | 'side' | 'initiative' | 'dexMod'>[]): string[] {
  return list
    .map((c, index) => ({ c, index }))
    .sort(
      (a, b) =>
        b.c.initiative - a.c.initiative ||
        b.c.dexMod - a.c.dexMod ||
        (a.c.side === 'hero' ? 0 : 1) - (b.c.side === 'hero' ? 0 : 1) ||
        a.index - b.index,
    )
    .map(({ c }) => c.id);
}

const key = (p: Point): string => `${p.x},${p.y}`;

export function startBattle(env: BattleEnv, setup: BattleSetup): BattleState {
  const { ctx, grid, map } = env;
  const { run, content } = ctx;
  if (run.status !== 'active' || run.hero.hp <= 0) throw new GameError('hero_dead');
  if (!setup.enemies.length) throw new GameError('no_enemies', {}, 400);

  const open: Record<string, boolean> = {};
  map.objects.forEach((obj, i) => {
    if (catalogIndex(env.catalog).objects.get(obj.id)?.openable) open[String(i)] = !!obj.open;
  });
  const field = battleGrid(env, { open });
  const taken = new Set<string>();
  const free = (p: Point) => inBounds(map, p.x, p.y) && field[p.y][p.x].passable && !taken.has(key(p));
  /** A free cell from the list, or the free cell nearest to its first entry. */
  const place = (cells: Point[], what: string): Point => {
    const cell = cells.find(free);
    if (cell) return cell;
    if (!cells.length) throw new GameError('no_cell_for', { what }, 422);
    const costs = costMap(field, cells[0], { difficultCost: 1 });
    let best: Point | null = null;
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        if (free({ x, y }) && Number.isFinite(costs.dist[y][x]) && (!best || costs.dist[y][x] < costs.dist[best.y][best.x])) best = { x, y };
      }
    }
    if (!best) throw new GameError('no_cell_for', { what }, 422);
    return best;
  };

  const sheet = heroSheet(run, content);
  const start = setup.start ?? place(map.zones.playerStart, 'hero');
  if (!free(start)) throw new GameError('no_cell_for', { what: 'hero' }, 422);
  taken.add(key(start));
  const combatants: Combatant[] = [
    {
      id: 'hero',
      side: 'hero',
      templateId: 'hero',
      ...start,
      hp: run.hero.hp,
      maxHp: sheet.maxHp,
      speed: grid.rules.hero.speed,
      dexMod: sheet.mods.dex,
      initiative: 0,
      enemy: null,
      behavior: null,
    },
  ];
  setup.enemies.forEach(({ enemy, group, at }, i) => {
    const tactics = grid.enemies.get(enemy.templateId);
    if (!tactics) throw new GameError('unknown_enemy_tactics', { id: enemy.templateId }, 500);
    const spawns = map.zones.enemySpawn;
    const ofGroup = spawns.filter((s) => group === undefined || s.group === group);
    const cell = place(at ? [at] : ofGroup.length ? ofGroup : spawns, enemy.templateId);
    taken.add(key(cell));
    combatants.push({
      id: `e${i + 1}`,
      side: 'enemy',
      templateId: enemy.templateId,
      x: cell.x,
      y: cell.y,
      hp: enemy.hp,
      maxHp: enemy.maxHp,
      speed: tactics.speed,
      dexMod: tactics.dex - 10,
      initiative: 0,
      enemy: structuredClone(enemy),
      behavior: tactics.behavior,
    });
  });

  const weapon = heroWeapon(env);
  const battle: BattleState = {
    mapId: map.id,
    seed: setup.seed,
    counter: 1,
    round: 1,
    order: [],
    turn: 0,
    actionsLeft: 0,
    attacksThisTurn: 0,
    combatants,
    open,
    loaded: weapon?.ammo && weapon.magazine ? Math.min(weapon.magazine, countItem(run, weapon.ammo)) : 0,
    status: 'active',
    deltas: {},
    log: [],
  };
  // Initiative: d20 + Dexterity modifier (value - 10) and, for the hero, the specializations' initiative bonus; all
  // from the first roll source of the battle.
  const rng = deriveRng(setup.seed, 0);
  for (const c of combatants) {
    const d20 = rng.d(20);
    const mod = c.dexMod + (c.side === 'hero' ? sheet.bonuses.initiative : 0);
    c.initiative = d20 + mod;
    addLog(env, battle, { kind: 'initiative', who: c.id, d20, mod, total: c.initiative });
  }
  battle.order = initiativeOrder(combatants);
  if (setup.first) {
    const rest = battle.order.filter((id) => id !== 'hero');
    battle.order = setup.first === 'hero' ? ['hero', ...rest] : [...rest, 'hero'];
  }
  beginTurn(env, battle);
  if (setup.runEnemies !== false) runEnemyTurns(env, battle);
  return battle;
}

/**
 * Enemies act by their strategies until it is the hero's turn or the battle is over. A strategy only proposes
 * commands; a refused one (which a correct strategy never sends) ends that enemy's turn.
 */
export function runEnemyTurns(env: BattleEnv, battle: BattleState): void {
  for (let guard = 0; battle.status === 'active'; guard++) {
    if (guard > 10_000) throw new GameError('enemy_turns_never_end', {}, 500);
    const actor = currentActor(battle);
    if (actor.side === 'hero') return;
    const input = behaviors[actor.behavior ?? 'rush'].decide(env, battle, actor) ?? { type: 'endTurn' };
    try {
      act(env, battle, actor.id, input);
    } catch (e) {
      if (!(e instanceof GameError)) throw e;
      act(env, battle, actor.id, { type: 'endTurn' });
    }
  }
}

/** A command of the hero (as a client sends it), then the enemies' turns if the hero's turn is over. */
export function heroCommand(env: BattleEnv, battle: BattleState, input: unknown, rng?: Rng): void {
  act(env, battle, 'hero', input, rng);
  runEnemyTurns(env, battle);
}
