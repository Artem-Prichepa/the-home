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

// ---------- the diagram of the editor's "Location graph" window ----------

/** A node of the diagram: a map of the location, a target outside it, or the Zone map. */
export interface DiagramNode {
  id: string;
  /** `start`: the start map; `ok`: reached from it; `unreachable`; `missing`: no valid file or not in the location; `zone`. */
  status: 'start' | 'ok' | 'unreachable' | 'missing' | 'zone';
  /** Entry ids of the map (empty for missing maps and the Zone). */
  entries: string[];
  /** Top-left corner in the diagram's units. */
  x: number;
  y: number;
}

/** A portal as an arrow; `problem` is why its target is missing (the arrow then ends at a `missing` node). */
export interface DiagramEdge {
  from: string;
  to: string;
  portal: string;
  entry: string;
  problem: PortalTargetProblem | null;
}

export interface GraphDiagram {
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  width: number;
  height: number;
}

/** Size of a node box and the gaps of the diagram, in SVG units. */
export const DIAGRAM = { nodeW: 200, nodeH: 64, gapX: 90, gapY: 28, pad: 16 } as const;
/** The node of the Zone map (portals to ZONE_EXIT lead there). */
export const ZONE_NODE = ZONE_EXIT;

/**
 * A plain layered layout without libraries: the start map in the first column, every other map in the column of
 * its distance (portals) from the start; unreachable and missing maps, targets outside the location and the Zone
 * map in the columns after the last. Rows keep the order of the location's map list.
 */
export function graphDiagram(location: GraphLocation, maps: ReadonlyMap<string, GraphMap | null>, report: LocationGraphReport): GraphDiagram {
  const problems = new Map(report.missingTargets.map((m) => [`${m.map}/${m.portal}`, m.reason]));
  const edges: DiagramEdge[] = [];
  for (const id of location.maps) {
    for (const p of maps.get(id)?.portals ?? []) {
      edges.push({ from: id, to: p.to.map, portal: p.id, entry: p.to.map === ZONE_EXIT ? '' : p.to.entry, problem: problems.get(`${id}/${p.id}`) ?? null });
    }
  }
  const depth = new Map<string, number>();
  if (maps.get(location.startMap) && location.maps.includes(location.startMap)) {
    depth.set(location.startMap, 0);
    const queue = [location.startMap];
    for (let i = 0; i < queue.length; i++) {
      for (const e of edges) {
        if (e.from !== queue[i] || e.problem || e.to === ZONE_EXIT || depth.has(e.to)) continue;
        depth.set(e.to, depth.get(queue[i])! + 1);
        queue.push(e.to);
      }
    }
  }
  const last = depth.size ? Math.max(...depth.values()) : -1;
  const extra = [...new Set(edges.filter((e) => e.to !== ZONE_EXIT && !location.maps.includes(e.to)).map((e) => e.to))];
  const columns: string[][] = [];
  const put = (col: number, id: string) => (columns[col] ??= []).push(id);
  const status = new Map<string, DiagramNode['status']>();
  for (const id of location.maps) {
    const d = depth.get(id);
    if (d !== undefined) {
      put(d, id);
      status.set(id, id === location.startMap ? 'start' : 'ok');
    } else {
      put(last + 1, id);
      status.set(id, maps.get(id) ? 'unreachable' : 'missing');
    }
  }
  for (const id of extra) {
    put(last + 2, id);
    status.set(id, 'missing');
  }
  if (edges.some((e) => e.to === ZONE_EXIT)) {
    put(last + 3, ZONE_NODE);
    status.set(ZONE_NODE, 'zone');
  }
  const used = columns.map((c) => c ?? []).filter((c) => c.length);
  const nodes: DiagramNode[] = used.flatMap((col, ci) =>
    col.map((id, ri) => ({
      id,
      status: status.get(id)!,
      entries: maps.get(id)?.entries ?? [],
      x: DIAGRAM.pad + ci * (DIAGRAM.nodeW + DIAGRAM.gapX),
      y: DIAGRAM.pad + ri * (DIAGRAM.nodeH + DIAGRAM.gapY),
    })),
  );
  const rows = Math.max(1, ...used.map((c) => c.length));
  return {
    nodes,
    edges,
    width: DIAGRAM.pad * 2 + Math.max(1, used.length) * DIAGRAM.nodeW + Math.max(0, used.length - 1) * DIAGRAM.gapX,
    height: DIAGRAM.pad * 2 + rows * DIAGRAM.nodeH + (rows - 1) * DIAGRAM.gapY,
  };
}
