/**
 * Specializations of the classes (specializations.json): read from files at start-up like classes.json (not stored in
 * the database). The shape is checked by zod here; the rules that need the classes by validateSpecializations.
 */
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { CONTENT_DIR } from '../config';
import { CUSTOM_CLASS, SPECIALIZATION_EFFECT_KEYS, type ClassDef, type SpecializationCatalog, type SpecializationEffectKey } from '../engine/types';

const ID_RE = /^[a-z][a-z0-9_]{0,47}$/;
const textOf = (max: number) => z.object({ uk: z.string().trim().min(1).max(max), en: z.string().trim().min(1).max(max) }).strict();
const effectKey = z.enum(SPECIALIZATION_EFFECT_KEYS);

const specializationSchema = z
  .object({
    id: z.string().regex(ID_RE),
    classId: z.string().min(1).max(32),
    level: z.number().int().min(2).max(20),
    label: textOf(40),
    summary: textOf(240),
    effects: z.record(effectKey, z.number().int()),
    requires: z.string().regex(ID_RE).optional(),
  })
  .strict();

export const specializationsFileSchema = z
  .object({
    version: z.literal(1),
    levels: z.array(z.number().int().min(2).max(20)).min(1).max(5),
    limits: z.record(effectKey, z.number().int().min(1).max(100)),
    specializations: z.array(specializationSchema).min(1).max(128),
  })
  .strict();

/** specializations.json; throws with the file name when its shape is wrong. */
export function loadSpecializations(dir: string = CONTENT_DIR): SpecializationCatalog {
  const parsed = specializationsFileSchema.safeParse(JSON.parse(fs.readFileSync(path.join(dir, 'specializations.json'), 'utf8')));
  if (!parsed.success) {
    throw new Error(`specializations.json: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  }
  const { levels, limits, specializations } = parsed.data;
  return { levels, limits, list: specializations };
}

/**
 * Rules of the specializations against the classes: levels ascending, unique ids, a known class (or `custom`) and a
 * level of choice, at least one effect, each a non-zero integer within the file's limit for its key (a key without a
 * limit is not allowed), `requires` naming a specialization of the same class one level of choice earlier, and every
 * class with at least two specializations at each level that stay open whatever was chosen at the level before.
 */
export function validateSpecializations(catalog: SpecializationCatalog, classes: readonly Pick<ClassDef, 'id'>[]): string[] {
  const errors: string[] = [];
  const { levels, limits, list } = catalog;
  for (let i = 1; i < levels.length; i++) {
    if (levels[i] <= levels[i - 1]) errors.push(`specializations: levels must ascend (${levels.join(', ')})`);
  }
  const classIds = [...classes.map((c) => c.id), CUSTOM_CLASS];
  const byId = new Map<string, (typeof list)[number]>();
  for (const s of list) {
    if (byId.has(s.id)) errors.push(`specialization ${s.id}: duplicate id`);
    byId.set(s.id, s);
  }
  for (const s of list) {
    const where = `specialization ${s.id}`;
    if (!classIds.includes(s.classId)) errors.push(`${where}: unknown class ${s.classId}`);
    if (!levels.includes(s.level)) errors.push(`${where}: level ${s.level} is not a level of choice`);
    const effects = Object.entries(s.effects) as [SpecializationEffectKey, number][];
    if (!effects.length) errors.push(`${where}: no effects`);
    for (const [key, value] of effects) {
      const limit = limits[key];
      if (limit === undefined) errors.push(`${where}: effect ${key} has no limit in the file`);
      else if (value === 0 || Math.abs(value) > limit) errors.push(`${where}: effect ${key} = ${value}, allowed 1..${limit} either way`);
    }
    if (s.requires !== undefined) {
      const base = byId.get(s.requires);
      const previous = levels[levels.indexOf(s.level) - 1];
      if (!base) errors.push(`${where}: requires unknown ${s.requires}`);
      else if (base.classId !== s.classId || base.level !== previous) errors.push(`${where}: requires ${s.requires} of another class or level`);
    }
  }
  for (const classId of classIds) {
    levels.forEach((level, i) => {
      const atLevel = list.filter((s) => s.classId === classId && s.level === level);
      const before = i > 0 ? list.filter((s) => s.classId === classId && s.level === levels[i - 1]) : [];
      const paths = before.length ? before.map((b) => b.id) : [undefined];
      for (const prior of paths) {
        const open = atLevel.filter((s) => s.requires === undefined || s.requires === prior);
        if (open.length < 2) errors.push(`specializations: ${classId} at level ${level}${prior ? ` after ${prior}` : ''} offers ${open.length}, needs 2`);
      }
    });
  }
  return errors;
}
