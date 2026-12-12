/**
 * Small helpers over the battle state: who is who, whose turn it is, the log, and the end of a battle.
 * The end hands the results to the existing engine mechanisms (loot tables, death), it does not repeat them.
 */
import type { Point } from '../../battlemap/core';
import type { Rng } from '../rng';
import { die } from '../run/lifecycle';
import { rollLoot } from '../scenes/effects';
import { GameError } from '../types';
import type { BattleEnv, BattleLogEntry, BattleState, BattleStatus, Combatant } from './types';

export const isAlive = (c: Combatant): boolean => c.hp > 0;

export function combatantOf(battle: BattleState, id: string): Combatant | undefined {
  return battle.combatants.find((c) => c.id === id);
}

export function heroOf(battle: BattleState): Combatant {
  const hero = combatantOf(battle, 'hero');
  if (!hero) throw new GameError('battle_without_hero', {}, 500);
  return hero;
}

/** The one whose turn it is. */
export function currentActor(battle: BattleState): Combatant {
  const actor = combatantOf(battle, battle.order[battle.turn]);
  if (!actor) throw new GameError('battle_broken', {}, 500);
  return actor;
}

/** A living combatant standing on the cell (dead ones leave the grid). */
export function occupantAt(battle: BattleState, p: Point): Combatant | undefined {
  return battle.combatants.find((c) => isAlive(c) && c.x === p.x && c.y === p.y);
}

export const opponentsOf = (battle: BattleState, self: Combatant): Combatant[] => battle.combatants.filter((c) => isAlive(c) && c.side !== self.side);

export function addLog(env: BattleEnv, battle: BattleState, entry: BattleLogEntry): void {
  battle.log.push(entry);
  const keep = env.grid.rules.logKeep;
  if (battle.log.length > keep) battle.log.splice(0, battle.log.length - keep);
}

/** A fresh set of actions for whoever acts now. */
export function beginTurn(env: BattleEnv, battle: BattleState): void {
  battle.actionsLeft = env.grid.rules.actionsPerTurn;
  battle.attacksThisTurn = 0;
  // A block lasts until the start of the blocker's next turn.
  delete currentActor(battle).blocking;
  addLog(env, battle, { kind: 'turn', who: currentActor(battle).id, round: battle.round });
}

/** Passes the turn to the next living combatant by initiative; going past the end of the order starts a new round. */
export function nextTurn(env: BattleEnv, battle: BattleState): void {
  const n = battle.order.length;
  let index = battle.turn;
  for (let i = 0; i < n; i++) {
    index = (index + 1) % n;
    if (index === 0) battle.round += 1;
    const c = combatantOf(battle, battle.order[index]);
    if (c && isAlive(c)) break;
  }
  battle.turn = index;
  beginTurn(env, battle);
}

/**
 * Ends the battle. Victory rolls the usual kill loot table (`kill_<kind>`) for every enemy; defeat is the death of
 * the hero (one run, one life); an escape gives nothing. XP for kills was already granted at each kill.
 */
export function finishBattle(env: BattleEnv, battle: BattleState, status: Exclude<BattleStatus, 'active'>, rng: Rng, cause?: string): void {
  const { ctx } = env;
  battle.status = status;
  battle.actionsLeft = 0;
  if (status === 'victory' && !env.lootInCorpses) {
    for (const c of battle.combatants) if (c.enemy) rollLoot(ctx, rng, `kill_${c.enemy.kind}`, battle.deltas);
  }
  if (status === 'defeat') die(ctx, cause ?? 'killed');
  addLog(env, battle, cause ? { kind: 'end', status, cause } : { kind: 'end', status });
}
