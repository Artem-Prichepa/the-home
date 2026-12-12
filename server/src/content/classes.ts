/**
 * Character classes (classes.json) and the bestiary (bestiary.json): read from files at start-up, like the balance
 * and the battle maps (not stored in the database, so no migration). The shape is checked by zod here; the rules that
 * need the rest of the content (items, the start allocation rules, enemy templates) by validateClasses and
 * validateBestiary.
 */
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { CONTENT_DIR } from '../config';
import { CREATURE_KINDS, CUSTOM_CLASS, STATS, type Bestiary, type ClassDef, type Content, type CreatureKind, type Stat } from '../engine/types';

const CLASS_ID_RE = /^[a-z][a-z0-9_]{0,31}$/;
const textOf = (max: number) => z.object({ uk: z.string().trim().min(1).max(max), en: z.string().trim().min(1).max(max) }).strict();
const localText = textOf(600);
const statValue = z.number().int().min(1).max(30);

const classSchema = z
  .object({
    id: z.string().regex(CLASS_ID_RE),
    label: localText,
    description: localText,
    /** The call sign under the portrait of the class card. */
    nickname: textOf(24),
    tagline: textOf(120),
    summary: textOf(600),
    /** What to expect of the class; 1..4 points. */
    strengths: z.array(textOf(80)).min(1).max(4),
    weaknesses: z.array(textOf(80)).min(1).max(3),
    stats: z.object(Object.fromEntries(STATS.map((s) => [s, statValue])) as Record<Stat, typeof statValue>).strict(),
    startItems: z.array(z.object({ id: z.string().min(1).max(64), qty: z.number().int().min(1).max(99) }).strict()).max(8),
    startWeapon: z.string().min(1).max(64).optional(),
    startArmor: z.string().min(1).max(64).optional(),
    bonusCoupons: z.number().int().min(1).max(500).optional(),
    portrait: z.string().max(128),
  })
  .strict();

export const classesFileSchema = z.object({ version: z.literal(1), classes: z.array(classSchema).min(1).max(16) }).strict();

const creatureSchema = z
  .object({
    id: z.string().regex(CLASS_ID_RE),
    label: localText,
    kind: z.enum(CREATURE_KINDS),
    description: localText,
    behavior: localText,
    icon: z.string().min(1).max(64),
  })
  .strict();

const kindInfo = z.object({ label: localText, description: localText }).strict();
export const bestiaryFileSchema = z
  .object({
    version: z.literal(1),
    kinds: z.object({ monster: kindInfo, neutral: kindInfo, friendly: kindInfo }).strict(),
    creatures: z.array(creatureSchema).min(1).max(128),
  })
  .strict();

const readJson = (dir: string, file: string): unknown => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));

/** classes.json; throws with the file name when its shape is wrong. */
export function loadClasses(dir: string = CONTENT_DIR): ClassDef[] {
  const parsed = classesFileSchema.safeParse(readJson(dir, 'classes.json'));
  if (!parsed.success) throw new Error(`classes.json: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  return parsed.data.classes as ClassDef[];
}

/** bestiary.json; throws with the file name when its shape is wrong. */
export function loadBestiary(dir: string = CONTENT_DIR): Bestiary {
  const parsed = bestiaryFileSchema.safeParse(readJson(dir, 'bestiary.json'));
  if (!parsed.success) throw new Error(`bestiary.json: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  return { kinds: parsed.data.kinds, creatures: parsed.data.creatures };
}

/** The fewest rounds for the ranged weapon in hand, rations and medkits of the common kit that every hero starts with. */
export const START_KIT_MIN = { ammo: 10, rations: 2, medkits: 1 } as const;

/**
 * What a hero of the class (null: the own allocation) starts with must be a fight-ready minimum: a weapon in hand,
 * at least START_KIT_MIN.ammo rounds for it when it shoots, and armour that is armour; the common kit itself
 * carries START_KIT_MIN rations and medkits.
 */
export function startKitProblems(content: Pick<Content, 'balance' | 'items'>, c: ClassDef | null): string[] {
  const start = content.balance.start;
  const items: Record<string, number> = start.items;
  const at = c ? `class ${c.id}` : 'balance.start';
  const errors: string[] = [];
  const weaponId = c?.startWeapon ?? start.weapon;
  const weapon = weaponId ? content.items.get(weaponId) : undefined;
  if (!weapon || weapon.type !== 'weapon' || !weapon.weapon) errors.push(`${at}: the weapon in hand ${weaponId ?? '(none)'} is not a weapon`);
  else if (weapon.weapon.cls === 'ranged') {
    const ammo = weapon.weapon.ammo;
    const rounds = (ammo ? (items[ammo] ?? 0) : 0) + (c?.startItems.filter((i) => i.id === ammo).reduce((n, i) => n + i.qty, 0) ?? 0);
    if (rounds < START_KIT_MIN.ammo) errors.push(`${at}: ${rounds} rounds for ${weaponId}, need ${START_KIT_MIN.ammo}`);
  }
  const armorId = c?.startArmor ?? start.armor;
  if (armorId && content.items.get(armorId)?.type !== 'armor') errors.push(`${at}: the armour ${armorId} is not armour`);
  if (!c) {
    if ((items.ration ?? 0) < START_KIT_MIN.rations) errors.push(`${at}: fewer than ${START_KIT_MIN.rations} rations`);
    if ((items.medkit ?? 0) < START_KIT_MIN.medkits) errors.push(`${at}: fewer than ${START_KIT_MIN.medkits} medkits`);
    for (const id of Object.keys(items)) if (!content.items.has(id)) errors.push(`${at}: unknown start item ${id}`);
  }
  return errors;
}

/**
 * Rules of the classes against the rest of the content: unique ids (not `custom`), characteristics within the start
 * limits and spending no more than the own allocation's free points, one strong and one weak side each (a
 * characteristic above and one below the base value), known items, the portrait at `/art/classes/<id>.webp`, call signs
 * unique (case aside, in either language) and never the name of a class, strengths and weaknesses listed.
 */
export function validateClasses(classes: readonly ClassDef[], content: Pick<Content, 'balance' | 'items'>): string[] {
  const h = content.balance.hero;
  const errors: string[] = [...startKitProblems(content, null)];
  const seen = new Set<string>();
  for (const c of classes) {
    const at = `class ${c.id}`;
    if (c.id === CUSTOM_CLASS) errors.push(`${at}: "${CUSTOM_CLASS}" is the own allocation, not a class`);
    if (seen.has(c.id)) errors.push(`${at}: listed twice`);
    seen.add(c.id);
    for (const s of STATS) {
      if (c.stats[s] < h.minStartStat || c.stats[s] > h.maxStartStat) errors.push(`${at}: ${s} ${c.stats[s]} outside ${h.minStartStat}..${h.maxStartStat}`);
    }
    const spent = STATS.reduce((sum, s) => sum + c.stats[s] - h.baseStat, 0);
    if (spent > h.freePoints) errors.push(`${at}: spends ${spent} points, the own allocation has ${h.freePoints}`);
    if (!STATS.some((s) => c.stats[s] > h.baseStat)) errors.push(`${at}: no strong side (no characteristic above ${h.baseStat})`);
    if (!STATS.some((s) => c.stats[s] < h.baseStat)) errors.push(`${at}: no weak side (no characteristic below ${h.baseStat})`);
    for (const item of c.startItems) if (!content.items.has(item.id)) errors.push(`${at}: unknown start item ${item.id}`);
    errors.push(...startKitProblems(content, c));
    if (c.portrait !== `/art/classes/${c.id}.webp`) errors.push(`${at}: portrait must be /art/classes/${c.id}.webp`);
    if (c.strengths.length === 0) errors.push(`${at}: no strengths`);
    if (c.weaknesses.length === 0) errors.push(`${at}: no weaknesses`);
  }
  const fold = (text: string) => text.trim().toLocaleLowerCase();
  const labels = new Set(classes.flatMap((c) => [c.label.uk, c.label.en].map(fold)));
  const nicknames = new Map<string, string>();
  for (const c of classes) {
    for (const nick of new Set([c.nickname.uk, c.nickname.en].map(fold))) {
      const other = nicknames.get(nick);
      if (other !== undefined) errors.push(`class ${c.id}: call sign "${nick}" is also the one of ${other}`);
      else nicknames.set(nick, c.id);
      if (labels.has(nick)) errors.push(`class ${c.id}: call sign "${nick}" is the name of a class`);
    }
  }
  return errors;
}

/** The bestiary kind of each enemy faction of enemies.json. */
const KIND_OF_FACTION: Record<string, CreatureKind> = { mutants: 'monster', mercs: 'neutral', allies: 'friendly' };

/**
 * Rules of the bestiary: unique ids; every enemy template of enemies.json described, with the kind of its faction
 * and the icon the game shows for it (the bestiary may also list creatures that never fight, like the yards' NPCs).
 */
export function validateBestiary(bestiary: Bestiary, content: Pick<Content, 'enemies'>): string[] {
  const errors: string[] = [];
  const ids = bestiary.creatures.map((c) => c.id);
  for (const id of new Set(ids.filter((id, i) => ids.indexOf(id) !== i))) errors.push(`bestiary ${id}: listed twice`);
  for (const e of content.enemies) {
    const c = bestiary.creatures.find((x) => x.id === e.id);
    if (!c) {
      errors.push(`bestiary: enemy ${e.id} is not described`);
      continue;
    }
    if (c.kind !== KIND_OF_FACTION[e.kind]) errors.push(`bestiary ${e.id}: kind ${c.kind}, the ${e.kind} faction is ${KIND_OF_FACTION[e.kind]}`);
    if (c.icon !== e.icon) errors.push(`bestiary ${e.id}: icon ${c.icon}, the game shows ${e.icon}`);
  }
  return errors;
}
