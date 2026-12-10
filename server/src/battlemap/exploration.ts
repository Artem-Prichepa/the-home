/**
 * Loads the battle maps of every `map` location for the exploration (server/src/engine/explore). Done once at
 * start-up, like the catalog. Only a location whose maps all load without errors and form a valid graph gets its
 * maps; any other one is reported as a problem and is entered like a `plan` location (the editor's graph check shows
 * what is wrong), so a run can never walk into a map that is not there.
 */
import { loadGridContent } from '../content/loader';
import type { ExplorationLibrary } from '../engine/explore/explore';
import type { LocationDef } from '../engine/types';
import type { BattleMap } from './core';
import { checkLocationGraph } from './graph';
import type { BattleMapStore } from './store';
import { validateBattleMap } from './validate';

export interface LoadedExploration {
  /** Undefined when every location is a `plan` (no file is read then) or none of the `map` ones loaded. */
  library: ExplorationLibrary | undefined;
  /** One line per `map` location that did not load (for the start-up log). */
  problems: string[];
}

export async function loadExplorationLibrary(store: BattleMapStore, locations: readonly LocationDef[]): Promise<LoadedExploration> {
  const mapLocations = locations.filter((l) => l.mode === 'map');
  if (!mapLocations.length) return { library: undefined, problems: [] };
  const catalog = await store.catalog();
  const containers = await store.containers();
  const lootTables = await store.lootTables();
  const maps = new Map<string, BattleMap>();
  const problems: string[] = [];
  for (const location of mapLocations) {
    const ids = location.maps ?? [];
    const loaded = new Map<string, BattleMap>();
    for (const id of ids) {
      try {
        const result = validateBattleMap(await store.read(id), catalog, { containers });
        if (result.ok) loaded.set(id, result.map);
        else problems.push(`location ${location.id}: battle map ${id} has errors (${result.issues.map((i) => i.code).join(', ')})`);
      } catch (e) {
        problems.push(`location ${location.id}: battle map ${id} cannot be read (${(e as Error).message})`);
      }
    }
    if (loaded.size !== ids.length) continue;
    const graph = checkLocationGraph(
      { id: location.id, maps: ids, startMap: location.startMap ?? '', startEntry: location.startEntry ?? '' },
      await store.graphMaps(ids),
    );
    if (!graph.ok) {
      problems.push(`location ${location.id}: the maps do not form a valid location (${JSON.stringify(graph)})`);
      continue;
    }
    for (const [id, map] of loaded) maps.set(id, map);
  }
  return { library: maps.size ? { maps, catalog, containers, lootTables, grid: loadGridContent() } : undefined, problems };
}
