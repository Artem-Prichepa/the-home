import fs from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, it as vitestIt } from 'vitest';
import { bestiaryFileSchema, classesFileSchema, loadBestiary, loadClasses, validateBestiary, validateClasses } from '../src/content/classes';
import { SERVER_ROOT } from '../src/config';
import { seedFromFiles } from '../src/db/seed';
import { compareGear, type GearComparison } from '../src/engine/hero/gear';
import { classAllocation } from '../src/engine/hero/leveling';
import { heroSheet } from '../src/engine/hero/stats';
import { CREATURE_KINDS, CUSTOM_CLASS, STATS, type Bestiary, type ClassDef, type RunState } from '../src/engine/types';
import type { RunView } from '../src/engine/view';
import type { Repositories } from '../src/repo/interfaces';
import { createMemoryRepositories } from '../src/repo/memory';
import { createPrismaRepositories } from '../src/repo/prisma';
import { createServer } from '../src/server';
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from './db';
import { codeOf, content, engine, makeRun } from './helpers';

const CONTENT_DIR = path.join(SERVER_ROOT, 'content');
const CLIENT = path.resolve(SERVER_ROOT, '..', 'client');
const ICONS = new Set(JSON.parse(fs.readFileSync(path.join(CLIENT, 'src', 'assets', 'icons', 'manifest.json'), 'utf8')) as string[]);
const h = content.balance.hero;
const classes = content.classes!;
const bestiary = content.bestiary!;

const classOf = (id: string): ClassDef => classes.find((c) => c.id === id)!;
const withClass = (patch: Partial<ClassDef>): ClassDef => ({ ...structuredClone(classOf('melee')), ...patch });

describe('classes: the file and its rules', () => {
  it('six classes, read from classes.json, all valid against the content', () => {
    expect(classes.map((c) => c.id)).toEqual(['melee', 'quick', 'coward', 'tough', 'sensitive', 'charismatic']);
    expect(validateClasses(classes, content)).toEqual([]);
    expect(loadClasses(CONTENT_DIR)).toEqual(classes);
  });

  it('every class: strong and weak side, at most the own free points, start limits, known items, uk+en texts', () => {
    expect(h.freePoints).toBe(6);
    for (const c of classes) {
      const alloc = classAllocation(c, content);
      const spent = STATS.reduce((sum, s) => sum + alloc[s], 0);
      expect(spent, c.id).toBeLessThanOrEqual(h.freePoints);
      expect(STATS.some((s) => alloc[s] > 0), c.id).toBe(true);
      expect(STATS.some((s) => alloc[s] < 0), c.id).toBe(true);
      for (const s of STATS) expect(c.stats[s]).toBeGreaterThanOrEqual(h.minStartStat);
      for (const s of STATS) expect(c.stats[s]).toBeLessThanOrEqual(h.maxStartStat);
      for (const item of c.startItems) expect(content.items.has(item.id), `${c.id}: ${item.id}`).toBe(true);
      expect(c.portrait).toBe(`/art/classes/${c.id}.webp`);
      for (const t of [c.label, c.description]) {
        expect(t.uk.trim().length).toBeGreaterThan(0);
        expect(t.en.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('class cards: call signs unique and never a class name; the Bruiser is «Глиба»; strengths and weaknesses listed', () => {
    expect(classOf('tough').nickname.uk).toBe('Глиба');
    const nicks = classes.flatMap((c) => [c.nickname.uk, c.nickname.en].map((t) => t.toLocaleLowerCase()));
    expect(new Set(nicks).size).toBe(nicks.length);
    const labels = new Set(classes.flatMap((c) => [c.label.uk, c.label.en].map((t) => t.toLocaleLowerCase())));
    for (const n of nicks) expect(labels.has(n), n).toBe(false);
    for (const c of classes) {
      expect(c.nickname.uk.length).toBeLessThanOrEqual(24);
      expect(c.strengths.length).toBeGreaterThanOrEqual(1);
      expect(c.strengths.length).toBeLessThanOrEqual(4);
      expect(c.weaknesses.length).toBeGreaterThanOrEqual(1);
      expect(c.weaknesses.length).toBeLessThanOrEqual(3);
    }
  });

  it('the presets differ: no two classes have the same characteristics', () => {
    const keys = classes.map((c) => STATS.map((s) => c.stats[s]).join(','));
    expect(new Set(keys).size).toBe(classes.length);
  });

  it('the validator names each broken rule', () => {
    const errors = (c: ClassDef) => validateClasses([c], content).join('\n');
    expect(errors(withClass({ id: CUSTOM_CLASS, portrait: '/art/classes/custom.webp' }))).toMatch(/own allocation/);
    expect(errors(withClass({ stats: { str: 14, dex: 10, con: 10, per: 10, cha: 8 } }))).toMatch(/str 14 outside/);
    expect(errors(withClass({ stats: { str: 13, dex: 13, con: 11, per: 10, cha: 10 } }))).toMatch(/spends 7 points.*no weak side/s);
    expect(errors(withClass({ stats: { str: 9, dex: 10, con: 10, per: 10, cha: 10 } }))).toMatch(/no strong side/);
    expect(errors(withClass({ startItems: [{ id: 'golden_spoon', qty: 1 }] }))).toMatch(/unknown start item golden_spoon/);
    expect(errors(withClass({ portrait: '/art/melee.png' }))).toMatch(/portrait must be/);
    expect(validateClasses([classOf('melee'), classOf('melee')], content).join()).toMatch(/listed twice/);
    expect(errors(withClass({ strengths: [] }))).toMatch(/no strengths/);
    expect(errors(withClass({ weaknesses: [] }))).toMatch(/no weaknesses/);
    const named = withClass({ nickname: { uk: 'Трус', en: 'Sledge' } });
    expect(validateClasses([named, classOf('coward')], content).join()).toMatch(/call sign "трус" is the name of a class/);
    const twin = { ...structuredClone(classOf('quick')), nickname: { uk: 'кувалда', en: 'Dash' } };
    expect(validateClasses([classOf('melee'), twin], content).join()).toMatch(/call sign "кувалда" is also the one of melee/);
  });

  it('the schema refuses a broken file shape', () => {
    const file = JSON.parse(fs.readFileSync(path.join(CONTENT_DIR, 'classes.json'), 'utf8')) as { classes: Record<string, unknown>[] };
    expect(classesFileSchema.safeParse(file).success).toBe(true);
    const broken = (patch: Record<string, unknown>) => ({ ...file, classes: [{ ...file.classes[0], ...patch }] });
    expect(classesFileSchema.safeParse(broken({ id: 'Melee!' })).success).toBe(false);
    expect(classesFileSchema.safeParse(broken({ label: { uk: 'Боєць' } })).success).toBe(false);
    expect(classesFileSchema.safeParse(broken({ stats: { str: 12 } })).success).toBe(false);
    expect(classesFileSchema.safeParse(broken({ luck: 3 })).success).toBe(false);
    expect(classesFileSchema.safeParse(broken({ nickname: { uk: 'Дуже-дуже довгий позивний', en: 'X' } })).success).toBe(false);
    expect(classesFileSchema.safeParse(broken({ strengths: [] })).success).toBe(false);
    const five = Array.from({ length: 5 }, () => ({ uk: 'а', en: 'a' }));
    expect(classesFileSchema.safeParse(broken({ strengths: five })).success).toBe(false);
    expect(classesFileSchema.safeParse(broken({ weaknesses: five.slice(0, 4) })).success).toBe(false);
    expect(classesFileSchema.safeParse(broken({ nickname: undefined })).success).toBe(false);
    expect(classesFileSchema.safeParse({ version: 2, classes: file.classes }).success).toBe(false);
  });
});

describe('classes: a new run', () => {
  it('a class fills the same allocation as the own one, adds its items on top of the common ones', () => {
    for (const c of classes) {
      const run = engine.createRun(1, 7, undefined, c.id);
      expect(run.hero.stats, c.id).toEqual(c.stats);
      expect(run.misc.classId).toBe(c.id);
      // The same run as the own allocation with the same numbers, apart from the class's items and id.
      const own = engine.createRun(1, 7, classAllocation(c, content));
      expect(run.hero.hp).toBe(own.hero.hp);
      expect(run.hero.hp).toBe(heroSheet(run, content).maxHp);
      // Food is not carried as an item: it goes to the food counter, like any food the hero picks up.
      const extra: Record<string, number> = {};
      let food = 0;
      for (const item of c.startItems) {
        const def = content.items.get(item.id)!;
        if (def.type === 'food') food += (def.food ?? 1) * item.qty;
        else extra[item.id] = (extra[item.id] ?? 0) + item.qty;
      }
      for (const [id, qty] of Object.entries(extra)) expect(run.inventory[id] ?? 0, `${c.id}: ${id}`).toBe((own.inventory[id] ?? 0) + qty);
      expect(run.food, c.id).toBe(own.food + food);
    }
  });

  it('`custom` and no class are the own allocation; errors for an unknown class and a class with stats', () => {
    const own = engine.createRun(1, 7, { str: 3, dex: 3 }, CUSTOM_CLASS);
    expect(own.hero.stats).toEqual({ str: 13, dex: 13, con: 10, per: 10, cha: 10 });
    expect(own.misc.classId).toBe(CUSTOM_CLASS);
    expect(engine.createRun(1, 7).misc.classId).toBe(CUSTOM_CLASS);
    expect(codeOf(() => engine.createRun(1, 7, undefined, 'wizard'))).toBe('unknown_class');
    expect(codeOf(() => engine.createRun(1, 7, { str: 1 }, 'melee'))).toBe('stats_with_class');
    // All-zero stats are no allocation at all.
    expect(engine.createRun(1, 7, { str: 0 }, 'melee').hero.stats).toEqual(classOf('melee').stats);
  });

  it('every hero, a class or the own allocation, starts with a weapon in hand, 10+ rounds for a firearm, and the common rations and medkit', () => {
    const base = content.balance.start.items as Record<string, number>;
    expect(base).toMatchObject({ knife: 1, ration: 2, medkit: 1, bandage: 1, camp_kit: 1, ammo_light: 20 });
    const rationFood = content.items.get('ration')!.food!;
    for (const id of [...classes.map((c) => c.id), CUSTOM_CLASS]) {
      const run = engine.createRun(1, 7, id === CUSTOM_CLASS ? { str: 3, dex: 3 } : undefined, id);
      const weapon = content.items.get(run.equipment.weapon ?? '');
      expect(weapon?.type, id).toBe('weapon');
      if (weapon!.weapon!.cls === 'ranged') expect(run.inventory[weapon!.weapon!.ammo!] ?? 0, id).toBeGreaterThanOrEqual(10);
      expect(content.items.get(run.equipment.armor ?? '')?.type, id).toBe('armor');
      // Rations are eaten into the food counter at once: the common food plus 2 rations at least.
      expect(run.food, id).toBeGreaterThanOrEqual(content.balance.start.food + 2 * rationFood);
      expect(run.inventory.medkit ?? 0, id).toBeGreaterThanOrEqual(1);
      expect(run.inventory.knife, id).toBe(1);
      expect(run.coupons, id).toBeGreaterThanOrEqual(content.balance.start.coupons);
      // Every melee weapon a hero holds can be put in hand: it is a known weapon item.
      for (const item of Object.keys(run.inventory)) expect(content.items.has(item), `${id}: ${item}`).toBe(true);
    }
    // startItems name only known items, and none repeats the common kit's knife, medkit or rations.
    for (const c of classes) {
      for (const i of c.startItems) expect(content.items.has(i.id), `${c.id}: ${i.id}`).toBe(true);
      expect(c.startItems.filter((i) => ['knife', 'medkit', 'camp_kit'].includes(i.id)), c.id).toEqual([]);
    }
  });

  it('the class kits: the Breaker holds the sledgehammer (the pistol in the bag), the Bruiser wears the vest, the Talker has 25 more chits', () => {
    const melee = engine.createRun(1, 7, undefined, 'melee');
    expect(melee.equipment.weapon).toBe('sledgehammer');
    expect(melee.inventory).toMatchObject({ pistol_worn: 1, crowbar: 1, ammo_light: 20, knife: 1 });
    expect(melee.inventory.worn_hatchet).toBeUndefined();
    // Hero → Gear: the pistol from the bag goes in hand, the sledgehammer back into the bag (and the other way round).
    let swapped = engine.equip(melee, 'weapon', 'pistol_worn').run;
    expect([swapped.equipment.weapon, swapped.inventory.sledgehammer, swapped.inventory.pistol_worn]).toEqual(['pistol_worn', 1, undefined]);
    swapped = engine.equip(swapped, 'weapon', 'crowbar').run;
    expect([swapped.equipment.weapon, swapped.inventory.crowbar, swapped.inventory.pistol_worn]).toEqual(['crowbar', undefined, 1]);
    const tough = engine.createRun(1, 7, undefined, 'tough');
    expect([tough.equipment.weapon, tough.equipment.armor, tough.inventory.crowbar]).toEqual(['pistol_worn', 'vest', 1]);
    expect(tough.inventory.jacket).toBeUndefined();
    expect(engine.createRun(1, 7, undefined, 'quick').inventory).toMatchObject({ ammo_light: 30, bandage: 2 });
    expect(engine.createRun(1, 7, undefined, 'charismatic').coupons).toBe(content.balance.start.coupons + 25);
    expect(engine.createRun(1, 7, undefined, 'sensitive').inventory).toMatchObject({ tools: 1, lantern: 1 });
    // The new melee weapons: the sledgehammer heavy and two-handed, the crowbar a little above the knife.
    expect(content.items.get('sledgehammer')!.weapon).toMatchObject({ cls: 'melee', damageDice: '1d12' });
    expect(content.items.get('crowbar')!.weapon).toMatchObject({ cls: 'melee', damageDice: '1d8' });
    const weapons = JSON.parse(fs.readFileSync(path.join(CONTENT_DIR, 'weapons.json'), 'utf8')) as { id: string; tags: string[]; damageDice: string; potency: number; price: number }[];
    expect(weapons.find((w) => w.id === 'sledgehammer')!.tags).toEqual(['melee', 'heavy']);
    expect(weapons.find((w) => w.id === 'hatchet')).toMatchObject({ damageDice: '1d10', potency: 1, price: 120 });
  });

  it('the validator refuses a kit without a weapon, a firearm short of rounds, unknown gear or a thin common kit', () => {
    const melee = classOf('melee');
    expect(validateClasses([melee], content)).toEqual([]);
    expect(validateClasses([{ ...melee, startWeapon: 'bandage' }], content).join()).toMatch(/not a weapon/);
    expect(validateClasses([{ ...melee, startWeapon: 'nothing' }], content).join()).toMatch(/not a weapon/);
    expect(validateClasses([{ ...melee, startArmor: 'knife' }], content).join()).toMatch(/not armour/);
    expect(validateClasses([{ ...melee, startItems: [{ id: 'nothing', qty: 1 }] }], content).join()).toMatch(/unknown start item nothing/);
    const thin = { ...content, balance: { ...content.balance, start: { ...content.balance.start, items: { ammo_light: 5, ration: 1, bandage: 1, camp_kit: 1, knife: 1 } } } } as typeof content;
    const problems = validateClasses([classOf('sensitive')], thin).join('\n');
    expect(problems).toMatch(/5 rounds for pistol_worn, need 10/);
    expect(problems).toMatch(/fewer than 2 rations/);
    expect(problems).toMatch(/fewer than 1 medkits/);
  });

  it('the Bruiser: dexterity 10 and perception 11, still the most health and the slowest of the classes', () => {
    expect(classOf('tough').stats).toEqual({ str: 13, dex: 10, con: 13, per: 11, cha: 9 });
    expect(validateClasses([classOf('tough')], content)).toEqual([]);
    const hp = (id: string) => heroSheet(engine.createRun(1, 7, undefined, id), content).maxHp;
    for (const c of classes) if (c.id !== 'tough') expect(hp('tough'), c.id).toBeGreaterThan(hp(c.id));
    for (const c of classes) if (c.id !== 'tough') expect(classOf('tough').stats.dex, c.id).toBeLessThan(c.stats.dex);
  });

  it('the class shows in the run view', async () => {
    const { buildRunView } = await import('../src/engine/view');
    expect(buildRunView(engine.createRun(1, 7, undefined, 'tough'), content).hero.classId).toBe('tough');
    const old = engine.createRun(1, 7);
    delete old.misc.classId; // a run saved before classes
    expect(buildRunView(old, content).hero.classId).toBeNull();
  });
});

describe('bestiary', () => {
  it('read from bestiary.json; every enemy of the game is described with its faction and icon', () => {
    expect(loadBestiary(CONTENT_DIR)).toEqual(bestiary);
    expect(validateBestiary(bestiary, content)).toEqual([]);
    for (const e of content.enemies) {
      const c = bestiary.creatures.find((x) => x.id === e.id)!;
      expect(c.kind).toBe(e.kind === 'mutants' ? 'monster' : e.kind === 'mercs' ? 'neutral' : 'friendly');
      expect(c.icon).toBe(e.icon);
    }
  });

  it('all three kinds explained and used; icons exist; all texts in uk and en', () => {
    expect(Object.keys(bestiary.kinds).sort()).toEqual([...CREATURE_KINDS].sort());
    for (const k of CREATURE_KINDS) expect(bestiary.creatures.some((c) => c.kind === k), k).toBe(true);
    const texts = [
      ...Object.values(bestiary.kinds).flatMap((k) => [k.label, k.description]),
      ...bestiary.creatures.flatMap((c) => [c.label, c.description, c.behavior]),
    ];
    for (const t of texts) {
      expect(t.uk.trim().length).toBeGreaterThan(0);
      expect(t.en.trim().length).toBeGreaterThan(0);
    }
    for (const c of bestiary.creatures) expect(ICONS.has(c.icon), `${c.id}: ${c.icon}`).toBe(true);
  });

  it('the names match what the client already shows for the enemies', () => {
    for (const lang of ['uk', 'en'] as const) {
      const world = JSON.parse(fs.readFileSync(path.join(CLIENT, 'src', 'locales', lang, 'world.json'), 'utf8')) as {
        enemies: Record<string, string>;
      };
      for (const e of content.enemies) expect(bestiary.creatures.find((c) => c.id === e.id)!.label[lang], `${lang} ${e.id}`).toBe(world.enemies[e.id]);
    }
  });

  it('the validator and the schema refuse broken data', () => {
    const missing: Bestiary = { ...bestiary, creatures: bestiary.creatures.filter((c) => c.id !== 'nester') };
    expect(validateBestiary(missing, content).join()).toMatch(/enemy nester is not described/);
    const wrong: Bestiary = {
      ...bestiary,
      creatures: bestiary.creatures.map((c) => (c.id === 'gnasher' ? { ...c, kind: 'friendly' as const, icon: 'enemy_merc' } : c)),
    };
    expect(validateBestiary(wrong, content).join('\n')).toMatch(/gnasher: kind friendly.*\n.*gnasher: icon enemy_merc/);
    const twice: Bestiary = { ...bestiary, creatures: [...bestiary.creatures, bestiary.creatures[0]!] };
    expect(validateBestiary(twice, content).join()).toMatch(/listed twice/);
    const file = JSON.parse(fs.readFileSync(path.join(CONTENT_DIR, 'bestiary.json'), 'utf8')) as Record<string, unknown>;
    expect(bestiaryFileSchema.safeParse(file).success).toBe(true);
    expect(bestiaryFileSchema.safeParse({ ...file, kinds: { monster: (file.kinds as Record<string, unknown>).monster } }).success).toBe(false);
    const creatures = file.creatures as Record<string, unknown>[];
    expect(bestiaryFileSchema.safeParse({ ...file, creatures: [{ ...creatures[0], kind: 'boss' }] }).success).toBe(false);
  });
});

describe('equipment: on pause and compared', () => {
  const paused = (): RunState => {
    const run = makeRun({ empty: true });
    run.paused = true;
    return run;
  };

  it('on pause a slot swap is done at once and takes its minutes of game time', () => {
    let run = paused();
    run.inventory.knife = 1;
    const before = run.elapsedMinutes;
    run = engine.equip(run, 'weapon', 'knife').run;
    expect(run.action).toBeNull();
    expect(run.equipment.weapon).toBe('knife');
    expect(run.inventory.pistol_worn).toBe(1);
    expect(run.inventory.knife).toBeUndefined();
    expect(run.elapsedMinutes).toBe(before + content.balance.actions.equipMinutes);
    expect(run.paused).toBe(true);
    // The next change does not wait for the clock either: taking the armor off, then putting it back.
    run = engine.equip(run, 'armor', null).run;
    expect([run.equipment.armor, run.inventory.jacket]).toEqual([null, 1]);
    run = engine.equip(run, 'armor', 'jacket').run;
    expect(run.equipment.armor).toBe('jacket');
  });

  it('with the clock running nothing changed: the swap waits for its minutes', () => {
    let run = makeRun({ empty: true });
    run.inventory.knife = 1;
    run = engine.equip(run, 'weapon', 'knife').run;
    expect(run.action?.type).toBe('equip');
    expect(run.equipment.weapon).toBe('pistol_worn');
  });

  it('the same refusals as before on pause', () => {
    const run = paused();
    // Every hero starts with a knife (balance.start.items), not with a hatchet.
    expect(codeOf(() => engine.equip(run, 'weapon', 'hatchet'))).toBe('not_enough_items');
    expect(codeOf(() => engine.equip(run, 'artifact2', 'echo_ember'))).toBe('slot_locked');
    expect(codeOf(() => engine.equip(run, 'armor', 'knife'))).toBe('wrong_slot');
    expect(codeOf(() => engine.equip(run, 'artifact1', null))).toBe('slot_empty');
  });

  it('compare: the delta of the sheet numbers, by the game\'s own layers; the run is not changed', () => {
    const run = makeRun({ empty: true });
    const copy = structuredClone(run);
    const knot = compareGear(run, content, 'artifact1', 'echo_knot');
    expect(knot.current).toBeNull();
    expect(knot.candidate?.id).toBe('echo_knot');
    expect(knot.delta.ac).toBe(2);
    expect(knot.delta.stats.per).toBe(-1);
    expect(knot.delta.stats.str).toBe(0);
    expect(knot.after.ac - knot.before.ac).toBe(knot.delta.ac);
    expect(run).toEqual(copy);

    const ember = compareGear(run, content, 'artifact1', 'echo_ember');
    expect([ember.delta.stats.con, ember.delta.hungerPct]).toEqual([1, 25]);
    expect(ember.delta.maxHp).toBe(heroSheet({ ...run, hero: { ...run.hero, stats: { ...run.hero.stats, con: run.hero.stats.con + 1 } } }, content).maxHp - ember.before.maxHp);
  });

  it('compare: armor uses the Dex cap and the strength requirement (str 10 for a vest that needs 11)', () => {
    const run = makeRun({ empty: true });
    run.hero.stats.dex = 13; // mod +3: the jacket (cap 5) counts it all, the vest (cap 3) too
    const vest = compareGear(run, content, 'armor', 'vest');
    expect(vest.current?.id).toBe('jacket');
    const after = heroSheet({ ...run, equipment: { ...run.equipment, armor: 'vest' } }, content);
    const before = heroSheet(run, content);
    expect(vest.delta.ac).toBe(after.ac - before.ac);
    expect(vest.delta.dexPenalty).toBe(after.dexPenalty - before.dexPenalty);
    expect(vest.delta.dexPenalty).toBeGreaterThan(0); // str 10 < 11: the vest costs Dex
    const plated = compareGear(run, content, 'armor', 'plated');
    expect(plated.delta.ac).toBe(heroSheet({ ...run, equipment: { ...run.equipment, armor: 'plated' } }, content).ac - before.ac);
    // Taking the armor off.
    const off = compareGear(run, content, 'armor', null);
    expect(off.candidate).toBeNull();
    expect(off.delta.ac).toBe(-1);
  });

  it('compare: unknown slot, wrong type, locked slot, unknown item', () => {
    const run = makeRun({ empty: true });
    expect(codeOf(() => compareGear(run, content, 'hat', 'jacket'))).toBe('bad_slot');
    expect(codeOf(() => compareGear(run, content, 'armor', 'knife'))).toBe('wrong_slot');
    expect(codeOf(() => compareGear(run, content, 'artifact3', 'echo_knot'))).toBe('slot_locked');
    expect(codeOf(() => compareGear(run, content, 'weapon', 'laser'))).toBe('unknown_item');
    // The item need not be owned: a trader's goods compare too.
    expect(compareGear(run, content, 'weapon', 'rifle_long').candidate?.id).toBe('rifle_long');
  });
});

// ---------- HTTP ----------

interface Body {
  token: string;
  run: RunView;
  error: { code: string };
  classes: ClassDef[];
  custom: { id: string; freePoints: number; baseStat: number; minStartStat: number; maxStartStat: number };
  kinds: Bestiary['kinds'];
  creatures: Bestiary['creatures'];
}

let pgDb: TestDatabase | null = null;

describe.each<[string, () => Promise<Repositories>, () => Promise<void>, boolean]>([
  ['memory', async () => createMemoryRepositories(), async () => {}, true],
  [
    'prisma (PostgreSQL)',
    async () => {
      pgDb = await createTestDatabase('classes');
      await seedFromFiles(pgDb.db);
      return createPrismaRepositories(pgDb.db);
    },
    async () => pgDb?.drop(),
    TEST_DATABASE_URL !== null,
  ],
])('classes, bestiary and gear compare over HTTP: %s', (_name, makeRepos, dropRepos, enabled) => {
  const test = enabled ? vitestIt : vitestIt.skip;
  let server: Server;
  let base = '';
  let token = '';
  const call = async (method: string, p: string, body?: unknown): Promise<{ status: number; body: Body }> => {
    const res = await fetch(`${base}/api${p}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Body };
  };

  beforeAll(async () => {
    if (!enabled) return;
    const app = await createServer(await makeRepos(), { jwtSecret: 'test' });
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

  test('the catalogs need a token and answer with the file data', async () => {
    expect((await call('GET', '/classes')).status).toBe(401);
    expect((await call('GET', '/bestiary')).status).toBe(401);
    token = (await call('POST', '/auth/register', { login: 'classy', password: 'secret123' })).body.token;
    const cls = await call('GET', '/classes');
    expect(cls.status).toBe(200);
    expect(cls.body.classes).toEqual(classes);
    expect(cls.body.custom).toEqual({ id: 'custom', freePoints: 6, baseStat: 10, minStartStat: 8, maxStartStat: 13 });
    // The card fields, in both languages, for every class.
    type Text = { uk: string; en: string };
    const filled = (t: Text) => t.uk.trim().length > 0 && t.en.trim().length > 0;
    for (const c of cls.body.classes as (ClassDef & Record<string, unknown>)[]) {
      for (const t of [c.nickname, c.tagline, c.summary, ...c.strengths, ...c.weaknesses]) expect(filled(t), c.id).toBe(true);
      expect(c.strengths.length, c.id).toBeGreaterThan(0);
      expect(c.weaknesses.length, c.id).toBeGreaterThan(0);
    }
    const best = await call('GET', '/bestiary');
    expect(best.body.kinds).toEqual(bestiary.kinds);
    expect(best.body.creatures).toEqual(bestiary.creatures);
  });

  test('a run with a class; errors leave the current run alone; the own allocation still works', async () => {
    expect((await call('POST', '/runs', { classId: 'wizard' })).body.error.code).toBe('unknown_class');
    expect((await call('POST', '/runs', { classId: 'quick', stats: { dex: 1 } })).body.error.code).toBe('stats_with_class');
    const quick = await call('POST', '/runs', { classId: 'quick' });
    expect(quick.status).toBe(201);
    expect(quick.body.run.hero.baseStats).toEqual(classOf('quick').stats);
    expect(quick.body.run.hero.classId).toBe('quick');
    const id = quick.body.run.id;
    // A refused class with force does not abandon the run.
    expect((await call('POST', '/runs', { classId: 'wizard', force: true })).body.error.code).toBe('unknown_class');
    expect((await call('GET', '/runs/current')).body.run.id).toBe(id);
    expect((await call('GET', '/runs/current')).body.run.hero.classId).toBe('quick');
    const own = await call('POST', '/runs', { stats: { str: 3, dex: 3 }, force: true });
    expect(own.status).toBe(201);
    expect(own.body.run.hero.classId).toBe('custom');
    expect(own.body.run.hero.baseStats.str).toBe(13);
  });

  test('gear compare and equip on pause', async () => {
    const id = (await call('GET', '/runs/current')).body.run.id;
    const res = await fetch(`${base}/api/runs/${id}/equip/compare?slot=armor&itemId=plated`, { headers: { Authorization: `Bearer ${token}` } });
    expect(res.status).toBe(200);
    const cmp = (await res.json()) as GearComparison;
    expect(cmp.current?.id).toBe('jacket');
    expect(cmp.candidate?.id).toBe('plated');
    expect(cmp.delta.ac).toBe(cmp.after.ac - cmp.before.ac);
    const off = (await (await fetch(`${base}/api/runs/${id}/equip/compare?slot=weapon`, { headers: { Authorization: `Bearer ${token}` } })).json()) as GearComparison;
    expect(off.candidate).toBeNull();
    const bad = await fetch(`${base}/api/runs/${id}/equip/compare?slot=armor&itemId=knife`, { headers: { Authorization: `Bearer ${token}` } });
    expect(bad.status).toBe(409);
    expect(((await bad.json()) as Body).error.code).toBe('wrong_slot');

    // The run is paused at the start: taking the weapon off is done in the same answer.
    const eq = await call('POST', `/runs/${id}/equip`, { slot: 'weapon', itemId: null });
    expect(eq.status).toBe(200);
    expect(eq.body.run.clock.paused).toBe(true);
    expect(eq.body.run.equipment.weapon).toBeNull();
  });
});
