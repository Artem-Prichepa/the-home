/**
 * Core domain types of the engine. Nothing here depends on Express or the database.
 */
import type balanceJson from '../../content/balance.json';
import type { ExplorationLibrary } from './explore/explore';
import type { ExplorationPos, MapRunState } from './explore/state';

export type Balance = typeof balanceJson;

export const STATS = ['str', 'dex', 'con', 'per', 'cha'] as const;
export type Stat = (typeof STATS)[number];

export const KINDS = ['mutants', 'mercs', 'allies'] as const;
export type Kind = (typeof KINDS)[number];

export type Degree = 'crit_success' | 'success' | 'failure' | 'crit_failure';
export type RunMode = 'map' | 'travel' | 'plan' | 'scene' | 'combat' | 'encounter' | 'dead';
export type Speed = 1 | 2 | 4 | 8;
export type Slot = 'weapon' | 'armor' | 'artifact1' | 'artifact2' | 'artifact3';
export const SLOTS: Slot[] = ['weapon', 'armor', 'artifact1', 'artifact2', 'artifact3'];

/**
 * Bonuses of one situation (specializations, server/content/specializations.json): a check bonus (`initiative`,
 * `escape` for fleeing and chases, `stealth` for hiding and ambushes, `parley`, `watch` for the camp watch,
 * `lockpick`, `scene_<stat>` for event checks of that characteristic), attack bonuses by weapon class, the critical
 * range of those attacks (a natural d20 of 20 - range or more counts as a 20), the noise radius on battle maps (cells,
 * negative is quieter), trade prices and the doctor's fee (percent).
 */
export const BONUS_KEYS = [
  'initiative',
  'escape',
  'stealth',
  'parley',
  'watch',
  'lockpick',
  'scene_str',
  'scene_dex',
  'scene_con',
  'scene_per',
  'scene_cha',
  'meleeAttack',
  'rangedAttack',
  'meleeCritRange',
  'rangedCritRange',
  'noise',
  'tradePct',
  'healCostPct',
] as const;
export type BonusKey = (typeof BONUS_KEYS)[number];

/** Keys that stat layers (Decorator) can modify. */
export type ModKey = Stat | 'ac' | 'attack' | 'dexPenalty' | 'hungerPct' | 'regenPerHour' | 'anomalyResist' | BonusKey;
export type Mods = Partial<Record<ModKey, number>>;

// ---------- Content (catalog) ----------

export interface SpotDef {
  id: string;
  x: number;
  y: number;
  searchMinutes?: number;
  cover?: number;
  npc?: 'doctor' | 'trader' | 'rest' | 'exit';
  icon?: string;
}

/**
 * What opens after entering a location: `plan` is the plan with spots (every location so far), `map` a set of
 * battle maps joined by portals (exploration, later steps).
 */
export const LOCATION_MODES = ['plan', 'map'] as const;
export type LocationMode = (typeof LOCATION_MODES)[number];

export interface LocationDef {
  id: string;
  kind: 'hub' | 'point';
  type: string;
  danger: number;
  x: number;
  y: number;
  icon: string;
  spots: SpotDef[];
  /** `plan` when absent in locations.json (the loader fills it in). */
  mode: LocationMode;
  /** For `map`: ids of the battle maps of the location (server/content/battlemaps); ignored for `plan`. */
  maps?: string[];
  /** For `map`: the map and its entry where the hero arrives; ignored for `plan`. */
  startMap?: string;
  startEntry?: string;
}

export interface LinkDef {
  a: string;
  b: string;
  distance: number;
  hours: number;
}

export interface EnemyDef {
  id: string;
  kind: Kind;
  level: number;
  hp: number;
  ac: number;
  attackBonus: number;
  damageDice: string;
  saves: { fort: number; ref: number; will: number };
  xp: number;
  weightDay: number;
  weightNight: number;
  icon: string;
}

export type ItemType = 'weapon' | 'armor' | 'artifact' | 'consumable' | 'food' | 'ammo' | 'kit' | 'loot';
export type Rarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary';

export interface ItemDef {
  id: string;
  type: ItemType;
  price: number;
  rarity: Rarity;
  icon: string;
  weapon?: { cls: 'melee' | 'ranged'; damageDice: string; potency: number; ammo: string | null };
  armor?: { acBonus: number; dexCap: number; strReq: number };
  mods?: Mods;
  malus?: Mods;
  tier?: number;
  heal?: number;
  food?: number;
}

export interface Effects {
  hp?: number;
  damage?: string;
  food?: number;
  coupons?: number;
  couponsPct?: number;
  couponsMin?: number;
  xp?: number;
  ammo?: number;
  items?: { id: string; qty: number }[];
  loot?: string;
  reveal?: number;
}

export interface CombatSpec {
  kind?: Kind | 'local';
  enemy?: string;
  surprise?: 'player' | 'enemy';
}

export interface OutcomeDef {
  fx?: Effects;
  winFx?: Effects;
  next?: string | null;
  combat?: CombatSpec;
  exit?: boolean;
  travel?: 'retreat';
}

export type OutcomeKey = Degree | 'default';

export interface ChoiceDef {
  id: string;
  check?: { stat: Stat; dcMod: number; save?: boolean };
  requires?: { coupons?: number; ammo?: number; item?: string };
  outcomes: Partial<Record<OutcomeKey, OutcomeDef>>;
}

export type EventContext = 'scenario' | 'spot' | 'road' | 'friendly';

export interface EventDef {
  id: string;
  context: EventContext;
  scenarioId: string | null;
  kind: Kind | null;
  category: string | null;
  weightDay: number;
  weightNight: number;
  choices: ChoiceDef[];
}

export interface ScenarioDef {
  id: string;
  location: string;
  level: number;
  anomaly: boolean;
  start: string;
}

export interface HubDef {
  buyMult: number;
  sellMult: number;
  stock: { id: string; mult: number }[];
}

/** A text in both languages of the game. */
export interface LocalText {
  uk: string;
  en: string;
}

/** The id that means «own allocation» (the manual one): not a class of classes.json. */
export const CUSTOM_CLASS = 'custom';

/** A ready-made character class: it fills the same fields as the manual allocation (server/content/classes.json). */
export interface ClassDef {
  id: string;
  label: LocalText;
  description: LocalText;
  /** The call sign under the portrait of the class card (`custom` has none). */
  nickname: LocalText;
  /** The role in one sentence. */
  tagline: LocalText;
  /** Two or three sentences. */
  summary: LocalText;
  /** What to expect (1..4). */
  strengths: LocalText[];
  /** Weak sides (1..3). */
  weaknesses: LocalText[];
  /** Starting characteristics (absolute values, as the manual allocation makes them). */
  stats: Record<Stat, number>;
  /** Items given on top of the common starting kit (balance.start.items). */
  startItems: { id: string; qty: number }[];
  /** The weapon in hand instead of balance.start.weapon, which then goes into the bag (absent: the common one). */
  startWeapon?: string;
  /** The armour worn instead of balance.start.armor, which is then not given (absent: the common one). */
  startArmor?: string;
  /** Chits on top of balance.start.coupons. */
  bonusCoupons?: number;
  /** `/art/classes/<id>.webp` (the file may be missing: the client shows a placeholder). */
  portrait: string;
}

/** What a specialization may change: the situation bonuses and a few of the gear modifiers (never a characteristic). */
export const SPECIALIZATION_EFFECT_KEYS = [...BONUS_KEYS, 'ac', 'anomalyResist', 'hungerPct'] as const;
export type SpecializationEffectKey = (typeof SPECIALIZATION_EFFECT_KEYS)[number];

/** One specialization of a class (server/content/specializations.json): chosen once at its level. */
export interface SpecializationDef {
  id: string;
  /** A class of classes.json, or `custom` for the own allocation. */
  classId: string;
  /** One of `SpecializationCatalog.levels` (4 or 8). */
  level: number;
  label: LocalText;
  summary: LocalText;
  /** Small modifiers, applied as a stat layer (engine/hero/stats). */
  effects: Partial<Record<SpecializationEffectKey, number>>;
  /** A specialization of the previous level of the same class that this one develops (absent: open to all). */
  requires?: string;
}

export interface SpecializationCatalog {
  /** Levels with a choice, ascending. */
  levels: number[];
  /** The largest size (absolute value) of each effect of one specialization. */
  limits: Partial<Record<SpecializationEffectKey, number>>;
  list: SpecializationDef[];
}

export const CREATURE_KINDS = ['monster', 'neutral', 'friendly'] as const;
export type CreatureKind = (typeof CREATURE_KINDS)[number];

/** A creature of the game for the bestiary (server/content/bestiary.json); data only. */
export interface CreatureDef {
  id: string;
  label: LocalText;
  kind: CreatureKind;
  description: LocalText;
  /** How it behaves, in one sentence. */
  behavior: LocalText;
  /** An icon key of client/src/assets/icons. */
  icon: string;
}

export interface Bestiary {
  /** What monsters, neutral and friendly creatures are. */
  kinds: Record<CreatureKind, { label: LocalText; description: LocalText }>;
  creatures: CreatureDef[];
}

export interface Content {
  balance: Balance;
  locations: Map<string, LocationDef>;
  locationList: LocationDef[];
  links: LinkDef[];
  enemies: EnemyDef[];
  items: Map<string, ItemDef>;
  scenarios: Map<string, ScenarioDef>;
  events: Map<string, EventDef>;
  hubs: Map<string, HubDef>;
  /** Battle maps of the `map` locations (loaded from files at start-up, not from the database); absent: none. */
  exploration?: ExplorationLibrary;
  /** Character classes (classes.json, files only like the battle maps); absent: only the own allocation. */
  classes?: ClassDef[];
  /** The bestiary (bestiary.json, files only); absent: none. */
  bestiary?: Bestiary;
  /** Specializations of the classes (specializations.json, files only); absent: none. */
  specializations?: SpecializationCatalog;
}

// ---------- Rolls ----------

export interface RollPart {
  key: string;
  value: number;
}

export interface RollRecord {
  type: 'attack' | 'melee' | 'enemy_attack' | 'check' | 'save' | 'initiative' | 'flee' | 'surprise' | 'stealth' | 'notice' | 'chase';
  who: 'player' | 'enemy';
  stat?: Stat;
  d20: number;
  parts: RollPart[];
  total: number;
  target: number;
  degree: Degree;
  damage?: number;
  damageDice?: string;
  note?: string;
}

// ---------- Run state (aggregate) ----------

export interface ActionState {
  type: 'travel' | 'search' | 'rest' | 'camp' | 'heal' | 'trade' | 'equip';
  elapsed: number;
  duration: number;
  startedAt: number;
  payload: Record<string, unknown>;
}

export interface EdgePos {
  from: string;
  to: string;
  elapsed: number;
  total: number;
}

/** What one step of a spot search produced; kept so the plan can show the result afterwards. */
export interface SpotResult {
  textKey: string | null;
  degree: Degree | null;
  deltas: Deltas;
  /** True when the step ended in a fight. */
  fought?: boolean;
}

export interface SpotState {
  /** 'scenario' or an id of a generic spot event. */
  content: string;
  /** Approximate risk shown to the player: 0 quiet, 1 uneasy, 2 dangerous. */
  hint: 0 | 1 | 2;
  searched: boolean;
  /** Results of the search, one entry per scene stage (absent until the spot is searched). */
  results?: SpotResult[];
}

export interface PointState {
  locationId: string;
  state: 'fresh' | 'in_progress' | 'recovering';
  scenarioId: string | null;
  refreshAt: number;
  cleared: boolean;
  spots: Record<string, SpotState>;
}

export interface Camp {
  id: number;
  kind: Kind;
  locationId: string;
  pop: number;
  state: 'active' | 'vacant';
  vacantUntil: number;
  spawnReadyAt: number;
}

export interface Unit {
  id: number;
  kind: Kind;
  size: number;
  homeCampId: number | null;
  at: string | null;
  edge: EdgePos | null;
  state: 'idle' | 'moving' | 'holding' | 'returning';
  target: string | null;
  waitUntil: number;
  holdSince: number;
  stops: number;
  bornAt: number;
}

export interface Control {
  locationId: string;
  by: Kind;
  unitId: number;
  since: number;
}

export interface Cooldown {
  sourceKey: string;
  until: number;
}

export interface DomainEvent {
  type: string;
  minute: number;
  data: Record<string, unknown>;
}

export interface Deltas {
  hp?: number;
  food?: number;
  coupons?: number;
  xp?: number;
  items?: { id: string; qty: number }[];
}

export interface OutcomeView {
  context: EventContext | 'combat' | 'clear' | 'npc' | 'encounter';
  textKey: string | null;
  roll: RollRecord | null;
  deltas: Deltas;
  cleared?: boolean;
  /** Last rolls of a finished fight, so the client can show how it ended. */
  log?: RollRecord[];
  enemy?: string;
}

export interface SceneState {
  context: EventContext;
  eventId: string;
  scenarioId: string | null;
  locationId: string | null;
  spotId: string | null;
  sourceKey: string | null;
  sourceKind: Kind | null;
  step: number;
  /** Mode to return to when the scene ends. */
  returnMode: RunMode;
}

export interface CombatEnemy {
  templateId: string;
  kind: Kind;
  level: number;
  hp: number;
  maxHp: number;
  ac: number;
  attackBonus: number;
  damageDice: string;
  damageBonus: number;
  fleeDc: number;
  xp: number;
  icon: string;
}

/** Actions the player can take when a group shows up on their location. */
export const ENCOUNTER_ACTIONS = ['hide', 'ambush', 'wait', 'flee', 'fight', 'parley'] as const;
export type EncounterActionId = (typeof ENCOUNTER_ACTIONS)[number];

/** How a step of an encounter ended. */
export type EncounterResult = 'hidden' | 'unnoticed' | 'noticed' | 'combat' | 'left' | 'escaped' | 'paid';

/**
 * Turn-based standoff with a group on the player's location. Lives in the run (stored inside
 * misc_json, no schema change) until it turns into a fight, an escape, or the group moves on.
 */
export interface EncounterState {
  unitId: number;
  kind: Kind;
  size: number;
  locationId: string;
  /** arrival: first decision; hiding: the hero hid successfully; noticed: the group has seen the hero. */
  phase: 'arrival' | 'hiding' | 'noticed';
  noticed: boolean;
  /** Who came to whom: the group walked in, or the hero walked into the group. */
  arrivedBy: 'unit' | 'player';
  /** Cover of the place where the hero is (0-2). */
  cover: number;
  /** Decisions taken so far. */
  round: number;
  /** Quiet turns in a row while the group did not notice the hero. */
  quietWaits: number;
  returnMode: RunMode;
  /** Rolls of this encounter, newest last. */
  log: RollRecord[];
  /** Localisation key of the last step result (null before the first decision). */
  lastKey: string | null;
}

export interface CombatState {
  enemy: CombatEnemy;
  round: number;
  playerFirst: boolean;
  aim: boolean;
  defend: boolean;
  offBalance: boolean;
  enemyBonusNext: number;
  log: RollRecord[];
  origin: 'unit' | 'scene' | 'camp';
  unitId: number | null;
  returnMode: RunMode;
  /** What to do after a victory when the fight was started by a scene outcome. */
  after: { next: string | null; exit: boolean; winFx: Effects | null; travel: 'retreat' | null } | null;
}

export interface HeroState {
  stats: Record<Stat, number>;
  level: number;
  xp: number;
  hp: number;
  pendingLevelUps: number;
  /** Free characteristic points (from level-ups), each spent as +1 to one characteristic. */
  statPoints: number;
  /** Ids of the chosen specializations, one per level of choice, in the order chosen. */
  specializations: string[];
}

export interface RunState {
  id: number;
  userId: number;
  status: 'active' | 'dead';
  mode: RunMode;
  elapsedMinutes: number;
  paused: boolean;
  speed: Speed;
  autoPause: string | null;
  rngSeed: number;
  /** The shared world this run was made in (engine/worldSeed); never sent to the client. */
  worldSeed: number;
  /** Season label of that world (`legacy`: made before the shared world, every stream from rngSeed). */
  season: string;
  tickCounter: number;
  hero: HeroState;
  food: number;
  coupons: number;
  couponsEarnedTotal: number;
  kills: number;
  clears: number;
  clearScore: number;
  locationId: string;
  prevLocationId: string | null;
  edge: EdgePos | null;
  inventory: Record<string, number>;
  equipment: Record<Slot, string | null>;
  action: ActionState | null;
  scene: SceneState | null;
  combat: CombatState | null;
  encounter: EncounterState | null;
  lastOutcome: OutcomeView | null;
  modal: 'trade' | 'doctor' | null;
  points: Record<string, PointState>;
  camps: Camp[];
  units: Unit[];
  control: Control[];
  cooldowns: Cooldown[];
  journal: DomainEvent[];
  visited: string[];
  deathCause: string | null;
  /** Where the hero is inside a `map` location (null: not exploring). Rides in misc_json, like `encounter`. */
  exploration: ExplorationPos | null;
  /** State of every visited battle map of the `map` locations, by map id (table run_map_states). */
  mapStates: Record<string, MapRunState>;
  /** Small bookkeeping that does not deserve its own columns. */
  misc: {
    nextId: number;
    hungerAcc: number;
    starveAcc: number;
    regenAcc: number;
    tradeDirty: boolean;
    /** Zones of influence the player is inside right now, on the current road. */
    zonesEntered: string[];
    zonesTriggered: string[];
    threats: number[];
    /** Locations revealed by tips and radio: visible through the fog of war without a visit. */
    scouted: string[];
    /** Game minute when the hero last arrived at a location (tells who walked into whom). */
    lastArrivalMinute?: number;
    /** Game minute when the hero last entered a `map` location (groups arrive there only after the grace time). */
    mapEnteredMinute?: number;
    lastNight: boolean;
    hungerWarned: boolean;
    /** The class the hero was made with (`custom`: the own allocation); runs made before classes have none. */
    classId?: string;
    /**
     * Real time (ms since 1970) up to which the game clock has been paid for (http/clockGuard). Server bookkeeping,
     * not game state: the engine never reads it.
     */
    clockSyncedAt?: number;
  };
}

export class GameError extends Error {
  constructor(
    public readonly code: string,
    public readonly params: Record<string, unknown> = {},
    public readonly status = 409,
  ) {
    super(code);
  }
}
