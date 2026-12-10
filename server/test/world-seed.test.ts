import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadWorldConfig } from '../src/content/world';
import { lookAround } from '../src/engine/explore/explore';
import { ensureContents, findContainer } from '../src/engine/explore/containers';
import { keyedRng, mapWorldRng } from '../src/engine/explore/seed';
import type { RunState } from '../src/engine/types';
import { buildRunView } from '../src/engine/view';
import { isLegacy, LEGACY_SEASON, seedFor, worldSeedOf, type WorldConfig } from '../src/engine/worldSeed';
import { exploreContent, exploreEngine, HALL1, HALL1_CONTAINERS, placePlayer, TEST_LOCATION } from './explore-fixture';
import { content, engine, makeRun, placeAt } from './helpers';

const library = exploreContent.exploration!;
const hall1Map = library.maps.get('test-hall-1')!;
const CRATE = HALL1_CONTAINERS.crate;
const AT_CRATE = { x: 11, y: 2 };
const S1: WorldConfig = { seed: worldSeedOf('test-world-1'), season: 's1' };
const S2: WorldConfig = { seed: worldSeedOf('test-world-2'), season: 's2' };

/** A run of a season's world at the test location; `before` runs in the yard, before going up to the first floor. */
function worldRun(runSeed: number, world: WorldConfig | undefined, before: (run: RunState) => RunState = (r) => r): RunState {
  let run = exploreEngine.createRun(1, runSeed, { dex: 1, con: 1, per: 1 }, undefined, world);
  run.paused = false;
  run.camps = [];
  run.units = [];
  placeAt(run, TEST_LOCATION);
  run.mode = 'map';
  run = before(exploreEngine.enterPlan(run).run);
  placePlayer(run, 12, 6);
  run = exploreEngine.usePortal(run, 'to-hall').run;
  placePlayer(run, AT_CRATE.x, AT_CRATE.y);
  return run;
}

const crate = (run: RunState) => {
  const items = ensureContents(run, exploreContent, run.mapStates['test-hall-1'], findContainer(exploreContent, hall1Map, CRATE));
  return items.map(({ itemId, qty, rarity }) => ({ itemId, qty, rarity }));
};
const searched = (run: RunState) =>
  exploreEngine.search(run, CRATE, 'normal').run.mapStates['test-hall-1'].containers[CRATE]!.items!.map(({ itemId, qty, rarity }) => ({ itemId, qty, rarity }));
const enemiesOf = (run: RunState, mapId: string) =>
  Object.values(run.mapStates[mapId].enemies).map((g) => g.enemies.map((e) => `${e.type}@${e.x},${e.y}`));

describe('seedFor: a pure hash of (world seed, namespace, keys)', () => {
  it('the same inputs give the same number; any different input a different one', () => {
    expect(seedFor(7, 'loot', 'map', 'box')).toBe(seedFor(7, 'loot', 'map', 'box'));
    const all = [
      seedFor(7, 'loot', 'map', 'box'),
      seedFor(8, 'loot', 'map', 'box'),
      seedFor(7, 'enemy', 'map', 'box'),
      seedFor(7, 'loot', 'map', 'box2'),
      seedFor(7, 'loot', 'mapbox'),
      seedFor(7, 'loot', 'ma', 'pbox'),
      seedFor(7, 'loot', 'map', 1),
      seedFor(7, 'loot', 'map', 2),
    ];
    expect(new Set(all).size).toBe(all.length);
    for (const v of all) expect(Number.isInteger(v) && v >= 0 && v < 2 ** 32).toBe(true);
  });

  it('a world seed comes from a number or any text and fits a 32-bit signed column', () => {
    expect(worldSeedOf('s1')).toBe(worldSeedOf('s1'));
    expect(worldSeedOf('s1')).not.toBe(worldSeedOf('s2'));
    expect(worldSeedOf(42)).toBe(worldSeedOf('42'));
    for (const v of ['a', 'the-home-world-1', 12345]) expect(worldSeedOf(v)).toBeLessThan(2 ** 31);
  });
});

describe('the shared world: the same for every run of a season', () => {
  it('two runs, different run seeds and a different order of actions: the same crate and the same enemies', () => {
    const a = worldRun(11, S1);
    // B waits in the yard first: other draws from its own stream, a later first visit of the floor.
    const b = worldRun(999, S1, (run) => exploreEngine.advance(run, 30).run);
    expect(a.rngSeed).not.toBe(b.rngSeed);
    expect(a.tickCounter).not.toBe(b.tickCounter);
    expect(enemiesOf(a, 'test-yard')).toEqual(enemiesOf(b, 'test-yard'));
    expect(enemiesOf(a, 'test-hall-1')).toEqual(enemiesOf(b, 'test-hall-1'));
    expect(searched(a)).toEqual(searched(b));
    expect(searched(a).length).toBeGreaterThan(0);
  });

  it('another world seed gives other contents', () => {
    const base = JSON.stringify(crate(worldRun(11, S1)));
    const others = [S2, ...[3, 4, 5, 6].map((n) => ({ seed: worldSeedOf(`w${n}`), season: `w${n}` }))].map((w) => JSON.stringify(crate(worldRun(11, w))));
    expect(others.some((o) => o !== base)).toBe(true);
  });

  it('what a container holds does not depend on when it is opened or what was done before', () => {
    const now = searched(worldRun(5, S1));
    const later = searched(worldRun(6, S1, (run) => exploreEngine.advance(run, 59).run));
    const muchLater = worldRun(7, S1);
    muchLater.elapsedMinutes += 3 * 24 * 60; // three days on, the crate still unopened
    expect(later).toEqual(now);
    expect(searched(muchLater)).toEqual(now);
  });

  it('the dice of a fight are the run\'s own: different run seeds, different battle seeds; the enemy is the same', () => {
    const fight = (runSeed: number) => {
      const run = worldRun(runSeed, S1);
      placePlayer(run, 7, 8);
      const state = run.mapStates['test-hall-1'];
      state.objects[HALL1.lockedDoor] = { open: true, unlocked: true };
      lookAround(exploreContent, hall1Map, state);
      return exploreEngine.engage(run, 'g1-0').run.mapStates['test-hall-1'].pendingCombat!;
    };
    const a = fight(21);
    const b = fight(22);
    expect(a.battle.seed).not.toBe(b.battle.seed);
    expect(a.participants).toEqual(b.participants);
    // The streams themselves: the world's piece is shared, the run's piece is not.
    const ra = worldRun(21, S1);
    const rb = worldRun(22, S1);
    expect(mapWorldRng(ra, 'x', 'enemy', 'm', 1, 0).next()).toBe(mapWorldRng(rb, 'x', 'enemy', 'm', 1, 0).next());
    expect(keyedRng(ra, 'battle:m:0').next()).not.toBe(keyedRng(rb, 'battle:m:0').next());
  });

  it('the Zone starts the same: camps and point contents of a season do not depend on the run seed', () => {
    const a = engine.createRun(1, 1, undefined, undefined, S1);
    const b = engine.createRun(1, 2, undefined, undefined, S1);
    expect(a.camps).toEqual(b.camps);
    expect(a.points).toEqual(b.points);
    const c = engine.createRun(1, 1, undefined, undefined, S2);
    expect(JSON.stringify([c.camps, c.points])).not.toBe(JSON.stringify([a.camps, a.points]));
  });

  it('the world moves on the same schedule whatever the player does in between (no interaction with it)', () => {
    const start = (seed: number) => {
      const run = engine.createRun(1, seed, undefined, undefined, S1);
      run.paused = false;
      return run;
    };
    let a = start(1);
    let b = start(2);
    // B spends some of its own random stream first (a player action draws from it), then both live six hours.
    b.tickCounter += 17;
    a = engine.advance(a, 60).run;
    for (let i = 0; i < 5; i++) a = engine.advance(a, 60).run;
    for (let i = 0; i < 12; i++) b = engine.advance(b, 30).run;
    // The hero sits in the safe yard: nothing of the world touched either of them.
    expect([a.status, b.status, a.encounter, b.encounter, a.scene, b.scene]).toEqual(['active', 'active', null, null, null, null]);
    expect(a.elapsedMinutes).toBe(b.elapsedMinutes);
    expect(a.units.length).toBeGreaterThan(0);
    expect(a.camps).toEqual(b.camps);
    expect(a.units).toEqual(b.units);
    expect(a.points).toEqual(b.points);
  });
});

describe('legacy runs and the API', () => {
  it('a run made without a world (or stored before it) is legacy and plays exactly as before: its own seed is its world', () => {
    const run = makeRun({ seed: 42 });
    expect([run.season, run.worldSeed, isLegacy(run)]).toEqual([LEGACY_SEASON, 42, true]);
    // The old streams, under the old keys.
    expect(mapWorldRng(run, 'loot:m/c', 'loot', 'm', 'c').next()).toBe(keyedRng(run, 'loot:m/c').next());
    // The same old Zone at the start as a seed-42 run always had.
    const again = makeRun({ seed: 42 });
    expect(again.camps).toEqual(run.camps);
    expect(again.points).toEqual(run.points);
    // Legacy and a season with the same number as its seed are different worlds.
    const seasonal = engine.createRun(1, 42, { dex: 1, con: 1, per: 1 }, undefined, { seed: 42, season: 's1' });
    expect(JSON.stringify(seasonal.points)).not.toBe(JSON.stringify(run.points));
  });

  it('the run view names the season, never a seed', () => {
    const view = buildRunView(engine.createRun(1, 5, undefined, undefined, S1), content);
    expect(view.season).toBe('s1');
    expect(JSON.stringify(view)).not.toMatch(/seed/i);
  });

  it('world.json gives the seed and the season; WORLD_SEED / WORLD_SEASON override them; legacy is refused', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'world-'));
    try {
      fs.writeFileSync(path.join(dir, 'world.json'), JSON.stringify({ version: 1, seed: 'abc', season: 's7' }));
      expect(loadWorldConfig(dir, {})).toEqual({ seed: worldSeedOf('abc'), season: 's7' });
      expect(loadWorldConfig(dir, { WORLD_SEED: 'xyz', WORLD_SEASON: 's8' })).toEqual({ seed: worldSeedOf('xyz'), season: 's8' });
      expect(() => loadWorldConfig(dir, { WORLD_SEASON: 'legacy' })).toThrow(/WORLD_SEASON/);
      expect(() => loadWorldConfig(dir, { WORLD_SEASON: 'Season 1' })).toThrow(/WORLD_SEASON/);
      fs.writeFileSync(path.join(dir, 'world.json'), JSON.stringify({ version: 1, seed: 'abc', season: 'legacy' }));
      expect(() => loadWorldConfig(dir, {})).toThrow(/world.json/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    // The repository's own file is valid and is a season, not legacy.
    expect(loadWorldConfig(undefined, {}).season).not.toBe(LEGACY_SEASON);
  });
});
