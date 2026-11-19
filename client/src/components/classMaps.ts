import type { Kind } from '../api';
import ui from './ui.module.css';

/**
 * Explicit "value -> CSS-module class" tables for the shared classes of ui.module.css.
 * Class names of a module are hashed, so `tag-${kind}` can no longer be built from a string.
 */

export type Rarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary';
export type Hint = 'quiet' | 'uneasy' | 'dangerous';
export type RiskLevel = 'low' | 'medium' | 'high';

/** Text colour by rarity (`common` keeps the default colour). */
export const rarityTextClass: Record<Rarity, string | undefined> = {
  common: undefined,
  uncommon: ui.rarityUncommon,
  rare: ui.rarityRare,
  epic: ui.rarityEpic,
  legendary: ui.rarityLegendary,
};

export const tagKindClass: Record<Kind, string> = {
  mutants: ui.tagMutants,
  mercs: ui.tagMercs,
  allies: ui.tagAllies,
};

export const swatchKindClass: Record<Kind, string> = {
  mutants: ui.swatchMutants,
  mercs: ui.swatchMercs,
  allies: ui.swatchAllies,
};

export const swatchHintClass: Record<Hint, string> = {
  quiet: ui.swatchQuiet,
  uneasy: ui.swatchUneasy,
  dangerous: ui.swatchDangerous,
};

export const riskLevelClass: Record<RiskLevel, string> = {
  low: ui.riskLevelLow,
  medium: ui.riskLevelMedium,
  high: ui.riskLevelHigh,
};

/** Lookup that tolerates values the server may send but the table does not know (no class then). */
export function classOf<K extends string>(table: Record<K, string | undefined>, key: string | undefined | null): string | undefined {
  return key != null && key in table ? table[key as K] : undefined;
}
