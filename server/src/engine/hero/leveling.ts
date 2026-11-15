import type { Ctx } from '../events';
import { GameError, STATS, type Content, type Deltas, type RunState, type Stat } from '../types';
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

/** Confirms one pending level-up. Even levels (2, 4, 6, 8, 10) also raise a chosen characteristic by 1. */
export function applyLevelUp(ctx: Ctx, stat: Stat | undefined): void {
  const { run, content } = ctx;
  const hero = run.hero;
  if (hero.pendingLevelUps <= 0) throw new GameError('no_level_up');
  const newLevel = hero.level + 1;
  const before = heroSheet(run, content).maxHp;
  if (needsStatChoice(newLevel, content)) {
    if (!stat || !STATS.includes(stat)) throw new GameError('stat_required', { level: newLevel }, 400);
    if (hero.stats[stat] >= content.balance.hero.maxStat) throw new GameError('stat_maxed', { stat });
    hero.stats[stat] += 1;
  }
  hero.level = newLevel;
  hero.pendingLevelUps -= 1;
  const after = heroSheet(run, content).maxHp;
  hero.hp = Math.min(after, hero.hp + Math.max(0, after - before));
  ctx.emit('LevelUp', { level: newLevel, stat: needsStatChoice(newLevel, content) ? stat : null, hp: after - before });
}

/** Validates the starting allocation: base value in every stat plus the free points, capped per stat. */
export function validateStartStats(alloc: Partial<Record<Stat, number>> | undefined, content: Content): Record<Stat, number> {
  const h = content.balance.hero;
  const stats = {} as Record<Stat, number>;
  let spent = 0;
  for (const s of STATS) {
    const add = alloc?.[s] ?? 0;
    if (!Number.isInteger(add) || add < 0) throw new GameError('bad_stats', {}, 400);
    stats[s] = h.baseStat + add;
    if (stats[s] > h.maxStartStat) throw new GameError('bad_stats', { stat: s }, 400);
    spent += add;
  }
  if (spent > h.freePoints) throw new GameError('bad_stats', { spent }, 400);
  return stats;
}

export function hpPercent(run: RunState, content: Content): number {
  return run.hero.hp / heroSheet(run, content).maxHp;
}
