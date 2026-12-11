import { rollCheck, rollDice } from '../dice';
import type { Ctx } from '../events';
import { countItem, currentAmmo, itemDef, removeItem } from '../hero/inventory';
import { grantXp, xpForKill } from '../hero/leveling';
import { heroSheet, type HeroSheet, type TempEffect } from '../hero/stats';
import type { Rng } from '../rng';
import { die } from '../run/lifecycle';
import { changeHp, rollLoot } from '../scenes/effects';
import { abortSceneOnFlee, afterCombatVictory } from '../scenes/scenes';
import { GameError, type CombatEnemy, type CombatState, type Deltas, type RollRecord, type RunMode } from '../types';
import { campById, damageUnit, setCooldown } from '../world/common';

export const COMBAT_ACTIONS = ['attack', 'melee', 'aim', 'defend', 'item', 'flee'] as const;
export type CombatActionId = (typeof COMBAT_ACTIONS)[number];

export interface CombatTurn {
  ctx: Ctx;
  rng: Rng;
  combat: CombatState;
  sheet: HeroSheet;
  itemId?: string;
}

type TurnResult = 'continue' | 'fled' | 'free_attack';

/**
 * Strategy pattern: every combat action is a separate strategy with the same interface.
 * The fight loop does not know what an action does, only whether it is available and how it ended.
 */
export interface CombatActionStrategy {
  readonly id: CombatActionId;
  /** Returns a reason code when the action cannot be used right now, otherwise null. */
  unavailable(turn: CombatTurn): string | null;
  execute(turn: CombatTurn): TurnResult;
}

function tempEffects(ctx: Ctx, combat: CombatState): TempEffect[] {
  const cfg = ctx.content.balance.combat;
  const out: TempEffect[] = [];
  if (combat.defend) out.push({ id: 'defend', mods: { ac: cfg.defendBonus } });
  if (combat.offBalance) out.push({ id: 'off_balance', mods: { ac: -cfg.offBalancePenalty } });
  return out;
}

function log(combat: CombatState, roll: RollRecord): RollRecord {
  combat.log.push(roll);
  if (combat.log.length > 40) combat.log.splice(0, combat.log.length - 40);
  return roll;
}

/** Shared hit resolution for the hero: a critical success doubles the damage. */
function strike(turn: CombatTurn, roll: RollRecord, dice: string, flatBonus: number): void {
  roll.damageDice = dice;
  if (roll.degree === 'success' || roll.degree === 'crit_success') {
    let damage = Math.max(1, rollDice(dice, turn.rng) + flatBonus);
    if (roll.degree === 'crit_success') damage *= 2;
    roll.damage = damage;
    turn.combat.enemy.hp = Math.max(0, turn.combat.enemy.hp - damage);
  }
  turn.combat.aim = false;
}

/** Ranged attack: d20 + Dexterity + level + potency against the enemy AC; spends one round. */
class AttackStrategy implements CombatActionStrategy {
  readonly id = 'attack';

  unavailable({ ctx, sheet }: CombatTurn): string | null {
    if (sheet.weapon?.weapon?.cls !== 'ranged') return 'no_ranged_weapon';
    const ammo = currentAmmo(ctx.run, ctx.content);
    return ammo && ammo.count > 0 ? null : 'no_ammo';
  }

  execute(turn: CombatTurn): TurnResult {
    const { ctx, rng, combat, sheet } = turn;
    const cfg = ctx.content.balance.combat;
    const ammo = currentAmmo(ctx.run, ctx.content);
    if (ammo) removeItem(ctx.run, ammo.id, 1);
    const roll = log(
      combat,
      rollCheck(rng, {
        type: 'attack',
        who: 'player',
        stat: 'dex',
        parts: [
          { key: 'dex', value: sheet.mods.dex },
          { key: 'level', value: sheet.level },
          { key: 'gear', value: sheet.attackBonus },
          { key: 'aim', value: combat.aim ? cfg.aimBonus : 0 },
          { key: 'penalty', value: -sheet.dexPenalty },
          { key: 'spec', value: sheet.bonuses.rangedAttack },
        ],
        target: combat.enemy.ac,
        critRange: sheet.bonuses.rangedCritRange,
      }),
    );
    strike(turn, roll, sheet.weapon?.weapon?.damageDice ?? ctx.content.balance.hero.unarmedDice, 0);
    if (roll.degree === 'crit_failure') {
      // Misfire: the weapon jams and one more round is wasted clearing it.
      const left = currentAmmo(ctx.run, ctx.content);
      if (left && left.count > 0) removeItem(ctx.run, left.id, 1);
      roll.note = 'jam';
    }
    return 'continue';
  }
}

/** Melee: d20 + Strength + level (+ potency of a melee weapon); damage adds the Strength modifier. */
class MeleeStrategy implements CombatActionStrategy {
  readonly id = 'melee';

  unavailable(): string | null {
    return null;
  }

  execute(turn: CombatTurn): TurnResult {
    const { ctx, rng, combat, sheet } = turn;
    const cfg = ctx.content.balance.combat;
    const weapon = sheet.weapon?.weapon;
    const armed = weapon?.cls === 'melee';
    // With a firearm in hands the hero strikes with whatever is at hand: no potency, basic die.
    const gear = armed ? sheet.attackBonus : sheet.attackBonus - (weapon?.potency ?? 0);
    const roll = log(
      combat,
      rollCheck(rng, {
        type: 'melee',
        who: 'player',
        stat: 'str',
        parts: [
          { key: 'str', value: sheet.mods.str },
          { key: 'level', value: sheet.level },
          { key: 'gear', value: gear },
          { key: 'aim', value: combat.aim ? cfg.aimBonus : 0 },
          { key: 'spec', value: sheet.bonuses.meleeAttack },
        ],
        target: combat.enemy.ac,
        critRange: sheet.bonuses.meleeCritRange,
      }),
    );
    strike(turn, roll, armed && weapon ? weapon.damageDice : ctx.content.balance.hero.unarmedDice, sheet.mods.str);
    if (roll.degree === 'crit_failure') {
      combat.offBalance = true;
      roll.note = 'off_balance';
    }
    return 'continue';
  }
}

/** Take aim: +2 to the next attack. */
class AimStrategy implements CombatActionStrategy {
  readonly id = 'aim';

  unavailable({ combat }: CombatTurn): string | null {
    return combat.aim ? 'already_aiming' : null;
  }

  execute({ combat }: CombatTurn): TurnResult {
    combat.aim = true;
    return 'continue';
  }
}

/** Defend: +2 AC until the hero's next turn. */
class DefendStrategy implements CombatActionStrategy {
  readonly id = 'defend';

  unavailable(): string | null {
    return null;
  }

  execute({ combat }: CombatTurn): TurnResult {
    combat.defend = true;
    return 'continue';
  }
}

/** Use a healing item instead of attacking. */
class ItemStrategy implements CombatActionStrategy {
  readonly id = 'item';

  unavailable({ ctx, itemId }: CombatTurn): string | null {
    if (!itemId) return Object.keys(ctx.run.inventory).some((id) => ctx.content.items.get(id)?.heal) ? null : 'no_items';
    const def = ctx.content.items.get(itemId);
    if (!def?.heal) return 'not_usable';
    return countItem(ctx.run, itemId) > 0 ? null : 'no_items';
  }

  execute({ ctx, itemId }: CombatTurn): TurnResult {
    if (!itemId) throw new GameError('item_required', {}, 400);
    const def = itemDef(ctx.content, itemId);
    removeItem(ctx.run, itemId, 1);
    changeHp(ctx, def.heal ?? 0);
    return 'continue';
  }
}

/** Flee: Dexterity check against the enemy's DC. A critical failure gives the enemy a free attack. */
class FleeStrategy implements CombatActionStrategy {
  readonly id = 'flee';

  unavailable(): string | null {
    return null;
  }

  execute({ rng, combat, sheet }: CombatTurn): TurnResult {
    const roll = log(
      combat,
      rollCheck(rng, {
        type: 'flee',
        who: 'player',
        stat: 'dex',
        parts: [
          { key: 'dex', value: sheet.mods.dex },
          { key: 'level', value: sheet.level },
          { key: 'penalty', value: -sheet.dexPenalty },
          { key: 'spec', value: sheet.bonuses.escape },
        ],
        target: combat.enemy.fleeDc,
      }),
    );
    if (roll.degree === 'success' || roll.degree === 'crit_success') return 'fled';
    return roll.degree === 'crit_failure' ? 'free_attack' : 'continue';
  }
}

export const combatStrategies: Record<CombatActionId, CombatActionStrategy> = {
  attack: new AttackStrategy(),
  melee: new MeleeStrategy(),
  aim: new AimStrategy(),
  defend: new DefendStrategy(),
  item: new ItemStrategy(),
  flee: new FleeStrategy(),
};

/** The enemy attacks: d20 + attack bonus against the hero's AC, with the same four degrees. */
function enemyTurn(ctx: Ctx, rng: Rng, combat: CombatState): void {
  const sheet = heroSheet(ctx.run, ctx.content, tempEffects(ctx, combat));
  const enemy = combat.enemy;
  const roll = log(
    combat,
    rollCheck(rng, {
      type: 'enemy_attack',
      who: 'enemy',
      parts: [
        { key: 'attack', value: enemy.attackBonus },
        { key: 'surprise', value: combat.enemyBonusNext },
      ],
      target: sheet.ac,
    }),
  );
  roll.damageDice = enemy.damageDice;
  if (roll.degree === 'success' || roll.degree === 'crit_success') {
    let damage = Math.max(1, rollDice(enemy.damageDice, rng) + enemy.damageBonus);
    if (roll.degree === 'crit_success') damage *= 2;
    roll.damage = damage;
    changeHp(ctx, -damage);
  } else if (roll.degree === 'crit_failure') {
    // The enemy overextends and leaves an opening.
    combat.aim = true;
    roll.note = 'opening';
  }
  combat.enemyBonusNext = 0;
}

export interface StartCombatOptions {
  origin: CombatState['origin'];
  unitId?: number | null;
  after?: CombatState['after'];
  surprise?: 'player' | 'enemy' | null;
  /** Extra to the hero's initiative (e.g. attacking a group that has not noticed the hero yet). */
  initiativeBonus?: number;
  returnMode: RunMode;
}

export function startCombat(ctx: Ctx, rng: Rng, enemy: CombatEnemy, opts: StartCombatOptions): void {
  const { run, content } = ctx;
  const sheet = heroSheet(run, content);
  const cfg = content.balance.combat;
  const enemyInit = rng.d(20) + enemy.level + content.balance.enemy.initiativeBonus;
  const initiative = rollCheck(rng, {
    type: 'initiative',
    who: 'player',
    stat: 'per',
    parts: [
      { key: 'per', value: sheet.mods.per },
      { key: 'level', value: sheet.level },
      { key: 'ambush', value: opts.initiativeBonus ?? 0 },
      { key: 'spec', value: sheet.bonuses.initiative },
    ],
    target: enemyInit,
  });
  let playerFirst = initiative.total >= enemyInit;
  if (opts.surprise === 'player') playerFirst = true;
  if (opts.surprise === 'enemy') playerFirst = false;
  initiative.note = opts.surprise ? `surprise_${opts.surprise}` : undefined;

  const combat: CombatState = {
    enemy,
    round: 1,
    playerFirst,
    aim: opts.surprise === 'player',
    defend: false,
    offBalance: false,
    enemyBonusNext: opts.surprise === 'enemy' ? cfg.surpriseBonus : 0,
    log: [initiative],
    origin: opts.origin,
    unitId: opts.unitId ?? null,
    returnMode: opts.returnMode,
    after: opts.after ?? null,
  };
  run.combat = combat;
  run.mode = 'combat';
  ctx.emit('CombatStarted', { enemy: enemy.templateId, kind: enemy.kind, level: enemy.level });
  if (!playerFirst) {
    enemyTurn(ctx, rng, combat);
    if (run.hero.hp <= 0) die(ctx, `killed:${enemy.templateId}`);
  }
}

function victory(ctx: Ctx, rng: Rng, combat: CombatState): void {
  const { run, content } = ctx;
  const enemy = combat.enemy;
  const deltas: Deltas = {};
  ctx.emit('EnemyKilled', { enemy: enemy.templateId, kind: enemy.kind, level: enemy.level });
  rollLoot(ctx, rng, `kill_${enemy.kind}`, deltas);
  grantXp(ctx, xpForKill(enemy.level, run.hero.level, enemy.xp, content), deltas);

  const enc = content.balance.world.encounter;
  if (combat.unitId !== null) {
    const unit = run.units.find((u) => u.id === combat.unitId);
    if (unit) {
      setCooldown(run, `unit:${unit.id}`, enc.cooldownHours);
      damageUnit(ctx, unit, enc.unitLossOnWin);
    }
  }
  run.lastOutcome = { context: 'combat', textKey: 'combat.victory', roll: null, deltas, log: combat.log.slice(-8), enemy: enemy.templateId };
  run.combat = null;
  run.mode = combat.returnMode;
  if (combat.after) afterCombatVictory(ctx, rng, combat.after);
}

function fled(ctx: Ctx, combat: CombatState): void {
  const { run } = ctx;
  if (combat.unitId !== null) setCooldown(run, `unit:${combat.unitId}`, ctx.content.balance.world.encounter.cooldownHours);
  run.lastOutcome = {
    context: 'combat',
    textKey: 'combat.fled',
    roll: null,
    deltas: {},
    log: combat.log.slice(-8),
    enemy: combat.enemy.templateId,
  };
  run.combat = null;
  abortSceneOnFlee(ctx);
  // A successful escape always ends on the previous location.
  if (run.action) ctx.emit('ActionInterrupted', { action: run.action.type, reason: 'flee' });
  run.action = null;
  if (run.edge) {
    run.locationId = run.edge.from;
    run.edge = null;
  } else if (run.prevLocationId && run.prevLocationId !== run.locationId) {
    const from = run.locationId;
    run.locationId = run.prevLocationId;
    run.prevLocationId = from;
  }
  if (!run.visited.includes(run.locationId)) run.visited.push(run.locationId);
  run.mode = 'plan';
  ctx.emit('PlayerFled', { locationId: run.locationId });
}

/** One player turn in a fight, followed by the enemy's answer. */
export function combatAction(ctx: Ctx, rng: Rng, actionId: string, itemId?: string): void {
  const { run, content } = ctx;
  const combat = run.combat;
  if (!combat) throw new GameError('not_in_combat');
  if (!(COMBAT_ACTIONS as readonly string[]).includes(actionId)) throw new GameError('unknown_combat_action', { action: actionId }, 400);
  const strategy = combatStrategies[actionId as CombatActionId];
  const turn: CombatTurn = { ctx, rng, combat, sheet: heroSheet(run, content, tempEffects(ctx, combat)), itemId };
  const reason = strategy.unavailable(turn);
  if (reason) throw new GameError('combat_action_unavailable', { action: actionId, reason });

  // Defence lasts until the hero acts again.
  combat.defend = false;
  const result = strategy.execute(turn);

  if (combat.enemy.hp <= 0) return victory(ctx, rng, combat);
  if (result === 'fled') return fled(ctx, combat);

  combat.offBalance = combat.offBalance && actionId === 'melee';
  enemyTurn(ctx, rng, combat);
  if (run.hero.hp > 0 && result === 'free_attack') enemyTurn(ctx, rng, combat);
  combat.offBalance = false;
  if (run.hero.hp <= 0) return die(ctx, `killed:${combat.enemy.templateId}`);
  combat.round += 1;
}

/** Which actions the client may offer right now (with reasons for the disabled ones). */
export function availableCombatActions(ctx: Ctx): { id: CombatActionId; disabled: string | null }[] {
  const combat = ctx.run.combat;
  if (!combat) return [];
  const turn: CombatTurn = { ctx, rng: null as unknown as Rng, combat, sheet: heroSheet(ctx.run, ctx.content) };
  return COMBAT_ACTIONS.map((id) => ({ id, disabled: combatStrategies[id].unavailable(turn) }));
}

/** Harm to the source camp when a road fight near it is won. */
export function harmCamp(ctx: Ctx, campId: number, loss: number): void {
  const camp = campById(ctx.run, campId);
  if (camp) camp.pop = Math.max(0, camp.pop - loss);
}

