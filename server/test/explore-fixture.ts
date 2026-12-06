/**
 * The test location of the `map` mode: lives only in memory (locations.json is not touched). The greenhouse, a point
 * next to the start hub, is turned into a location of the three test maps of server/content/battlemaps.
 */
import { loadExplorationLibrary } from '../src/battlemap/exploration';
import { BATTLEMAPS_DIR, BattleMapStore } from '../src/battlemap/store';
import { buildContent, loadBalance, loadRawContent, type RawContent } from '../src/content/loader';
import { GameEngine } from '../src/engine/game';
import type { Content, RunState } from '../src/engine/types';
import { makeRun, placeAt } from './helpers';

export const TEST_LOCATION = 'greenhouse';
export const TEST_MAPS = ['test-yard', 'test-hall-1', 'test-hall-2'];

/** The raw content with the test location in the `map` mode. */
export function mapModeRaw(raw: RawContent = loadRawContent()): RawContent {
  if (!raw.locations.some((l) => l.id === TEST_LOCATION)) throw new Error(`No location ${TEST_LOCATION}`);
  return {
    ...raw,
    locations: raw.locations.map((l) =>
      l.id === TEST_LOCATION ? { ...l, mode: 'map' as const, maps: [...TEST_MAPS], startMap: 'test-yard', startEntry: 'gate' } : l,
    ),
  };
}

/** Content with the test location and its maps loaded (as the server does at start-up). */
export async function mapModeContent(): Promise<Content> {
  const content = buildContent(mapModeRaw(), loadBalance());
  const loaded = await loadExplorationLibrary(new BattleMapStore(BATTLEMAPS_DIR), content.locationList);
  if (loaded.problems.length) throw new Error(loaded.problems.join('\n'));
  content.exploration = loaded.library;
  return content;
}

export const exploreContent = await mapModeContent();
export const exploreEngine = new GameEngine(exploreContent);

/** Moves the hero on the current map (walking cell by cell is the next step; tests put the hero where needed). */
export function placePlayer(run: RunState, x: number, y: number): void {
  const pos = run.exploration;
  if (!pos) throw new Error('not exploring');
  run.mapStates[pos.mapId].player = { x, y };
}

/** Uids of the objects of the test maps the tests use (and their indices in `map.objects`). */
export const HALL1 = { doorA: 'door-wood-1', lockedDoor: 'door-wood-2', crate: 'crate-wood-1' } as const;
export const HALL1_INDEX = { doorA: 0, lockedDoor: 1, crate: 2 } as const;
export const YARD = { door: 'door-wood-1', crate: 'crate-wood-1' } as const;

/** Containers of the first floor: a locked safe (every method, key `key_tag`) and an unlocked crate of supplies. */
export const HALL1_CONTAINERS = { safe: 'hall1-safe', crate: 'hall1-crate' } as const;

/** A run that has just entered the test location (the yard, at the gate). */
export function exploringRun(seed = 42, engine: GameEngine = exploreEngine): RunState {
  const run = makeRun({ engine, empty: true, seed });
  placeAt(run, TEST_LOCATION);
  run.mode = 'map';
  return engine.enterPlan(run).run;
}

/** A run on the first floor (enemies of groups 1 and 2 sleep in the closed lower room), the hero at `at`. */
export function inHall1(at: { x: number; y: number } = { x: 1, y: 4 }, seed = 42, engine: GameEngine = exploreEngine): RunState {
  let run = exploringRun(seed, engine);
  placePlayer(run, 12, 6);
  run = engine.usePortal(run, 'to-hall').run;
  placePlayer(run, at.x, at.y);
  return run;
}
