/**
 * Grid rules and the grid properties of weapons and enemies, checked with zod. The data lives in the same JSON
 * files as the rest of the content (weapons.json, enemies.json) plus grid-combat.json; the map-combat loader and
 * the database catalog ignore these fields, so no table changes.
 */
import { z } from 'zod';
import { BEHAVIORS, WEAPON_TAGS, type EnemyTactics, type GridContent, type GridRules, type WeaponProfile } from './types';

const count = z.number().int().min(0);
const positive = z.number().int().min(1);
const dice = z.string().regex(/^\d+d\d+([+-]\d+)?$/);

const attackProfile = z
  .object({
    tags: z.array(z.enum(WEAPON_TAGS)).min(1),
    range: z.object({ min: positive, max: positive }).strict(),
    rangePenalty: z.object({ step: positive, value: count }).strict().optional(),
    noise: count,
  })
  .refine((p) => p.tags.includes('melee') !== p.tags.includes('ranged'), { message: 'exactly one of melee and ranged' })
  .refine((p) => p.range.min <= p.range.max, { message: 'range.min > range.max' })
  .refine((p) => new Set(p.tags).size === p.tags.length, { message: 'repeated tag' });

const weaponProfile = z
  .object({
    id: z.string().min(1),
    tags: z.array(z.enum(WEAPON_TAGS)),
    damageDice: dice,
    ammo: z.string().nullable(),
    ammoPerShot: count,
    magazine: positive.optional(),
    range: z.object({ min: positive, max: positive }).strict(),
    rangePenalty: z.object({ step: positive, value: count }).strict().optional(),
    noise: count,
  })
  // A weapon line also carries the shop and map-combat fields (price, potency, ...): they are not ours to check.
  .passthrough()
  .superRefine((w, ctx) => {
    const check = attackProfile.safeParse({ tags: w.tags, range: w.range, rangePenalty: w.rangePenalty, noise: w.noise });
    if (!check.success) for (const issue of check.error.issues) ctx.addIssue({ ...issue, path: [w.id, ...issue.path] });
    if (w.tags.includes('ranged')) {
      if (!w.ammo || w.ammoPerShot < 1 || !w.magazine || w.magazine < w.ammoPerShot) {
        ctx.addIssue({ code: 'custom', path: [w.id], message: 'a ranged weapon needs ammo, ammoPerShot >= 1 and magazine >= ammoPerShot' });
      }
    } else if (w.ammo !== null || w.ammoPerShot !== 0 || w.magazine !== undefined) {
      ctx.addIssue({ code: 'custom', path: [w.id], message: 'a melee weapon has no ammo, ammoPerShot 0 and no magazine' });
    }
  });

const enemyTactics = z
  .object({
    behavior: z.enum(BEHAVIORS),
    speed: positive,
    dex: z.number().int().min(1).max(30),
    attack: attackProfile,
  })
  .strict();

const enemyLine = z.object({ id: z.string().min(1), tactics: enemyTactics }).passthrough();

const rulesSchema = z
  .object({
    version: z.literal(1),
    actionsPerTurn: positive,
    difficultCost: positive,
    hero: z.object({ speed: positive }).strict(),
    costs: z
      .object({ attack: positive, heavyAttack: positive, useItem: positive, reload: positive, heavyReload: positive, openObject: positive, block: positive.default(1), escape: positive.default(1) })
      .strict(),
    multipleAttackPenalty: z.array(count).min(1),
    coverAc: z.object({ none: count, half: count, full: count }).strict(),
    unarmed: attackProfile,
    ai: z.object({ keepDistanceMin: positive }).strict(),
    logKeep: positive,
    ignoreAttackRange: z.boolean().default(true),
    blockAc: count.default(2),
    autoEndTurn: z.boolean().default(false),
  })
  .strict();

function fail(file: string, error: z.ZodError): never {
  const lines = error.issues.slice(0, 10).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
  throw new Error(`${file}: ${lines.join('; ')}`);
}

/**
 * Builds the grid content from the parsed JSON of grid-combat.json, weapons.json and enemies.json.
 * Throws with a readable list of problems: broken content must stop the server at start-up, like other content.
 */
export function parseGridContent(rulesJson: unknown, weaponsJson: unknown, enemiesJson: unknown): GridContent {
  const rules = rulesSchema.safeParse(rulesJson);
  if (!rules.success) fail('grid-combat.json', rules.error);
  const weapons = z.array(weaponProfile).safeParse(weaponsJson);
  if (!weapons.success) fail('weapons.json', weapons.error);
  const enemies = z.array(enemyLine).safeParse(enemiesJson);
  if (!enemies.success) fail('enemies.json', enemies.error);

  const weaponMap = new Map<string, WeaponProfile>();
  for (const w of weapons.data) {
    const profile: WeaponProfile = {
      id: w.id,
      tags: w.tags,
      damageDice: w.damageDice,
      ammo: w.ammo,
      ammoPerShot: w.ammoPerShot,
      range: w.range,
      noise: w.noise,
    };
    if (w.magazine !== undefined) profile.magazine = w.magazine;
    if (w.rangePenalty) profile.rangePenalty = w.rangePenalty;
    weaponMap.set(w.id, profile);
  }
  return {
    rules: rules.data as GridRules,
    weapons: weaponMap,
    enemies: new Map<string, EnemyTactics>(enemies.data.map((e) => [e.id, e.tactics])),
  };
}
