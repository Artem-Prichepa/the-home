/**
 * The loot of a searchable container: a pure roll from its loot table (server/content/loot-tables.json) over the
 * existing items of the content. Nothing new is invented: a category draws only from items of that kind whose rarity
 * lies in the table's band. The roll for a container of a map comes from a stream of its own (run seed + map id +
 * container id, see ./seed), is made at its first search and kept in the map state: it is never rolled again.
 */
import { RARITIES, type ContainerRarity } from '../../battlemap/core';
import { LOOT_CATEGORIES, type LootCategory, type LootTable } from '../../battlemap/loot';
import type { Rng } from '../rng';
import type { Content, ItemDef, ItemType, RunState } from '../types';
import { mapWorldRng } from './seed';

export interface LootItem {
  itemId: string;
  qty: number;
  rarity: ContainerRarity;
}

export type LootSettings = Content['balance']['exploration']['loot'];

/** The loot category of an item kind: medicine is `medkit`, odds and ends and kits are `junk`. */
const CATEGORY_OF: Record<ItemType, LootCategory> = {
  ammo: 'ammo',
  food: 'food',
  consumable: 'medkit',
  weapon: 'weapon',
  armor: 'armor',
  artifact: 'artifact',
  loot: 'junk',
  kit: 'junk',
};

/** Items that can lie in containers, by category and sorted by id (a stable order keeps the roll deterministic). */
export type LootPool = ReadonlyMap<LootCategory, readonly ItemDef[]>;

export function lootPool(items: Iterable<ItemDef>, settings: Pick<LootSettings, 'exclude'>): LootPool {
  const exclude = new Set<string>(settings.exclude);
  const pool = new Map<LootCategory, ItemDef[]>(LOOT_CATEGORIES.map((c) => [c, []]));
  for (const item of items) if (!exclude.has(item.id)) pool.get(CATEGORY_OF[item.type])?.push(item);
  for (const list of pool.values()) list.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return pool;
}

const rank = (r: ContainerRarity): number => RARITIES.indexOf(r);

/**
 * The items of one container (lines of the same item are merged):
 * - draws: a whole number in `rolls`, times the container's `capacity`, rounded at random (0.5 x 3 draws is 1 or 2);
 * - each draw picks a category by the table's weights and a rarity in the table's band: the lowest rarity has weight
 *   1, each step up `rarityFalloff x capacity` times the one below (a bigger container more often holds better
 *   things); when the category has no item of that rarity, the nearest rarity inside the band that has one is taken,
 *   and a category with nothing in the band gives nothing;
 * - the quantity: `qty[category]` or `qty.other`, inclusive.
 */
export function generateLoot(container: { capacity: number }, table: LootTable, rng: Rng, pool: LootPool, settings: LootSettings): LootItem[] {
  const draws = Math.floor(rng.int(table.rolls.min, table.rolls.max) * container.capacity + rng.next());
  const lo = rank(table.rarity.min);
  const hi = rank(table.rarity.max);
  const ranks = RARITIES.slice(lo, hi + 1).map((_, i) => lo + i);
  const step = settings.rarityFalloff * container.capacity;
  const qtyOf = settings.qty as Partial<Record<LootCategory | 'other', number[]>>;
  const out: LootItem[] = [];
  for (let i = 0; i < draws; i++) {
    const category = rng.weighted(LOOT_CATEGORIES, (c) => table.weights[c] ?? 0);
    const wanted = rng.weighted(ranks, (r) => Math.pow(step, r - lo));
    if (category === null || wanted === null) continue;
    const inBand = (pool.get(category) ?? []).filter((d) => rank(d.rarity) >= lo && rank(d.rarity) <= hi);
    if (!inBand.length) continue;
    const nearest = Math.min(...inBand.map((d) => Math.abs(rank(d.rarity) - wanted)));
    // Equally near below and above: the lower one (a missing rare thing is replaced by a commoner one).
    const below = inBand.filter((d) => rank(d.rarity) === wanted - nearest);
    const item = rng.pick(below.length ? below : inBand.filter((d) => rank(d.rarity) === wanted + nearest));
    const [min, max] = qtyOf[category] ?? settings.qty.other;
    const qty = rng.int(min, max);
    const line = out.find((l) => l.itemId === item.id);
    if (line) line.qty += qty;
    else out.push({ itemId: item.id, qty, rarity: item.rarity });
  }
  return out;
}

/** The stream of the loot of one container of one map (see ./seed). */
/** The loot of a container: the shared world's (the same in every run of a season), keyed by the map and the container. */
export const lootRng = (run: Pick<RunState, 'rngSeed' | 'worldSeed' | 'season'>, mapId: string, containerId: string): Rng =>
  mapWorldRng(run, `loot:${mapId}/${containerId}`, 'loot', mapId, containerId);
