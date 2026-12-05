/**
 * Exploration of a `map` location: entering it, walking through portals between its maps, opening and closing
 * doors. Pure functions over the run (no I/O): the battle maps come in an ExplorationLibrary loaded at start-up.
 * Moving cell by cell, game time, fog of war, searching and unlocking are the next step; here a door costs no time
 * (in a grid battle the same thing is the `openObject` command, which does cost an action).
 */
import { catalogIndex, footprint, ZONE_EXIT, type BattleCatalog, type BattleMap, type MapPortal, type Point } from '../../battlemap/core';
import { GameError, type Content, type LocationDef, type RunState } from '../types';
import { createMapRunState, findEntry, isObjectOpen, setObjectOpen, type MapRunState } from './state';

/** The battle maps of every `map` location (by map id) and the object catalog: static content, like the locations. */
export interface ExplorationLibrary {
  maps: ReadonlyMap<string, BattleMap>;
  catalog: BattleCatalog;
}

/** What the operations read of the content: the locations and the loaded maps. */
export type ExploreContent = Pick<Content, 'locations' | 'exploration'>;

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

/** Puts the hero on an entry of a map, creating the map's state at the first visit (later visits keep it). */
function arrive(run: RunState, map: BattleMap, entry: Point): MapRunState {
  const state = run.mapStates[map.id] ?? createMapRunState(map, entry);
  state.player = { x: entry.x, y: entry.y };
  state.visited = true;
  run.mapStates[map.id] = state;
  return state;
}

/**
 * Arriving at a location (the end of a journey, or opening the location from the Zone map). A `map` location puts the
 * hero on its start entry; a `plan` location changes nothing. Already inside the same location (back from a fight or
 * a scene), the hero stays where they were. Returns whether the hero is exploring now. A `map` location whose maps
 * did not load is entered like a plan (the server refuses to start with such a location, see loadExplorationLibrary).
 */
export function enterLocation(run: RunState, location: LocationDef, library: ExplorationLibrary | undefined): boolean {
  if (location.mode !== 'map') return false;
  if (run.exploration?.locationId === location.id && !run.edge) return true;
  const map = location.startMap ? library?.maps.get(location.startMap) : undefined;
  const entry = map && location.startEntry ? findEntry(map, location.startEntry) : undefined;
  if (!map || !entry) {
    run.exploration = null;
    return false;
  }
  arrive(run, map, entry);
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
export function currentExploration(run: RunState, content: ExploreContent): Exploring {
  const library = content.exploration;
  const pos = activeExploration(run);
  const location = pos ? content.locations.get(pos.locationId) : undefined;
  const map = pos ? library?.maps.get(pos.mapId) : undefined;
  const state = pos ? run.mapStates[pos.mapId] : undefined;
  if (!pos || !location || location.mode !== 'map' || !map || !state) throw new GameError('not_in_exploration');
  return { location, map, state };
}

export type PortalResult = { kind: 'map'; mapId: string; entry: string } | { kind: 'zone' };

/**
 * Walks through a portal of the current map. The hero must stand on it or next to it, its lock (if any) must be
 * unlocked, and its target must be a map of this location with that entry. The state of the current map stays as it
 * is (it is part of the run), the target map gets its state at the first visit, and the hero appears on the entry.
 * A portal to ZONE_EXIT ends the visit: the hero is on the Zone map at this location.
 */
export function usePortal(run: RunState, content: ExploreContent, portalId: string): PortalResult {
  const { location, map, state } = currentExploration(run, content);
  const portal = (map.portals ?? []).find((p) => p.id === portalId);
  if (!portal) throw new GameError('portal_not_found', { portalId }, 404);
  if (distanceToRect(state.player, portal) > REACH) throw new GameError('too_far', { portalId });
  if (portal.lock && !state.portals[portal.id]?.unlocked) throw new GameError('locked', { portalId });
  if (portal.to.map === ZONE_EXIT) {
    leaveExploration(run);
    return { kind: 'zone' };
  }
  const target = portalTarget(location, content.exploration, portal);
  if (!target) throw new GameError('target_missing', { portalId, map: portal.to.map, entry: portal.to.entry });
  arrive(run, target.map, target.entry);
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
 * Opens or closes an openable object (a door, a window, a gate) of the current map: the hero must stand next to it
 * (not on it: nobody closes a door they stand in), a locked one that is closed does not open. Takes no game time in
 * exploration. Returns the new state (true: open).
 */
export function toggleObject(run: RunState, content: ExploreContent, mapId: string, objectRef: number): boolean {
  const { map, state } = currentExploration(run, content);
  if (map.id !== mapId) throw new GameError('not_in_exploration', { mapId });
  const obj = Number.isInteger(objectRef) ? map.objects[objectRef] : undefined;
  const def = obj ? catalogIndex(content.exploration!.catalog).objects.get(obj.id) : undefined;
  if (!obj || !def) throw new GameError('object_not_found', { objectRef }, 404);
  if (!def.openable) throw new GameError('not_openable', { objectRef });
  const { w, h } = footprint(def, obj.rot);
  const distance = distanceToRect(state.player, { x: obj.x, y: obj.y, w, h });
  if (distance > REACH) throw new GameError('too_far', { objectRef });
  if (distance === 0) throw new GameError('occupied', { objectRef });
  const open = isObjectOpen(map, state, objectRef);
  if (!open && obj.lock && !state.objects[String(objectRef)]?.unlocked) throw new GameError('locked', { objectRef });
  setObjectOpen(map, state, objectRef, !open);
  return !open;
}

// ---------- what the client sees ----------

export interface ExplorationView {
  locationId: string;
  mapId: string;
  state: MapRunState;
  entries: { id: string; x: number; y: number }[];
  portals: { id: string; x: number; y: number; w: number; h: number; to: { map: string; entry: string }; label: string | null; locked: boolean }[];
  /** From the location down to the current map. */
  breadcrumbs: ({ kind: 'location'; id: string } | { kind: 'map'; id: string; name: string })[];
}

export function explorationView(run: RunState, content: ExploreContent): ExplorationView {
  const { location, map, state } = currentExploration(run, content);
  return {
    locationId: location.id,
    mapId: map.id,
    state,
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
    })),
    breadcrumbs: [
      { kind: 'location', id: location.id },
      { kind: 'map', id: map.id, name: map.name },
    ],
  };
}
