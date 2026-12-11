import type { Rng } from './rng';
import type { Degree, RollPart, RollRecord, Stat } from './types';

export interface DiceExpr {
  count: number;
  sides: number;
  bonus: number;
}

export function parseDice(expr: string): DiceExpr {
  const m = /^(\d+)d(\d+)([+-]\d+)?$/.exec(expr.trim());
  if (!m) throw new Error(`Bad dice expression: ${expr}`);
  return { count: Number(m[1]), sides: Number(m[2]), bonus: m[3] ? Number(m[3]) : 0 };
}

export function rollDice(expr: string, rng: Rng): number {
  const d = parseDice(expr);
  let total = d.bonus;
  for (let i = 0; i < d.count; i++) total += rng.d(d.sides);
  return Math.max(0, total);
}

export function averageDice(expr: string): number {
  const d = parseDice(expr);
  return (d.count * (d.sides + 1)) / 2 + d.bonus;
}

/** Modifier of a characteristic: +1 for every point above 10, -1 for every point below (10 -> 0, 13 -> +3, 8 -> -2). */
export const modOf = (value: number): number => value - 10;

const ORDER: Degree[] = ['crit_failure', 'failure', 'success', 'crit_success'];

/**
 * Four degrees of success: total >= target + 10 is a critical success, total <= target - 10 a critical failure;
 * a natural 20 improves the degree by one step, a natural 1 worsens it by one step. `critOn` lowers the natural
 * roll that counts as a 20 (19: a 19 or a 20).
 */
export function degreeOf(d20: number, total: number, target: number, critOn = 20): Degree {
  let i = total >= target + 10 ? 3 : total >= target ? 2 : total <= target - 10 ? 0 : 1;
  if (d20 >= critOn) i = Math.min(3, i + 1);
  if (d20 === 1) i = Math.max(0, i - 1);
  return ORDER[i];
}

export const isSuccess = (d: Degree): boolean => d === 'success' || d === 'crit_success';

export interface CheckInput {
  type: RollRecord['type'];
  who: RollRecord['who'];
  stat?: Stat;
  parts: RollPart[];
  target: number;
  /** How many naturals below 20 also count as a 20 (a specialization's critical range; absent: 0). */
  critRange?: number;
}

/** Rolls d20 + parts against a target and returns the full breakdown for the client. */
export function rollCheck(rng: Rng, input: CheckInput): RollRecord {
  const d20 = rng.d(20);
  const parts = input.parts.filter((p) => p.value !== 0);
  const total = d20 + parts.reduce((sum, p) => sum + p.value, 0);
  return {
    type: input.type,
    who: input.who,
    stat: input.stat,
    d20,
    parts,
    total,
    target: input.target,
    degree: degreeOf(d20, total, input.target, 20 - Math.max(0, input.critRange ?? 0)),
  };
}
