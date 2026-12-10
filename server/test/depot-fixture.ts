/**
 * The depot as the server loads it (locations.json as it is: the depot is the one `map` location), for the depot tests.
 */
import { loadExplorationLibrary } from '../src/battlemap/exploration';
import { BATTLEMAPS_DIR, BattleMapStore } from '../src/battlemap/store';
import { buildContent, loadBalance, loadRawContent } from '../src/content/loader';
import { GameEngine } from '../src/engine/game';
import type { Content, RunState } from '../src/engine/types';
import { makeRun, placeAt } from './helpers';

export const DEPOT = 'depot';
export const DEPOT_MAPS = ['depot-yard', 'depot-hall', 'depot-office'] as const;

/** The real content (locations.json as it is) with the maps of its `map` locations, as the server loads it. */
export async function realContent(): Promise<Content> {
  const content = buildContent(loadRawContent(), loadBalance());
  const loaded = await loadExplorationLibrary(new BattleMapStore(BATTLEMAPS_DIR), content.locationList);
  if (loaded.problems.length) throw new Error(loaded.problems.join('\n'));
  content.exploration = loaded.library;
  return content;
}

export const depotContent = await realContent();
export const depotEngine = new GameEngine(depotContent);
/** A run that has just come to the depot and entered it: on the yard at the way in from the Zone. */
export function inDepot(seed = 42): RunState {
  const run = makeRun({ engine: depotEngine, empty: true, seed });
  placeAt(run, DEPOT);
  run.mode = 'map';
  return depotEngine.enterPlan(run).run;
}
