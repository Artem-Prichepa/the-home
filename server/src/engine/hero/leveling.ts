import type { Ctx } from '../events';
import { GameError, STATS, type ClassDef, type Content, type Deltas, type RunState, type Stat } from '../types';
import { pendingSpecialization } from './specializations';
import { heroSheet } from './stats';

export const xpThreshold = (level: number, content: Content): number => content.balance.hero.xpPerLevel * level;

/** XP for a kill depends on the level difference between the enemy and the hero (as in PF2e). */
export function xpForKill(enemyLevel: number, heroLevel: number, baseXp: number, content: Content): number {
  const table = content.balance.combat.xpByLevelDiff as Record<string, number>;
  const diff = Math.max(-4, Math.min(3, enemyLevel - heroLevel));
  return Math.round(((table[String(diff)] ?? 40) * baseXp) / 40);
}

/** Adds XP; when a threshold is crossed a level-up becomes pending (the clock stops until it is confirmed). */
export function grantXp(ctx: Ctx, amount: number, deltas?: Deltas): void {
  if (amount <= 0) return;
  const { run, content } = ctx;
  const hero = run.hero;
  const cap = content.balance.hero.levelCap;
  hero.xp += amount;
  if (deltas) deltas.xp = (deltas.xp ?? 0) + amount;
  for (;;) {
    const effective = hero.level + hero.pendingLevelUps;
    if (effective >= cap) break;
    const need = xpThreshold(effective, content);
    if (hero.xp < need) break;
    hero.xp -= need;
    hero.pendingLevelUps += 1;
    ctx.emit('LevelUpReady', { level: effective + 1 });
  }
}

export const needsStatChoice = (level: number, content: Content): boolean => content.balance.hero.statLevels.includes(level);

/** Raises max HP and keeps the hero's wounds: the gain of max HP is added to the current HP. */
function withHpGain(ctx: Ctx, change: () => void): number {
  const before = heroSheet(ctx.run, ctx.content).maxHp;
  change();
  const after = heroSheet(ctx.run, ctx.content).maxHp;
  ctx.run.hero.hp = Math.min(after, ctx.run.hero.hp + Math.max(0, after - before));
  return after - before;
}

/** Checks that one free point can go into `stat` (a real characteristic, a free point, below the maximum). */
function assertCanRaise(ctx: Ctx, stat: string | undefined): asserts stat is Stat {
  const hero = ctx.run.hero;
  if (!stat || !(STATS as readonly string[]).includes(stat)) throw new GameError('bad_stat', { stat: stat ?? null }, 400);
  if (hero.statPoints < 1) throw new GameError('no_stat_points');
  if (hero.stats[stat as Stat] >= ctx.content.balance.hero.maxStat) throw new GameError('stat_maxed', { stat });
}

/** One point = +1 to one characteristic, whatever its value; points never go below zero. */
export function spendStatPoint(ctx: Ctx, stat: string): void {
  assertCanRaise(ctx, stat);
  const hero = ctx.run.hero;
  withHpGain(ctx, () => {
    hero.stats[stat] += 1;
    hero.statPoints -= 1;
  });
  ctx.emit('StatRaised', { stat, value: hero.stats[stat], left: hero.statPoints });
}

/**
 * Confirms one pending level-up. Levels from balance.hero.statLevels (4 and 8) also give one characteristic point. If
 * `stat` is given the point is spent at once (the level-up window does so), otherwise it waits in the pool. At a level
 * of choice of the specializations (4 and 8) the event names the pending one; the choice itself is a separate command.
 */
export function applyLevelUp(ctx: Ctx, stat: Stat | undefined): void {
  const { run, content } = ctx;
  const hero = run.hero;
  if (hero.pendingLevelUps <= 0) throw new GameError('no_level_up');
  const newLevel = hero.level + 1;
  const point = needsStatChoice(newLevel, content);
  // Check the choice before changing anything, so a refused level-up leaves the run as it was.
  if (point && stat !== undefined) {
    hero.statPoints += 1;
    try {
      assertCanRaise(ctx, stat);
    } finally {
      hero.statPoints -= 1;
    }
  }
  const hpGain = withHpGain(ctx, () => {
    hero.level = newLevel;
    hero.pendingLevelUps -= 1;
    if (point) {
      hero.statPoints += 1;
      if (stat !== undefined) {
        hero.stats[stat] += 1;
        hero.statPoints -= 1;
      }
    }
  });
  // `specialization`: the level whose specialization now waits for the player (POST /runs/:id/specialization), or null.
  ctx.emit('LevelUp', {
    level: newLevel,
    stat: point && stat !== undefined ? stat : null,
    hp: hpGain,
    statPoints: hero.statPoints,
    specialization: pendingSpecialization(run, content),
  });
}

/**
 * Validates the starting allocation: every characteristic starts at baseStat (10); one point raises it by 1 (up to
 * maxStartStat, 13), lowering it by 1 (down to minStartStat, 8) gives one point back. At most freePoints (6) may be
 * spent in total; points left unspent at the start are lost, so lowered characteristics cannot be cashed in later.
 */
export function validateStartStats(alloc: Partial<Record<Stat, number>> | undefined, content: Content): Record<Stat, number> {
  const h = content.balance.hero;
  const stats = {} as Record<Stat, number>;
  let spent = 0;
  for (const s of STATS) {
    const add = alloc?.[s] ?? 0;
    if (!Number.isInteger(add)) throw new GameError('bad_stats', {}, 400);
    stats[s] = h.baseStat + add;
    if (stats[s] > h.maxStartStat || stats[s] < h.minStartStat) throw new GameError('bad_stats', { stat: s }, 400);
    spent += add;
  }
  if (spent > h.freePoints) throw new GameError('bad_stats', { spent }, 400);
  return stats;
}

/** The start allocation a class stands for: each characteristic relative to the base value (what POST /runs takes). */
export function classAllocation(def: ClassDef, content: Pick<Content, 'balance'>): Record<Stat, number> {
  const base = content.balance.hero.baseStat;
  return Object.fromEntries(STATS.map((s) => [s, def.stats[s] - base])) as Record<Stat, number>;
}

export function hpPercent(run: RunState, content: Content): number {
  return run.hero.hp / heroSheet(run, content).maxHp;
}
