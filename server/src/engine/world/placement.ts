import { distance, type Graph } from '../graph';
import type { Rng } from '../rng';
import type { Camp, Content, Kind, RunState } from '../types';

/** Which danger levels each kind prefers when several locations are equally far from other camps. */
function affinity(kind: Kind, danger: number): number {
  if (kind === 'mutants') return danger >= 3 ? 3 : 1;
  if (kind === 'allies') return danger <= 2 ? 3 : 1;
  return 2;
}

/** A camp zone at its largest must never reach a hub. */
export function zoneCanReachHub(content: Content, graph: Graph, locationId: string): boolean {
  const reach = content.balance.world.zones.campMax;
  return graph.hubs.some((hub) => distance(graph.position(hub), graph.position(locationId)) <= reach);
}

/**
 * Picks a location for a new camp: never a hub, never an occupied location, and as far from the
 * existing camps as the map allows. Locations at least `minDistance` roads away are preferred;
 * when the map has none left, the farthest available one is used.
 */
export function pickCampLocation(
  camps: readonly Pick<Camp, 'locationId' | 'state'>[],
  content: Content,
  graph: Graph,
  rng: Rng,
  kind: Kind,
): string | null {
  const taken = new Set(camps.filter((c) => c.state === 'active').map((c) => c.locationId));
  const candidates = content.locationList.filter(
    (l) => l.kind === 'point' && !taken.has(l.id) && !zoneCanReachHub(content, graph, l.id),
  );
  if (!candidates.length) return null;
  const score = (id: string): number => {
    let min = Infinity;
    for (const t of taken) min = Math.min(min, graph.hops(id, t));
    return min;
  };
  const scored = candidates.map((l) => ({ loc: l, score: score(l.id) }));
  const minDistance = content.balance.world.camps.minDistance;
  const far = scored.filter((s) => s.score >= minDistance);
  // Take every location that satisfies the rule; otherwise only the best of what is left.
  const best = Math.max(...scored.map((s) => s.score));
  const pool = far.length ? far : scored.filter((s) => s.score === best);
  const chosen = rng.weighted(pool, (s) => affinity(kind, s.loc.danger) * (far.length ? Math.min(s.score, 4) : 1));
  return chosen ? chosen.loc.id : null;
}

/** Initial camps: `perKind` of each kind, placed one by one with the distance rule. */
export function placeInitialCamps(run: RunState, content: Content, graph: Graph, rng: Rng): void {
  const cfg = content.balance.world.camps;
  const order: Kind[] = [];
  for (let i = 0; i < cfg.perKind; i++) order.push('mutants', 'mercs', 'allies');
  for (const kind of order) {
    const locationId = pickCampLocation(run.camps, content, graph, rng, kind);
    if (!locationId) continue;
    run.camps.push({
      id: run.misc.nextId++,
      kind,
      locationId,
      pop: rng.int(cfg.startPop[0], cfg.startPop[1]),
      state: 'active',
      vacantUntil: 0,
      spawnReadyAt: run.elapsedMinutes + rng.int(60, 240),
    });
  }
}
