import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, it as vitestIt } from 'vitest';
import { loadSpecializations, validateSpecializations } from '../src/content/specializations';
import { seedFromFiles } from '../src/db/seed';
import { combatStrategies } from '../src/engine/combat/combat';
import { quieter } from '../src/engine/explore/noise';
import { grantXp } from '../src/engine/hero/leveling';
import { availableSpecializations, chooseSpecialization, pendingSpecialization } from '../src/engine/hero/specializations';
import { heroSheet } from '../src/engine/hero/stats';
import { Rng } from '../src/engine/rng';
import { buyPrice, doctorCost } from '../src/engine/run/prices';
import { CUSTOM_CLASS, type CombatState, type RollRecord, type RunState, type SpecializationCatalog } from '../src/engine/types';
import { buildRunView, type RunView } from '../src/engine/view';
import type { Repositories } from '../src/repo/interfaces';
import { createMemoryRepositories } from '../src/repo/memory';
import { createPrismaRepositories } from '../src/repo/prisma';
import { createServer } from '../src/server';
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from './db';
import { codeOf, content, ctxOf, engine, fastClock, makeContent } from './helpers';

const catalog = content.specializations!;
const CLASS_IDS = [...content.classes!.map((c) => c.id), CUSTOM_CLASS];

/** A new run of `classId` taken up to `level` the usual way (XP, then each level-up confirmed). */
function heroAt(classId: string, level: number, seed = 42): RunState {
  let run = engine.createRun(1, seed, undefined, classId === CUSTOM_CLASS ? undefined : classId);
  run.camps = [];
  run.units = [];
  while (run.hero.level < level) {
    grantXp(ctxOf(run), 100 * run.hero.level);
    run = engine.levelUp(run).run;
  }
  return run;
}

const pick = (run: RunState, ...ids: string[]): RunState => ids.reduce((r, id) => engine.chooseSpecialization(r, id).run, run);

describe('specializations: the file and its rules', () => {
  it('two per class at levels 4 and 8 for each of the six classes and the own allocation, all valid', () => {
    expect(catalog.levels).toEqual([4, 8]);
    expect(validateSpecializations(catalog, content.classes!)).toEqual([]);
    for (const classId of CLASS_IDS) {
      for (const level of catalog.levels) {
        expect(catalog.list.filter((s) => s.classId === classId && s.level === level), `${classId} ${level}`).toHaveLength(2);
      }
    }
    for (const s of catalog.list) {
      expect(s.label.uk.length * s.label.en.length * s.summary.uk.length * s.summary.en.length, s.id).toBeGreaterThan(0);
      // Small effects only: every number within the file's limit, and no characteristic is ever raised.
      for (const [key, value] of Object.entries(s.effects)) {
        expect(Math.abs(value), `${s.id} ${key}`).toBeLessThanOrEqual(catalog.limits[key as keyof typeof catalog.limits]!);
        expect(['str', 'dex', 'con', 'per', 'cha', 'attack']).not.toContain(key);
      }
    }
  });

  it('the validator refuses broken data', () => {
    const broken = (patch: (c: SpecializationCatalog) => void): string[] => {
      const c = structuredClone(catalog);
      patch(c);
      return validateSpecializations(c, content.classes!);
    };
    expect(broken((c) => (c.list[0].classId = 'wizard')).join()).toMatch(/unknown class wizard/);
    expect(broken((c) => (c.list[0].level = 5)).join()).toMatch(/not a level of choice/);
    expect(broken((c) => (c.list[0].effects = { meleeAttack: 2 })).join()).toMatch(/meleeAttack = 2/);
    expect(broken((c) => delete c.limits.meleeAttack).join()).toMatch(/has no limit/);
    expect(broken((c) => (c.list[0].effects = {})).join()).toMatch(/no effects/);
    expect(broken((c) => (c.list[1].id = c.list[0].id)).join()).toMatch(/duplicate id/);
    expect(broken((c) => (c.levels = [8, 4])).join()).toMatch(/ascend/);
    // `requires` must name the same class one level earlier, and every path must keep a choice of two.
    expect(broken((c) => (c.list.find((s) => s.id === 'melee_veteran')!.requires = 'quick_runner')).join()).toMatch(/another class/);
    expect(broken((c) => (c.list.find((s) => s.id === 'melee_veteran')!.requires = 'melee_breaker')).join()).toMatch(
      /melee at level 8 after melee_hardened offers 1/,
    );
    expect(loadSpecializations()).toEqual(catalog);
  });
});

describe('specializations: the pending choice and the pick', () => {
  it('reaching level 4 makes it pending (named in the LevelUp event), with the two of the hero class', () => {
    expect(pendingSpecialization(heroAt('quick', 3), content)).toBeNull();
    const run = heroAt('quick', 4);
    expect(run.journal.at(-1)).toMatchObject({ type: 'LevelUp', data: { level: 4, specialization: 4 } });
    expect(pendingSpecialization(run, content)).toBe(4);
    expect(availableSpecializations(run, content).map((s) => s.id)).toEqual(['quick_marksman', 'quick_runner']);
    const view = buildRunView(run, content);
    expect(view.hero).toMatchObject({ pendingSpecialization: 4, specializations: [] });
    // The own allocation gets the neutral set.
    expect(availableSpecializations(heroAt(CUSTOM_CLASS, 4), content).map((s) => s.id)).toEqual(['custom_seasoned', 'custom_alert']);
  });

  it('the pending choice does not block the game: the clock runs and the hero travels', () => {
    let run = heroAt('coward', 4);
    run = engine.setClock(run, { paused: false }).run;
    const before = run.elapsedMinutes;
    run = engine.advance(run, 5).run;
    expect(run.elapsedMinutes).toBe(before + 5);
    expect(pendingSpecialization(run, content)).toBe(4);
  });

  it('a pick is kept, announced and cleared from pending; level 8 then offers its own two', () => {
    let run = pick(heroAt('melee', 4), 'melee_breaker');
    expect(run.hero.specializations).toEqual(['melee_breaker']);
    expect(run.journal.at(-1)).toMatchObject({ type: 'SpecializationChosen', data: { id: 'melee_breaker', level: 4, next: null } });
    expect(pendingSpecialization(run, content)).toBeNull();
    while (run.hero.level < 8) {
      grantXp(ctxOf(run), 100 * run.hero.level);
      run = engine.levelUp(run).run;
    }
    expect(pendingSpecialization(run, content)).toBe(8);
    expect(availableSpecializations(run, content).map((s) => s.id)).toEqual(['melee_executioner', 'melee_veteran']);
    run = pick(run, 'melee_veteran');
    expect(run.hero.specializations).toEqual(['melee_breaker', 'melee_veteran']);
    expect(buildRunView(run, content).hero.pendingSpecialization).toBeNull();
  });

  it('a hero who skipped level 4 picks it first: the lowest pending level comes first', () => {
    const run = heroAt('tough', 8);
    expect(pendingSpecialization(run, content)).toBe(4);
    expect(codeOf(() => engine.chooseSpecialization(run, 'tough_unbreakable'))).toBe('specialization_wrong_level');
    expect(pendingSpecialization(pick(run, 'tough_ironhide'), content)).toBe(8);
  });

  it('refuses a second pick of a level, another class, an unknown id, a pick with nothing pending, after death', () => {
    const fresh = heroAt('sensitive', 4);
    const once = pick(fresh, 'sensitive_tracker');
    expect(codeOf(() => engine.chooseSpecialization(once, 'sensitive_locksmith'))).toBe('no_specialization_pending');
    expect(codeOf(() => engine.chooseSpecialization(once, 'sensitive_tracker'))).toBe('no_specialization_pending');
    expect(codeOf(() => engine.chooseSpecialization(fresh, 'coward_unseen'))).toBe('specialization_wrong_class');
    expect(codeOf(() => engine.chooseSpecialization(fresh, 'custom_alert'))).toBe('specialization_wrong_class');
    expect(codeOf(() => engine.chooseSpecialization(fresh, 'nope'))).toBe('unknown_specialization');
    expect(codeOf(() => engine.chooseSpecialization(heroAt('sensitive', 3), 'sensitive_tracker'))).toBe('no_specialization_pending');
    expect(codeOf(() => engine.chooseSpecialization(engine.abandon(fresh).run, 'sensitive_tracker'))).toBe('run_over');
    // A refused pick leaves the run as it was.
    expect(fresh.hero.specializations).toEqual([]);
  });

  it('`requires`: a level 8 specialization that develops one of level 4 needs it', () => {
    const tweaked = makeContent();
    const extra = { ...structuredClone(tweaked.specializations!.list.find((s) => s.id === 'quick_deadeye')!), id: 'quick_sniper', requires: 'quick_marksman' };
    tweaked.specializations!.list.push(extra);
    expect(validateSpecializations(tweaked.specializations!, tweaked.classes!)).toEqual([]);
    const runner = heroAt('quick', 8);
    runner.hero.specializations = ['quick_runner'];
    const ctx = ctxOf(runner, tweaked);
    expect(availableSpecializations(runner, tweaked).map((s) => s.id)).toEqual(['quick_deadeye', 'quick_first']);
    expect(codeOf(() => chooseSpecialization(ctx, 'quick_sniper'))).toBe('specialization_requires');
    const marksman = heroAt('quick', 8);
    marksman.hero.specializations = ['quick_marksman'];
    expect(availableSpecializations(marksman, tweaked).map((s) => s.id)).toEqual(['quick_deadeye', 'quick_first', 'quick_sniper']);
    chooseSpecialization(ctxOf(marksman, tweaked), 'quick_sniper');
    expect(marksman.hero.specializations).toEqual(['quick_marksman', 'quick_sniper']);
  });

  it('class characteristics and start kits stay as they were', () => {
    const before = heroAt('charismatic', 4, 7);
    const run = pick(before, 'charismatic_dealer');
    expect(run.hero.stats).toEqual(before.hero.stats);
    expect(run.inventory).toEqual(before.inventory);
    expect(heroSheet(run, content).stats).toEqual(heroSheet(before, content).stats);
    expect(heroSheet(run, content).maxHp).toBe(heroSheet(before, content).maxHp);
  });
});

describe('specializations: effects through the stat layers', () => {
  it('a layer of its own on the hero sheet; the bonuses are the effects', () => {
    const run = pick(heroAt('quick', 8), 'quick_runner', 'quick_first');
    const sheet = heroSheet(run, content);
    expect(sheet.layers.filter((l) => l.source === 'spec').map((l) => l.id)).toEqual(['quick_runner', 'quick_first']);
    expect(sheet.bonuses).toMatchObject({ escape: 2, initiative: 2, stealth: 1, rangedAttack: 0 });
    expect(buildRunView(run, content).hero.bonuses).toEqual(sheet.bonuses);
  });

  const enemyOf = (ac: number): CombatState['enemy'] => ({
    templateId: 'gnasher',
    kind: 'mutants',
    level: 4,
    hp: 999,
    maxHp: 999,
    ac,
    attackBonus: 0,
    damageDice: '1d4',
    damageBonus: 0,
    fleeDc: 15,
    xp: 0,
    icon: 'enemy',
  });

  /** One melee blow of the map combat with a fixed seed against armor `ac`. */
  function blow(run: RunState, seed: number, ac: number): RollRecord {
    const combat: CombatState = {
      enemy: enemyOf(ac),
      round: 1,
      playerFirst: true,
      aim: false,
      defend: false,
      offBalance: false,
      enemyBonusNext: 0,
      log: [],
      origin: 'camp',
      unitId: null,
      returnMode: 'plan',
      after: null,
    };
    combatStrategies.melee.execute({ ctx: ctxOf(run), rng: new Rng(seed), combat, sheet: heroSheet(run, content) });
    return combat.log.at(-1)!;
  }

  /** The first seed whose first d20 is `want(d20)`. */
  const seedWhere = (want: (d20: number) => boolean): number => {
    for (let seed = 1; ; seed++) if (want(new Rng(seed).d(20))) return seed;
  };

  it('+1 to melee turns a miss by one into a hit with the same roll (deterministic fixture)', () => {
    const plain = heroAt('melee', 4);
    const breaker = pick(heroAt('melee', 4), 'melee_breaker');
    const seed = seedWhere((d) => d > 1 && d < 19);
    const total = blow(plain, seed, 99).total;
    const miss = blow(plain, seed, total + 1);
    const hit = blow(breaker, seed, total + 1);
    expect(miss.d20).toBe(hit.d20);
    expect([miss.total, miss.degree]).toEqual([total, 'failure']);
    expect([hit.total, hit.degree]).toEqual([total + 1, 'success']);
    expect(hit.parts).toContainEqual({ key: 'spec', value: 1 });
  });

  it('the critical range: a natural 19 counts as a 20 for the Executioner only', () => {
    const veteran = pick(heroAt('melee', 8), 'melee_hardened', 'melee_veteran');
    const executioner = pick(heroAt('melee', 8), 'melee_hardened', 'melee_executioner');
    const seed = seedWhere((d) => d === 19);
    const total = blow(veteran, seed, 99).total;
    expect(blow(veteran, seed, total).degree).toBe('success');
    expect(blow(executioner, seed, total).degree).toBe('crit_success');
  });

  it('prices, the doctor and the noise follow their bonuses', () => {
    const plain = heroAt('charismatic', 4);
    const dealer = pick(heroAt('charismatic', 4), 'charismatic_dealer');
    const stock = content.hubs.get('north')!.stock[0].id;
    expect(buyPrice(dealer, content, 'north', stock)!).toBeLessThanOrEqual(buyPrice(plain, content, 'north', stock)!);
    plain.hero.hp = 1;
    dealer.hero.hp = 1;
    expect(doctorCost(dealer, content)).toBeLessThan(doctorCost(plain, content));
    const locksmith = pick(heroAt('sensitive', 4), 'sensitive_locksmith');
    expect([quieter(locksmith, content, 6), quieter(locksmith, content, 0)]).toEqual([5, 0]);
    expect(quieter(heroAt('sensitive', 4), content, 6)).toBe(6);
  });
});

// ---------- HTTP ----------

interface ApiBody {
  token: string;
  run: RunView;
  error: { code: string };
  classId: string;
  pending: number | null;
  available: { id: string }[];
  chosen: { id: string }[];
}

let pgDb: TestDatabase | null = null;

describe.each<[string, () => Promise<Repositories>, () => Promise<void>, boolean]>([
  [
    'prisma (PostgreSQL)',
    async () => {
      pgDb = await createTestDatabase('specs');
      await seedFromFiles(pgDb.db);
      return createPrismaRepositories(pgDb.db);
    },
    async () => pgDb?.drop(),
    TEST_DATABASE_URL !== null,
  ],
  ['memory', async () => createMemoryRepositories(), async () => {}, true],
])('specializations API with %s repositories', (_name, makeRepos, dropRepos, enabled) => {
  const test = enabled ? vitestIt : vitestIt.skip;
  let server: Server;
  let repos: Repositories;
  let base = '';
  let token = '';
  const call = async (method: 'GET' | 'POST', path: string, body?: unknown) => {
    const res = await fetch(`${base}/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as ApiBody };
  };

  beforeAll(async () => {
    if (!enabled) return;
    repos = await makeRepos();
    const app = await createServer(repos, { jwtSecret: 'test', now: fastClock() });
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    base = `http://localhost:${(server.address() as AddressInfo).port}`;
  }, 60_000);

  afterAll(async () => {
    if (!enabled) return;
    server?.closeAllConnections();
    server?.close();
    await dropRepos();
  });

  test('lists, picks once, refuses the rest, and keeps the pick', async () => {
    token = (await call('POST', '/auth/register', { login: 'spec_tester', password: 'secret123' })).body.token;
    const id = (await call('POST', '/runs', { classId: 'quick' })).body.run.id;
    expect((await call('GET', `/runs/${id}/specializations`)).body).toEqual({ classId: 'quick', pending: null, available: [], chosen: [] });
    expect((await call('POST', `/runs/${id}/specialization`, { id: 'quick_runner' })).body.error.code).toBe('no_specialization_pending');

    // Level 4 straight in the store (the levelling itself is the engine tests' business).
    const stored = (await repos.runs.findById(id))!;
    stored.hero.level = 4;
    await repos.runs.save(stored);
    const list = await call('GET', `/runs/${id}/specializations`);
    expect(list.body.pending).toBe(4);
    expect(list.body.available.map((s) => s.id)).toEqual(['quick_marksman', 'quick_runner']);
    expect((await call('GET', '/runs/current')).body.run.hero.pendingSpecialization).toBe(4);

    expect((await call('POST', `/runs/${id}/specialization`, {})).status).toBe(400);
    expect((await call('POST', `/runs/${id}/specialization`, { id: 'quick_runner', extra: 1 })).status).toBe(400);
    const unknown = await call('POST', `/runs/${id}/specialization`, { id: 'nope' });
    expect([unknown.status, unknown.body.error.code]).toEqual([400, 'unknown_specialization']);
    const other = await call('POST', `/runs/${id}/specialization`, { id: 'coward_unseen' });
    expect([other.status, other.body.error.code]).toEqual([409, 'specialization_wrong_class']);

    const chosen = await call('POST', `/runs/${id}/specialization`, { id: 'quick_runner' });
    expect(chosen.status).toBe(200);
    expect(chosen.body.run.hero).toMatchObject({ specializations: ['quick_runner'], pendingSpecialization: null });
    expect(chosen.body.run.hero.bonuses.escape).toBe(2);
    const again = await call('POST', `/runs/${id}/specialization`, { id: 'quick_marksman' });
    expect([again.status, again.body.error.code]).toEqual([409, 'no_specialization_pending']);

    // Saved: a fresh read of the run has it.
    expect((await call('GET', '/runs/current')).body.run.hero.specializations).toEqual(['quick_runner']);
    expect((await call('GET', `/runs/${id}/specializations`)).body).toMatchObject({ pending: null, available: [], chosen: [{ id: 'quick_runner' }] });
  });
});

it('runs made before specializations read as none chosen', () => {
  const old = heroAt('melee', 4);
  delete (old.hero as Partial<RunState['hero']>).specializations;
  expect(pendingSpecialization(old, content)).toBe(4);
  expect(heroSheet(old, content).bonuses.meleeAttack).toBe(0);
  expect(engine.chooseSpecialization(old, 'melee_breaker').run.hero.specializations).toEqual(['melee_breaker']);
});
