/** Dev probe: lets the world live for N days with the player idle in the hub and prints what happened. */
import { loadContentFromFiles } from '../server/src/content/loader';
import { GameEngine } from '../server/src/engine/game';

const days = Number(process.argv[2] ?? 7);
const seed = Number(process.argv[3] ?? 1);
const content = loadContentFromFiles();
const engine = new GameEngine(content);
let run = engine.createRun(1, seed);
run.food = 9999;
run = engine.setClock(run, { paused: false }).run;
const counts: Record<string, number> = {};
const t0 = Date.now();
for (let m = 0; m < days * 1440; m += 30) {
  const r = engine.advance(run, 30);
  run = r.run;
  for (const e of run.journal.slice(-0)) void e;
  for (const e of r.events) counts[e.type] = (counts[e.type] ?? 0) + 1;
  if ((m + 30) % 1440 === 0) {
    const camps = run.camps.map((c) => `${c.kind[0]}${c.kind[1]}@${c.locationId}:${c.state === 'active' ? c.pop : 'x'}`).join(' ');
    const units = run.units.map((u) => `${u.kind.slice(0, 2)}${u.size}${u.at ? '@' + u.at : '>' + u.edge?.to}(${u.state[0]})`).join(' ');
    console.log(`day ${(m + 30) / 1440}: ${camps} | units: ${units} | ctl: ${run.control.map((c) => c.locationId).join(',')}`);
  }
}
console.log(counts, `${Date.now() - t0}ms`);
