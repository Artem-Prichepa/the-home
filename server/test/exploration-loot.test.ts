/**
 * Sub-locations, step 4: the loot of containers (generateLoot), searching them quickly or thoroughly, taking things
 * out, and what the client sees of them. On the test maps through the test location of the fixture.
 */
import { describe, expect, it } from 'vitest';
import { RARITIES } from '../src/battlemap/core';
import type { LootTable } from '../src/battlemap/loot';
import { ensureContents, findContainer, searchContainer, searchMinutes } from '../src/engine/explore/containers';
import { explorationView } from '../src/engine/explore/explore';
import { generateLoot, lootPool, lootRng, type LootItem } from '../src/engine/explore/loot';
import { GameEngine } from '../src/engine/game';
import { Rng } from '../src/engine/rng';
import type { Content, RunState } from '../src/engine/types';
import { exploreContent, exploreEngine, HALL1_CONTAINERS, inHall1, placePlayer } from './explore-fixture';
import { codeOf, makeRun, placeAt } from './helpers';

const lib = exploreContent.exploration!;
const hall1 = lib.maps.get('test-hall-1')!;
const settings = exploreContent.balance.exploration.loot;
const search = exploreContent.balance.exploration.search;
const pool = lootPool(exploreContent.items.values(), settings);
const tables = lib.lootTables.tables;
const CRATE = HALL1_CONTAINERS.crate;
const SAFE = HALL1_CONTAINERS.safe;
/** Next to the crate of supplies (10..11, 1): 7 cells from the guard (4, 8), 6 from the sleeper (12, 8). */
const AT_CRATE = { x: 11, y: 2 };

const roll = (table: LootTable, seed: number, capacity = 1): LootItem[] => generateLoot({ capacity }, table, new Rng(seed), pool, settings);
const rank = (r: string) => RARITIES.indexOf(r as (typeof RARITIES)[number]);

describe('generateLoot', () => {
  it('is deterministic for the same stream and differs between streams', () => {
    expect(roll(tables.supplies, 5)).toEqual(roll(tables.supplies, 5));
    const outcomes = new Set(Array.from({ length: 20 }, (_, i) => JSON.stringify(roll(tables.supplies, i))));
    expect(outcomes.size).toBeGreaterThan(5);
  });

  it('keeps to the table: the categories with weight, the rarity band, existing items, quantities', () => {
    const allowed = { household: ['food', 'consumable', 'ammo', 'loot', 'kit'], valuables: ['ammo', 'weapon', 'armor', 'artifact', 'consumable'] };
    for (const [name, types] of Object.entries(allowed)) {
      const table = tables[name];
      for (let seed = 0; seed < 150; seed++) {
        const items = roll(table, seed);
        // At most rolls.max draws (capacity 1), each a line or merged into one.
        expect(items.length).toBeLessThanOrEqual(table.rolls.max);
        for (const line of items) {
          const def = exploreContent.items.get(line.itemId)!;
          expect(def, line.itemId).toBeDefined();
          expect(types).toContain(def.type);
          expect(line.rarity).toBe(def.rarity);
          expect(rank(line.rarity)).toBeGreaterThanOrEqual(rank(table.rarity.min));
          expect(rank(line.rarity)).toBeLessThanOrEqual(rank(table.rarity.max));
          expect(settings.exclude).not.toContain(line.itemId);
          const [, max] = def.type === 'ammo' ? settings.qty.ammo : settings.qty.other;
          expect(line.qty).toBeGreaterThanOrEqual(1);
          expect(line.qty).toBeLessThanOrEqual(max * table.rolls.max);
        }
      }
    }
  });

  it('no artifacts in poor tables, an empty table gives nothing', () => {
    for (let seed = 0; seed < 200; seed++) {
      expect(roll(tables.household, seed).some((l) => exploreContent.items.get(l.itemId)!.type === 'artifact')).toBe(false);
      expect(roll(tables.supplies, seed).some((l) => exploreContent.items.get(l.itemId)!.type === 'artifact')).toBe(false);
    }
    expect(roll({ ...tables.supplies, rolls: { min: 0, max: 0 } }, 1)).toEqual([]);
  });

  it('capacity gives more things and better rarity', () => {
    let small = 0;
    let big = 0;
    let smallRare = 0;
    let bigRare = 0;
    for (let seed = 0; seed < 300; seed++) {
      const a = roll(tables.supplies, seed, 0.5);
      const b = roll(tables.supplies, seed, 2);
      small += a.length;
      big += b.length;
      smallRare += a.filter((l) => l.rarity !== 'common').length / Math.max(1, a.length);
      bigRare += b.filter((l) => l.rarity !== 'common').length / Math.max(1, b.length);
    }
    expect(big).toBeGreaterThan(small * 2);
    expect(bigRare).toBeGreaterThan(smallRare);
  });

  it('a container of a run rolls from its own stream: run seed + map + container', () => {
    const run = makeRun({ engine: exploreEngine, seed: 3 });
    expect(lootRng(run, 'test-hall-1', CRATE).next()).toBe(lootRng(run, 'test-hall-1', CRATE).next());
    expect(lootRng(run, 'test-hall-1', CRATE).next()).not.toBe(lootRng(run, 'test-hall-1', SAFE).next());
    expect(lootRng(run, 'test-hall-1', CRATE).next()).not.toBe(lootRng({ ...run, rngSeed: 4, worldSeed: 4 }, 'test-hall-1', CRATE).next());
  });
});

/** The full contents of the crate of a run (without searching: rolled the same way). */
function crateContents(seed: number): LootItem[] {
  const run = inHall1(AT_CRATE, seed);
  const items = ensureContents(run, exploreContent, run.mapStates['test-hall-1'], findContainer(exploreContent, hall1, CRATE));
  return items.map(({ itemId, qty, rarity }) => ({ itemId, qty, rarity }));
}

const box = (run: RunState) => run.mapStates['test-hall-1'].containers[CRATE];

describe('searching a container', () => {
  it('quick is faster and louder than normal; the time passes on the clock', () => {
    const def = findContainer(exploreContent, hall1, CRATE).def;
    // crate-supplies: 2 cells (x1.5), uncommon (x1.25).
    expect(searchMinutes(def, 'quick', search)).toBe(Math.round(search.quick.minutes * 1.5 * 1.25));
    expect(searchMinutes(def, 'normal', search)).toBe(Math.round(search.normal.minutes * 1.5 * 1.25));
    const run = inHall1(AT_CRATE);
    const quick = exploreEngine.search(run, CRATE, 'quick');
    const normal = exploreEngine.search(run, CRATE, 'normal');
    expect(quick.search.minutes).toBeLessThan(normal.search.minutes);
    expect(quick.search.noise).toBe(search.quick.noiseRadius);
    expect(quick.search.noise).toBeGreaterThan(0);
    expect(normal.search.noise).toBe(0);
    expect(quick.run.elapsedMinutes - run.elapsedMinutes).toBe(quick.search.minutes);
    expect(normal.run.elapsedMinutes - run.elapsedMinutes).toBe(normal.search.minutes);
  });

  it('quick notices a part, normal finds everything; a normal search after a quick one finds the rest', () => {
    let total = 0;
    let quickFound = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const contents = crateContents(seed);
      const first = exploreEngine.search(inHall1(AT_CRATE, seed), CRATE, 'quick');
      expect(first.search.interrupted).toBe(false);
      // The contents are rolled at the first search: the same as rolled directly.
      expect(box(first.run).items!.map(({ itemId, qty, rarity }) => ({ itemId, qty, rarity }))).toEqual(contents);
      const second = exploreEngine.search(first.run, CRATE, 'normal');
      expect(box(second.run).items!.every((l) => l.found)).toBe(true);
      expect(first.search.found.length + second.search.found.length).toBe(contents.length);
      expect(box(second.run)).toMatchObject({ searched: 'normal', opened: true });
      total += contents.length;
      quickFound += first.search.found.length;
    }
    expect(quickFound / total).toBeGreaterThan(search.quick.findFraction - 0.2);
    expect(quickFound / total).toBeLessThan(search.quick.findFraction + 0.2);
  });

  it('a container is not searched beyond what is left; the contents are never rolled again', () => {
    const run = inHall1(AT_CRATE);
    const quick = exploreEngine.search(run, CRATE, 'quick').run;
    expect(codeOf(() => exploreEngine.search(quick, CRATE, 'quick'))).toBe('already_searched');
    const normal = exploreEngine.search(quick, CRATE, 'normal').run;
    expect(codeOf(() => exploreEngine.search(normal, CRATE, 'normal'))).toBe('already_searched');
    expect(codeOf(() => exploreEngine.search(normal, CRATE, 'quick'))).toBe('already_searched');
    const direct = exploreEngine.search(run, CRATE, 'normal').run;
    expect(box(direct).items).toEqual(box(normal).items);
    // Taking a line out does not bring it back at the next look.
    const taken = exploreEngine.take(direct, CRATE, 0).run;
    expect(box(taken).items).toEqual(box(direct).items!.slice(1));
    const again = ensureContents(taken, exploreContent, taken.mapStates['test-hall-1'], findContainer(exploreContent, hall1, CRATE));
    expect(again).toEqual(box(direct).items!.slice(1));
  });

  it('needs the hero next to it, an existing container and an open lock', () => {
    const run = inHall1({ x: 8, y: 2 });
    expect(codeOf(() => exploreEngine.search(run, CRATE, 'normal'))).toBe('too_far');
    expect(codeOf(() => exploreEngine.search(run, 'nope', 'normal'))).toBe('container_not_found');
    placePlayer(run, 5, 2);
    let err: unknown;
    try {
      exploreEngine.search(run, SAFE, 'normal');
    } catch (e) {
      err = e;
    }
    expect(err).toMatchObject({ code: 'locked', params: { containerId: SAFE, methods: ['lockpick', 'knife', 'force', 'hands', 'key'] } });
  });

  it('when the world interrupts, the container stays as it was', () => {
    const run = inHall1(AT_CRATE);
    const r = searchContainer(run, exploreContent, 'test-hall-1', CRATE, 'normal', () => 0);
    expect(r).toMatchObject({ interrupted: true, found: [], minutes: 0, noise: 0 });
    expect(box(run)).toBeUndefined();
  });

  it('a search longer than one request may spend is refused (time_cap)', () => {
    const tight: Content = { ...exploreContent, balance: { ...exploreContent.balance, time: { ...exploreContent.balance.time, maxAdvanceMinutes: 5 } } };
    const e = new GameEngine(tight);
    const run = inHall1(AT_CRATE, 42, e);
    expect(codeOf(() => e.search(run, CRATE, 'normal'))).toBe('time_cap');
    expect(e.search(run, CRATE, 'quick').search.interrupted).toBe(false);
  });

  it('is deterministic', () => {
    const a = exploreEngine.search(inHall1(AT_CRATE, 9), CRATE, 'quick');
    const b = exploreEngine.search(inHall1(AT_CRATE, 9), CRATE, 'quick');
    expect(a.run).toEqual(b.run);
    expect(a.search).toEqual(b.search);
  });

  it('is refused outside an exploration (a plan location is unchanged)', () => {
    const run = makeRun({ engine: exploreEngine });
    placeAt(run, 'tower');
    expect(codeOf(() => exploreEngine.search(run, CRATE, 'normal'))).toBe('not_in_exploration');
    expect(codeOf(() => exploreEngine.take(run, CRATE, 'all'))).toBe('not_in_exploration');
  });
});

describe('taking things out', () => {
  it('moves a found line or all of them into the bag through the inventory (food to the food counter)', () => {
    let seed = 1;
    let run = exploreEngine.search(inHall1(AT_CRATE, seed), CRATE, 'normal').run;
    while (box(run).items!.length < 2) run = exploreEngine.search(inHall1(AT_CRATE, ++seed), CRATE, 'normal').run;
    const items = box(run).items!;
    const one = exploreEngine.take(run, CRATE, 1);
    expect(one.take.taken).toEqual([{ itemId: items[1].itemId, qty: items[1].qty, rarity: items[1].rarity }]);
    expect(box(one.run).items).toEqual([items[0], ...items.slice(2)]);
    const all = exploreEngine.take(one.run, CRATE, 'all');
    expect(box(all.run).items).toEqual([]);
    expect(all.run.elapsedMinutes).toBe(run.elapsedMinutes);
    const gained = (id: string) => (all.run.inventory[id] ?? 0) - (run.inventory[id] ?? 0);
    let food = 0;
    for (const line of items) {
      const def = exploreContent.items.get(line.itemId)!;
      if (def.type === 'food') food += (def.food ?? 1) * line.qty;
      else expect(gained(line.itemId)).toBe(line.qty);
    }
    expect(all.run.food - run.food).toBe(food);
  });

  it('only found lines can be taken; nothing before a search', () => {
    const run = inHall1(AT_CRATE);
    expect(codeOf(() => exploreEngine.take(run, CRATE, 0))).toBe('item_not_found');
    expect(exploreEngine.take(run, CRATE, 'all').take.taken).toEqual([]);
    const searched = exploreEngine.search(run, CRATE, 'quick').run;
    const hidden = box(searched).items!.findIndex((l) => !l.found);
    if (hidden >= 0) expect(codeOf(() => exploreEngine.take(searched, CRATE, hidden))).toBe('item_not_found');
    expect(codeOf(() => exploreEngine.take(searched, CRATE, 99))).toBe('item_not_found');
    placePlayer(searched, 5, 2);
    expect(codeOf(() => exploreEngine.take(searched, CRATE, 'all'))).toBe('too_far');
  });
});

describe('containers in the exploration view', () => {
  it('shows visible containers with their lock and found lines only, never the unfound ones', () => {
    let seed = 1;
    let r = exploreEngine.search(inHall1(AT_CRATE, seed), CRATE, 'quick');
    while (!box(r.run).items!.some((l) => !l.found) || !box(r.run).items!.some((l) => l.found)) {
      r = exploreEngine.search(inHall1(AT_CRATE, ++seed), CRATE, 'quick');
    }
    const view = explorationView(r.run, exploreContent);
    expect('containers' in view.state).toBe(false);
    const crate = view.containers.find((c) => c.id === CRATE)!;
    const items = box(r.run).items!;
    expect(crate).toMatchObject({ type: 'crate-supplies', x: 10, y: 1, w: 2, h: 1, locked: false, methods: [], searched: 'quick', exhausted: false });
    expect(crate.items).toEqual(items.flatMap((l, index) => (l.found ? [{ index, itemId: l.itemId, qty: l.qty, rarity: l.rarity }] : [])));
    expect(crate.items.length).toBeLessThan(items.length);
    expect(view.containers.find((c) => c.id === SAFE)).toMatchObject({ locked: true, methods: ['lockpick', 'knife', 'force', 'hands', 'key'], items: [] });
  });

  it('does not show containers out of sight', () => {
    // In the corridor: the upper room is behind a wall and a closed door.
    const view = explorationView(inHall1({ x: 5, y: 4 }), exploreContent);
    expect(view.containers).toEqual([]);
  });
});
