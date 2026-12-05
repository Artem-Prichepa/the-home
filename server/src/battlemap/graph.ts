/**
 * The graph of a location in the `map` mode: its battle maps are the nodes, the portals between them the edges.
 * A pure check (no files): which maps the hero can never reach from the start map, and which portals lead nowhere.
 * Pure code: the client may import it like ./core.
 */
import { ZONE_EXIT } from './core';

/** What the check needs of one map: its entry ids and where its portals lead. */
export interface GraphMap {
  id: string;
  entries: string[];
  portals: { id: string; to: { map: string; entry: string } }[];
}

/** The fields of a location the check reads (see LocationDef). */
export interface GraphLocation {
  id: string;
  maps: readonly string[];
  startMap: string;
  startEntry: string;
}

/**
 * Why a portal leads nowhere: its map is not one of the location's maps (`outside`), it is one of them but has no
 * valid file (`map`), or the map has no such entry (`entry`).
 */
export type PortalTargetProblem = 'outside' | 'map' | 'entry';

export interface LocationGraphReport {
  locationId: string;
  /** Nothing below is wrong. */
  ok: boolean;
  /** Maps of the location without a valid file (missing, broken or with errors). */
  missingMaps: string[];
  /** The start map has no entry `startEntry` (only checked when the start map itself is there). */
  startEntryMissing: boolean;
  /** Valid maps of the location no chain of portals leads to from the start map. */
  unreachableMaps: string[];
  missingTargets: { map: string; portal: string; to: { map: string; entry: string }; reason: PortalTargetProblem }[];
}

/**
 * Checks the maps of one location. `maps` gives the loaded maps by id (null or absent: no valid file). Only portals
 * with a valid target are edges; a missing start map makes every other map unreachable.
 */
export function checkLocationGraph(location: GraphLocation, maps: ReadonlyMap<string, GraphMap | null>): LocationGraphReport {
  const inLocation = new Set(location.maps);
  const present = (id: string) => inLocation.has(id) && !!maps.get(id);
  const missingMaps = location.maps.filter((id) => !maps.get(id));
  const missingTargets: LocationGraphReport['missingTargets'] = [];
  const edges = new Map<string, string[]>();
  for (const id of location.maps) {
    const map = maps.get(id);
    if (!map) continue;
    const next: string[] = [];
    for (const portal of map.portals) {
      const { to } = portal;
      // The way out to the Zone map is no edge and leads nowhere wrong.
      if (to.map === ZONE_EXIT) continue;
      const reason: PortalTargetProblem | null = !inLocation.has(to.map)
        ? 'outside'
        : !present(to.map)
          ? 'map'
          : !maps.get(to.map)!.entries.includes(to.entry)
            ? 'entry'
            : null;
      if (reason) missingTargets.push({ map: id, portal: portal.id, to: { map: to.map, entry: to.entry }, reason });
      else next.push(to.map);
    }
    edges.set(id, next);
  }

  const start = present(location.startMap) ? maps.get(location.startMap)! : null;
  const startEntryMissing = !!start && !start.entries.includes(location.startEntry);
  const seen = new Set<string>();
  if (start) {
    const queue = [start.id];
    seen.add(start.id);
    for (let i = 0; i < queue.length; i++) {
      for (const to of edges.get(queue[i]) ?? []) {
        if (!seen.has(to)) {
          seen.add(to);
          queue.push(to);
        }
      }
    }
  }
  const unreachableMaps = location.maps.filter((id) => present(id) && !seen.has(id));
  return {
    locationId: location.id,
    ok: !missingMaps.length && !startEntryMissing && !unreachableMaps.length && !missingTargets.length,
    missingMaps,
    startEntryMissing,
    unreachableMaps,
    missingTargets,
  };
}
