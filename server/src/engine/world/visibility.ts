import type { Graph } from '../graph';
import type { Content, RunState } from '../types';

/**
 * Fog of war: the player sees camps and groups on visited (or scouted) locations,
 * on locations adjacent to the current one, and wherever allies are present.
 */
export function visibleLocations(run: RunState, _content: Content, graph: Graph): Set<string> {
  const seen = new Set<string>([...run.visited, ...run.misc.scouted]);
  const here = run.edge ? [run.edge.from, run.edge.to] : [run.locationId];
  for (const id of here) {
    seen.add(id);
    if (!run.edge) for (const n of graph.neighbors(id)) seen.add(n.to);
  }
  for (const camp of run.camps) {
    if (camp.kind === 'allies' && camp.state === 'active') seen.add(camp.locationId);
  }
  for (const unit of run.units) {
    if (unit.kind === 'allies' && unit.at) seen.add(unit.at);
  }
  return seen;
}
