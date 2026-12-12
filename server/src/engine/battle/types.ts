/**
 * Turn-based battle on a square grid (a battle map from server/content/battlemaps): types of the rules content
 * and of the battle state. The state is plain JSON, so it can be stored and sent as it is.
 */
import type { BattleCatalog, BattleMap, ContainerCatalog, Cover, Point } from '../../battlemap/core';
import type { Ctx } from '../events';
import type { CombatEnemy, Deltas, RollRecord } from '../types';

export const WEAPON_TAGS = ['melee', 'ranged', 'heavy'] as const;
export type WeaponTag = (typeof WEAPON_TAGS)[number];

/** Strategies of enemy behaviour; which one an enemy uses is set in its data (enemies.json, `tactics.behavior`). */
export const BEHAVIORS = ['rush', 'keepDistance', 'seekCover'] as const;
export type BehaviorId = (typeof BEHAVIORS)[number];

/** `-value` to the attack roll for every full `step` cells beyond the first `step` (1..step: 0, step+1..2*step: -value). */
export interface RangePenalty {
  step: number;
  value: number;
}

/** How something attacks on the grid: a weapon of the hero or the natural attack of an enemy. */
export interface AttackProfile {
  /** `melee` or `ranged` (exactly one), optionally `heavy`: an attack costs `costs.heavyAttack`, a reload `costs.heavyReload`. */
  tags: WeaponTag[];
  /** Distance in cells, both ends included. */
  range: { min: number; max: number };
  rangePenalty?: RangePenalty;
  /** How far the attack is heard, in cells (kept in the log for the next stages: nothing reacts to it yet). */
  noise: number;
}

/** Grid properties of a weapon from weapons.json; `damageDice` is the same field the map combat uses. */
export interface WeaponProfile extends AttackProfile {
  id: string;
  damageDice: string;
  ammo: string | null;
  /** Rounds one shot takes from the magazine and the bag (0 for melee weapons). */
  ammoPerShot: number;
  /** Rounds the weapon holds; reloading is `useItem` with the weapon's ammo. Melee weapons have none. */
  magazine?: number;
}

/** Grid data of an enemy template (enemies.json, `tactics`). */
export interface EnemyTactics {
  behavior: BehaviorId;
  /** Cells one move action can cover. */
  speed: number;
  /** Dexterity value; initiative adds its modifier (value - 10). */
  dex: number;
  attack: AttackProfile;
}

export interface GridRules {
  version: 1;
  actionsPerTurn: number;
  /**
   * Whether the hero's turn passes on by itself once their actions are spent. Off in the game (the player ends the
   * turn with `endTurn`); the simulator turns it on. Enemies' turns always end when their actions are spent.
   */
  autoEndTurn: boolean;
  /** Cost of entering a difficult cell (mud, swamp, overrides) in steps of speed; a plain cell costs 1. */
  difficultCost: number;
  hero: { speed: number };
  costs: { attack: number; heavyAttack: number; useItem: number; reload: number; heavyReload: number; openObject: number; block: number; escape: number };
  /** Added to the armor of one who blocks, until the start of its next turn. */
  blockAc: number;
  /** Penalty of the 1st, 2nd, 3rd and later attacks in one turn. */
  multipleAttackPenalty: number[];
  /** Added to the armor of a target behind cover. */
  coverAc: Record<Cover, number>;
  /** The hero's bare hands (or a firearm used as a club); the damage die is balance.hero.unarmedDice. */
  unarmed: AttackProfile;
  ai: { keepDistanceMin: number };
  /** How many log entries a battle keeps. */
  logKeep: number;
  /** The hero attacks any enemy in sight whatever the distance, with no range penalty (absent: true). */
  ignoreAttackRange?: boolean;
}

export interface GridContent {
  rules: GridRules;
  weapons: Map<string, WeaponProfile>;
  enemies: Map<string, EnemyTactics>;
}

// ---------- Battle state ----------

export type Side = 'hero' | 'enemy';
export type BattleStatus = 'active' | 'victory' | 'escaped' | 'defeat';

export interface Combatant {
  /** `hero`, or `e1`, `e2`, ... in the order the enemies were given. */
  id: string;
  side: Side;
  /** `hero` or the enemy template id. */
  templateId: string;
  x: number;
  y: number;
  /** For the hero a mirror of run.hero.hp (the run stays the single source). */
  hp: number;
  maxHp: number;
  speed: number;
  dexMod: number;
  initiative: number;
  /** Enemies only: the stat block from EnemyFactory and the behaviour from the enemy's data. */
  enemy: CombatEnemy | null;
  behavior: BehaviorId | null;
  /** Blocking (the `block` command): `rules.blockAc` more armor until the start of its next turn. */
  blocking?: boolean;
}

export type BattleLogEntry =
  | { kind: 'initiative'; who: string; d20: number; mod: number; total: number }
  | { kind: 'turn'; who: string; round: number }
  | { kind: 'move'; who: string; path: Point[]; cost: number; actions: number }
  | { kind: 'attack'; who: string; target: string; roll: RollRecord; distance: number; cover: Cover; noise: number; killed: boolean; block?: number; weapon?: string; free?: boolean }
  | { kind: 'block'; who: string }
  /** A blow from ambush (the first strike of a standoff): no roll, the target falls. */
  | { kind: 'sneak'; who: string; target: string; weapon: string; noise: number; killed: true }
  /** The hero leaves the fight through a portal of the map (the exploration's `escape`). */
  | { kind: 'escape'; who: string; portal: string }
  | { kind: 'item'; who: string; item: string; use: 'heal' | 'reload'; amount: number }
  | { kind: 'object'; who: string; object: number; open: boolean }
  | { kind: 'end'; status: BattleStatus; cause?: string };

export interface BattleState {
  mapId: string;
  /** Rolls come from deriveRng(seed, counter); the counter moves on with every accepted command. */
  seed: number;
  counter: number;
  round: number;
  /** Combatant ids by initiative, the first acts first. */
  order: string[];
  /** Index in `order` of the one acting now. */
  turn: number;
  actionsLeft: number;
  attacksThisTurn: number;
  combatants: Combatant[];
  /** Current state of every openable object, by its index in map.objects (JSON keys are strings). */
  open: Record<string, boolean>;
  /**
   * Rounds in the magazine of the hero's weapon (run.equipment.weapon; there is no way to change it in a battle).
   * They are counted in the bag too: a shot takes them from both, a reload only fills the magazine from the bag.
   */
  loaded: number;
  /**
   * Rounds in the magazines of firearms from the bag (an attack variant with `weaponId`), by weapon id; absent: the
   * magazine is filled from the bag the first time that weapon is used. Never more than the bag holds.
   */
  magazines?: Record<string, number>;
  status: BattleStatus;
  /** What the battle changed in the run: HP, spent items, XP for kills, loot of a victory. */
  deltas: Deltas;
  log: BattleLogEntry[];
}

/** Everything a battle needs besides its state: the run (through the engine context), the rules and the map. */
export interface BattleEnv {
  ctx: Ctx;
  grid: GridContent;
  map: BattleMap;
  catalog: BattleCatalog;
  /** Containers of the map count as obstacles (a battle that starts from exploration); absent: none. */
  containers?: ContainerCatalog;
  /**
   * The loot of the fallen lies in their corpses on the map (exploration): a victory then rolls no kill loot table
   * into the bag, so nothing is given twice.
   */
  lootInCorpses?: boolean;
}

/** What a client (or an enemy strategy) may ask for; the server checks every command. */
export type CommandInput =
  | { type: 'move'; x: number; y: number }
  /**
   * `weaponId`: what the hero strikes with, a weapon equipped or in the bag, or `fist` (the variants of an attack);
   * without it the equipped weapon (`melee`: a blow with a firearm in hands, kept for older clients). `sneak`: the
   * hero's strike from ambush of a standoff (the server sets it, never a client): no roll, no range or sight checks, the
   * target falls; actions, rounds and the multiple-attack count are spent as for any attack.
   */
  | { type: 'attack'; target: string; melee?: boolean; weaponId?: string; sneak?: boolean }
  | { type: 'useItem'; item: string }
  | { type: 'openObject'; object: number; open?: boolean }
  | { type: 'block' }
  | { type: 'endTurn' };
