import { GameError, type Content, type ItemDef, type RunState, type Slot } from '../types';
import { itemDef } from './inventory';
import { artifactSlotsAt, heroSheet, type HeroSheet } from './stats';

/** Which item type each equipment slot takes. */
export const SLOT_TYPE: Record<Slot, ItemDef['type']> = {
  weapon: 'weapon',
  armor: 'armor',
  artifact1: 'artifact',
  artifact2: 'artifact',
  artifact3: 'artifact',
};

export const isSlot = (slot: string): slot is Slot => Object.prototype.hasOwnProperty.call(SLOT_TYPE, slot);

/**
 * The rules of a slot change that do not depend on owning the item: a known slot, an artifact slot opened by the
 * hero's level, an item of the slot's type (`null` takes the item off). Equipping and comparing share them.
 */
export function checkGearChoice(run: RunState, content: Content, slot: string, itemId: string | null): ItemDef | null {
  if (!isSlot(slot)) throw new GameError('bad_slot', { slot }, 400);
  if (slot.startsWith('artifact')) {
    const index = Number(slot.slice(8));
    if (index > artifactSlotsAt(run.hero.level, content)) throw new GameError('slot_locked', { slot });
  }
  if (itemId === null) return null;
  const def = itemDef(content, itemId);
  if (def.type !== SLOT_TYPE[slot]) throw new GameError('wrong_slot', { slot, itemId });
  return def;
}

/** The numbers of the hero sheet that gear changes (and that a comparison shows). */
export const GEAR_FIELDS = ['ac', 'attackBonus', 'maxHp', 'dexPenalty', 'hungerPct', 'regenPerHour', 'anomalyResist'] as const;
export type GearField = (typeof GEAR_FIELDS)[number];
type GearNumbers = Record<GearField, number> & Pick<HeroSheet, 'stats'>;

export interface GearComparison {
  slot: Slot;
  /** What is in the slot now and what would be there (null: empty). */
  current: ItemDef | null;
  candidate: ItemDef | null;
  before: GearNumbers;
  after: GearNumbers;
  /** after − before for every number, characteristics included (0 where nothing changes). */
  delta: GearNumbers;
}

const numbersOf = (sheet: HeroSheet): GearNumbers => ({
  ...(Object.fromEntries(GEAR_FIELDS.map((f) => [f, sheet[f]])) as Record<GearField, number>),
  stats: { ...sheet.stats },
});

/**
 * What putting `itemId` into `slot` (or emptying it, `null`) would do to the hero sheet: the same layers that the game
 * uses (armor Dex cap, the strength requirement's Dex penalty, artifacts), computed on a copy of the run. The item
 * need not be owned (a trader's item can be compared too); the run is not changed.
 */
export function compareGear(run: RunState, content: Content, slot: string, itemId: string | null): GearComparison {
  const candidate = checkGearChoice(run, content, slot, itemId);
  const s = slot as Slot;
  const currentId = run.equipment[s];
  const current = currentId ? (content.items.get(currentId) ?? null) : null;
  const before = numbersOf(heroSheet(run, content));
  const after = numbersOf(heroSheet({ ...run, equipment: { ...run.equipment, [s]: itemId } }, content));
  const delta = {
    ...(Object.fromEntries(GEAR_FIELDS.map((f) => [f, after[f] - before[f]])) as Record<GearField, number>),
    stats: Object.fromEntries(Object.entries(after.stats).map(([k, v]) => [k, v - before.stats[k as keyof typeof before.stats]])),
  } as GearNumbers;
  return { slot: s, current, candidate, before, after, delta };
}
