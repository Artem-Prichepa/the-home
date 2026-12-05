/**
 * Battle maps as plain JSON files in one folder (server/content/battlemaps): `<id>.json` per map and `objects.json`
 * with the catalog. Writes are atomic (a temporary file in the same folder, then rename), and nothing is ever
 * read or written outside the folder.
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { CONTENT_DIR } from '../config';
import { GameError } from '../engine/types';
import { MAP_ID_RE, RESERVED_MAP_IDS, type BattleCatalog, type BattleMap } from './core';
import { normalizeBattleMap, serializeBattleMap } from './serialize';
import { validateBattleMap, validateCatalog, type MapIssue } from './validate';

export const BATTLEMAPS_DIR = path.join(CONTENT_DIR, 'battlemaps');
export const CATALOG_FILE = 'objects.json';

export interface BattleMapSummary {
  id: string;
  name: string;
  tags: string[];
  /** The file is not valid JSON (it is listed so that it is not silently ignored). */
  broken?: boolean;
}

const isMissing = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT';

export class BattleMapStore {
  readonly dir: string;

  constructor(dir: string = BATTLEMAPS_DIR) {
    this.dir = path.resolve(dir);
  }

  /** Path of a map file; refuses anything but a plain id (no `..`, no slashes) and anything outside the folder. */
  fileOf(id: string): string {
    if (typeof id !== 'string' || id.length > 64 || !MAP_ID_RE.test(id) || RESERVED_MAP_IDS.includes(id)) {
      throw new GameError('invalid_map_id', {}, 400);
    }
    const file = path.resolve(this.dir, `${id}.json`);
    if (path.dirname(file) !== this.dir) throw new GameError('invalid_map_id', {}, 400);
    return file;
  }

  async catalog(): Promise<BattleCatalog> {
    const raw = await fs.readFile(path.join(this.dir, CATALOG_FILE), 'utf8');
    const result = validateCatalog(JSON.parse(raw));
    if (!result.ok) throw new GameError('battlemap_catalog_invalid', { issues: result.issues }, 500);
    return result.catalog;
  }

  async list(): Promise<BattleMapSummary[]> {
    const files = (await fs.readdir(this.dir)).filter((f) => f.endsWith('.json') && f !== CATALOG_FILE).sort();
    const out: BattleMapSummary[] = [];
    for (const file of files) {
      const id = file.slice(0, -'.json'.length);
      if (!MAP_ID_RE.test(id)) continue;
      try {
        const map = JSON.parse(await fs.readFile(path.join(this.dir, file), 'utf8')) as Partial<BattleMap>;
        out.push({ id, name: typeof map.name === 'string' ? map.name : id, tags: Array.isArray(map.tags) ? map.tags : [] });
      } catch {
        out.push({ id, name: id, tags: [], broken: true });
      }
    }
    return out;
  }

  /** The map as stored (parsed JSON, not validated: the editor opens a broken map to repair it). */
  async read(id: string): Promise<unknown> {
    let raw: string;
    try {
      raw = await fs.readFile(this.fileOf(id), 'utf8');
    } catch (e) {
      if (isMissing(e)) throw new GameError('battlemap_not_found', { id }, 404);
      throw e;
    }
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      throw new GameError('battlemap_broken', { id }, 422);
    }
  }

  /**
   * Validates, normalizes and writes atomically. Returns the stored map with its warnings (they never block), or
   * the errors (nothing written).
   */
  async save(
    input: unknown,
    catalog?: BattleCatalog,
  ): Promise<{ map: BattleMap; issues: []; warnings: MapIssue[] } | { map: null; issues: MapIssue[]; warnings: MapIssue[] }> {
    const cat = catalog ?? (await this.catalog());
    const result = validateBattleMap(input, cat);
    if (!result.ok) return { map: null, issues: result.issues, warnings: result.warnings };
    const map = normalizeBattleMap(result.map, cat);
    await this.writeAtomic(this.fileOf(map.id), serializeBattleMap(map));
    return { map, issues: [], warnings: result.warnings };
  }

  private async writeAtomic(file: string, text: string): Promise<void> {
    const tmp = path.join(this.dir, `.${path.basename(file)}.${randomBytes(6).toString('hex')}.tmp`);
    await fs.writeFile(tmp, text, 'utf8');
    try {
      // Windows refuses a rename for a moment when an editor or an antivirus holds the target open: retry briefly.
      for (let attempt = 0; ; attempt++) {
        try {
          await fs.rename(tmp, file);
          return;
        } catch (e) {
          const code = (e as NodeJS.ErrnoException).code;
          if (attempt >= 4 || (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')) throw e;
          await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
        }
      }
    } catch (e) {
      await fs.rm(tmp, { force: true });
      throw e;
    }
  }
}
