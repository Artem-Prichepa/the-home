/**
 * Plays a whole run through the public HTTP API, the same way the browser client does:
 * register, create a hero, trade, travel, search spots, make choices, fight, until the hero dies
 * (or the day limit is reached, then the run is abandoned). Finally checks the leaderboards.
 *
 * Usage: start the server, then `npm run play:api -- [baseUrl] [maxDays]`
 */
import type { DomainEvent } from '../server/src/engine/types';
import type { ContentView, RunView } from '../server/src/engine/view';
import type { LeaderboardEntry } from '../server/src/repo/interfaces';

/** Every API answer the script reads; each endpoint fills only its part (the same contract as server/test/api.test.ts). */
interface ApiBody extends ContentView {
  ok: boolean;
  title: string;
  token: string;
  login: string;
  run: RunView;
  events: DomainEvent[];
  applied?: number;
  error: { code: string; params: Record<string, unknown> };
  entries: LeaderboardEntry[];
}

const base = (process.argv[2] ?? 'http://localhost:3000').replace(/\/$/, '');
const maxDays = Number(process.argv[3] ?? 12);
let token = '';
let requests = 0;

async function call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; body: ApiBody }> {
  requests++;
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
  });
  return { status: res.status, body: (await res.json()) as ApiBody };
}

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(`CHECK FAILED: ${message}`);
}

const seen = new Set<string>();
const stats = { fights: 0, scenes: 0, searches: 0, travels: 0, trades: 0, levelUps: 0, errors: 0 };

async function main() {
  const health = await call('GET', '/health');
  assert(health.body.ok && health.body.title === 'The Home', 'health');

  const login = `bot_${Date.now().toString(36)}`;
  const reg = await call('POST', '/auth/register', { login, password: 'play-through-1' });
  assert(reg.status === 201, 'register');
  token = reg.body.token;
  const again = await call('POST', '/auth/login', { login, password: 'play-through-1' });
  assert(again.status === 200, 'login');

  const content = (await call('GET', '/content')).body;
  assert(content.locations.length === 12 && content.links.length === 22, 'content');
  const items = new Map(content.items.map((i) => [i.id, i] as const));
  const hubs = new Set<string>(content.locations.filter((l) => l.kind === 'hub').map((l) => l.id));
  const danger = (id: string): number => content.locations.find((l) => l.id === id)?.danger ?? 0;

  const created = await call('POST', '/runs', { stats: { dex: 2, con: 1 } });
  assert(created.status === 201, 'create run');
  let run: RunView = created.body.run;
  const id = run.id as number;

  const post = async (path: string, body?: unknown): Promise<boolean> => {
    const res = await call('POST', `/runs/${id}/${path}`, body);
    if (res.status !== 200) {
      stats.errors++;
      return false;
    }
    run = res.body.run;
    for (const e of res.body.events) seen.add(e.type);
    return true;
  };

  assert(!(await post('advance', { minutes: 5 })), 'advance must be rejected while paused');
  stats.errors = 0;
  assert(await post('clock', { paused: false, speed: 4 }), 'unpause');

  const hpPct = () => run.hero.hp / run.hero.maxHp;
  const heal = () => run.inventory.find((i) => items.get(i.id)?.heal);
  const neighbours = (from: string): string[] =>
    content.links.flatMap((l) => (l.a === from ? [l.b] : l.b === from ? [l.a] : []));

  let shopped = false;
  let guard = 0;
  while (run.status === 'active' && run.clock.day <= maxDays && guard++ < 20000) {
    if (run.hero.pendingLevelUps > 0) {
      stats.levelUps++;
      await post('levelup', run.hero.nextLevelNeedsStat ? { stat: 'dex' } : {});
    } else if (run.combat) {
      const h = heal();
      if (hpPct() < 0.4 && h) await post('combat', { action: 'item', itemId: h.id });
      else if (hpPct() < 0.25) await post('combat', { action: 'flee' });
      else if (!run.combat.actions.find((a) => a.id === 'attack')?.disabled) await post('combat', { action: 'attack' });
      else await post('combat', { action: 'melee' });
      if (!run.combat) stats.fights++;
    } else if (run.encounter) {
      const open = run.encounter.actions.filter((x) => !x.disabled).map((x) => x.id as string);
      await post('encounter', { action: hpPct() < 0.3 && open.includes('flee') ? 'flee' : open.includes('ambush') ? 'ambush' : 'fight' });
    } else if (run.scene) {
      stats.scenes++;
      const open = run.scene.choices.filter((c) => !c.disabled);
      const pick = open.find((c) => c.check) ?? open[0];
      await post('choice', { choiceId: pick.id });
    } else if (run.action) {
      await post('advance', { minutes: 30 });
    } else if (run.mode === 'travel') {
      assert(run.position.edge, 'a run in the travel mode is on a road');
      await post('travel', { to: run.position.edge.to });
    } else if (run.mode === 'map') {
      await post('plan', { open: true });
    } else if (run.position.inHub) {
      if (!shopped) {
        shopped = true;
        stats.trades++;
        assert(await post('npc', { npcId: 'trader', action: 'open' }), 'open trade');
        for (const it of [...run.inventory]) if (items.get(it.id)?.type === 'loot') await post('npc', { npcId: 'trader', action: 'sell', itemId: it.id, qty: it.qty });
        const need = Math.max(0, Math.ceil((12 - run.resources.food) / 3));
        if (need > 0) await post('npc', { npcId: 'trader', action: 'buy', itemId: 'ration', qty: need });
        if (run.resources.ammo && run.resources.ammo.count < 16) await post('npc', { npcId: 'trader', action: 'buy', itemId: run.resources.ammo.id, qty: 10 });
        await post('npc', { npcId: 'trader', action: 'close' });
      } else if (hpPct() < 0.7 && (await post('npc', { npcId: 'doctor', action: 'open' }))) {
        if (!(await post('npc', { npcId: 'doctor', action: 'heal' }))) {
          await post('npc', { npcId: 'doctor', action: 'close' });
          if (!(await post('rest'))) await post('advance', { minutes: 30 });
        }
      } else {
        shopped = false;
        const options = neighbours(run.position.locationId).filter((n) => !hubs.has(n));
        const fresh = options.filter((n) => run.world.locations.find((l) => l.id === n)?.pointState !== 'recovering');
        const target = (fresh.length ? fresh : options).sort(
          (a, b) => danger(a) - danger(b),
        )[0];
        await post('plan', { open: false });
        if (await post('travel', { to: target })) stats.travels++;
      }
    } else {
      const h = heal();
      const spot = run.plan?.pointState !== 'recovering' ? run.plan?.spots.find((s) => !s.searched) : undefined;
      if (hpPct() < 0.6 && h) await post('use', { itemId: h.id });
      else if (spot && hpPct() >= 0.5 && run.resources.food > 3) {
        if (await post('spot', { spotId: spot.id })) stats.searches++;
      } else {
        await post('plan', { open: false });
        const home = run.position.prevLocationId && hubs.has(run.position.prevLocationId) ? run.position.prevLocationId : 'north';
        if (await post('travel', { to: home })) stats.travels++;
      }
    }
  }

  if (run.status === 'active') {
    console.log(`Still alive on day ${run.clock.day}: abandoning the run to finish the check.`);
    assert(await post('abandon'), 'abandon');
  }
  assert(run.status === 'dead', 'the run must be over');
  const after = await call('POST', `/runs/${id}/advance`, { minutes: 1 });
  assert(after.body.error?.code === 'run_over', 'a dead run rejects actions');

  for (const type of ['days', 'coupons', 'kills', 'clears']) {
    const board = await call('GET', `/leaderboard?type=${type}`);
    assert(board.body.entries.some((e) => e.login === login), `leaderboard ${type} has the run`);
  }
  const current = await call('GET', '/runs/current');
  assert(current.body.run.status === 'dead', 'current run is the dead one');
  assert((await call('POST', '/runs', {})).status === 201, 'a new run can start after death');

  console.log(`Run finished: day ${run.clock.day}, level ${run.hero.level}, cause "${run.deathCause}", kills ${run.counters.kills}, clears ${run.counters.clears}, earned ${run.counters.couponsEarned}.`);
  console.log(`Played: ${JSON.stringify(stats)}; ${requests} requests.`);
  console.log(`Events seen: ${[...seen].sort().join(', ')}`);
  for (const must of ['ActionCompleted', 'DayNightChanged']) assert(seen.has(must), `event ${must} was never seen`);
  assert(stats.travels > 0 && stats.searches > 0 && stats.scenes > 0, 'the run must include travel, searches and scenes');
  console.log('API playthrough: OK');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
