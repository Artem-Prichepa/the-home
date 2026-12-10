/**
 * sim:grid-duel: a level-1 hero of each class against one or two level-1 enemies in the real grid battle.
 * See grid-duel/simulate.ts for what is measured and how; nothing here changes the balance, it only measures it.
 *
 * Usage: npm run sim:grid-duel -- [--class melee|quick|coward|tough|sensitive|charismatic|all]
 *   [--enemy gnasher|lock_scout|blindling|lock_gunner|mixed|scaled|<id>,<id>] [--count 1|2]
 *   [--map open|cover|corridor|all] [--fights N] [--seed N] [--policy attack|smart|retreat|all|<a>,<b>]
 *   [--healing on|off] [--weapon start|class] [--json] [--baseline]
 *
 * `mixed` is gnasher + lock_scout and `scaled` is blindling + lock_gunner (both pairs: --count does not apply);
 * at danger 1 EnemyFactory scales the level-2 blindling and the level-3 lock_gunner down to level 1.
 * `--baseline` runs the whole base matrix and prints it as Markdown (docs/BALANCE_BASELINE.md).
 */
import { execSync } from 'node:child_process';
import { loadContentFromFiles, loadGridContent } from '../content/loader';
import { MAP_IDS, type SimMapId } from './grid-duel/fixtures';
import { POLICIES, type PolicyId } from './grid-duel/policies';
import { DuelBench, summarize, type DuelConfig, type DuelSummary } from './grid-duel/simulate';

const CLASSES = ['melee', 'quick', 'coward', 'tough', 'sensitive', 'charismatic'];
/** Classes built to fight (their targets are higher) and the others. */
const COMBAT_CLASSES = new Set(['melee', 'quick', 'tough']);
const PAIRS: Record<string, string[]> = { mixed: ['gnasher', 'lock_scout'], scaled: ['blindling', 'lock_gunner'] };

function args(argv: string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new Error(`unexpected argument ${a}`);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) out.set(a.slice(2), 'on');
    else {
      out.set(a.slice(2), next);
      i++;
    }
  }
  return out;
}

function choose<T extends string>(value: string, all: readonly T[], what: string): T[] {
  if (value === 'all') return [...all];
  const list = value.split(',');
  for (const v of list) if (!all.includes(v as T)) throw new Error(`--${what}: ${v} is not one of ${all.join(', ')}, all`);
  return list as T[];
}

function enemiesOf(enemy: string, count: number): string[] {
  if (PAIRS[enemy]) return PAIRS[enemy];
  if (enemy.includes(',')) return enemy.split(',');
  return Array.from({ length: count }, () => enemy);
}

const pct = (x: number) => `${(100 * x).toFixed(1)}%`;
const num = (x: number, d = 2) => x.toFixed(d);

function row(cells: (string | number)[]): string {
  return `| ${cells.join(' | ')} |`;
}

const HEADER = ['class', 'policy', 'win', 'flee', 'death', 'draw', 'rounds', 'dead before 1st turn', 'hero first', 'bandages', 'medkits', 'ammo', 'HP left on win'];

function summaryCells(classId: string, policy: string, s: DuelSummary): (string | number)[] {
  return [
    classId,
    policy,
    pct(s.win),
    pct(s.flee),
    pct(s.death),
    pct(s.timeout),
    num(s.rounds, 1),
    pct(s.deathBeforeFirstTurn),
    pct(s.heroFirst),
    num(s.bandages),
    num(s.medkits),
    num(s.ammo, 1),
    s.hpLeft ? `${num(s.hpLeft, 1)} (${pct(s.hpShareLeft)})` : '-',
  ];
}

function table(results: { classId: string; policy: PolicyId; s: DuelSummary }[]): string[] {
  const lines = [row(HEADER), row(HEADER.map(() => '---'))];
  for (const r of results) lines.push(row(summaryCells(r.classId, r.policy, r.s)));
  const classes = [...new Set(results.map((r) => r.classId))];
  for (const c of classes) {
    const attack = results.find((r) => r.classId === c && r.policy === 'attack');
    const smart = results.find((r) => r.classId === c && r.policy === 'smart');
    if (attack && smart) lines.push(row([c, '**TacticalGain**', `${((smart.s.win - attack.s.win) * 100).toFixed(1)} pp`, ...HEADER.slice(3).map(() => '')]));
  }
  return lines;
}

function gitCommit(): string {
  try {
    return execSync('git rev-parse --short HEAD', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return 'unknown';
  }
}

function main(): void {
  const a = args(process.argv.slice(2));
  const content = loadContentFromFiles();
  const bench = new DuelBench(content, loadGridContent());
  const fights = Number(a.get('fights') ?? 1000);
  const seed = Number(a.get('seed') ?? 2026);
  if (!Number.isInteger(fights) || fights < 1) throw new Error('--fights must be a positive integer');
  if (!Number.isInteger(seed)) throw new Error('--seed must be an integer');
  const healing = (a.get('healing') ?? 'on') !== 'off';
  const weapon = a.get('weapon') === 'class' ? 'class' : 'start';

  if (a.has('baseline')) return baseline(bench, fights, seed, healing, weapon);

  const classes = choose(a.get('class') ?? 'all', CLASSES, 'class');
  const policies = choose<PolicyId>(a.get('policy') ?? 'attack,smart', POLICIES, 'policy');
  const maps = choose<SimMapId>(a.get('map') ?? 'open', MAP_IDS, 'map');
  const count = Number(a.get('count') ?? 1);
  if (count !== 1 && count !== 2) throw new Error('--count must be 1 or 2');
  const enemies = enemiesOf(a.get('enemy') ?? 'gnasher', count);
  for (const e of enemies) if (!content.enemies.some((t) => t.id === e)) throw new Error(`--enemy: unknown enemy ${e}`);

  const out: { config: DuelConfig; summary: DuelSummary }[] = [];
  for (const map of maps) {
    const results: { classId: string; policy: PolicyId; s: DuelSummary }[] = [];
    for (const classId of classes) {
      for (const policy of policies) {
        const config: DuelConfig = { classId, enemies, map, fights, seed, policy, healing, weapon };
        const s = summarize(bench.run(config));
        results.push({ classId, policy, s });
        out.push({ config, summary: s });
      }
    }
    if (!a.has('json')) {
      console.log(`\n${enemies.join(' + ')} on ${map}, ${fights} fights, seed ${seed}, healing ${healing ? 'on' : 'off'}, weapon ${weapon}`);
      for (const line of table(results)) console.log(line);
    }
  }
  if (a.has('json')) console.log(JSON.stringify(out, null, 2));
}

/** The enemy sets of the base matrix. */
const MATRIX_ENEMIES: { label: string; enemies: string[] }[] = [
  { label: '1 gnasher', enemies: ['gnasher'] },
  { label: '1 lock_scout', enemies: ['lock_scout'] },
  { label: '2 gnasher', enemies: ['gnasher', 'gnasher'] },
  { label: '2 lock_scout', enemies: ['lock_scout', 'lock_scout'] },
  { label: 'gnasher + lock_scout', enemies: ['gnasher', 'lock_scout'] },
  { label: 'blindling + lock_gunner (scaled)', enemies: ['blindling', 'lock_gunner'] },
];
const MATRIX_POLICIES: PolicyId[] = ['attack', 'smart'];

function baseline(bench: DuelBench, fights: number, seed: number, healing: boolean, weapon: 'start' | 'class'): void {
  const results = new Map<string, DuelSummary>();
  const keyOf = (set: string, map: string, classId: string, policy: string) => `${set}|${map}|${classId}|${policy}`;
  for (const set of MATRIX_ENEMIES) {
    for (const map of MAP_IDS) {
      for (const classId of CLASSES) {
        for (const policy of MATRIX_POLICIES) {
          const config: DuelConfig = { classId, enemies: set.enemies, map, fights, seed, policy, healing, weapon };
          results.set(keyOf(set.label, map, classId, policy), summarize(bench.run(config)));
        }
      }
      process.stderr.write(`${set.label} on ${map}: done\n`);
    }
  }
  const get = (set: string, map: string, classId: string, policy: string) => results.get(keyOf(set, map, classId, policy))!;
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const pairs = ['2 gnasher', '2 lock_scout', 'gnasher + lock_scout'];

  const lines: string[] = [];
  const date = new Date().toISOString().slice(0, 10);
  lines.push('# Базові цифри балансу тактичного бою');
  lines.push('');
  lines.push(`Дата: ${date}. Коміт: \`${gitCommit()}\`. Сід: ${seed}. Боїв на клітинку: ${fights}. Лікування: ${healing ? 'увімкнене' : 'вимкнене'}. Зброя: ${weapon === 'start' ? 'стартовий пістолет у руках' : 'власна зброя класу в руках'}.`);
  lines.push('');
  lines.push(`Команда: \`npm run sim:grid-duel -- --baseline --fights ${fights} --seed ${seed}${healing ? '' : ' --healing off'}${weapon === 'class' ? ' --weapon class' : ''}\`.`);
  lines.push('');
  lines.push('Герой 1-го рівня зі стартовим набором класу (спільний `balance.start` + `startItems` класу, повне HP) проти ворогів небезпеки 1 (EnemyFactory). Бій — справжній рушій сітки (`startBattle`, `heroCommand`, стратегії ворогів). Політики й карти — `server/src/sim/grid-duel/`. «Нічия» — бій, що не скінчився за 60 раундів.');
  lines.push('');
  lines.push('## Головні цифри проти цілей');
  lines.push('');
  lines.push('Перемога з виживанням. «1 ворог» — середнє 1 gnasher і 1 lock_scout на `open`, політика `smart`. «2 у відкритому місці» — середнє трьох пар (2 gnasher, 2 lock_scout, gnasher + lock_scout) на `open`, `smart`. «2 з тактикою» — те саме на кращій з карт `cover` і `corridor`, `smart`. У дужках — `attack`.');
  lines.push('');
  lines.push(row(['клас', 'ціль 1 / 2 відкрито / 2 тактика', '1 ворог', '2 у відкритому місці', '2 з тактикою', 'масштабовані (open, smart)']));
  lines.push(row(['---', '---', '---', '---', '---', '---']));
  for (const c of CLASSES) {
    const combat = COMBAT_CLASSES.has(c);
    const one = (p: string) => mean(['1 gnasher', '1 lock_scout'].map((s) => get(s, 'open', c, p).win));
    const two = (map: string, p: string) => mean(pairs.map((s) => get(s, map, c, p).win));
    const tactic = (p: string) => Math.max(two('cover', p), two('corridor', p));
    const target = combat ? '85–95 / 30–45 / 45–65' : '75–85 / 20–35 / 30–50';
    const cell = (s: number, at: number) => `${pct(s)} (${pct(at)})`;
    lines.push(
      row([
        `${c}${combat ? ' (бойовий)' : ''}`,
        target,
        cell(one('smart'), one('attack')),
        cell(two('open', 'smart'), two('open', 'attack')),
        cell(tactic('smart'), tactic('attack')),
        cell(get(MATRIX_ENEMIES[5].label, 'open', c, 'smart').win, get(MATRIX_ENEMIES[5].label, 'open', c, 'attack').win),
      ]),
    );
  }
  if (weapon === 'start') {
    // The classes whose start items hold a weapon: the same matrix with that weapon in hand (an equip before the fight).
    const armed = CLASSES.filter((c) => bench.content.classes?.find((d) => d.id === c)?.startItems.some((i) => bench.content.items.get(i.id)?.type === 'weapon'));
    lines.push('');
    lines.push('## Власна зброя класу в руках');
    lines.push('');
    lines.push(
      `Стартова зброя рушія — пістолет (\`balance.start.weapon\`); зброя зі \`startItems\` класу лежить у сумці. Тут ${armed.join(' і ')} перед боєм беруть її в руки (заміна слота, як дія «спорядити»). Win% (death%).`,
    );
    lines.push('');
    lines.push(row(['клас', 'вороги', ...MAP_IDS.flatMap((m) => [`${m} attack`, `${m} smart`])]));
    lines.push(row(['---', '---', ...MAP_IDS.flatMap(() => ['---', '---'])]));
    for (const c of armed) {
      for (const set of MATRIX_ENEMIES) {
        const cells = MAP_IDS.flatMap((map) =>
          MATRIX_POLICIES.map((policy) => {
            const s = summarize(bench.run({ classId: c, enemies: set.enemies, map, fights, seed, policy, healing, weapon: 'class' }));
            return `${pct(s.win)} (${pct(s.death)})`;
          }),
        );
        lines.push(row([c, set.label, ...cells]));
      }
    }
    process.stderr.write('class weapons: done\n');
  }
  for (const set of MATRIX_ENEMIES) {
    lines.push('');
    lines.push(`## ${set.label}`);
    for (const map of MAP_IDS) {
      lines.push('');
      lines.push(`### ${map}`);
      lines.push('');
      const rows = CLASSES.flatMap((c) => MATRIX_POLICIES.map((p) => ({ classId: c, policy: p, s: get(set.label, map, c, p) })));
      lines.push(...table(rows));
    }
  }
  console.log(lines.join('\n'));
}

main();
