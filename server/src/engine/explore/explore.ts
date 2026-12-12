/**
 * Exploration of a `map` location: entering it, walking through portals between its maps, opening and closing
 * doors, and what the hero sees (fog of war). Pure functions over the run (no I/O): the battle maps come in an
 * ExplorationLibrary loaded at start-up. Walking cell by cell is in ./move, searching containers in ./containers,
 * locks in ./locks, noise in ./noise. A door costs no time here (in a grid battle the same thing is the `openObject`
 * command, which does cost an action).
 */
import {
  catalogIndex,
  footprint,
  ZONE_EXIT,
  type BattleCatalog,
  type BattleMap,
  type ContainerCatalog,
  type LockMethod,
  type MapPortal,
  type Point,
} from '../../battlemap/core';
import type { LootTables } from '../../battlemap/loot';
import type { GridContent } from '../battle/types';
import { GameError, type Content, type LocationDef, type RunState } from '../types';
import { containerView, type ContainerView } from './containers';
import { enemiesOn, placeEnemies, type SeenEnemy } from './enemies';
import { createMapRunState, encodeExplored, findEntry, isObjectOpen, objectIndex, objectKey, openMethods, setObjectOpen, withCorpses, type MapRunState } from './state';
import { standoffView, type StandoffView } from './standoff';
import { cellSet, computeVisibility, updateExplored } from './vision';

/** The battle maps of every `map` location (by map id) and the catalogs: static content, like the locations. */
export interface ExplorationLibrary {
  maps: ReadonlyMap<string, BattleMap>;
  catalog: BattleCatalog;
  containers: ContainerCatalog;
  /** server/content/loot-tables.json: what the containers hold. */
  lootTables: LootTables;
  /** The grid battle rules (fights that start in exploration); absent: no fight can start there. */
  grid?: GridContent;
}

/** How far the hero may stand from a portal or a door to use it: on it or on a neighbouring cell (diagonals too). */
export const REACH = 1;

/** Chebyshev distance from a cell to the nearest cell of a rectangle (0 when inside it). */
export function distanceToRect(p: Point, r: { x: number; y: number; w: number; h: number }): number {
  const dx = Math.max(r.x - p.x, 0, p.x - (r.x + r.w - 1));
  const dy = Math.max(r.y - p.y, 0, p.y - (r.y + r.h - 1));
  return Math.max(dx, dy);
}

/** The exploration position, when it belongs to where the hero is now (on the location, not on a road). */
export function activeExploration(run: RunState): RunState['exploration'] {
  const pos = run.exploration;
  return pos && !run.edge && pos.locationId === run.locationId ? pos : null;
}

/** Whether the hero may still act on this map after game time passed (no scene, fight or death took over). */
export function stillExploring(run: RunState, mapId: string): boolean {
  return run.status === 'active' && run.mode === 'plan' && activeExploration(run)?.mapId === mapId;
}

/** Cells the hero sees now on the map of `state`. */
export function visibleNow(content: Pick<Content, 'balance' | 'exploration'>, map: BattleMap, state: MapRunState): Point[] {
  return computeVisibility(map, state, state.player, content.balance.exploration.visionRadius, content.exploration!);
}

/** Adds what the hero sees now to the explored cells of the map. */
export function lookAround(content: Pick<Content, 'balance' | 'exploration'>, map: BattleMap, state: MapRunState): Point[] {
  const visible = visibleNow(content, map, state);
  updateExplored(state, map, visible);
  return visible;
}

/**
 * Puts the hero on an entry of a map. The first visit creates the map's state with its enemies; later visits keep it.
 * The hero looks around at once (the fog lifts around the entry).
 */
function arrive(run: RunState, content: Content, location: LocationDef, map: BattleMap, entry: Point): MapRunState {
  let state = run.mapStates[map.id];
  if (!state) {
    state = createMapRunState(map, entry);
    state.enemies = placeEnemies(run, content, location, map);
  }
  state.player = { x: entry.x, y: entry.y };
  state.visited = true;
  run.mapStates[map.id] = state;
  lookAround(content, map, state);
  return state;
}

/**
 * Arriving at a location (the end of a journey, or opening the location from the Zone map). A `map` location puts the
 * hero on its start entry; a `plan` location changes nothing. Already inside the same location (back from a fight or
 * a scene), the hero stays where they were. Returns whether the hero is exploring now. A `map` location whose maps
 * did not load is entered like a plan (the server warns at start-up, see loadExplorationLibrary).
 */
export function enterLocation(run: RunState, location: LocationDef, content: Content): boolean {
  if (location.mode !== 'map') return false;
  if (run.exploration?.locationId === location.id && !run.edge) return true;
  const map = location.startMap ? content.exploration?.maps.get(location.startMap) : undefined;
  const entry = map && location.startEntry ? findEntry(map, location.startEntry) : undefined;
  if (!map || !entry) {
    run.exploration = null;
    return false;
  }
  arrive(run, content, location, map, entry);
  run.exploration = { locationId: location.id, mapId: map.id };
  return true;
}

/** Ends the visit (the hero is back on the Zone map or leaves the location); the map states stay for the next visit. */
export function leaveExploration(run: RunState): void {
  run.exploration = null;
}

export interface Exploring {
  location: LocationDef;
  map: BattleMap;
  state: MapRunState;
}

/** The current map of the exploration, or `not_in_exploration`. */
export function currentExploration(run: RunState, content: Pick<Content, 'locations' | 'exploration'>): Exploring {
  const pos = activeExploration(run);
  const location = pos ? content.locations.get(pos.locationId) : undefined;
  const map = pos ? content.exploration?.maps.get(pos.mapId) : undefined;
  const state = pos ? run.mapStates[pos.mapId] : undefined;
  if (!pos || !location || location.mode !== 'map' || !map || !state) throw new GameError('not_in_exploration');
  // The corpses of the run are containers like the map's own.
  return { location, map: withCorpses(map, state), state };
}

export type PortalResult = { kind: 'map'; mapId: string; entry: string } | { kind: 'zone' };

/**
 * Walks through a portal of the current map. The hero must stand on it or next to it, its lock (if any) must be
 * unlocked, and its target must be a map of this location with that entry. The state of the current map stays as it
 * is (it is part of the run), the target map gets its state at the first visit, and the hero appears on the entry.
 * A portal to ZONE_EXIT ends the visit: the hero is on the Zone map at this location.
 */
export function usePortal(run: RunState, content: Content, portalId: string): PortalResult {
  const { location, map, state } = currentExploration(run, content);
  const portal = (map.portals ?? []).find((p) => p.id === portalId);
  if (!portal) throw new GameError('portal_not_found', { portalId }, 404);
  if (distanceToRect(state.player, portal) > REACH) throw new GameError('too_far', { portalId });
  if (portal.lock && !state.portals[portal.id]?.unlocked) throw new GameError('locked', { portalId, methods: openMethods(portal.lock, state.portals[portal.id]) });
  if (portal.to.map === ZONE_EXIT) {
    leaveExploration(run);
    return { kind: 'zone' };
  }
  const target = portalTarget(location, content.exploration, portal);
  if (!target) throw new GameError('target_missing', { portalId, map: portal.to.map, entry: portal.to.entry });
  arrive(run, content, location, target.map, target.entry);
  run.exploration = { locationId: location.id, mapId: target.map.id };
  return { kind: 'map', mapId: target.map.id, entry: target.entry.id };
}

/** The map and entry a portal leads to, when both exist and the map belongs to the location. */
function portalTarget(location: LocationDef, library: ExplorationLibrary | undefined, portal: MapPortal) {
  if (!(location.maps ?? []).includes(portal.to.map)) return null;
  const map = library?.maps.get(portal.to.map);
  const entry = map ? findEntry(map, portal.to.entry) : undefined;
  return map && entry ? { map, entry } : null;
}

/**
 * Opens or closes an openable object (a door, a window, a gate) of the current map, named by its `uid` (or its index
 * on a map without uids): the hero must stand next to it (not on it: nobody closes a door they stand in), a locked
 * one that is closed does not open. Takes no game time in exploration; the hero looks around again (an opened door
 * shows the room). Returns the new state (true: open). A locked one answers `locked` with the methods that may still
 * open it (POST …/exploration/unlock, see ./locks).
 */
export function toggleObject(run: RunState, content: Content, mapId: string, objectRef: string | number): boolean {
  const { map, state } = currentExploration(run, content);
  if (map.id !== mapId) throw new GameError('not_in_exploration', { mapId });
  const index = objectIndex(map, objectRef);
  const obj = map.objects[index];
  const def = obj ? catalogIndex(content.exploration!.catalog).objects.get(obj.id) : undefined;
  if (!obj || !def) throw new GameError('object_not_found', { objectRef }, 404);
  if (!def.openable) throw new GameError('not_openable', { objectRef });
  const { w, h } = footprint(def, obj.rot);
  const distance = distanceToRect(state.player, { x: obj.x, y: obj.y, w, h });
  if (distance > REACH) throw new GameError('too_far', { objectRef });
  if (distance === 0) throw new GameError('occupied', { objectRef });
  const open = isObjectOpen(map, state, index);
  const lock = state.objects[objectKey(map, index)];
  if (!open && obj.lock && !lock?.unlocked) throw new GameError('locked', { objectRef, methods: openMethods(obj.lock, lock) });
  setObjectOpen(map, state, index, !open);
  lookAround(content, map, state);
  return !open;
}

// ---------- what the client sees ----------

export interface ExplorationView {
  locationId: string;
  mapId: string;
  player: Point;
  /**
   * The run state of the map without its enemies (only shown when visible, see `enemies`) and its containers (their
   * contents include what no search has found, see `containers`).
   */
  state: Omit<MapRunState, 'enemies' | 'containers'>;
  /** Cells seen now, as a bit set in the format of `explored` (see encodeExplored). */
  visible: string;
  /** Cells seen at least once (the same as `state.explored`). */
  explored: string;
  /** Living enemies on visible cells only (`alerted`: it heard a noise; hidden enemies reveal nothing). */
  enemies: SeenEnemy[];
  /** Containers with a visible cell: their lock and the lines a search has found (never the unfound ones). */
  containers: ContainerView[];
  /** Doors, windows and gates with a lock: whether it is locked and the methods that may still open it. */
  locks: { objectRef: string | number; locked: boolean; methods: LockMethod[] }[];
  entries: { id: string; x: number; y: number }[];
  portals: {
    id: string;
    x: number;
    y: number;
    w: number;
    h: number;
    to: { map: string; entry: string };
    label: string | null;
    locked: boolean;
    /** The methods that may still open a locked portal (empty when it is open). */
    methods: LockMethod[];
  }[];
  /** From the location down to the current map. */
  breadcrumbs: ({ kind: 'location'; id: string } | { kind: 'map'; id: string; name: string })[];
  /** Mercenaries that stopped the hero ("Oh, stop!"): the clock waits for POST …/exploration/standoff; null: none. */
  standoff: StandoffView | null;
}

export function explorationView(run: RunState, content: Content): ExplorationView {
  const { location, map, state } = currentExploration(run, content);
  const visible = visibleNow(content, map, state);
  const { enemies: _hidden, containers: _contents, standoff: _standoff, ...open } = state;
  const seen = cellSet(visible, map.width);
  const isSeen = (r: { x: number; y: number; w: number; h: number }) =>
    Array.from({ length: r.w * r.h }, (_, i) => (r.y + Math.floor(i / r.w)) * map.width + r.x + (i % r.w)).some((c) => seen.has(c));
  return {
    locationId: location.id,
    mapId: map.id,
    player: { ...state.player },
    state: open,
    visible: encodeExplored(visible, map.width, map.height),
    explored: state.explored,
    enemies: enemiesOn(state, seen, map.width),
    containers: (map.containers ?? []).map((c) => containerView(content, map, state, c)).filter((c) => isSeen(c)),
    locks: map.objects.flatMap((o, index) => {
      if (!o.lock) return [];
      const lock = state.objects[objectKey(map, index)];
      const locked = !lock?.unlocked;
      return [{ objectRef: o.uid ?? index, locked, methods: locked ? openMethods(o.lock, lock) : [] }];
    }),
    entries: (map.entries ?? []).map((e) => ({ id: e.id, x: e.x, y: e.y })),
    portals: (map.portals ?? []).map((p) => ({
      id: p.id,
      x: p.x,
      y: p.y,
      w: p.w,
      h: p.h,
      to: { ...p.to },
      label: p.label ?? null,
      locked: !!p.lock && !state.portals[p.id]?.unlocked,
      methods: p.lock && !state.portals[p.id]?.unlocked ? openMethods(p.lock, state.portals[p.id]) : [],
    })),
    breadcrumbs: [
      { kind: 'location', id: location.id },
      { kind: 'map', id: map.id, name: map.name },
    ],
    standoff: standoffView(run, content),
  };
}
