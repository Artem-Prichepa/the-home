/**
 * Searchable containers of a map in exploration (a box, a nightstand, a wardrobe, a crate, a corpse, a safe): two
 * kinds of search and taking things out. The contents are rolled at the first search (./loot) and kept in the map
 * state; the hero only sees and takes the lines a search has found.
 *
 * - `quick`: little time, loud (a noise, see ./noise), notices each line of the contents with `findFraction` (a
 *   stream of its own: the same lines for the same run); a second quick search finds nothing more (`already_searched`).
 * - `normal`: more time, quiet, finds everything; it also finds what a quick search missed. After it the container is
 *   exhausted (`already_searched`).
 * The time depends on the container's size and rarity and goes through the usual clock (the caller's `spend`); when
 * the world interrupts (a scene, a fight, death), the container is left as it was.
 */
import { containerIndex, footprint, type ContainerDef, type LockMethod, type MapContainer } from '../../battlemap/core';
import { addItem } from '../hero/inventory';
import { GameError, type Content, type RunState } from '../types';
import { currentExploration, distanceToRect, REACH, stillExploring } from './explore';
import { generateLoot, lootPool, lootRng, type LootItem, type LootPool } from './loot';
import type { SpendTime } from './move';
import { heroNoise, quieter } from './noise';
import { keyedRng } from './seed';
import { openMethods, type ContainerItem, type ContainerRunState, type MapRunState, type SearchDepth } from './state';

export interface FoundContainer {
  container: MapContainer;
  def: ContainerDef;
  /** The footprint on the map. */
  rect: { x: number; y: number; w: number; h: number };
}

/** A container of the map by id, with its catalog entry (`container_not_found` when either is missing). */
export function findContainer(content: Content, map: { containers?: MapContainer[] }, containerId: string): FoundContainer {
  const container = (map.containers ?? []).find((c) => c.id === containerId);
  const def = container ? containerIndex(content.exploration!.containers).get(container.type) : undefined;
  if (!container || !def) throw new GameError('container_not_found', { containerId }, 404);
  const { w, h } = footprint(def, container.rot);
  return { container, def, rect: { x: container.x, y: container.y, w, h } };
}

/** Whether the container is locked now. */
export const containerLocked = (container: MapContainer, state: ContainerRunState | undefined): boolean => !!container.lock && !state?.unlocked;

/** Checks shared by search and take: the container exists, the hero stands next to it, its lock is open. */
function reachable(run: RunState, content: Content, mapId: string, containerId: string) {
  const { map, state } = currentExploration(run, content);
  if (map.id !== mapId) throw new GameError('not_in_exploration', { mapId });
  const found = findContainer(content, map, containerId);
  if (distanceToRect(state.player, found.rect) > REACH) throw new GameError('too_far', { containerId });
  const cstate = state.containers[containerId];
  if (containerLocked(found.container, cstate)) {
    throw new GameError('locked', { containerId, methods: openMethods(found.container.lock!, cstate) });
  }
  return { map, state, found, cstate };
}

const pools = new WeakMap<Content, LootPool>();
function poolOf(content: Content): LootPool {
  let pool = pools.get(content);
  if (!pool) {
    pool = lootPool(content.items.values(), content.balance.exploration.loot);
    pools.set(content, pool);
  }
  return pool;
}

/** The contents of a container: its placed items and the loot rolled once (the first time they are needed), then kept in the map state. */
export function ensureContents(run: RunState, content: Content, state: MapRunState, found: FoundContainer): ContainerItem[] {
  const cstate = (state.containers[found.container.id] ??= {});
  if (!cstate.items) {
    const table = content.exploration!.lootTables.tables[found.def.lootTable];
    const rolled: LootItem[] = table
      ? generateLoot(found.def, table, lootRng(run, state.mapId, found.container.id), poolOf(content), content.balance.exploration.loot)
      : [];
    // Items the map author put in (a key) come first; an id items.json does not know is left out.
    const placed: LootItem[] = (found.container.items ?? []).flatMap((p) => {
      const item = content.items.get(p.itemId);
      return item ? [{ itemId: p.itemId, qty: p.qty, rarity: item.rarity }] : [];
    });
    cstate.items = [...placed, ...rolled].map((l) => ({ ...l, found: false }));
  }
  return cstate.items;
}

/** Game minutes of a search: the mode's minutes x the size multiplier (by cells of the footprint) x the rarity one. */
export function searchMinutes(def: ContainerDef, mode: SearchDepth, cfg: Content['balance']['exploration']['search']): number {
  const size = (cfg.sizeMultiplier as Record<string, number>)[String(def.footprint.w * def.footprint.h)] ?? 1;
  const rarity = (cfg.rarityMultiplier as Record<string, number>)[def.rarity] ?? 1;
  return Math.max(1, Math.round(cfg[mode].minutes * size * rarity));
}

/** A found line as the client sees it: `index` is its place in the contents (what `take` names). */
export interface SeenItem extends LootItem {
  index: number;
}

const seen = (items: readonly ContainerItem[]): SeenItem[] =>
  items.flatMap((l, index) => (l.found ? [{ index, itemId: l.itemId, qty: l.qty, rarity: l.rarity }] : []));

export interface SearchResult {
  containerId: string;
  mode: SearchDepth;
  /** Game minutes that passed. */
  minutes: number;
  /** Lines this search found (earlier finds are not repeated). */
  found: SeenItem[];
  /** Radius of the noise made, in cells (0: quiet). */
  noise: number;
  /** The world interrupted the search: nothing was found, the container is as it was. */
  interrupted: boolean;
}

export function searchContainer(run: RunState, content: Content, mapId: string, containerId: string, mode: SearchDepth, spend: SpendTime): SearchResult {
  const { map, state, found, cstate } = reachable(run, content, mapId, containerId);
  if (cstate?.searched === 'normal' || (mode === 'quick' && cstate?.searched === 'quick')) {
    throw new GameError('already_searched', { containerId, searched: cstate.searched });
  }
  const cfg = content.balance.exploration.search;
  const minutes = searchMinutes(found.def, mode, cfg);
  const cap = content.balance.time.maxAdvanceMinutes;
  if (minutes > cap) throw new GameError('time_cap', { containerId, minutes, cap });
  const applied = spend(minutes);
  if (applied < minutes || !stillExploring(run, map.id)) {
    return { containerId, mode, minutes: applied, found: [], noise: 0, interrupted: true };
  }

  const items = ensureContents(run, content, state, found);
  const rng = keyedRng(run, `search:${map.id}/${containerId}`);
  const fraction = cfg[mode].findFraction;
  const before = items.map((l) => l.found);
  for (const line of items) {
    // Every line takes its own draw (found or not), so what a quick search notices does not depend on earlier takes.
    const noticed = rng.next() < fraction;
    if (!line.found && (mode === 'normal' || noticed)) line.found = true;
  }
  const record = state.containers[containerId]!;
  record.searched = mode === 'normal' || record.searched === 'normal' ? 'normal' : 'quick';
  record.opened = true;
  const noise = quieter(run, content, cfg[mode].noiseRadius);
  heroNoise(content, map, state, noise);
  return { containerId, mode, minutes: applied, found: seen(items).filter((l) => !before[l.index]), noise, interrupted: false };
}

export interface TakeResult {
  containerId: string;
  taken: LootItem[];
}

/**
 * Takes found lines out of a container into the bag through the inventory's own logic (food goes to the food
 * counter). No game time. `index` is a line's place in the contents (as SeenItem gives it); `all` takes every found
 * line. The bag has no weight or size limit today, so nothing is ever left behind (`inventory_full` has no cause yet).
 */
export function takeItems(run: RunState, content: Content, mapId: string, containerId: string, which: number | 'all'): TakeResult {
  const { state } = reachable(run, content, mapId, containerId);
  const items = state.containers[containerId]?.items ?? [];
  const picked =
    which === 'all'
      ? items.map((l, i) => (l.found ? i : -1)).filter((i) => i >= 0)
      : Number.isInteger(which) && items[which]?.found
        ? [which]
        : null;
  if (!picked) throw new GameError('item_not_found', { containerId, index: which }, 404);
  const taken: LootItem[] = picked.map((i) => ({ itemId: items[i].itemId, qty: items[i].qty, rarity: items[i].rarity }));
  if (!taken.length) return { containerId, taken };
  for (const line of taken) addItem(run, content, line.itemId, line.qty);
  state.containers[containerId]!.items = items.filter((_, i) => !picked.includes(i));
  return { containerId, taken };
}

/** What the client may know of a container it sees: never the lines no search has found. */
export interface ContainerView {
  id: string;
  type: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rot: MapContainer['rot'];
  locked: boolean;
  /** Methods that may still open the lock (empty when there is no lock or it is open). */
  methods: LockMethod[];
  /** Methods a critical failure closed. */
  closed: LockMethod[];
  searched: SearchDepth | null;
  /** A normal search was made: nothing is left to find. */
  exhausted: boolean;
  items: SeenItem[];
}

export function containerView(content: Content, map: { containers?: MapContainer[] }, state: MapRunState, container: MapContainer): ContainerView {
  const { rect } = findContainer(content, map, container.id);
  const cstate = state.containers[container.id];
  const locked = containerLocked(container, cstate);
  return {
    id: container.id,
    type: container.type,
    ...rect,
    rot: container.rot,
    locked,
    methods: locked ? openMethods(container.lock!, cstate) : [],
    closed: [...(cstate?.closed ?? [])],
    searched: cstate?.searched ?? null,
    exhausted: cstate?.searched === 'normal',
    items: seen(cstate?.items ?? []),
  };
}
