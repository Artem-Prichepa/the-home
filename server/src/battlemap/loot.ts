/**
 * Loot tables of searchable containers (server/content/loot-tables.json): only the shape of the data. Rolling the
 * loot is a later step. Pure code: the client may import the types like those of ./core.
 */
import type { ContainerRarity } from './core';

export const LOOT_TABLES_VERSION = 1;
/** Categories a table draws from; a category left out of `weights` has weight 0. */
export const LOOT_CATEGORIES = ['ammo', 'food', 'medkit', 'weapon', 'armor', 'artifact', 'junk'] as const;
export type LootCategory = (typeof LOOT_CATEGORIES)[number];
/** Most rolls one table may ask for (before the container's `capacity`). */
export const LOOT_ROLLS_MAX = 10;

export interface LootTable {
  /** How many draws a search makes, inclusive (0 = the container may be empty). */
  rolls: { min: number; max: number };
  /** Relative weights of the categories, whole numbers; at least one is above zero. */
  weights: Partial<Record<LootCategory, number>>;
  /** Items are drawn only from this band of rarity, inclusive. */
  rarity: { min: ContainerRarity; max: ContainerRarity };
}

export interface LootTables {
  version: typeof LOOT_TABLES_VERSION;
  tables: Record<string, LootTable>;
}
