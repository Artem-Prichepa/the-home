/**
 * Battle maps as plain JSON files in one folder (server/content/battlemaps): `<id>.json` per map, `objects.json`
 * with the catalog of objects and textures and `containers.json` with the container types. Writes are atomic (a
 * temporary file in the same folder, then rename), and nothing is ever written outside the folder; the only file
 * read from elsewhere is the loot tables file (server/content/loot-tables.json).
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { CONTENT_DIR } from '../config';
import { GameError } from '../engine/types';
import { MAP_ID_RE, NO_CONTAINERS, RESERVED_MAP_IDS, type BattleCatalog, type BattleMap, type ContainerCatalog } from './core';
import type { GraphMap } from './graph';
import type { LootTables } from './loot';
import { normalizeBattleMap, serializeBattleMap } from './serialize';
import { validateBattleMap, validateCatalog, validateContainerCatalog, validateLootTables, type MapIssue, type MapValidation } from './validate';

export const BATTLEMAPS_DIR = path.join(CONTENT_DIR, 'battlemaps');
export const CATALOG_FILE = 'objects.json';
export const CONTAINERS_FILE = 'containers.json';
export const LOOT_TABLES_FILE = path.join(CONTENT_DIR, 'loot-tables.json');
/** Files of the folder that are catalogs, not maps. */
const CATALOG_FILES: readonly string[] = [CATALOG_FILE, CONTAINERS_FILE];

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
  readonly lootTablesFile: string;

  constructor(dir: string = BATTLEMAPS_DIR, lootTablesFile: string = LOOT_TABLES_FILE) {
    this.dir = path.resolve(dir);
    this.lootTablesFile = lootTablesFile;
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

  async lootTables(): Promise<LootTables> {
    const result = validateLootTables(JSON.parse(await fs.readFile(this.lootTablesFile, 'utf8')));
    if (!result.ok) throw new GameError('loot_tables_invalid', { issues: result.issues }, 500);
    return result.tables;
  }

  /** Container types; a folder without containers.json has none (every container of a map is then unknown). */
  async containers(): Promise<ContainerCatalog> {
    let raw: string;
    try {
      raw = await fs.readFile(path.join(this.dir, CONTAINERS_FILE), 'utf8');
    } catch (e) {
      if (isMissing(e)) return NO_CONTAINERS;
      throw e;
    }
    const result = validateContainerCatalog(JSON.parse(raw), await this.lootTables());
    if (!result.ok) throw new GameError('battlemap_containers_invalid', { issues: result.issues }, 500);
    return result.catalog;
  }

  /** Entry ids of every map file that parses as JSON, by map id: the targets portals may lead to. */
  async entryTargets(): Promise<Map<string, string[]>> {
    const targets = new Map<string, string[]>();
    for (const file of await this.mapFiles()) {
      try {
        const map = JSON.parse(await fs.readFile(path.join(this.dir, file), 'utf8')) as Partial<BattleMap>;
        const entries = Array.isArray(map.entries) ? map.entries : [];
        targets.set(file.slice(0, -'.json'.length), entries.flatMap((e) => (e && typeof e.id === 'string' ? [e.id] : [])));
      } catch {
        // A broken file is no target: portals into it get a warning.
      }
    }
    return targets;
  }

  /** Full check of a map against the catalogs and the other maps of the folder (what the editor shows). */
  async validate(input: unknown): Promise<MapValidation> {
    return validateBattleMap(input, await this.catalog(), { containers: await this.containers(), targets: await this.entryTargets() });
  }

  /**
   * Maps of a location for the graph check (graph.ts), by id: entries and portals of every valid map, null for a
   * map that is missing, broken or has errors.
   */
  async graphMaps(ids: readonly string[]): Promise<Map<string, GraphMap | null>> {
    const catalog = await this.catalog();
    const containers = await this.containers();
    const out = new Map<string, GraphMap | null>();
    for (const id of ids) {
      let result: MapValidation | null = null;
      try {
        result = validateBattleMap(await this.read(id), catalog, { containers });
      } catch {
        // missing, broken, or an id that is not a file name
      }
      out.set(
        id,
        result?.ok
          ? { id, entries: (result.map.entries ?? []).map((e) => e.id), portals: (result.map.portals ?? []).map((p) => ({ id: p.id, to: { ...p.to } })) }
          : null,
      );
    }
    return out;
  }

  private async mapFiles(): Promise<string[]> {
    return (await fs.readdir(this.dir)).filter((f) => f.endsWith('.json') && !CATALOG_FILES.includes(f) && MAP_ID_RE.test(f.slice(0, -'.json'.length))).sort();
  }

  async list(): Promise<BattleMapSummary[]> {
    const files = await this.mapFiles();
    const out: BattleMapSummary[] = [];
    for (const file of files) {
      const id = file.slice(0, -'.json'.length);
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
   * Validates (against the catalogs and the other maps of the folder), normalizes (to the current version) and
   * writes atomically. Returns the stored map with its warnings (they never block), or the errors (nothing written).
   */
  async save(
    input: unknown,
    catalog?: BattleCatalog,
  ): Promise<{ map: BattleMap; issues: []; warnings: MapIssue[] } | { map: null; issues: MapIssue[]; warnings: MapIssue[] }> {
    const cat = catalog ?? (await this.catalog());
    const containers = await this.containers();
    const result = validateBattleMap(input, cat, { containers, targets: await this.entryTargets() });
    if (!result.ok) return { map: null, issues: result.issues, warnings: result.warnings };
    const map = normalizeBattleMap(result.map, cat, containers);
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
