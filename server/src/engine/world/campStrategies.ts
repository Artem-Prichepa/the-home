import type { Rng } from '../rng';
import type { Balance, Camp, Kind } from '../types';

export interface GrowthInput {
  camp: Camp;
  night: boolean;
  /** Population ceiling for this camp (depends on the danger of its location). */
  cap: number;
  rng: Rng;
  balance: Balance;
}

/**
 * Strategy pattern: how a camp grows each game hour depends on its kind.
 * Returns the population change for this hour (0 or more).
 */
export interface CampGrowthStrategy {
  grow(input: GrowthInput): number;
}

/** Mutants breed fast in the dark and barely at all by day; a good night can add two. */
class MutantGrowth implements CampGrowthStrategy {
  grow({ camp, night, cap, rng, balance }: GrowthInput): number {
    if (camp.pop >= cap) return 0;
    const cfg = balance.world.camps.growth.mutants;
    const chance = cfg.base * (night ? cfg.nightMult : cfg.dayMult);
    if (!rng.chance(chance)) return 0;
    return night && rng.chance(cfg.nightDoubleChance) ? Math.min(2, cap - camp.pop) : 1;
  }
}

/** Mercenaries are supplied steadily around the clock and reinforce a thinned-out camp faster. */
class MercGrowth implements CampGrowthStrategy {
  grow({ camp, cap, rng, balance }: GrowthInput): number {
    if (camp.pop >= cap) return 0;
    const cfg = balance.world.camps.growth.mercs;
    const urgency = camp.pop < cap / 2 ? cfg.lowPopMult : 1;
    return rng.chance(cfg.base * urgency) ? 1 : 0;
  }
}

/** Allies grow slowly: people arrive by daylight and almost nobody travels at night. */
class AllyGrowth implements CampGrowthStrategy {
  grow({ camp, night, cap, rng, balance }: GrowthInput): number {
    if (camp.pop >= cap) return 0;
    const cfg = balance.world.camps.growth.allies;
    return rng.chance(cfg.base * (night ? cfg.nightMult : cfg.dayMult)) ? 1 : 0;
  }
}

export const growthStrategies: Record<Kind, CampGrowthStrategy> = {
  mutants: new MutantGrowth(),
  mercs: new MercGrowth(),
  allies: new AllyGrowth(),
};

export function campCap(kind: Kind, danger: number, balance: Balance): number {
  const cfg = balance.world.camps;
  return cfg.capBase[kind] + cfg.capPerDanger * danger;
}
