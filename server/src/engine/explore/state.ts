/**
 * The state of one battle map of a `map` location in a run (MapRunState): plain JSON, one per visited map.
 * Only what differs from the map file is stored (a door that stands as drawn is not written); the rest is read from
 * the map. Enemies are placed at the first visit (they do not move yet); containers are a placeholder for searching.
 */
import { z } from 'zod';
import { MAP_ID_RE, SPAWN_BEHAVIORS, type BattleMap, type MapEntry, type Point, type SpawnBehavior } from '../../battlemap/core';

/** A door, a window or a gate that is not as the map draws it. */
export interface ObjectRunState {
  open: boolean;
  /** The lock was opened (the unlocking itself is the next step). */
  unlocked?: boolean;
}

export interface PortalRunState {
  unlocked?: boolean;
}

export const SEARCH_DEPTHS = ['quick', 'normal'] as const;
export type SearchDepth = (typeof SEARCH_DEPTHS)[number];

export interface ContainerRunState {
  searched?: SearchDepth;
  /** Item ids already taken out. */
  taken?: string[];
  opened?: boolean;
  unlocked?: boolean;
}

export interface MapEnemyRunState {
  /** Template id from enemies.json. */
  type: string;
  x: number;
  y: number;
  alive: boolean;
}

/** A group of enemies of the map (key: its group number in `zones.enemySpawn`, 0 for spawns without one). */
export interface EnemyGroupRunState {
  group: number;
  enemies: MapEnemyRunState[];
  behavior: SpawnBehavior;
  /** Distance in cells at which the group notices the hero (noticing is a later step). */
  alertRadius: number;
  alerted: boolean;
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

/** Sets the open state of an object; a state that equals the map's own (and no unlocked lock) is not stored. */
export function setObjectOpen(map: Pick<BattleMap, 'objects'>, state: MapRunState, index: number, open: boolean): void {
  const key = objectKey(map, index);
  const unlocked = state.objects[key]?.unlocked;
  if (open === (map.objects[index]?.open === true) && !unlocked) delete state.objects[key];
  else state.objects[key] = unlocked ? { open, unlocked } : { open };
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

const mapRunStateSchema = z.object({
  mapId: z.string().max(64).regex(MAP_ID_RE),
  player: cell,
  objects: lenientRecord(z.object({ open: z.boolean(), unlocked: z.boolean().optional() })),
  portals: lenientRecord(z.object({ unlocked: z.boolean().optional() })),
  containers: lenientRecord(
    z.object({
      searched: z.enum(SEARCH_DEPTHS).optional(),
      taken: z.array(z.string().min(1).max(64)).max(200).optional(),
      opened: z.boolean().optional(),
      unlocked: z.boolean().optional(),
    }),
  ),
  enemies: lenientRecord(
    z.object({
      group: z.number().int().min(0),
      enemies: z.array(z.object({ type: z.string().min(1).max(64), x: z.number().int().min(0), y: z.number().int().min(0), alive: z.boolean() })).max(64),
      behavior: z.enum(SPAWN_BEHAVIORS),
      alertRadius: z.number().int().min(1).max(48),
      alerted: z.boolean(),
    }),
    /^\d+$/,
  ),
  explored: z.string().max(4096).regex(BASE64_RE).catch(''),
  cleared: z.boolean().catch(false),
  visited: z.boolean().catch(true),
});

/**
 * A stored map state, checked: unknown fields and broken entries are dropped; a state without a valid map id or
 * hero position is dropped whole (null), and the map then starts afresh at the next visit.
 */
export function parseMapRunState(raw: unknown): MapRunState | null {
  const parsed = mapRunStateSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

const explorationPosSchema = z.object({ locationId: z.string().min(1).max(64), mapId: z.string().max(64).regex(MAP_ID_RE) });

/** The stored position inside a location, or null when it is absent or broken (the hero is then not exploring). */
export function parseExplorationPos(raw: unknown): ExplorationPos | null {
  const parsed = explorationPosSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
