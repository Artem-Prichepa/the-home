/**
 * Command pattern for the grid battle: every action of the hero (and of an enemy strategy) is a command object
 * with the same two steps. `validate` checks it against the rules and the state without changing anything and
 * says how many actions it costs; `execute` applies it. The invoker (`act`) checks the turn and the actions left,
 * so a refused command never changes the battle or the run: the client only asks, the server decides.
 */
import { z } from 'zod';
import { catalogIndex, inBounds, objectCells, type Cover, type Point } from '../../battlemap/core';
import { isSuccess, rollCheck, rollDice } from '../dice';
import { countItem, removeItem } from '../hero/inventory';
import { grantXp, xpForKill } from '../hero/leveling';
import { heroSheet } from '../hero/stats';
import { deriveRng, type Rng } from '../rng';
import { changeHp } from '../scenes/effects';
import { GameError, type RollPart, type RollRecord, type RunState } from '../types';
import { battleGrid, costMap, coverBetween, distance, pathTo, samePoint, touching } from './field';
import { addLog, combatantOf, currentActor, finishBattle, isAlive, nextTurn, occupantAt } from './state';
import type { AttackProfile, BattleEnv, BattleState, Combatant, CommandInput, GridContent, WeaponProfile } from './types';

const refuse = (code: string, params: Record<string, unknown> = {}): GameError => new GameError(code, params);

// ---------- Attacks: what strikes with what ----------

export interface Strike {
  profile: AttackProfile;
  /** The hero's firearm when shooting (it spends rounds), otherwise null. */
  firearm: WeaponProfile | null;
  dice: string;
  damageBonus: number;
  /** Attack bonus without the range and multiple-attack penalties. */
  parts: RollPart[];
  rollType: RollRecord['type'];
  /** Naturals below 20 that also count as a 20 (the hero's specialization; 0 for enemies). */
  critRange: number;
}

/** The hero's weapon as the grid sees it (null for bare hands). */
export function heroWeapon(env: BattleEnv): WeaponProfile | null {
  const id = env.ctx.run.equipment.weapon;
  return id ? (env.grid.weapons.get(id) ?? null) : null;
}

/** The attack variant that is a blow with bare hands (`weaponId: 'fist'`). */
export const FIST = 'fist';

/**
 * The weapon of an attack variant: `fist` is null (bare hands), anything else a weapon of the grid that the hero has
 * equipped or carries in the bag. Refusals: `unknown_weapon`, `not_a_weapon`, `weapon_not_owned`.
 */
export function chosenWeapon(env: BattleEnv, weaponId: string): WeaponProfile | null {
  if (weaponId === FIST) return null;
  const { run, content } = env.ctx;
  if (!content.items.has(weaponId)) throw refuse('unknown_weapon', { weaponId });
  const weapon = env.grid.weapons.get(weaponId);
  if (!weapon) throw refuse('not_a_weapon', { weaponId });
  if (run.equipment.weapon !== weaponId && countItem(run, weaponId) < 1) throw refuse('weapon_not_owned', { weaponId });
  return weapon;
}

/** Every firearm and blade the hero has (the equipped one first, then the bag in its order), all of the grid. */
export function ownedWeapons(run: RunState, grid: GridContent): WeaponProfile[] {
  const ids = [run.equipment.weapon, ...Object.keys(run.inventory).filter((id) => countItem(run, id) > 0)];
  const out: WeaponProfile[] = [];
  for (const id of ids) {
    const w = id ? grid.weapons.get(id) : undefined;
    if (w && !out.includes(w)) out.push(w);
  }
  return out;
}

/** Rounds in the magazine of `weapon`: the equipped one keeps `battle.loaded`, one from the bag its own count. */
export function loadedOf(run: RunState, battle: Pick<BattleState, 'loaded' | 'magazines'>, weapon: WeaponProfile): number {
  if (!weapon.ammo) return 0;
  if (weapon.id === run.equipment.weapon) return battle.loaded;
  const bag = countItem(run, weapon.ammo);
  return Math.min(battle.magazines?.[weapon.id] ?? Math.min(weapon.magazine ?? 0, bag), bag);
}

export interface AttackOption {
  /** A weapon id or `fist`. */
  id: string;
  kind: 'ranged' | 'melee' | 'fist';
  /** Firearms: the ammo item and the rounds in the magazine. */
  ammo?: string;
  loaded?: number;
}

/** The hero's attack variants: the equipped weapon first, then the bag, and always the bare fist last. */
export function attackOptions(run: RunState, grid: GridContent, battle: Pick<BattleState, 'loaded' | 'magazines'>): AttackOption[] {
  const out: AttackOption[] = ownedWeapons(run, grid).map((w) =>
    w.tags.includes('ranged') ? { id: w.id, kind: 'ranged', ...(w.ammo ? { ammo: w.ammo, loaded: loadedOf(run, battle, w) } : {}) } : { id: w.id, kind: 'melee' },
  );
  out.push({ id: FIST, kind: 'fist' });
  return out;
}

function setLoaded(env: BattleEnv, battle: BattleState, weapon: WeaponProfile, rounds: number): void {
  if (weapon.id === env.ctx.run.equipment.weapon) battle.loaded = rounds;
  else (battle.magazines ??= {})[weapon.id] = rounds;
}

/**
 * How `actor` attacks. Enemies: their attack profile with the stat block from EnemyFactory. The hero: the same
 * numbers as in the map combat (shot: Dexterity + level + gear - armor penalty; blow: Strength + level + gear and
 * Strength to damage). `weaponId` picks the variant (a weapon equipped or from the bag, or `fist`); the gear bonus
 * then counts the potency of that weapon instead of the equipped one. Without it the equipped weapon strikes, and
 * `melee` with a firearm in hands is a blow with whatever is at hand: bare-hands die, no potency.
 */
export function strikeOf(env: BattleEnv, actor: Combatant, melee?: boolean, weaponId?: string): Strike {
  const { ctx, grid } = env;
  if (actor.enemy) {
    const tactics = grid.enemies.get(actor.templateId);
    if (!tactics) throw new GameError('unknown_enemy_tactics', { id: actor.templateId }, 500);
    return {
      profile: tactics.attack,
      firearm: null,
      dice: actor.enemy.damageDice,
      damageBonus: actor.enemy.damageBonus,
      parts: [{ key: 'attack', value: actor.enemy.attackBonus }],
      rollType: 'enemy_attack',
      critRange: 0,
    };
  }
  const sheet = heroSheet(ctx.run, ctx.content);
  const potencyOf = (w: WeaponProfile | null) => (w ? (ctx.content.items.get(w.id)?.weapon?.potency ?? 0) : 0);
  const equipped = heroWeapon(env);
  const weapon = weaponId === undefined ? equipped : chosenWeapon(env, weaponId);
  // Gear without the equipped weapon's potency, plus the potency of the weapon that strikes.
  const gearOf = (w: WeaponProfile | null) => sheet.attackBonus - potencyOf(equipped) + potencyOf(w);
  if (weapon?.tags.includes('ranged') && (weaponId !== undefined || !melee)) {
    return {
      profile: weapon,
      firearm: weapon,
      dice: weapon.damageDice,
      damageBonus: 0,
      parts: [
        { key: 'dex', value: sheet.mods.dex },
        { key: 'level', value: sheet.level },
        { key: 'gear', value: gearOf(weapon) },
        { key: 'penalty', value: -sheet.dexPenalty },
        { key: 'spec', value: sheet.bonuses.rangedAttack },
      ],
      rollType: 'attack',
      critRange: sheet.bonuses.rangedCritRange,
    };
  }
  const armed = weapon?.tags.includes('melee') ? weapon : null;
  return {
    profile: armed ?? grid.rules.unarmed,
    firearm: null,
    dice: armed ? armed.damageDice : ctx.content.balance.hero.unarmedDice,
    damageBonus: sheet.mods.str,
    parts: [
      { key: 'str', value: sheet.mods.str },
      { key: 'level', value: sheet.level },
      { key: 'gear', value: gearOf(armed) },
      { key: 'spec', value: sheet.bonuses.meleeAttack },
    ],
    rollType: 'melee',
    critRange: sheet.bonuses.meleeCritRange,
  };
}

/** Penalty for distance: `value` for every full `step` cells beyond the first step. */
export function rangePenaltyOf(profile: AttackProfile, dist: number): number {
  const p = profile.rangePenalty;
  return p ? p.value * Math.floor((dist - 1) / p.step) : 0;
}

/**
 * The hero's attacks skip the distance (no `out_of_range`, no range penalty) while `rules.ignoreAttackRange` is on
 * (the default). Enemies keep their ranges: their tactics are built on them.
 */
const ignoresRange = (env: BattleEnv, actor: Combatant): boolean => actor.side === 'hero' && env.grid.rules.ignoreAttackRange !== false;

/** Harm to a combatant; the hero's HP lives in the run (with the usual clamping and deltas). */
function damage(env: BattleEnv, battle: BattleState, target: Combatant, amount: number): void {
  if (target.side === 'hero') {
    changeHp(env.ctx, -amount, battle.deltas);
    target.hp = env.ctx.run.hero.hp;
  } else {
    target.hp = Math.max(0, target.hp - amount);
    if (target.enemy) target.enemy.hp = target.hp;
  }
}

// ---------- Commands ----------

export abstract class BattleCommand {
  abstract readonly type: CommandInput['type'];
  /** Checks the command; returns the actions it costs or throws a refusal (GameError). Changes nothing. */
  abstract validate(env: BattleEnv, battle: BattleState, actor: Combatant): number;
  /** Applies a validated command. */
  abstract execute(env: BattleEnv, battle: BattleState, actor: Combatant, rng: Rng): void;
}

/** Move over side neighbours along the cheapest way; one action covers up to `speed` (a difficult cell costs more). */
class MoveCommand extends BattleCommand {
  readonly type = 'move';
  private path: Point[] = [];
  private cost = 0;

  constructor(private readonly to: Point) {
    super();
  }

  validate(env: BattleEnv, battle: BattleState, actor: Combatant): number {
    const { x, y } = this.to;
    if (!inBounds(env.map, x, y)) throw refuse('out_of_bounds', { x, y });
    if (x === actor.x && y === actor.y) throw refuse('no_move');
    if (occupantAt(battle, this.to)) throw refuse('cell_occupied', { x, y });
    const grid = battleGrid(env, battle);
    if (!grid[y][x].passable) throw refuse('cell_blocked', { x, y });
    // Through one's own side, never through an opponent; the end cell is free (checked above).
    const map = costMap(grid, actor, {
      difficultCost: env.grid.rules.difficultCost,
      blocked: (cx, cy) => battle.combatants.some((c) => isAlive(c) && c.side !== actor.side && c.x === cx && c.y === cy),
    });
    const cost = map.dist[y][x];
    if (!Number.isFinite(cost)) throw refuse('no_path', { x, y });
    this.path = pathTo(map, this.to);
    this.cost = cost;
    return Math.ceil(cost / actor.speed);
  }

  execute(env: BattleEnv, battle: BattleState, actor: Combatant, rng: Rng): void {
    actor.x = this.to.x;
    actor.y = this.to.y;
    addLog(env, battle, { kind: 'move', who: actor.id, path: this.path, cost: this.cost, actions: Math.ceil(this.cost / actor.speed) });
    if (actor.side === 'hero' && env.map.zones.exit.some((e) => samePoint(e, actor))) finishBattle(env, battle, 'escaped', rng);
  }
}

/** A shot or a blow: d20 + bonus against armor + cover; a critical hit (10 over, or a natural 20 on a hit) doubles damage. */
class AttackCommand extends BattleCommand {
  readonly type = 'attack';
  private plan: { target: Combatant; strike: Strike; dist: number; cover: Cover } | null = null;

  constructor(private readonly input: { target: string; melee?: boolean; weaponId?: string; sneak?: boolean }) {
    super();
  }

  /** A strike from ambush: only the hero's, and only the first attack of the battle. */
  private get sneak(): boolean {
    return !!this.input.sneak;
  }

  validate(env: BattleEnv, battle: BattleState, actor: Combatant): number {
    const target = combatantOf(battle, this.input.target);
    if (!target || !isAlive(target)) throw refuse('unknown_target', { target: this.input.target });
    if (target.side === actor.side) throw refuse('not_an_enemy', { target: target.id });
    if (this.sneak && (actor.side !== 'hero' || battle.log.some((l) => l.kind === 'attack' || l.kind === 'sneak'))) throw refuse('no_sneak_attack');
    // Only the hero has weapons to choose from; an enemy strikes with its own attack whatever it sends.
    const strike = strikeOf(env, actor, this.input.melee, actor.side === 'hero' ? this.input.weaponId : undefined);
    const { min, max } = strike.profile.range;
    const dist = distance(actor, target);
    if (!this.sneak && !ignoresRange(env, actor) && (dist < min || dist > max)) throw refuse('out_of_range', { distance: dist, min, max });
    // From ambush the hero picks the moment: no line of sight is needed (cover counts as none).
    const cover = this.sneak ? 'none' : coverBetween(battleGrid(env, battle), actor, target);
    if (cover === null) throw refuse('no_line_of_sight', { target: target.id });
    const gun = strike.firearm;
    if (gun?.ammo && loadedOf(env.ctx.run, battle, gun) < gun.ammoPerShot) {
      throw refuse(countItem(env.ctx.run, gun.ammo) >= gun.ammoPerShot ? 'reload_needed' : 'no_ammo', { ammo: gun.ammo });
    }
    this.plan = { target, strike, dist, cover };
    const costs = env.grid.rules.costs;
    return strike.profile.tags.includes('heavy') ? costs.heavyAttack : costs.attack;
  }

  execute(env: BattleEnv, battle: BattleState, actor: Combatant, rng: Rng): void {
    if (!this.plan) throw new GameError('command_not_validated', {}, 500);
    const { target, strike, dist, cover } = this.plan;
    const { ctx, grid } = env;
    const rules = grid.rules;
    const maps = rules.multipleAttackPenalty;
    // The hero's variant goes to the log (the journal names it: «(Лом)», «(кулак)»).
    const weaponId = 'id' in strike.profile ? (strike.profile as WeaponProfile).id : FIST;
    if (this.sneak) {
      // From ambush: no roll, the target falls; the shot still spends its rounds and counts as an attack of the turn.
      battle.attacksThisTurn += 1;
      const gun = strike.firearm;
      if (gun?.ammo) {
        const left = loadedOf(env.ctx.run, battle, gun) - gun.ammoPerShot;
        removeItem(ctx.run, gun.ammo, gun.ammoPerShot, battle.deltas);
        setLoaded(env, battle, gun, left);
      }
      damage(env, battle, target, target.hp);
      addLog(env, battle, { kind: 'sneak', who: actor.id, target: target.id, weapon: weaponId, noise: strike.profile.noise, killed: true });
      return this.afterKill(env, battle, actor, target, rng);
    }
    const armor = target.enemy ? target.enemy.ac : heroSheet(ctx.run, ctx.content).ac;
    const roll = rollCheck(rng, {
      type: strike.rollType,
      who: actor.side === 'hero' ? 'player' : 'enemy',
      stat: strike.rollType === 'attack' ? 'dex' : strike.rollType === 'melee' ? 'str' : undefined,
      parts: [
        ...strike.parts,
        { key: 'range', value: ignoresRange(env, actor) ? 0 : -rangePenaltyOf(strike.profile, dist) },
        { key: 'map', value: -maps[Math.min(battle.attacksThisTurn, maps.length - 1)] },
      ],
      target: armor + rules.coverAc[cover] + (target.blocking ? rules.blockAc : 0),
      critRange: strike.critRange,
    });
    battle.attacksThisTurn += 1;
    const gun = strike.firearm;
    if (gun?.ammo) {
      const left = loadedOf(env.ctx.run, battle, gun) - gun.ammoPerShot;
      removeItem(ctx.run, gun.ammo, gun.ammoPerShot, battle.deltas);
      setLoaded(env, battle, gun, left);
    }
    roll.damageDice = strike.dice;
    if (isSuccess(roll.degree)) {
      let amount = Math.max(1, rollDice(strike.dice, rng) + strike.damageBonus);
      if (roll.degree === 'crit_success') amount *= 2;
      roll.damage = amount;
      damage(env, battle, target, amount);
    } else if (roll.degree === 'crit_failure' && gun?.ammo && loadedOf(env.ctx.run, battle, gun) > 0) {
      // A misfire, as in the map combat: one more round is lost clearing the weapon.
      const left = loadedOf(env.ctx.run, battle, gun) - 1;
      removeItem(ctx.run, gun.ammo, 1, battle.deltas);
      setLoaded(env, battle, gun, left);
      roll.note = 'jam';
    }
    const killed = !isAlive(target);
    const block = target.blocking && rules.blockAc ? { block: rules.blockAc } : {};
    const weapon = actor.side === 'hero' ? { weapon: weaponId } : {};
    addLog(env, battle, { kind: 'attack', who: actor.id, target: target.id, roll, distance: dist, cover, noise: strike.profile.noise, killed, ...block, ...weapon });
    if (killed) this.afterKill(env, battle, actor, target, rng);
  }

  /** A target fell: the hero's death ends the battle; an enemy's gives XP, and the last one a victory. */
  private afterKill(env: BattleEnv, battle: BattleState, actor: Combatant, target: Combatant, rng: Rng): void {
    const { ctx } = env;
    if (target.side === 'hero') return finishBattle(env, battle, 'defeat', rng, `killed:${actor.templateId}`);
    if (target.enemy && actor.side === 'hero') {
      // The usual kill: rating counter (EnemyKilled) and XP by the level difference.
      ctx.emit('EnemyKilled', { enemy: target.enemy.templateId, kind: target.enemy.kind, level: target.enemy.level });
      grantXp(ctx, xpForKill(target.enemy.level, ctx.run.hero.level, target.enemy.xp, ctx.content), battle.deltas);
    }
    if (!battle.combatants.some((c) => c.side === 'enemy' && isAlive(c))) finishBattle(env, battle, 'victory', rng);
  }
}

/** A healing item from the bag, or the ammo of the hero's weapon, which reloads it. Only the hero carries items. */
class UseItemCommand extends BattleCommand {
  readonly type = 'useItem';
  private plan: { use: 'heal'; amount: number } | { use: 'reload'; amount: number; weapon: WeaponProfile } | null = null;

  constructor(private readonly item: string) {
    super();
  }

  validate(env: BattleEnv, battle: BattleState, actor: Combatant): number {
    const { run, content } = env.ctx;
    if (actor.side !== 'hero') throw refuse('not_usable', { item: this.item });
    const def = content.items.get(this.item);
    if (!def) throw refuse('unknown_item', { item: this.item });
    const have = countItem(run, this.item);
    if (have < 1) throw refuse('no_items', { item: this.item });
    const costs = env.grid.rules.costs;
    if (def.heal) {
      this.plan = { use: 'heal', amount: def.heal };
      return costs.useItem;
    }
    // The ammo reloads the equipped weapon if it takes it, otherwise the first firearm in the bag that does and is not full.
    const guns = ownedWeapons(env.ctx.run, env.grid).filter((w) => w.ammo === this.item && w.magazine);
    const weapon = guns.find((w) => loadedOf(env.ctx.run, battle, w) < Math.min(w.magazine!, have)) ?? guns[0];
    if (weapon?.magazine) {
      const fill = Math.min(weapon.magazine, have);
      if (loadedOf(env.ctx.run, battle, weapon) >= fill) throw refuse('already_loaded', { item: this.item });
      this.plan = { use: 'reload', amount: fill, weapon };
      return weapon.tags.includes('heavy') ? costs.heavyReload : costs.reload;
    }
    throw refuse('not_usable', { item: this.item });
  }

  execute(env: BattleEnv, battle: BattleState, actor: Combatant): void {
    if (!this.plan) throw new GameError('command_not_validated', {}, 500);
    const { ctx } = env;
    if (this.plan.use === 'heal') {
      removeItem(ctx.run, this.item, 1, battle.deltas);
      changeHp(ctx, this.plan.amount, battle.deltas);
      actor.hp = ctx.run.hero.hp;
    } else {
      setLoaded(env, battle, this.plan.weapon, this.plan.amount);
    }
    addLog(env, battle, { kind: 'item', who: actor.id, item: this.item, use: this.plan.use, amount: this.plan.amount });
  }
}

/** Open or close a door, gate, wicket or window next to the actor (or the one it stands in, to open it). */
class OpenObjectCommand extends BattleCommand {
  readonly type = 'openObject';
  private want = true;

  constructor(private readonly input: { object: number; open?: boolean }) {
    super();
  }

  validate(env: BattleEnv, battle: BattleState, actor: Combatant): number {
    const i = this.input.object;
    const obj = env.map.objects[i];
    const def = obj ? catalogIndex(env.catalog).objects.get(obj.id) : undefined;
    if (!obj || !def) throw refuse('unknown_object', { object: i });
    if (!def.openable) throw refuse('not_openable', { object: i });
    const now = battle.open[String(i)] ?? !!obj.open;
    const want = this.input.open ?? !now;
    if (want === now) throw refuse(want ? 'already_open' : 'already_closed', { object: i });
    const cells = objectCells(obj, def);
    if (!cells.some((c) => touching(c, actor))) throw refuse('too_far', { object: i });
    // Nobody can be shut inside a door that would stop being passable.
    if (!want && !def.passable && cells.some((c) => occupantAt(battle, c))) throw refuse('object_blocked', { object: i });
    this.want = want;
    return env.grid.rules.costs.openObject;
  }

  execute(env: BattleEnv, battle: BattleState, actor: Combatant): void {
    battle.open[String(this.input.object)] = this.want;
    addLog(env, battle, { kind: 'object', who: actor.id, object: this.input.object, open: this.want });
  }
}

/**
 * Takes a guard: `rules.blockAc` more armor against attacks until the start of the actor's next turn, whatever it does
 * after it in this turn. Once a turn: a second block is refused.
 */
class BlockCommand extends BattleCommand {
  readonly type = 'block';

  validate(env: BattleEnv, _battle: BattleState, actor: Combatant): number {
    if (actor.blocking) throw refuse('already_blocking');
    return env.grid.rules.costs.block;
  }

  execute(env: BattleEnv, battle: BattleState, actor: Combatant): void {
    actor.blocking = true;
    addLog(env, battle, { kind: 'block', who: actor.id });
  }
}

class EndTurnCommand extends BattleCommand {
  readonly type = 'endTurn';

  validate(): number {
    return 0;
  }

  execute(): void {}
}

const inputSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('move'), x: z.number().int(), y: z.number().int() }).strict(),
  z
    .object({
      type: z.literal('attack'),
      target: z.string().min(1).max(32),
      melee: z.boolean().optional(),
      weaponId: z.string().min(1).max(64).optional(),
      sneak: z.boolean().optional(),
    })
    .strict(),
  z.object({ type: z.literal('useItem'), item: z.string().min(1).max(64) }).strict(),
  z.object({ type: z.literal('openObject'), object: z.number().int().min(0), open: z.boolean().optional() }).strict(),
  z.object({ type: z.literal('block') }).strict(),
  z.object({ type: z.literal('endTurn') }).strict(),
]);

/** Factory of commands from what a client sent; anything malformed is a 400. */
export function parseCommand(input: unknown): BattleCommand {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) throw new GameError('bad_command', {}, 400);
  const cmd = parsed.data;
  switch (cmd.type) {
    case 'move':
      return new MoveCommand({ x: cmd.x, y: cmd.y });
    case 'attack':
      return new AttackCommand(cmd);
    case 'useItem':
      return new UseItemCommand(cmd.item);
    case 'openObject':
      return new OpenObjectCommand(cmd);
    case 'block':
      return new BlockCommand();
    case 'endTurn':
      return new EndTurnCommand();
  }
}

/** Everything that can refuse a command: the battle is on, the actor is alive, it is its turn, the actions suffice. */
function prepare(env: BattleEnv, battle: BattleState, actorId: string, input: unknown): { command: BattleCommand; actor: Combatant; cost: number } {
  if (battle.status !== 'active') throw refuse('battle_over', { status: battle.status });
  const command = parseCommand(input);
  const actor = combatantOf(battle, actorId);
  if (!actor || !isAlive(actor)) throw new GameError('unknown_combatant', { id: actorId }, 400);
  const turn = currentActor(battle).id;
  if (turn !== actor.id) throw refuse('not_your_turn', { turn });
  const cost = command.validate(env, battle, actor);
  if (cost > battle.actionsLeft) throw refuse('not_enough_actions', { need: cost, left: battle.actionsLeft });
  return { command, actor, cost };
}

/** Would the command be accepted now? (Strategies use it to plan by the same rules.) */
export function checkCommand(
  env: BattleEnv,
  battle: BattleState,
  actorId: string,
  input: CommandInput,
): { ok: true; cost: number } | { ok: false; code: string; params: Record<string, unknown> } {
  try {
    return { ok: true, cost: prepare(env, battle, actorId, input).cost };
  } catch (e) {
    if (e instanceof GameError) return { ok: false, code: e.code, params: e.params };
    throw e;
  }
}

/**
 * The invoker: validates and executes one command of `actorId`. The turn passes on after `endTurn`, or when no
 * actions are left for an enemy (for the hero only with `rules.autoEndTurn`). `rng` replaces the battle's own roll source (tests script dice with it).
 */
export function act(env: BattleEnv, battle: BattleState, actorId: string, input: unknown, rng?: Rng): void {
  const { command, actor, cost } = prepare(env, battle, actorId, input);
  const dice = rng ?? deriveRng(battle.seed, battle.counter);
  battle.counter += 1;
  command.execute(env, battle, actor, dice);
  if (battle.status !== 'active') return;
  battle.actionsLeft -= cost;
  // The hero's turn ends only by `endTurn` (unless `autoEndTurn`): the player sees the spent actions first.
  const spent = battle.actionsLeft <= 0 && (actor.side !== 'hero' || env.grid.rules.autoEndTurn);
  if (command.type === 'endTurn' || spent) nextTurn(env, battle);
}
