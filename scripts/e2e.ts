/**
 * End-to-end scenario through the public HTTP API.
 *
 * By default it starts the real server in-process (Express, real content). With TEST_DATABASE_URL set it stores
 * everything in PostgreSQL (a temporary schema of that database, dropped afterwards), otherwise in memory, so
 * `npm run e2e` needs nothing else. With `--url http://localhost:3000` it plays against a running server.
 *
 * Every milestone is checked with assertions; the script exits with code 1 on the first failure.
 * The world is random, so the bot keeps playing until each milestone has happened (with generous limits).
 */
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { ZONE_EXIT } from '../server/src/battlemap/core';
import type { ExplorationView } from '../server/src/engine/explore/explore';
import type { DomainEvent, RollRecord } from '../server/src/engine/types';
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
  season: string;
  exploration?: ExplorationView | null;
}

const argUrl = process.argv.indexOf('--url');
let base = argUrl > 0 ? process.argv[argUrl + 1] : '';
let server: Server | null = null;
let storage = 'remote server';
let closeDb: (() => Promise<void>) | null = null;

const MILESTONES = [
  'register',
  'login',
  'create_run',
  'paused_rejects_advance',
  'advance_skips_time',
  'trade_buy_sell',
  'travel_zone_event',
  'enter_point',
  'search_spot',
  'combat_rolls',
  'group_encounter',
  'camp',
  'level_up',
  'death',
  'leaderboard',
] as const;
type Milestone = (typeof MILESTONES)[number];
const done = new Map<Milestone, string>();

function pass(m: Milestone, evidence: string): void {
  if (done.has(m)) return;
  done.set(m, evidence);
  console.log(`  ✓ ${m.padEnd(24)} ${evidence}`);
}

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(`E2E FAILED: ${message}`);
}

let token = '';
let calls = 0;
async function call(method: 'GET' | 'POST', p: string, body?: unknown): Promise<{ status: number; body: ApiBody }> {
  calls++;
  const res = await fetch(`${base}/api${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
  });
  return { status: res.status, body: (await res.json()) as ApiBody };
}

async function startLocalServer(): Promise<void> {
  const { seedFromFiles } = await import('../server/src/db/seed');
  const { createMemoryRepositories } = await import('../server/src/repo/memory');
  const { createPrismaRepositories } = await import('../server/src/repo/prisma');
  const { createServer } = await import('../server/src/server');
  const { createTestDatabase, TEST_DATABASE_URL } = await import('../server/test/db');
  let repos;
  if (TEST_DATABASE_URL) {
    const testDb = await createTestDatabase('e2e');
    await seedFromFiles(testDb.db);
    closeDb = testDb.drop;
    repos = createPrismaRepositories(testDb.db);
    storage = 'PostgreSQL';
  } else {
    repos = createMemoryRepositories();
    storage = 'in-memory';
  }
  // The server checks the game clock against real time (http/clockGuard). The script plays days in seconds, so its
  // server reads a clock that moves a minute per reading: every advance request gets its full batch. For the same
  // reason the soft API budget is raised (the sign-in budget stays as in production).
  let fakeNow = Date.now();
  const app = await createServer(repos, {
    jwtSecret: 'e2e-secret',
    now: () => (fakeNow += 60_000),
    rateLimits: { api: { windowMinutes: 1, max: 100_000 } },
  });
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
}

/** A combat roll must carry the full breakdown: d20, parts, total = d20 + parts, target and a degree. */
function checkRoll(r: RollRecord): void {
  assert(Number.isInteger(r.d20) && r.d20 >= 1 && r.d20 <= 20, `roll d20 out of range: ${JSON.stringify(r)}`);
  assert(Array.isArray(r.parts), 'roll has parts');
  const sum = r.d20 + r.parts.reduce((n, p) => n + p.value, 0);
  assert(sum === r.total, `roll total ${r.total} != d20 + parts ${sum}`);
  assert(typeof r.target === 'number', 'roll has a target');
  assert(['crit_success', 'success', 'failure', 'crit_failure'].includes(r.degree), `roll degree ${r.degree}`);
}

/** Runs the bot may start before it gives up on the milestones still missing. */
const MAX_RUNS = 25;

async function main(): Promise<void> {
  if (!base) await startLocalServer();
  console.log(`E2E against ${base} (${storage})`);

  const health = await call('GET', '/health');
  assert(health.status === 200 && health.body.title === 'The Home', 'health check');

  const login = `e2e_${Date.now().toString(36)}`;
  const password = 'e2e-password-1';
  const reg = await call('POST', '/auth/register', { login, password });
  assert(reg.status === 201 && reg.body.token, `register: ${reg.status}`);
  pass('register', `201, login ${login}`);
  const li = await call('POST', '/auth/login', { login, password });
  assert(li.status === 200 && li.body.token, 'login');
  token = li.body.token;
  pass('login', '200, JWT issued');

  const content = (await call('GET', '/content')).body;
  const items = new Map(content.items.map((i) => [i.id, i] as const));
  const locs = new Map(content.locations.map((l) => [l.id, l] as const));
  const neighbours = (from: string): string[] =>
    content.links.flatMap((l) => (l.a === from ? [l.b] : l.b === from ? [l.a] : []));
  const isHub = (id: string): boolean => locs.get(id)?.kind === 'hub';

  // A run often ends on day 1-2, and a group encounter comes in about one run of three. All runs share the season's
  // world, so misses come in streaks: 25 short runs keep a false failure very unlikely.
  for (let attempt = 1; attempt <= MAX_RUNS && done.size < MILESTONES.length; attempt++) {
    const created = await call('POST', '/runs', { stats: { dex: 2, con: 1 } });
    assert(created.status === 201, `create run: ${JSON.stringify(created.body)}`);
    let run: RunView = created.body.run;
    const id = run.id as number;
    assert(run.status === 'active' && run.clock.paused === true, 'a new run starts active and paused');
    pass('create_run', `201, run ${id}, day ${run.clock.day} ${run.clock.hour}:00, paused`);

    const events: DomainEvent[] = [];
    /** `post` replaces `run` from inside a closure, which TypeScript's narrowing cannot see: read it through `now()`. */
    const now = (): RunView => run;
    const post = async (p: string, body?: unknown): Promise<{ status: number; body: ApiBody }> => {
      const res = await call('POST', `/runs/${id}/${p}`, body);
      if (res.status === 200) {
        run = res.body.run;
        events.push(...res.body.events);
      }
      return res;
    };

    if (!done.has('paused_rejects_advance')) {
      const r = await post('advance', { minutes: 10 });
      assert(r.status === 409 && r.body.error.code === 'clock_paused', 'advance must be rejected while paused');
      pass('paused_rejects_advance', '409 clock_paused');
    }
    await post('clock', { paused: false, speed: 4 });
    assert(now().clock.paused === false && now().clock.speed === 4, 'unpause, speed x4');

    if (!done.has('advance_skips_time')) {
      const t0 = run.clock.elapsedMinutes;
      for (let i = 0; i < 4; i++) await post('advance', { minutes: 30 });
      const passed = run.clock.elapsedMinutes - t0;
      assert(passed === 120, `4 x advance(30) must move the clock by 120 minutes, moved ${passed}`);
      pass('advance_skips_time', `4 × advance(30): ${t0} → ${run.clock.elapsedMinutes} min`);
    }

    // ---- trade in the starting hub ----
    if (!done.has('trade_buy_sell')) {
      assert((await post('npc', { npcId: 'trader', action: 'open' })).status === 200, 'open trade');
      assert(run.clock.autoPause === 'trade', 'trade auto-pauses the clock');
      const coupons = run.resources.coupons;
      const food = run.resources.food;
      assert((await post('npc', { npcId: 'trader', action: 'buy', itemId: 'ration', qty: 2 })).status === 200, 'buy rations');
      assert(run.resources.food === food + 6 && run.resources.coupons < coupons, 'buying adds food and costs chits');
      assert((await post('npc', { npcId: 'trader', action: 'buy', itemId: 'bandage', qty: 1 })).status === 200, 'buy bandage');
      const before = run.counters.couponsEarned;
      assert((await post('npc', { npcId: 'trader', action: 'sell', itemId: 'bandage', qty: 1 })).status === 200, 'sell bandage');
      assert(run.counters.couponsEarned > before, 'selling counts as money earned');
      await post('npc', { npcId: 'trader', action: 'close' });
      assert(run.action?.type === 'trade', 'closing the trade starts the Trade action');
      while (run.action) await post('advance', { minutes: 5 });
      pass('trade_buy_sell', `bought 2 rations + bandage, sold bandage, earned ${run.counters.couponsEarned}`);
    }

    let dying = false;
    let lastTarget = '';
    for (let step = 0; step < 4000 && run.status === 'active'; step++) {
      const allButEnd = MILESTONES.filter((m) => m !== 'death' && m !== 'leaderboard').every((m) => done.has(m));
      if (allButEnd && !dying) {
        dying = true;
        console.log('  … all milestones but death reached: the hero now stops eating and fights to the end');
      }
      const hpPct = run.hero.hp / run.hero.maxHp;
      const heal = run.inventory.find((i) => items.get(i.id)?.heal);

      for (const e of events.splice(0)) {
        if (e.type === 'CampMade') pass('camp', `CampMade for ${e.data.hours} h`);
        if (e.type === 'LevelUp') pass('level_up', `level ${e.data.level}`);
      }

      if (run.hero.pendingLevelUps > 0) {
        const r = await post('levelup', run.hero.nextLevelNeedsStat ? { stat: 'dex' } : {});
        assert(r.status === 200, `level up: ${JSON.stringify(r.body)}`);
        continue;
      }

      if (run.combat) {
        const before = run.combat.log.length;
        let action = 'attack';
        if (!dying && hpPct < 0.45 && heal) action = 'item';
        else if (!dying && hpPct < 0.25) action = 'flee';
        else if (run.combat.actions.find((a) => a.id === 'attack')?.disabled) action = 'melee';
        const r = await post('combat', action === 'item' && heal ? { action, itemId: heal.id } : { action });
        assert(r.status === 200, `combat ${action}: ${JSON.stringify(r.body)}`);
        const log: RollRecord[] = run.combat ? run.combat.log.slice(before) : (run.lastOutcome?.log ?? []);
        for (const roll of log) checkRoll(roll);
        if (log.length && !done.has('combat_rolls')) {
          const shown = log.find((x) => x.type === 'attack' || x.type === 'melee') ?? log[0];
          pass('combat_rolls', `${shown.type}: d20 ${shown.d20} + ${shown.parts.map((p) => `${p.key} ${p.value}`).join(' + ')} = ${shown.total} vs ${shown.target} → ${shown.degree}`);
        }
        continue;
      }

      if (run.encounter) {
        // A group came to the hero's location: the clock is blocked until a decision is taken.
        const enc = run.encounter;
        const blocked = await call('POST', `/runs/${id}/advance`, { minutes: 10 });
        assert(blocked.body.error?.code === 'clock_blocked', 'a standoff blocks the clock');
        assert(run.clock.autoPause === 'encounter', 'the auto-pause reason is the encounter');
        const open = enc.actions.filter((a) => !a.disabled).map((a) => a.id as string);
        const action = !dying && hpPct < 0.3 && open.includes('flee') ? 'flee' : open.includes('ambush') ? 'ambush' : open.includes('hide') && !done.has('group_encounter') ? 'hide' : 'fight';
        const r = await post('encounter', { action });
        assert(r.status === 200, `encounter ${action}: ${JSON.stringify(r.body)}`);
        const resolved = r.body.events.find((e) => e.type === 'EncounterResolved');
        assert(resolved, 'every decision is announced as EncounterResolved');
        assert(run.journal.some((e) => e.type === 'EncounterResolved'), 'the decision is in the journal');
        assert(run.lastOutcome?.textKey?.startsWith(`enc.${action}.`), 'the result comes as a localisation key');
        pass('group_encounter', `${enc.kind} ×${enc.size} at ${enc.locationId} (${enc.arrivedBy} arrived, ${enc.noticed ? 'noticed' : 'unseen'}): ${action} → ${resolved.data.result}`);
        continue;
      }

      if (run.scene) {
        const scene = run.scene;
        if (scene.context === 'road') {
          const entered = run.journal.some((e) => e.type === 'RoadZoneEntered');
          assert(entered, 'a road event must happen inside a zone that the player has entered');
          pass('travel_zone_event', `${scene.sourceKind} zone on the road ${run.position.edge?.from} → ${run.position.edge?.to}: event ${scene.eventId}`);
        }
        const open = scene.choices.filter((c) => !c.disabled);
        const fightFirst = !done.has('combat_rolls') && hpPct > 0.5;
        const fightOption = open.find((c) => ['fight', 'strike', 'smoke', 'torch', 'ambush', 'dark', 'flare', 'kill'].includes(c.id));
        const pick = (fightFirst && fightOption) || open.find((c) => c.id !== 'retreat' && c.check) || open.find((c) => c.id !== 'retreat') || open[0];
        const r = await post('choice', { choiceId: pick.id });
        assert(r.status === 200, `choice ${pick.id}: ${JSON.stringify(r.body)}`);
        continue;
      }

      if (run.action) {
        await post('advance', { minutes: 30 });
        continue;
      }

      if (run.mode === 'travel') {
        assert(run.position.edge, 'a run in the travel mode is on a road');
        await post('travel', { to: run.position.edge.to });
        continue;
      }
      if (run.exploration) {
        // A `map` location (the depot, step 7 of the sublocations): this run does not explore it. The hero arrives
        // next to the way out to the Zone and leaves through it at once; the depot-run test walks the maps.
        const view = (await call('GET', `/runs/${id}/exploration`)).body;
        const mapId = run.exploration.mapId;
        // The public map (to draw the screen) and the static catalog: neither may carry locks or loot.
        const mapRes = await call('GET', `/runs/${id}/exploration/map`);
        assert(mapRes.status === 200, `public map: ${JSON.stringify(mapRes.body)}`);
        const mapText = JSON.stringify(mapRes.body);
        assert(mapText.includes(`"${mapId}"`), 'the public map is the map the hero is on');
        assert(!/"lock"|"items"|"enemySpawn"/.test(mapText), 'the public map has no locks, loot or enemy spawns');
        const catRes = await call('GET', '/battlemap-catalog');
        assert(catRes.status === 200 && JSON.stringify(catRes.body).length > 2, `battle map catalog: ${catRes.status}`);
        const out = view.exploration?.portals.find((p) => p.to.map === ZONE_EXIT);
        assert(out, `a map location has a way out to the Zone: ${JSON.stringify(view)}`);
        const r = await post('exploration/portal', { portalId: out.id });
        assert(r.status === 200, `leave ${mapId}: ${JSON.stringify(r.body)}`);
        continue;
      }
      const onZoneMap = run.mode === 'map';
      if (onZoneMap && locs.get(run.position.locationId as string)?.mode !== 'map') {
        await post('plan', { open: true });
        continue;
      }

      const here = run.position.locationId as string;

      if (dying) {
        // Stay on a point and let hunger (or whoever comes) finish the job.
        if (isHub(here)) {
          await post('plan', { open: false });
          await post('travel', { to: neighbours(here).find((n) => !isHub(n)) });
        } else {
          await post('advance', { minutes: 30 });
        }
        continue;
      }

      if (isHub(here)) {
        if (hpPct < 0.7) {
          const doc = await post('npc', { npcId: 'doctor', action: 'open' });
          if (doc.status === 200 && (await post('npc', { npcId: 'doctor', action: 'heal' })).status === 200) continue;
          if (run.modal) await post('npc', { npcId: 'doctor', action: 'close' });
          if ((await post('rest')).status === 200) continue;
        }
        if (run.resources.food < 8 || (run.resources.ammo?.count ?? 0) < 12 || !run.inventory.some((i) => i.id === 'camp_kit')) {
          await post('npc', { npcId: 'trader', action: 'open' });
          for (const it of [...run.inventory]) {
            if (items.get(it.id)?.type === 'loot') await post('npc', { npcId: 'trader', action: 'sell', itemId: it.id, qty: it.qty });
          }
          if (run.resources.food < 10) await post('npc', { npcId: 'trader', action: 'buy', itemId: 'ration', qty: 2 });
          if (run.resources.ammo && run.resources.ammo.count < 12) await post('npc', { npcId: 'trader', action: 'buy', itemId: run.resources.ammo.id, qty: 10 });
          if (!run.inventory.some((i) => i.id === 'camp_kit')) await post('npc', { npcId: 'trader', action: 'buy', itemId: 'camp_kit', qty: 1 });
          await post('npc', { npcId: 'trader', action: 'close' });
          continue;
        }
      } else if (!onZoneMap) {
        pass('enter_point', `arrived at ${here} (danger ${locs.get(here)?.danger}), plan with ${run.plan?.spots.length} spots`);
        if (hpPct < 0.6 && heal && (await post('use', { itemId: heal.id })).status === 200) continue;
        if (!done.has('camp') && run.camp.blocked === null && run.resources.food >= run.camp.cost.food) {
          const r = await post('camp', { hours: 2 });
          if (r.status === 200) continue;
        }
        const spot = run.plan?.pointState !== 'recovering' ? run.plan?.spots.find((s) => !s.searched) : undefined;
        if (spot && hpPct >= 0.5 && run.resources.food > 2) {
          const r = await post('spot', { spotId: spot.id });
          assert(r.status === 200, `search spot: ${JSON.stringify(r.body)}`);
          assert(now().action?.type === 'search', 'searching is a lasting action');
          while (now().action?.type === 'search') await post('advance', { minutes: 30 });
          if (now().scene || now().combat) pass('search_spot', `searched "${spot.id}" (${spot.searchMinutes} min), a ${now().scene?.context ?? 'combat'} opened`);
          continue;
        }
      }

      // Choose where to go next. Until a road event has happened, prefer roads that cross known zones.
      const wantHub = !isHub(here) && (hpPct < 0.55 || run.resources.food < 4);
      let target = '';
      if (wantHub) {
        const prev = run.position.prevLocationId;
        target = prev && isHub(prev) ? prev : 'north';
      } else {
        const options = neighbours(here).filter((n) => !isHub(n) && n !== lastTarget);
        const riskOf = (n: string): number => {
          const road = run.world.roads.find((r) => (r.a === here && r.b === n) || (r.b === here && r.a === n));
          return (road?.segments ?? []).reduce((s, x) => s + (x.t1 - x.t0), 0);
        };
        const dangerOk = (n: string) => (locs.get(n)?.danger ?? 9) <= 1 + Math.floor(run.hero.level / 2);
        const pool = options.filter(dangerOk);
        const list = pool.length ? pool : options;
        list.sort((a, b) => (done.has('travel_zone_event') ? 0 : riskOf(b) - riskOf(a)) || (locs.get(a)?.danger ?? 0) - (locs.get(b)?.danger ?? 0));
        target = list[0] ?? neighbours(here)[0];
      }
      lastTarget = here;
      if (run.mode === 'plan') await post('plan', { open: false });
      const r = await post('travel', { to: target });
      assert(r.status === 200, `travel ${here} → ${target}: ${JSON.stringify(r.body)}`);
    }

    if (run.status === 'active') {
      // The step budget ran out: show where the hero got stuck, then end the run to try again.
      const tail = run.journal.slice(-6).map((e) => e.type).join(', ');
      console.log(`  ! run ${id} stuck: mode ${run.mode}, autoPause ${run.clock.autoPause}, paused ${run.clock.paused}, action ${run.action?.type ?? '-'}, at ${run.position.locationId}${run.position.edge ? ' (road)' : ''}, food ${run.resources.food}, hp ${run.hero.hp}; last events: ${tail}`);
      await post('abandon');
    }
    if (now().status === 'dead') {
      const died = events.concat(run.journal).find((e) => e.type === 'PlayerDied');
      assert(run.deathCause, 'a dead run has a cause');
      // Giving up a stuck run ends it, but only a real death counts for the milestone.
      if (run.deathCause !== 'abandoned') pass('death', `day ${run.clock.day}, cause ${run.deathCause}${died ? ', PlayerDied event' : ''}`);
      const after = await call('POST', `/runs/${id}/advance`, { minutes: 1 });
      assert(after.body.error?.code === 'run_over', 'a dead run rejects actions');
      for (const type of ['days', 'coupons', 'kills', 'clears']) {
        const board = await call('GET', `/leaderboard?type=${type}`);
        const row = board.body.entries.find((e) => e.login === login);
        assert(row, `the run appears on the ${type} board`);
        // The login, the season label and numbers only: no user id, no seed.
        assert(Object.keys(row).sort().join() === 'clearScore,clears,coupons,days,kills,login,rank,season', 'boards show only the login, the season and numbers');
        assert(row.season === board.body.season && !/seed/i.test(JSON.stringify(board.body)), 'a board is of the current season and names no seed');
      }
      pass('leaderboard', `login ${login} on all 4 boards (days / coupons / kills / clears)`);
    }
    const missing = MILESTONES.filter((m) => !done.has(m));
    if (missing.length) console.log(`  … run ${id} ended (${run.status}); still to see: ${missing.join(', ')}`);
  }

  const missing = MILESTONES.filter((m) => !done.has(m));
  assert(missing.length === 0, `milestones never reached: ${missing.join(', ')}`);
  console.log(`E2E OK: ${MILESTONES.length}/${MILESTONES.length} milestones, ${calls} API calls.`);
}

main()
  .then(() => finish(0))
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    return finish(1);
  });

async function finish(code: number): Promise<void> {
  server?.closeAllConnections();
  server?.close();
  await closeDb?.();
  process.exit(code);
}
