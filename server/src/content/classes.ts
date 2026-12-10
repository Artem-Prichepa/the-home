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
const localText = z.object({ uk: z.string().trim().min(1).max(600), en: z.string().trim().min(1).max(600) }).strict();
const statValue = z.number().int().min(1).max(30);

const classSchema = z
  .object({
    id: z.string().regex(CLASS_ID_RE),
    label: localText,
    description: localText,
    stats: z.object(Object.fromEntries(STATS.map((s) => [s, statValue])) as Record<Stat, typeof statValue>).strict(),
    startItems: z.array(z.object({ id: z.string().min(1).max(64), qty: z.number().int().min(1).max(99) }).strict()).max(8),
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

/**
 * Rules of the classes against the rest of the content: unique ids (not `custom`), characteristics within the start
 * limits and spending no more than the own allocation's free points, one strong and one weak side each (a
 * characteristic above and one below the base value), known items, the portrait at `/art/classes/<id>.webp`.
 */
export function validateClasses(classes: readonly ClassDef[], content: Pick<Content, 'balance' | 'items'>): string[] {
  const h = content.balance.hero;
  const errors: string[] = [];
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
    if (c.portrait !== `/art/classes/${c.id}.webp`) errors.push(`${at}: portrait must be /art/classes/${c.id}.webp`);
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
