/**
 * The state of one battle map of a `map` location in a run (MapRunState): plain JSON, one per visited map.
 * Only what differs from the map file is stored (a door that stands as drawn is not written); the rest is read from
 * the map. Enemies are placed at the first visit and then move by the simple rules of ./ai; the contents of a container
 * are rolled at its first search and kept here (never rolled again). The fallen of a fight lie here as corpse
 * containers, and a fight in progress is kept whole in `pendingCombat` (the exploration is frozen meanwhile).
 */
import { z } from 'zod';
import type { BattleState } from '../battle/types';
import type { CombatEnemy } from '../types';
import {
  LOCK_METHODS,
  MAP_ID_RE,
  RARITIES,
  SPAWN_BEHAVIORS,
  type BattleMap,
  type ContainerRarity,
  type MapContainer,
  type LockMethod,
  type MapEntry,
  type Point,
  type SpawnBehavior,
} from '../../battlemap/core';

/** What the run knows about a lock: doors, windows, portals and containers share it (see ./locks). */
export interface LockRunState {
  unlocked?: boolean;
  /** The method that opened it. */
  unlockedBy?: LockMethod;
  /** Methods a critical failure closed for this lock (the others stay). */
  closed?: LockMethod[];
}

/** A door, a window or a gate that is not as the map draws it (or whose lock was touched). */
export interface ObjectRunState extends LockRunState {
  open: boolean;
}

export type PortalRunState = LockRunState;

export const SEARCH_DEPTHS = ['quick', 'normal'] as const;
export type SearchDepth = (typeof SEARCH_DEPTHS)[number];

/** One line of a container's contents. */
export interface ContainerItem {
  itemId: string;
  qty: number;
  rarity: ContainerRarity;
  /** The hero noticed it (a quick search leaves some lines unnoticed); only noticed lines are shown and taken. */
  found: boolean;
}

export interface ContainerRunState extends LockRunState {
  /** The deepest search made: `normal` has found everything. */
  searched?: SearchDepth;
  /** The contents, rolled at the first search (absent until then); taken lines are removed. */
  items?: ContainerItem[];
  /** Searched at least once (the client shows the open sprite). */
  opened?: boolean;
}

/**
 * What an enemy on the map is doing (./ai): asleep, standing (`idle`), walking its patrol route, going to a noise it
 * heard (`investigate`), or looking around where the noise was (`search`). Absent: what its group's behaviour says.
 */
export const ENEMY_MODES = ['sleep', 'idle', 'patrol', 'investigate', 'search'] as const;
export type EnemyMode = (typeof ENEMY_MODES)[number];

export interface MapEnemyRunState {
  /** Template id from enemies.json. */
  type: string;
  x: number;
  y: number;
  alive: boolean;
  /** Heard a noise while out of the hero's sight (see ./noise), or the hero got away from it in a fight. */
  alerted?: boolean;
  /** Where the last noise it heard came from (where it goes to look). */
  heard?: Point;
  mode?: EnemyMode;
  /** Minutes of searching left (mode `search`). */
  searchLeft?: number;
  /** The patrol point it walks to now (mode `patrol`). */
  patrolIndex?: number;
  /** Its stat block once it has fought (a wounded survivor keeps its HP for the next fight). */
  stats?: CombatEnemy;
}

/**
 * What made a fight start in exploration: an enemy saw the hero, the hero attacked, an enemy came to a noise, the hero
 * struck first in a standoff (`ambush`), or the talk of a standoff failed (`standoff`).
 */
export const COMBAT_TRIGGERS = ['spotted', 'engage', 'noise', 'ambush', 'standoff'] as const;
export type CombatTrigger = (typeof COMBAT_TRIGGERS)[number];

/**
 * A grid battle that started on this map (the battle engine's own state, ../battle) and who of the map's enemies
 * fights in it: combatant `e<n>` is `participants[n - 1]`.
 */
export interface PendingCombat {
  trigger: CombatTrigger;
  /** Game time when it started. */
  startedAt: number;
  participants: { group: number; index: number }[];
  battle: BattleState;
}

/** A group of enemies of the map (key: its group number in `zones.enemySpawn`, 0 for spawns without one). */
export interface EnemyGroupRunState {
  group: number;
  enemies: MapEnemyRunState[];
  behavior: SpawnBehavior;
  /** Distance in cells at which the group notices the hero (noticing is a later step). */
  alertRadius: number;
  alerted: boolean;
  /**
   * The hero talked this group down (a standoff `talk`): it does not notice the hero and joins no fight until the hero
   * attacks one of its members.
   */
  peaceful?: boolean;
}

/**
 * A group of mercenaries that came onto the map noticed the hero: "Oh, stop!" The clock stops (auto-pause `standoff`)
 * and nothing else happens on the map until the player answers (POST …/exploration/standoff).
 */
export interface StandoffState {
  /** The map enemy group of the arrived world group. */
  group: number;
  /** Game time when it opened. */
  startedAt: number;
}

export interface MapRunState {
  mapId: string;
  /** Deviations of openable objects, by `uid` (by the index in `map.objects` for an object without one). */
  objects: Record<string, ObjectRunState>;
  /** Unlocked portals, by portal id. */
  portals: Record<string, PortalRunState>;
  /** By container id. */
  containers: Record<string, ContainerRunState>;
  /** By group number. */
  enemies: Record<string, EnemyGroupRunState>;
  /** Explored cells: a bit set in base64 (see encodeExplored); '' is nothing explored. */
  explored: string;
  /** Where the hero stands on this map (the last place, when the hero is on another map). */
  player: Point;
  cleared: boolean;
  visited: boolean;
  /** Corpse containers of enemies killed here (ids `corpse-<n>`), searched like the containers of the map. */
  corpses?: MapContainer[];
  /** A fight on this map in progress (null or absent: none). */
  pendingCombat?: PendingCombat | null;
  /** Mercenaries that just arrived stopped the hero; null or absent: none. */
  standoff?: StandoffState | null;
}

/** Where the hero is inside a `map` location; null when not exploring (on the Zone map, on a road, a `plan` location). */
export interface ExplorationPos {
  locationId: string;
  mapId: string;
}

/** The state of a map at the first visit: the hero on `entry`, everything else as the map draws it. */
export function createMapRunState(map: Pick<BattleMap, 'id'>, entry: Point): MapRunState {
  return {
    mapId: map.id,
    objects: {},
    portals: {},
    containers: {},
    enemies: {},
    explored: '',
    player: { x: entry.x, y: entry.y },
    cleared: false,
    visited: true,
  };
}

/** The map with the corpses of the run added to its containers (what exploration and fights see). */
export function withCorpses(map: BattleMap, state: Pick<MapRunState, 'corpses'>): BattleMap {
  return state.corpses?.length ? { ...map, containers: [...(map.containers ?? []), ...state.corpses] } : map;
}

export function findEntry(map: Pick<BattleMap, 'entries'>, id: string): MapEntry | undefined {
  return (map.entries ?? []).find((e) => e.id === id);
}

// ---------- openable objects ----------

/**
 * Key of an object in `MapRunState.objects`: its `uid` (stable when other objects are added or removed), or its index
 * for a map saved before uids existed (such a key moves with the index; saving the map in the editor assigns uids).
 */
export function objectKey(map: Pick<BattleMap, 'objects'>, index: number): string {
  return map.objects[index]?.uid ?? String(index);
}

/** Index of the object an API reference names: a uid, or an index (maps without uids). -1 when there is none. */
export function objectIndex(map: Pick<BattleMap, 'objects'>, ref: string | number): number {
  if (typeof ref === 'number') return Number.isInteger(ref) && ref >= 0 && ref < map.objects.length ? ref : -1;
  return map.objects.findIndex((o) => o.uid === ref);
}

/** Whether the object at `index` is open now (the map's own state unless the run changed it). */
export function isObjectOpen(map: Pick<BattleMap, 'objects'>, state: MapRunState, index: number): boolean {
  return state.objects[objectKey(map, index)]?.open ?? map.objects[index]?.open === true;
}

/** Whether a lock state holds anything (an untouched lock is not stored). */
export const lockTouched = (lock: LockRunState): boolean => !!lock.unlocked || !!lock.unlockedBy || !!lock.closed?.length;

/** Methods that may still open a lock (its own methods without the ones a critical failure closed). */
export function openMethods(lock: { methods: LockMethod[] }, state: LockRunState | undefined): LockMethod[] {
  return lock.methods.filter((m) => !state?.closed?.includes(m));
}

/** Sets the open state of an object; a state that equals the map's own (and an untouched lock) is not stored. */
export function setObjectOpen(map: Pick<BattleMap, 'objects'>, state: MapRunState, index: number, open: boolean): void {
  const key = objectKey(map, index);
  const { open: _was, ...lock } = state.objects[key] ?? { open };
  if (open === (map.objects[index]?.open === true) && !lockTouched(lock)) delete state.objects[key];
  else state.objects[key] = { open, ...lock };
}

// ---------- explored cells ----------

/**
 * Explored cells as a bit set: bit `y * width + x`, least significant bit first within each byte, encoded in base64.
 * A 48x48 map takes 384 characters; trailing zero bytes are dropped, so an unexplored map is ''.
 */
export function encodeExplored(cells: Iterable<Point>, width: number, height: number): string {
  const bytes = new Uint8Array(Math.ceil((width * height) / 8));
  for (const { x, y } of cells) {
    if (x < 0 || y < 0 || x >= width || y >= height) continue;
    const bit = y * width + x;
    bytes[bit >> 3] |= 1 << (bit & 7);
  }
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  let binary = '';
  for (let i = 0; i < end; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

/** The explored cells of `encoded` inside a map of this size (bits beyond it are ignored). */
export function decodeExplored(encoded: string, width: number, height: number): Point[] {
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
  } catch {
    return [];
  }
  const out: Point[] = [];
  const total = Math.min(width * height, bytes.length * 8);
  for (let bit = 0; bit < total; bit++) {
    if (bytes[bit >> 3] & (1 << (bit & 7))) out.push({ x: bit % width, y: Math.floor(bit / width) });
  }
  return out;
}

/** Adds cells to the explored set of a map state. */
export function markExplored(state: MapRunState, map: Pick<BattleMap, 'width' | 'height'>, cells: Iterable<Point>): void {
  const known = decodeExplored(state.explored, map.width, map.height);
  state.explored = encodeExplored([...known, ...cells], map.width, map.height);
}

// ---------- reading from the database ----------

const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const cell = z.object({ x: z.number().int().min(0), y: z.number().int().min(0) });

/** A record whose broken entries (bad key or value) are dropped instead of failing the whole state. */
function lenientRecord<T>(value: z.ZodType<T>, key: RegExp = /^[a-z0-9-]+$/) {
  return z.unknown().transform((raw): Record<string, T> => {
    const out: Record<string, T> = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const [k, v] of Object.entries(raw)) {
      if (!key.test(k)) continue;
      const parsed = value.safeParse(v);
      if (parsed.success) out[k] = parsed.data;
    }
    return out;
  });
}

const lockFields = {
  unlocked: z.boolean().optional(),
  unlockedBy: z.enum(LOCK_METHODS).optional(),
  closed: z.array(z.enum(LOCK_METHODS)).max(LOCK_METHODS.length).optional(),
};
const containerItem = z.object({
  itemId: z.string().min(1).max(64),
  qty: z.number().int().min(1).max(9999),
  rarity: z.enum(RARITIES),
  found: z.boolean(),
});
const combatEnemy = z.object({
  templateId: z.string().min(1).max(64),
  kind: z.string().min(1).max(32),
  level: z.number().int(),
  hp: z.number().int(),
  maxHp: z.number().int(),
  ac: z.number().int(),
  attackBonus: z.number().int(),
  damageDice: z.string().max(32),
  damageBonus: z.number().int(),
  fleeDc: z.number().int(),
  xp: z.number(),
  icon: z.string().max(64),
});
const mapEnemy = z.object({
  type: z.string().min(1).max(64),
  x: z.number().int().min(0),
  y: z.number().int().min(0),
  alive: z.boolean(),
  alerted: z.boolean().optional(),
  heard: cell.optional(),
  mode: z.enum(ENEMY_MODES).optional(),
  searchLeft: z.number().int().min(0).max(1440).optional(),
  patrolIndex: z.number().int().min(0).max(64).optional(),
  stats: combatEnemy.optional().catch(undefined),
});
const corpse = z.object({
  id: z.string().min(1).max(64).regex(/^[a-z0-9-]+$/),
  type: z.string().min(1).max(64),
  x: z.number().int().min(0),
  y: z.number().int().min(0),
  rot: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
});
/**
 * A fight in progress: the battle state is the battle engine's own JSON, checked here only in its outline (it is
 * written by the server alone); a broken one drops the fight (see parseMapRunState).
 */
const pendingCombat = z.object({
  trigger: z.enum(COMBAT_TRIGGERS),
  startedAt: z.number().int().min(0),
  participants: z.array(z.object({ group: z.number().int().min(0), index: z.number().int().min(0) })).max(64),
  battle: z
    .object({
      mapId: z.string(),
      seed: z.number().int(),
      counter: z.number().int(),
      round: z.number().int(),
      order: z.array(z.string()),
      turn: z.number().int(),
      combatants: z.array(z.object({ id: z.string(), side: z.enum(['hero', 'enemy']) }).passthrough()).min(1),
      open: z.record(z.boolean()),
      status: z.enum(['active', 'victory', 'escaped', 'defeat']),
    })
    .passthrough(),
});

const mapRunStateSchema = z.object({
  mapId: z.string().max(64).regex(MAP_ID_RE),
  player: cell,
  objects: lenientRecord(z.object({ open: z.boolean(), ...lockFields })),
  portals: lenientRecord(z.object(lockFields)),
  containers: lenientRecord(
    z.object({
      searched: z.enum(SEARCH_DEPTHS).optional(),
      items: z.array(containerItem).max(200).optional(),
      opened: z.boolean().optional(),
      ...lockFields,
    }),
  ),
  enemies: lenientRecord(
    z.object({
      group: z.number().int().min(0),
      enemies: z.array(mapEnemy).max(64),
      behavior: z.enum(SPAWN_BEHAVIORS),
      alertRadius: z.number().int().min(1).max(48),
      alerted: z.boolean(),
      peaceful: z.boolean().optional(),
    }),
    /^\d+$/,
  ),
  explored: z.string().max(4096).regex(BASE64_RE).catch(''),
  cleared: z.boolean().catch(false),
  visited: z.boolean().catch(true),
  corpses: z.array(corpse).max(256).optional().catch(undefined),
  pendingCombat: pendingCombat.nullable().optional().catch(null),
  standoff: z
    .object({ group: z.number().int().min(0), startedAt: z.number().int().min(0) })
    .nullable()
    .optional()
    .catch(null),
});

/**
 * A stored map state, checked: unknown fields and broken entries are dropped; a state without a valid map id or
 * hero position is dropped whole (null), and the map then starts afresh at the next visit.
 */
export function parseMapRunState(raw: unknown): MapRunState | null {
  const parsed = mapRunStateSchema.safeParse(raw);
  // The fight and the stat blocks are checked in outline only (the server wrote them): the cast trusts the rest.
  return parsed.success ? (parsed.data as MapRunState) : null;
}

const explorationPosSchema = z.object({ locationId: z.string().min(1).max(64), mapId: z.string().max(64).regex(MAP_ID_RE) });

/** The stored position inside a location, or null when it is absent or broken (the hero is then not exploring). */
export function parseExplorationPos(raw: unknown): ExplorationPos | null {
  const parsed = explorationPosSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
