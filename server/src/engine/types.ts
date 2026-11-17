/**
 * Core domain types of the engine. Nothing here depends on Express or SQLite.
 */
import type balanceJson from '../../content/balance.json';

export type Balance = typeof balanceJson;

export const STATS = ['str', 'dex', 'con', 'per', 'cha'] as const;
export type Stat = (typeof STATS)[number];

export const KINDS = ['mutants', 'mercs', 'allies'] as const;
export type Kind = (typeof KINDS)[number];

export type Degree = 'crit_success' | 'success' | 'failure' | 'crit_failure';
export type RunMode = 'map' | 'travel' | 'plan' | 'scene' | 'combat' | 'dead';
export type Speed = 1 | 2 | 4;
export type Slot = 'weapon' | 'armor' | 'artifact1' | 'artifact2' | 'artifact3';
export const SLOTS: Slot[] = ['weapon', 'armor', 'artifact1', 'artifact2', 'artifact3'];

/** Keys that stat layers (Decorator) can modify. */
export type ModKey = Stat | 'ac' | 'attack' | 'dexPenalty' | 'hungerPct' | 'regenPerHour' | 'anomalyResist';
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

export interface LocationDef {
  id: string;
  kind: 'hub' | 'point';
  type: string;
  danger: number;
  x: number;
  y: number;
  icon: string;
  spots: SpotDef[];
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
}

// ---------- Rolls ----------

export interface RollPart {
  key: string;
  value: number;
}

export interface RollRecord {
  type: 'attack' | 'melee' | 'enemy_attack' | 'check' | 'save' | 'initiative' | 'flee' | 'surprise';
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

export interface SpotState {
  /** 'scenario' or an id of a generic spot event. */
  content: string;
  /** Approximate risk shown to the player: 0 quiet, 1 uneasy, 2 dangerous. */
  hint: 0 | 1 | 2;
  searched: boolean;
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
  context: EventContext | 'combat' | 'clear' | 'npc';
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
    lastNight: boolean;
    hungerWarned: boolean;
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
