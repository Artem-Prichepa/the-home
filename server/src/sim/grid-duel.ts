/**
 * sim:grid-duel: a level-1 hero of each class against one or two level-1 enemies in the real grid battle.
 * See grid-duel/simulate.ts for what is measured and how; nothing here changes the balance, it only measures it.
 *
 * Usage: npm run sim:grid-duel -- [--class melee|quick|coward|tough|sensitive|charismatic|all]
 *   [--enemy gnasher|lock_scout|blindling|lock_gunner|mixed|scaled|<id>,<id>] [--count 1|2]
 *   [--map open|cover|corridor|all] [--fights N] [--seed N] [--policy attack|smart|retreat|all|<a>,<b>]
 *   [--healing on|off] [--weapon start|class|best] [--level N] [--danger N] [--set path=value]... [--json] [--baseline]
 *   [--evaluate [--level 1,2,3]] [--candidates [--only id,id] [--out file.json] [--from file.json]] [--jobs N]
 *
 * `--weapon best` plays the start pistol and the other start weapon (the class's own, else the common knife) and keeps
 * the one with more victories.
 * `--level N` is the hero's level (max HP, AC, attack of that level), against enemies of the lowest danger whose levels
 * include N (`--danger` picks another). `--set` changes a number of the content for this run only, never in the files
 * (see grid-duel/overrides.ts): `--set balance.start.items.bandage=1 --set enemy.gnasher.hp+=1`.
 *
 * `mixed` is gnasher + lock_scout and `scaled` is blindling + lock_gunner (both pairs: --count does not apply);
 * at danger 1 EnemyFactory scales the level-2 blindling and the level-3 lock_gunner down to level 1.
 * `--baseline` runs the whole base matrix and prints it as Markdown (docs/BALANCE_BASELINE.md).
 * `--evaluate` measures the scenarios of docs/BALANCE_CANDIDATES.md (1 enemy, 2 on open, 2 with tactics, best weapon,
 * smart) for the classes, with the `--set` overrides, against the targets. `--candidates` does it for the base, every
 * lever and every package of grid-duel/candidates.ts (packages and base also at levels 2 and 3) and prints the tables
 * of the report; `--out` keeps the raw numbers (and `<out>.jobs.json` every measured job, so a run that stops goes on
 * where it stopped), `--from` prints the tables again from them. Both run `--jobs` child processes in parallel
 * (default: CPUs − 1), one class of one variant each; a failed child is started again (up to 3 times).
 */
import { fork } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { execSync } from 'node:child_process';
import { BASE, CLASSES as CANDIDATE_CLASSES, LEVERS, PACKAGES, evaluateClass, fits, leverTable, metricsTable, type ClassMetrics, type Variant } from './grid-duel/candidates';
import { MAP_IDS, type SimMapId } from './grid-duel/fixtures';
import { loadWithOverrides, parseOverride } from './grid-duel/overrides';
import { POLICIES, type PolicyId } from './grid-duel/policies';
import { DuelBench, summarize, type DuelConfig, type DuelSummary, type WeaponChoice, dangerForLevel } from './grid-duel/simulate';

const CLASSES = ['melee', 'quick', 'coward', 'tough', 'sensitive', 'charismatic'];
/** Classes built to fight (their targets are higher) and the others. */
const COMBAT_CLASSES = new Set(['melee', 'quick', 'tough']);
const PAIRS: Record<string, string[]> = { mixed: ['gnasher', 'lock_scout'], scaled: ['blindling', 'lock_gunner'] };

/** The flags; `--set` may be given many times, so its values are collected in `sets`. */
function args(argv: string[]): { flags: Map<string, string>; sets: string[] } {
  const flags = new Map<string, string>();
  const sets: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new Error(`unexpected argument ${a}`);
    const next = argv[i + 1];
    const value = next === undefined || next.startsWith('--') ? 'on' : next;
    if (value !== 'on') i++;
    if (a === '--set') {
      if (value === 'on') throw new Error('--set needs path=value');
      sets.push(value);
    } else flags.set(a.slice(2), value);
  }
  return { flags, sets };
}

const WEAPONS: readonly WeaponChoice[] = ['start', 'class', 'best'];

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

/** The table of a set of runs; `weapon`, when given, is shown next to the class (with `--weapon best`). */
function table(results: { classId: string; policy: PolicyId; s: DuelSummary; weapon?: string | null }[]): string[] {
  const lines = [row(HEADER), row(HEADER.map(() => '---'))];
  for (const r of results) lines.push(row(summaryCells(r.weapon ? `${r.classId} (${r.weapon})` : r.classId, r.policy, r.s)));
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

/** One measurement of `--evaluate` / `--candidates`: a class of a variant at a level, in a child process. */
interface Job {
  variant: string;
  sets: string[];
  classId: string;
  level: number;
  fights: number;
  seed: number;
}

/** The key of a job in the cache of `--out`: the same overrides, class, level, fights and seed give the same numbers. */
const jobKey = (j: Job) => JSON.stringify([j.sets, j.classId, j.level, j.fights, j.seed]);
/** A failed child is started again this many times before the run gives up. */
const JOB_ATTEMPTS = 3;

/**
 * Runs the jobs in `parallel` child processes of this script; the results come back in the order of the jobs.
 * `cache` holds results already measured (by jobKey): those jobs are not run again; `onResult` sees each new one.
 */
function runJobs(jobs: Job[], parallel: number, cache: Map<string, ClassMetrics>, onResult: (job: Job, m: ClassMetrics) => void): Promise<ClassMetrics[]> {
  const results: ClassMetrics[] = jobs.map((j) => cache.get(jobKey(j))!);
  const queue = jobs.map((j, index) => ({ j, index, attempt: 1 })).filter(({ index }) => results[index] === undefined);
  const total = queue.length;
  let running = 0;
  let done = 0;
  return new Promise((resolve, reject) => {
    if (!total) return resolve(results);
    const launch = (): void => {
      const task = queue.shift();
      if (!task) return;
      running++;
      const { j, index } = task;
      const child = fork(process.argv[1], ['--job', Buffer.from(JSON.stringify(j)).toString('base64')], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
      let stderr = '';
      child.stderr!.on('data', (d: Buffer) => (stderr += d.toString()));
      let got: ClassMetrics | null = null;
      child.on('message', (m) => (got = m as ClassMetrics));
      child.on('exit', (code) => {
        running--;
        const name = `${j.variant} ${j.classId} level ${j.level}`;
        if (!got || code !== 0) {
          if (task.attempt >= JOB_ATTEMPTS) return reject(new Error(`job ${name} failed ${JOB_ATTEMPTS} times (exit ${code}): ${stderr.trim()}`));
          process.stderr.write(`job ${name} failed (exit ${code}), again: ${stderr.trim().split('\n').slice(-3).join(' / ')}\n`);
          queue.push({ ...task, attempt: task.attempt + 1 });
        } else {
          results[index] = got;
          onResult(j, got);
          done++;
          process.stderr.write(`[${done}/${total}] ${name}\n`);
        }
        if (done === total) resolve(results);
        else while (running < parallel && queue.length) launch();
      });
    };
    for (let i = 0; i < Math.min(parallel, total); i++) launch();
  });
}

/** The child side of runJobs. */
function job(encoded: string): void {
  const j = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) as Job;
  const { content, grid } = loadWithOverrides(j.sets.map(parseOverride));
  const metrics = evaluateClass(new DuelBench(content, grid), j.classId, j.fights, j.seed, j.level);
  process.send!(metrics, () => process.exit(0));
}

interface CandidateResults {
  commit: string;
  fights: number;
  seed: number;
  variants: { variant: Variant; level: number; metrics: ClassMetrics[] }[];
}

/**
 * Measures the variants. With `out`, every result is written to that file as soon as it is measured, and the results
 * already in it (same overrides, class, level, fights and seed) are reused: an interrupted run goes on where it stopped.
 */
async function measure(variants: Variant[], levels: (v: Variant) => number[], classes: string[], fights: number, seed: number, parallel: number, out?: string): Promise<CandidateResults> {
  const plan = variants.flatMap((variant) => levels(variant).map((level) => ({ variant, level })));
  const jobs = plan.flatMap(({ variant, level }) => classes.map((classId) => ({ variant: variant.id, sets: variant.sets, classId, level, fights, seed })));
  // Validate every override before launching: a typo fails here, not in the fifteenth child.
  for (const v of variants) loadWithOverrides(v.sets.map(parseOverride));
  const cacheFile = out ? `${out}.jobs.json` : null;
  const cache = new Map<string, ClassMetrics>(cacheFile && fs.existsSync(cacheFile) ? (JSON.parse(fs.readFileSync(cacheFile, 'utf8')) as [string, ClassMetrics][]) : []);
  const metrics = await runJobs(jobs, parallel, cache, (j, m) => {
    cache.set(jobKey(j), m);
    if (cacheFile) fs.writeFileSync(cacheFile, JSON.stringify([...cache]));
  });
  return {
    commit: gitCommit(),
    fights,
    seed,
    variants: plan.map((p, i) => ({ ...p, metrics: metrics.slice(i * classes.length, (i + 1) * classes.length) })),
  };
}

/** The tables of docs/BALANCE_CANDIDATES.md from measured results. */
function candidatesReport(r: CandidateResults): string[] {
  const at = (id: string, level = 1) => r.variants.find((v) => v.variant.id === id && v.level === level);
  const lines: string[] = [`Коміт: \`${r.commit}\`. Сід: ${r.seed}. Боїв на клітинку: ${r.fights}.`];
  const base = at(BASE.id);
  if (base) {
    lines.push('', '## База', '', ...metricsTable(base.metrics));
    const levers = LEVERS.map((v) => at(v.id)).filter((x) => x !== undefined);
    if (levers.length) {
      const titles = { one: '1 ворог (smart, open)', twoOpen: '2 вороги, open (smart)', twoTactic: '2 вороги, краща з cover/corridor (smart)', gain: 'TacticalGain (smart − attack, 2 вороги, open)', twoOpenAttack: '2 вороги, open, attack (поріг ≥ 8%)' } as const;
      for (const scenario of ['one', 'twoOpen', 'twoTactic', 'gain', 'twoOpenAttack'] as const) {
        lines.push('', `### Важелі поодинці: ${titles[scenario]}`, '', ...leverTable(scenario, base.metrics, levers));
      }
    }
  }
  for (const v of [BASE, ...PACKAGES]) {
    for (const level of [1, 2, 3]) {
      const m = at(v.id, level);
      if (!m || (v.id === BASE.id && level === 1)) continue;
      lines.push('', `## ${v.id === BASE.id ? 'База' : `Пакет \`${v.id}\``}, рівень ${level}`, '');
      if (level === 1 && v.sets.length) lines.push(`${v.label}. Перевизначення: ${v.sets.map((x) => `\`${x}\``).join(', ')}.`, '');
      lines.push(...metricsTable(m.metrics));
      if (level === 1) lines.push('', `У всіх цілях: ${m.metrics.filter(fits).map((x) => x.classId).join(', ') || 'жоден клас'}.`);
    }
  }
  return lines;
}

async function evaluateMode(a: Map<string, string>, sets: string[]): Promise<void> {
  const fights = Number(a.get('fights') ?? 2000);
  const seed = Number(a.get('seed') ?? 2026);
  const parallel = Number(a.get('jobs') ?? Math.max(1, os.cpus().length - 1));
  const classes = choose(a.get('class') ?? 'all', [...CANDIDATE_CLASSES], 'class');
  const levels = (a.get('level') ?? '1').split(',').map(Number);
  const variant: Variant = { id: 'evaluate', label: sets.join(', ') || 'поточні дані', sets };
  const r = await measure([variant], () => levels, classes, fights, seed, parallel);
  if (a.has('json')) return console.log(JSON.stringify(r, null, 2));
  for (const v of r.variants) {
    console.log(`\nlevel ${v.level}, ${fights} fights, seed ${seed}${sets.length ? `, overrides: ${sets.join(' ')}` : ''}`);
    console.log(metricsTable(v.metrics).join('\n'));
    console.log(`all targets: ${v.metrics.filter(fits).map((m) => m.classId).join(', ') || 'none'}`);
  }
}

async function candidatesMode(a: Map<string, string>): Promise<void> {
  let r: CandidateResults;
  if (a.has('from')) r = JSON.parse(fs.readFileSync(a.get('from')!, 'utf8')) as CandidateResults;
  else {
    const fights = Number(a.get('fights') ?? 2000);
    const seed = Number(a.get('seed') ?? 2026);
    const parallel = Number(a.get('jobs') ?? Math.max(1, os.cpus().length - 1));
    const only = a.get('only')?.split(',');
    const variants = [BASE, ...LEVERS, ...PACKAGES].filter((v) => !only || only.includes(v.id));
    const levels = (v: Variant) => (v.id === BASE.id || PACKAGES.includes(v) ? [1, 2, 3] : [1]);
    r = await measure(variants, levels, [...CANDIDATE_CLASSES], fights, seed, parallel, a.get('out'));
    if (a.has('out')) fs.writeFileSync(a.get('out')!, JSON.stringify(r, null, 2));
  }
  console.log(candidatesReport(r).join('\n'));
}

function main(): void {
  const { flags: a, sets } = args(process.argv.slice(2));
  if (a.has('job')) return job(a.get('job')!);
  if (a.has('evaluate')) return void evaluateMode(a, sets).catch(fail);
  if (a.has('candidates')) {
    if (sets.length) throw new Error('--candidates measures the variants of grid-duel/candidates.ts; use --evaluate with --set');
    return void candidatesMode(a).catch(fail);
  }
  const overrides = sets.map(parseOverride);
  const { content, grid } = loadWithOverrides(overrides);
  const bench = new DuelBench(content, grid);
  const fights = Number(a.get('fights') ?? 1000);
  const seed = Number(a.get('seed') ?? 2026);
  if (!Number.isInteger(fights) || fights < 1) throw new Error('--fights must be a positive integer');
  if (!Number.isInteger(seed)) throw new Error('--seed must be an integer');
  const healing = (a.get('healing') ?? 'on') !== 'off';
  const weapon = choose(a.get('weapon') ?? 'start', WEAPONS, 'weapon')[0];
  const level = Number(a.get('level') ?? 1);
  if (!Number.isInteger(level) || level < 1) throw new Error('--level must be a positive integer');
  const danger = a.has('danger') ? Number(a.get('danger')) : undefined;
  if (danger !== undefined && (!Number.isInteger(danger) || danger < 1)) throw new Error('--danger must be a positive integer');

  if (a.has('baseline')) {
    if (weapon === 'best' || level !== 1 || danger !== undefined) throw new Error('--baseline is the level-1 matrix with --weapon start or class');
    return baseline(bench, fights, seed, healing, weapon);
  }

  const classes = choose(a.get('class') ?? 'all', CLASSES, 'class');
  const policies = choose<PolicyId>(a.get('policy') ?? 'attack,smart', POLICIES, 'policy');
  const maps = choose<SimMapId>(a.get('map') ?? 'open', MAP_IDS, 'map');
  const count = Number(a.get('count') ?? 1);
  if (count !== 1 && count !== 2) throw new Error('--count must be 1 or 2');
  const enemies = enemiesOf(a.get('enemy') ?? 'gnasher', count);
  for (const e of enemies) if (!content.enemies.some((t) => t.id === e)) throw new Error(`--enemy: unknown enemy ${e}`);

  const out: { config: DuelConfig; weapon: string | null; summary: DuelSummary }[] = [];
  for (const map of maps) {
    const results: { classId: string; policy: PolicyId; s: DuelSummary; weapon?: string | null }[] = [];
    for (const classId of classes) {
      for (const policy of policies) {
        const config: DuelConfig = { classId, enemies, map, fights, seed, policy, healing, weapon, level, danger };
        const r = bench.run(config);
        const s = summarize(r);
        results.push({ classId, policy, s, weapon: weapon === 'best' ? r.weapon : undefined });
        out.push({ config, weapon: r.weapon, summary: s });
      }
    }
    if (!a.has('json')) {
      const where = `hero level ${level}, danger ${danger ?? dangerForLevel(content, level)}`;
      console.log(`\n${enemies.join(' + ')} on ${map}, ${fights} fights, seed ${seed}, ${where}, healing ${healing ? 'on' : 'off'}, weapon ${weapon}`);
      if (overrides.length) console.log(`overrides: ${overrides.map((o) => o.spec).join(', ')}`);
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

function fail(e: unknown): void {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
}

main();
