/**
 * Balance simulator: no real time, no HTTP, only the pure engine.
 * Usage: npm run sim -- [runs=40] [maxDays=60]
 */
import { loadContentFromFiles } from '../content/loader';
import { GameEngine } from '../engine/game';
import type { Kind } from '../engine/types';
import { Bot, type BotResult, type BotStyle } from './bot';

const runs = Number(process.argv[2] ?? 40);
const maxDays = Number(process.argv[3] ?? 60);
const content = loadContentFromFiles();
const engine = new GameEngine(content);

const avg = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
const pct = (a: number, b: number): string => (b ? `${((100 * a) / b).toFixed(0)}%` : '-');
const f1 = (x: number): string => x.toFixed(1);

function report(style: BotStyle, results: BotResult[]): void {
  const days = results.map((r) => r.minutes / 1440);
  const sum = (key: keyof BotResult): number => results.reduce((n, r) => n + Number(r[key]), 0);
  console.log(`\n== ${style} bot: ${results.length} runs, up to ${maxDays} days ==`);
  console.log(`  life: avg ${f1(avg(days))} days, median ${f1(median(days))}, min ${f1(Math.min(...days))}, survived to the end: ${results.filter((r) => r.alive).length}`);
  console.log(`  level avg ${f1(avg(results.map((r) => r.level)))}, kills avg ${f1(avg(results.map((r) => r.kills)))}, clears avg ${f1(avg(results.map((r) => r.clears)))}, earned avg ${f1(avg(results.map((r) => r.earned)))}`);
  console.log(`  earned per day: ${f1(sum('earned') / Math.max(1, avg(days) * results.length))}`);
  console.log(`  combat: hero hits ${pct(sum('hits'), sum('attacks'))} (vs own level ${pct(sum('evenHits'), sum('evenAttacks'))}), enemy hits ${pct(sum('enemyHits'), sum('enemyAttacks'))}, rounds per fight ${f1(sum('rounds') / Math.max(1, sum('fights')))} (vs own level ${f1(sum('evenRounds') / Math.max(1, sum('evenFights')))}), fights per day ${f1(sum('fights') / Math.max(1, avg(days) * results.length))}`);
  console.log(`  encounters per day: on locations ${f1(sum('locationEncounters') / Math.max(1, avg(days) * results.length))}, on roads ${f1(sum('roadEncounters') / Math.max(1, avg(days) * results.length))}`);
  const causes: Record<string, number> = {};
  const places: Record<string, number> = {};
  const byDanger: Record<number, number> = {};
  for (const r of results) {
    if (!r.alive) {
      const cause = (r.deathCause ?? '?').split(':')[0];
      causes[cause] = (causes[cause] ?? 0) + 1;
      places[r.deathLocation ?? '?'] = (places[r.deathLocation ?? '?'] ?? 0) + 1;
    }
    for (const [d, n] of Object.entries(r.clearsByDanger)) byDanger[Number(d)] = (byDanger[Number(d)] ?? 0) + n;
  }
  console.log(`  deaths by cause: ${JSON.stringify(causes)}`);
  console.log(`  deaths by place: ${JSON.stringify(places)}`);
  console.log(`  clears by danger: ${JSON.stringify(byDanger)}`);
}

function worldReport(): void {
  const kinds: Kind[] = ['mutants', 'mercs', 'allies'];
  const rows: { camps: Record<Kind, number>; pop: number; units: number; controlled: number }[] = [];
  for (let seed = 1; seed <= 20; seed++) {
    let run = engine.createRun(1, seed);
    run.food = 1e6;
    run = engine.setClock(run, { paused: false }).run;
    for (let m = 0; m < 7 * 1440; m += 30) run = engine.advance(run, 30).run;
    const active = run.camps.filter((c) => c.state === 'active');
    rows.push({
      camps: Object.fromEntries(kinds.map((k) => [k, active.filter((c) => c.kind === k).length])) as Record<Kind, number>,
      pop: active.reduce((n, c) => n + c.pop, 0),
      units: run.units.length,
      controlled: run.control.length,
    });
  }
  console.log('\n== world after 7 days without the player (20 seeds) ==');
  for (const k of kinds) {
    const xs = rows.map((r) => r.camps[k]);
    console.log(`  ${k} camps: avg ${f1(avg(xs))}, min ${Math.min(...xs)}, max ${Math.max(...xs)}`);
  }
  console.log(`  total population avg ${f1(avg(rows.map((r) => r.pop)))} (min ${Math.min(...rows.map((r) => r.pop))})`);
  console.log(`  groups on the map avg ${f1(avg(rows.map((r) => r.units)))} (min ${Math.min(...rows.map((r) => r.units))}, max ${Math.max(...rows.map((r) => r.units))})`);
  console.log(`  locations held by mercenaries avg ${f1(avg(rows.map((r) => r.controlled)))}, max ${Math.max(...rows.map((r) => r.controlled))} of 10`);
}

const started = Date.now();
for (const style of ['cautious', 'risky', 'farmer'] as const) {
  const results: BotResult[] = [];
  for (let i = 0; i < runs; i++) results.push(new Bot(engine, content, style, 1000 + i).play(maxDays * 1440));
  report(style, results);
}
worldReport();
console.log(`\nDone in ${((Date.now() - started) / 1000).toFixed(1)}s`);
