/**
 * Balance candidates for sim:grid-duel (docs/BALANCE_CANDIDATES.md): the scenario metrics of a class against the
 * targets, the levers tried one by one and the packages of levers. A lever or a package is only a list of `--set`
 * overrides (grid-duel/overrides.ts): nothing here changes the content files.
 *
 * The metric of a class takes the better of its start weapons in every cell (`--weapon best`): the start pistol or
 * the other start weapon (the class's own, else the knife of the common kit). All in the `smart` policy unless said
 * otherwise.
 */
import type { SimMapId } from './fixtures';
import type { PolicyId } from './policies';
import { DuelBench, summarize, type DuelSummary } from './simulate';

export const CLASSES = ['melee', 'quick', 'coward', 'tough', 'sensitive', 'charismatic'] as const;
/** Classes built to fight (their targets are higher) and the others. */
export const COMBAT_CLASSES = new Set<string>(['melee', 'quick', 'tough']);

const ONE: string[][] = [['gnasher'], ['lock_scout']];
const PAIRS: string[][] = [
  ['gnasher', 'gnasher'],
  ['lock_scout', 'lock_scout'],
  ['gnasher', 'lock_scout'],
];
const SCALED = ['blindling', 'lock_gunner'];

/** A range of win shares, inclusive. */
export type Range = [number, number];

export interface Targets {
  one: Range;
  twoOpen: Range;
  twoTactic: Range;
}

export const TARGETS: { combat: Targets; other: Targets } = {
  combat: { one: [0.85, 0.95], twoOpen: [0.3, 0.45], twoTactic: [0.45, 0.65] },
  other: { one: [0.75, 0.85], twoOpen: [0.2, 0.35], twoTactic: [0.3, 0.5] },
};
/** smart − attack against two enemies on `open`. */
export const GAIN_TARGET: Range = [0.15, 0.3];
/** Floors and ceilings that hold for every class. */
export const LIMITS = { oneAttack: 0.4, twoOpenAttack: 0.08, deadBeforeFirstTurn: 0.02 };

export const targetsOf = (classId: string): Targets => (COMBAT_CLASSES.has(classId) ? TARGETS.combat : TARGETS.other);

export interface ClassMetrics {
  classId: string;
  level: number;
  /** 1 enemy of tier 1 (mean of gnasher and lock_scout), `open`. */
  one: number;
  oneAttack: number;
  /** 2 enemies (mean of the three pairs), `open`. */
  twoOpen: number;
  twoOpenAttack: number;
  /** 2 enemies, the better of `cover` and `corridor`. */
  twoTactic: number;
  twoTacticMap: SimMapId;
  /** twoOpen − twoOpenAttack. */
  gain: number;
  /** The scaled pair (blindling + lock_gunner), `open`. */
  scaled: number;
  /** The highest share of deaths before the hero's first command over the one-enemy and the two-enemy `open` cells. */
  deadBeforeFirstTurn: number;
  /** Means per fight against two enemies on `open` (smart). */
  bandagesTwo: number;
  medkitsTwo: number;
  ammoTwo: number;
  /** Means per fight against one enemy on `open` (smart). */
  bandagesOne: number;
  ammoOne: number;
  /** The weapon kept in the two-enemy `open` smart cells (the most frequent one). */
  weapon: string;
}

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;

/** Measures the scenarios of one class on a bench (whose content may carry overrides). */
export function evaluateClass(bench: DuelBench, classId: string, fights: number, seed: number, level = 1): ClassMetrics {
  const cell = (enemies: string[], map: SimMapId, policy: PolicyId): DuelSummary & { weapon: string | null } => {
    const r = bench.run({ classId, enemies, map, fights, seed, policy, healing: true, weapon: 'best', level });
    return { ...summarize(r), weapon: r.weapon };
  };
  const oneSmart = ONE.map((e) => cell(e, 'open', 'smart'));
  const oneAttack = ONE.map((e) => cell(e, 'open', 'attack'));
  const twoSmart = PAIRS.map((e) => cell(e, 'open', 'smart'));
  const twoAttack = PAIRS.map((e) => cell(e, 'open', 'attack'));
  const tactic = (['cover', 'corridor'] as const).map((map) => ({ map, win: mean(PAIRS.map((e) => cell(e, map, 'smart').win)) }));
  const bestTactic = tactic[0].win >= tactic[1].win ? tactic[0] : tactic[1];
  const weapons = twoSmart.map((s) => s.weapon ?? '-');
  const weapon = [...new Set(weapons)].sort((a, b) => weapons.filter((w) => w === b).length - weapons.filter((w) => w === a).length)[0];
  const twoOpen = mean(twoSmart.map((s) => s.win));
  const twoOpenAttack = mean(twoAttack.map((s) => s.win));
  return {
    classId,
    level,
    one: mean(oneSmart.map((s) => s.win)),
    oneAttack: mean(oneAttack.map((s) => s.win)),
    twoOpen,
    twoOpenAttack,
    twoTactic: bestTactic.win,
    twoTacticMap: bestTactic.map,
    gain: twoOpen - twoOpenAttack,
    scaled: cell(SCALED, 'open', 'smart').win,
    deadBeforeFirstTurn: Math.max(...[...oneSmart, ...twoSmart].map((s) => s.deathBeforeFirstTurn)),
    bandagesTwo: mean(twoSmart.map((s) => s.bandages)),
    medkitsTwo: mean(twoSmart.map((s) => s.medkits)),
    ammoTwo: mean(twoSmart.map((s) => s.ammo)),
    bandagesOne: mean(oneSmart.map((s) => s.bandages)),
    ammoOne: mean(oneSmart.map((s) => s.ammo)),
    weapon,
  };
}

export interface Variant {
  id: string;
  label: string;
  sets: string[];
}

const TIER1 = ['gnasher', 'lock_scout', 'blindling', 'lock_gunner'];
const enemyHp = (n: number) => TIER1.map((e) => `enemy.${e}.hp+=${n}`);
const enemyAttack = (n: number) => TIER1.map((e) => `enemy.${e}.attackBonus+=${n}`);
/** The melee class starts with a worn hatchet (a copy of the shop hatchet with other numbers); the shop one stays. */
const wornHatchet = (dice: string, potency: number) => [
  'weapon.worn_hatchet=@hatchet',
  `weapon.worn_hatchet.damageDice=${dice}`,
  `weapon.worn_hatchet.potency=${potency}`,
  'class.melee.startItems.0.id=worn_hatchet',
];

/** The levers, one at a time. */
export const LEVERS: Variant[] = [
  { id: 'bandage-2', label: 'balance.start.items.bandage 3 → 2', sets: ['balance.start.items.bandage=2'] },
  { id: 'bandage-1', label: 'balance.start.items.bandage 3 → 1', sets: ['balance.start.items.bandage=1'] },
  { id: 'bandage-heal-4', label: 'items bandage.heal 5 → 4', sets: ['item.bandage.heal=4'] },
  { id: 'enemy-hp+1', label: 'HP ворогів 1-го тиру +1 (gnasher 9, lock_scout 10, blindling 12, lock_gunner 15)', sets: enemyHp(1) },
  { id: 'enemy-hp+2', label: 'HP ворогів 1-го тиру +2 (gnasher 10, lock_scout 11, blindling 13, lock_gunner 16)', sets: enemyHp(2) },
  { id: 'enemy-attack+1', label: 'атака ворогів 1-го тиру +1 (gnasher і lock_scout +3 → +4)', sets: enemyAttack(1) },
  { id: 'hatchet-1d8', label: 'hatchet.damageDice 1d10 → 1d8', sets: ['weapon.hatchet.damageDice=1d8'] },
  { id: 'hatchet-1d6', label: 'hatchet.damageDice 1d10 → 1d6', sets: ['weapon.hatchet.damageDice=1d6'] },
  { id: 'hatchet-potency-0', label: 'hatchet.potency 1 → 0', sets: ['weapon.hatchet.potency=0'] },
  { id: 'worn-hatchet', label: 'melee стартує з worn_hatchet 1d8, potency 0 (магазинна сокира без змін)', sets: wornHatchet('1d8', 0) },
  { id: 'tough-dex-10', label: 'tough: dex 9 → 10, per 12 → 11', sets: ['class.tough.stats.dex=10', 'class.tough.stats.per=11'] },
  { id: 'tough-knife', label: 'tough: ніж у стартовому наборі замість аптечки', sets: ['class.tough.startItems.1.id=knife'] },
  { id: 'hp-base-10', label: 'hero.hpBase 12 → 10 (лише щоб побачити вплив)', sets: ['balance.hero.hpBase=10'] },
];

const BANDAGE_1 = 'balance.start.items.bandage=1';
const TOUGH_DEX = ['class.tough.stats.dex=10', 'class.tough.stats.per=11'];
const TOUGH_KNIFE = 'class.tough.startItems.1.id=knife';

/** The packages: levers together, from the mildest to the harshest. Item prices stay as they are in all of them. */
export const PACKAGES: Variant[] = [
  {
    id: 'p1-mild',
    label: 'мінімальний: 1 бинт, HP ворогів +1, worn_hatchet 1d8 / potency 0, tough dex 10 / per 11',
    sets: [BANDAGE_1, ...enemyHp(1), ...wornHatchet('1d8', 0), ...TOUGH_DEX],
  },
  {
    id: 'p2-medium',
    label: 'середній: 1 бинт, HP ворогів +2, worn_hatchet 1d6 / potency 0, tough dex 10 / per 11',
    sets: [BANDAGE_1, ...enemyHp(2), ...wornHatchet('1d6', 0), ...TOUGH_DEX],
  },
  {
    id: 'p3-harsh',
    label: 'суворий: 1 бинт, HP ворогів +2, атака ворогів +1, worn_hatchet 1d6 / potency 0, tough з ножем замість аптечки',
    sets: [BANDAGE_1, ...enemyHp(2), ...enemyAttack(1), ...wornHatchet('1d6', 0), TOUGH_KNIFE],
  },
  {
    id: 'p4-beyond',
    label: 'за межею списку важелів: суворий + шкода gnasher і lock_scout 1d4 → 1d6',
    sets: [BANDAGE_1, ...enemyHp(2), ...enemyAttack(1), ...wornHatchet('1d6', 0), TOUGH_KNIFE, 'enemy.gnasher.damageDice=1d6', 'enemy.lock_scout.damageDice=1d6'],
  },
];

/** Every variant measured by `--candidates`, the base (no overrides) first. */
export const BASE: Variant = { id: 'base', label: 'поточні дані', sets: [] };

const pct = (x: number) => `${(100 * x).toFixed(1)}%`;
/** A change in percentage points with its sign; a change that rounds to zero is `±0.0`. */
const pp = (x: number) => {
  const v = Math.abs(100 * x).toFixed(1);
  return v === '0.0' ? '±0.0' : `${x > 0 ? '+' : '−'}${v}`;
};
const row = (cells: (string | number)[]) => `| ${cells.join(' | ')} |`;

/** 🟢 within the range, 🟠 above it, 🔵 below it. */
export function mark(x: number, [lo, hi]: Range): string {
  return x < lo - 1e-9 ? '🔵' : x > hi + 1e-9 ? '🟠' : '🟢';
}
/** ✅ when a floor (or, with `ceiling`, a ceiling) holds, ❌ otherwise. */
const holds = (ok: boolean) => (ok ? '✅' : '❌');

/** Whether every scenario of the class is within its target and the common limits hold. */
export function fits(m: ClassMetrics): boolean {
  const t = targetsOf(m.classId);
  return (
    mark(m.one, t.one) === '🟢' &&
    mark(m.twoOpen, t.twoOpen) === '🟢' &&
    mark(m.twoTactic, t.twoTactic) === '🟢' &&
    m.oneAttack >= LIMITS.oneAttack &&
    m.twoOpenAttack >= LIMITS.twoOpenAttack &&
    m.deadBeforeFirstTurn < LIMITS.deadBeforeFirstTurn
  );
}

/** The full table of a variant against the targets. */
export function metricsTable(ms: ClassMetrics[]): string[] {
  const lines = [
    row(['клас', '1 ворог', '2, open', '2, тактика', 'TacticalGain', '1 ворог attack', '2, open attack', 'смерть до 1-го ходу', 'бинти / аптечки / набої (2, open)', 'масштабовані', 'зброя']),
    row(Array.from({ length: 11 }, () => '---')),
  ];
  for (const m of ms) {
    const t = targetsOf(m.classId);
    lines.push(
      row([
        `${m.classId}${COMBAT_CLASSES.has(m.classId) ? ' (бойовий)' : ''}`,
        `${mark(m.one, t.one)} ${pct(m.one)}`,
        `${mark(m.twoOpen, t.twoOpen)} ${pct(m.twoOpen)}`,
        `${mark(m.twoTactic, t.twoTactic)} ${pct(m.twoTactic)} (${m.twoTacticMap})`,
        `${mark(m.gain, GAIN_TARGET)} ${pp(m.gain)} пп`,
        `${holds(m.oneAttack >= LIMITS.oneAttack)} ${pct(m.oneAttack)}`,
        `${holds(m.twoOpenAttack >= LIMITS.twoOpenAttack)} ${pct(m.twoOpenAttack)}`,
        `${holds(m.deadBeforeFirstTurn < LIMITS.deadBeforeFirstTurn)} ${pct(m.deadBeforeFirstTurn)}`,
        `${m.bandagesTwo.toFixed(2)} / ${m.medkitsTwo.toFixed(2)} / ${m.ammoTwo.toFixed(1)}`,
        pct(m.scaled),
        m.weapon,
      ]),
    );
  }
  return lines;
}

/** One scenario of every lever against the base: the new win share and the change in percentage points. */
export function leverTable(
  scenario: 'one' | 'twoOpen' | 'twoTactic' | 'gain' | 'twoOpenAttack',
  base: ClassMetrics[],
  levers: { variant: Variant; metrics: ClassMetrics[] }[],
): string[] {
  const classes = base.map((m) => m.classId);
  const lines = [row(['важіль', ...classes]), row(['---', ...classes.map(() => '---')])];
  const value = (m: ClassMetrics) => m[scenario];
  const markOf = (m: ClassMetrics) => (scenario === 'gain' ? mark(m.gain, GAIN_TARGET) : scenario === 'twoOpenAttack' ? holds(m.twoOpenAttack >= LIMITS.twoOpenAttack) : mark(value(m), targetsOf(m.classId)[scenario]));
  lines.push(row(['**база**', ...base.map((m) => `${markOf(m)} ${pct(value(m))}`)]));
  for (const { variant, metrics } of levers) {
    lines.push(
      row([
        `\`${variant.id}\`: ${variant.label}`,
        ...classes.map((c) => {
          const m = metrics.find((x) => x.classId === c)!;
          const b = base.find((x) => x.classId === c)!;
          return `${markOf(m)} ${pct(value(m))} (${pp(value(m) - value(b))})`;
        }),
      ]),
    );
  }
  return lines;
}
