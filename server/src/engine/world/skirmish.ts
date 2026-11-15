import type { Rng } from '../rng';
import type { Balance, Kind } from '../types';

export interface Force {
  kind: Kind;
  /** Fighters in groups on the location. */
  units: number;
  /** Camp population defending its own ground (0 when there is no camp of this kind here). */
  garrison: number;
}

export interface SkirmishResult {
  winner: Kind;
  loser: Kind;
  winnerLoss: number;
  loserLoss: number;
}

/**
 * One step of a skirmish between two hostile forces on the same location (pure function).
 * Strength = numbers * kind multiplier (a camp defends with a bonus), with a random spread.
 * The weaker side loses fighters; the winner sometimes pays too.
 */
export function resolveSkirmish(a: Force, b: Force, rng: Rng, balance: Balance): SkirmishResult {
  const cfg = balance.world.skirmish;
  const strength = (f: Force): number =>
    (f.units + f.garrison * cfg.campDefense) * cfg.mult[f.kind] * rng.range(1 - cfg.spread, 1 + cfg.spread);
  const sa = strength(a);
  const sb = strength(b);
  const aWins = sa >= sb;
  return {
    winner: aWins ? a.kind : b.kind,
    loser: aWins ? b.kind : a.kind,
    loserLoss: rng.int(cfg.loserLoss[0], cfg.loserLoss[1]),
    winnerLoss: rng.chance(cfg.winnerLossChance) ? 1 : 0,
  };
}
