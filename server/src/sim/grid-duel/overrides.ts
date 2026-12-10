/**
 * `--set path=value` of sim:grid-duel: numbers of the content changed for one simulator run, never in the files.
 *
 * The content files the levers touch (balance, weapons, enemies, items, classes) are read into memory, the overrides are
 * applied to those copies, and the content is built from them by the game's own loaders (loadContentFromFiles,
 * loadGridContent, so the class rules of validateClasses still hold). The loaders read a directory, so the patched
 * copies are written to a scratch directory under the system temp folder, next to copies of the untouched files, and
 * that directory is removed as soon as the content is built. The real `server/content` is only read.
 *
 * Paths (the first word picks the file, a record is found by its `id`, array elements by index):
 *   balance.start.items.bandage=1         balance.json
 *   enemy.gnasher.hp=9                    enemies.json (`tactics.dex` and the rest of the record too)
 *   weapon.hatchet.damageDice=1d6         weapons.json
 *   item.bandage.heal=4                   items.json
 *   class.tough.stats.dex=10              classes.json (`startItems.1.id=knife`)
 *   enemy.gnasher.hp+=1                   adds to a number
 *   weapon.worn_hatchet=@hatchet          a new record: a copy of `hatchet` under the id `worn_hatchet`
 * The value is JSON when it parses as JSON (numbers, true, null, arrays) and a string otherwise. Only existing fields
 * can be set (a typo is an error, not a silent new field).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CONTENT_DIR } from '../../config';
import { loadContentFromFiles, loadGridContent } from '../../content/loader';
import type { GridContent } from '../../engine/battle/types';
import type { Content } from '../../engine/types';

export interface Override {
  /** The text as given, for reports. */
  spec: string;
  file: OverrideFile;
  /** Record id for the record files; null for balance. */
  id: string | null;
  /** Field path inside the record (or inside balance); empty for a new record copied from another. */
  path: string[];
  op: 'set' | 'add' | 'copy';
  value: unknown;
}

type OverrideFile = 'balance.json' | 'enemies.json' | 'weapons.json' | 'items.json' | 'classes.json';

const FILES: Record<string, OverrideFile> = {
  balance: 'balance.json',
  enemy: 'enemies.json',
  weapon: 'weapons.json',
  item: 'items.json',
  class: 'classes.json',
};

function parseValue(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Parses one `--set` argument. */
export function parseOverride(spec: string): Override {
  const m = /^([^=+]+?)(\+?=)(.*)$/s.exec(spec);
  if (!m) throw new Error(`--set ${spec}: expected path=value or path+=number`);
  const [, lhs, sign, raw] = m;
  const parts = lhs.split('.').filter((p) => p !== '');
  const file = FILES[parts[0]];
  if (!file) throw new Error(`--set ${spec}: the path starts with one of ${Object.keys(FILES).join(', ')}`);
  const id = file === 'balance.json' ? null : (parts[1] ?? null);
  if (file !== 'balance.json' && !id) throw new Error(`--set ${spec}: no record id after ${parts[0]}`);
  const fieldPath = parts.slice(file === 'balance.json' ? 1 : 2);
  if (sign === '=' && raw.startsWith('@')) {
    if (file === 'balance.json' || fieldPath.length) throw new Error(`--set ${spec}: @<id> copies a whole record: ${parts[0]}.<new id>=@<id>`);
    return { spec, file, id, path: [], op: 'copy', value: raw.slice(1) };
  }
  if (!fieldPath.length) throw new Error(`--set ${spec}: no field to set`);
  const value = parseValue(raw);
  if (sign === '+=' && typeof value !== 'number') throw new Error(`--set ${spec}: += takes a number`);
  return { spec, file, id, path: fieldPath, op: sign === '+=' ? 'add' : 'set', value };
}

/** The records of a record file (classes.json keeps them under `classes`). */
function recordsOf(file: OverrideFile, json: unknown): { id: string }[] {
  const list = file === 'classes.json' ? (json as { classes: unknown }).classes : json;
  if (!Array.isArray(list)) throw new Error(`${file}: expected a list of records`);
  return list as { id: string }[];
}

/** Applies the overrides, in order, to parsed copies of the content files (mutates `files`). */
export function applyOverrides(files: Partial<Record<OverrideFile, unknown>>, overrides: readonly Override[]): void {
  for (const o of overrides) {
    const json = files[o.file];
    if (json === undefined) throw new Error(`--set ${o.spec}: ${o.file} is not loaded`);
    let target: unknown;
    if (o.file === 'balance.json') target = json;
    else {
      const records = recordsOf(o.file, json);
      const found = records.find((r) => r.id === o.id);
      if (o.op === 'copy') {
        if (found) throw new Error(`--set ${o.spec}: ${o.id} already exists in ${o.file}`);
        const from = records.find((r) => r.id === o.value);
        if (!from) throw new Error(`--set ${o.spec}: no ${String(o.value)} in ${o.file} to copy`);
        records.push({ ...structuredClone(from), id: o.id! });
        continue;
      }
      if (!found) throw new Error(`--set ${o.spec}: no ${o.id} in ${o.file}`);
      target = found;
    }
    for (const key of o.path.slice(0, -1)) {
      if (target === null || typeof target !== 'object' || !(key in target)) throw new Error(`--set ${o.spec}: no field ${key}`);
      target = (target as Record<string, unknown>)[key];
    }
    const leaf = o.path[o.path.length - 1];
    if (target === null || typeof target !== 'object' || !(leaf in target)) throw new Error(`--set ${o.spec}: no field ${leaf}`);
    const holder = target as Record<string, unknown>;
    if (o.op === 'add') {
      if (typeof holder[leaf] !== 'number') throw new Error(`--set ${o.spec}: ${leaf} is not a number`);
      holder[leaf] = (holder[leaf] as number) + (o.value as number);
    } else holder[leaf] = o.value;
  }
}

/**
 * The content and the grid content as the game builds them, with the overrides applied to copies of the files.
 * Without overrides it is the plain load of `dir`. `dir` is only read.
 */
export function loadWithOverrides(overrides: readonly Override[], dir: string = CONTENT_DIR): { content: Content; grid: GridContent } {
  if (!overrides.length) return { content: loadContentFromFiles(dir), grid: loadGridContent(dir) };
  const files: Partial<Record<OverrideFile, unknown>> = {};
  for (const file of new Set(overrides.map((o) => o.file))) files[file] = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
  applyOverrides(files, overrides);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'grid-duel-'));
  try {
    for (const name of fs.readdirSync(dir)) {
      if (name in files || !name.endsWith('.json')) continue;
      fs.copyFileSync(path.join(dir, name), path.join(scratch, name));
    }
    for (const [name, json] of Object.entries(files)) fs.writeFileSync(path.join(scratch, name), JSON.stringify(json));
    return { content: loadContentFromFiles(scratch), grid: loadGridContent(scratch) };
  } finally {
    // Best effort: a scanner holding a file a moment longer must not fail the run (the folder is in the temp dir).
    try {
      fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      /* left to the system's temp cleanup */
    }
  }
}
