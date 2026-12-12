/**
 * Validation of battle maps and of the catalogs (objects, containers, loot tables): zod for the shape, then pure
 * checks of the content.
 * Errors (bad shape, out of bounds, ground size, unknown ids, duplicate ids, overlapping solid objects, containers
 * or portals on something solid, invalid locks) block saving. The zone rules (a start and an exit exist, every exit
 * is reachable, marks stand on passable cells, enemies have a group) and the exploration rules (entries exist,
 * portals lead somewhere, portals and containers can be reached from an entry) only give warnings: the map is saved
 * anyway and the editor shows them.
 * The same functions serve the tests and the save endpoint of the dev API.
 */
import { z } from 'zod';
import {
  BATTLEMAP_VERSIONS,
  catalogIndex,
  CATALOG_VERSION,
  containerIndex,
  COVERS,
  deriveGrid,
  fitsInMap,
  FOLDER_RE,
  inBounds,
  lockProblem,
  MAP_ID_RE,
  MAP_SIZE,
  PATROL_MAX,
  PLACED_ITEMS_MAX,
  PLACED_QTY_MAX,
  NO_CONTAINERS,
  objectCells,
  RARITIES,
  reachableCells,
  rectCells,
  rectInMap,
  RESERVED_MAP_IDS,
  ROTATIONS,
  SPAWN_BEHAVIORS,
  ZONE_EXIT,
  ZONES,
  type BattleCatalog,
  type BattleMap,
  type ContainerCatalog,
  type Lock,
  type Point,
} from './core';
import { LOOT_CATEGORIES, LOOT_ROLLS_MAX, LOOT_TABLES_VERSION, type LootTables } from './loot';

/** One problem: a code the editor translates, where it is (a JSON path) and details. */
export interface MapIssue {
  code: string;
  path: string;
  params?: Record<string, string | number>;
}

/** `issues` are errors (nothing is saved); `warnings` never block saving. */
export type MapValidation = { ok: true; map: BattleMap; issues: []; warnings: MapIssue[] } | { ok: false; issues: MapIssue[]; warnings: MapIssue[] };
export type CatalogValidation = { ok: true; catalog: BattleCatalog; issues: [] } | { ok: false; issues: MapIssue[] };
export type ContainerCatalogValidation = { ok: true; catalog: ContainerCatalog; issues: [] } | { ok: false; issues: MapIssue[] };
export type LootTablesValidation = { ok: true; tables: LootTables; issues: [] } | { ok: false; issues: MapIssue[] };

export interface MapValidationOptions {
  /** Container types (containers.json); without it every container of the map is an unknown type. */
  containers?: ContainerCatalog;
  /**
   * Entry ids of the maps on disk, by map id. Portal targets are checked (as warnings) only when this is given; a
   * portal into the map itself uses the map's own entries.
   */
  targets?: ReadonlyMap<string, readonly string[]>;
}

/** More issues than this are cut off: a wrong map size alone would otherwise list hundreds of cells. */
export const ISSUE_LIMIT = 100;

const slug = z.string().regex(MAP_ID_RE).max(64);
/** Item ids (a key) use underscores: `ammo_light`. */
const itemId = z.string().max(64);
const coord = z.number().int().min(0).max(MAP_SIZE.max - 1);
const cover = z.enum(COVERS);
const rot = z.union([z.literal(ROTATIONS[0]), z.literal(ROTATIONS[1]), z.literal(ROTATIONS[2]), z.literal(ROTATIONS[3])]);
const point = z.object({ x: coord, y: coord }).strict();
const spritePath = z.string().regex(/^\/art\/[a-z0-9/_-]+\.(webp|png|svg)$/);
const size = z.number().int().min(1).max(MAP_SIZE.max);

/** Only the types here: the rules of a lock (range, methods, key) are `invalid_lock` issues (see lockProblem). */
const lockSchema = z.object({ dc: z.number(), methods: z.array(z.string().max(16)).max(8), keyId: itemId.optional() }).strict();

// The rules of a lock live in ./core (the editor checks a lock while it is typed); re-exported for the old imports.
export { lockProblem };

const mapSchema = z
  .object({
    version: z.union([z.literal(BATTLEMAP_VERSIONS[0]), z.literal(BATTLEMAP_VERSIONS[1])]),
    id: slug,
    name: z.string().trim().min(1).max(80),
    tags: z.array(slug).max(16),
    width: z.number().int().min(MAP_SIZE.min).max(MAP_SIZE.max),
    height: z.number().int().min(MAP_SIZE.min).max(MAP_SIZE.max),
    ground: z.array(z.array(z.string().max(64)).max(MAP_SIZE.max)).max(MAP_SIZE.max),
    objects: z
      .array(z.object({ id: slug, uid: slug.optional(), x: coord, y: coord, rot, open: z.boolean().optional(), lock: lockSchema.optional() }).strict())
      .max(MAP_SIZE.max * MAP_SIZE.max)
      .default([]),
    // Version 2 lists; absent in version 1 files (read as empty).
    entries: z.array(z.object({ id: slug, x: coord, y: coord }).strict()).max(64).default([]),
    portals: z
      .array(
        z
          .object({
            id: slug,
            x: coord,
            y: coord,
            w: size.default(1),
            h: size.default(1),
            to: z.object({ map: z.union([slug, z.literal(ZONE_EXIT)]), entry: slug }).strict(),
            label: z.string().trim().min(1).max(80).optional(),
            lock: lockSchema.optional(),
          })
          .strict(),
      )
      .max(64)
      .default([]),
    containers: z
      .array(
        z
          .object({
            id: slug,
            type: slug,
            x: coord,
            y: coord,
            rot,
            lock: lockSchema.optional(),
            items: z
              .array(z.object({ itemId: itemId.min(1), qty: z.number().int().min(1).max(PLACED_QTY_MAX) }).strict())
              .min(1)
              .max(PLACED_ITEMS_MAX)
              .optional(),
          })
          .strict(),
      )
      .max(MAP_SIZE.max * MAP_SIZE.max)
      .default([]),
    // Optional: a map without roofs has no such field (and never gets one written).
    roofs: z
      .array(z.object({ id: slug, x: coord, y: coord, w: size, h: size, texture: z.string().max(64) }).strict())
      .max(64)
      .optional(),
    cells: z
      .array(
        z
          .object({
            x: coord,
            y: coord,
            passable: z.boolean().optional(),
            blocksLos: z.boolean().optional(),
            cover: cover.optional(),
            difficult: z.boolean().optional(),
            hazard: slug.optional(),
          })
          .strict(),
      )
      .max(MAP_SIZE.max * MAP_SIZE.max)
      .default([]),
    zones: z
      .object({
        playerStart: z.array(point).max(64).default([]),
        // A spawn without a group is accepted (with a warning); a group, when present, is 1..9.
        enemySpawn: z
          .array(
            z
              .object({
                x: coord,
                y: coord,
                group: z.number().int().min(1).max(9).optional(),
                behavior: z.enum(SPAWN_BEHAVIORS).optional(),
                alertRadius: size.optional(),
                patrol: z.array(point).min(1).max(PATROL_MAX).optional(),
              })
              .strict(),
          )
          .max(64)
          .default([]),
        exit: z.array(point).max(256).default([]),
      })
      .strict(),
    // Computed on save; accepted (and replaced) so that a loaded map can be sent back as it is.
    sprites: z.array(z.string().max(128)).max(1024).optional(),
    textures: z.array(z.string().max(64)).max(256).optional(),
  })
  .strict();

const objectDefSchema = z
  .object({
    id: slug,
    folder: z.string().max(128).regex(FOLDER_RE).optional(),
    label: z.string().trim().min(1).max(80).optional(),
    footprint: z.object({ w: z.number().int().min(1).max(16), h: z.number().int().min(1).max(16) }).strict(),
    passable: z.boolean(),
    blocksLos: z.boolean(),
    cover,
    sprite: spritePath,
    openable: z.boolean().optional(),
    openPassable: z.boolean().optional(),
    openBlocksLos: z.boolean().optional(),
    openCover: cover.optional(),
    openSprite: spritePath.optional(),
  })
  .strict()
  .superRefine((def, ctx) => {
    const openFields = ['openPassable', 'openBlocksLos', 'openCover', 'openSprite'] as const;
    for (const field of openFields) {
      if (def.openable && def[field] === undefined) ctx.addIssue({ code: 'custom', path: [field], message: 'required for an openable object' });
      if (!def.openable && def[field] !== undefined) ctx.addIssue({ code: 'custom', path: [field], message: 'only for an openable object' });
    }
  });

const catalogSchema = z
  .object({
    version: z.literal(CATALOG_VERSION),
    textures: z.array(z.object({ id: slug, sprite: spritePath, difficult: z.boolean() }).strict()).min(1),
    objects: z.array(objectDefSchema),
  })
  .strict();

const containerDefSchema = z
  .object({
    id: slug,
    label: z.string().trim().min(1).max(80),
    folder: z.string().max(128).regex(FOLDER_RE).optional(),
    // Any small size passes here; only 1x1, 2x1 and 1x2 are allowed (`container_size`).
    footprint: z.object({ w: z.number().int().min(1).max(16), h: z.number().int().min(1).max(16) }).strict(),
    rarity: z.enum(RARITIES),
    capacity: z.number().positive().max(10),
    lootTable: slug,
    sprite: spritePath,
    openSprite: spritePath,
    blocksLos: z.boolean(),
    passable: z.boolean().default(false),
    cover,
    lockDefault: lockSchema.optional(),
  })
  .strict();

const containerCatalogSchema = z.object({ version: z.literal(CATALOG_VERSION), containers: z.array(containerDefSchema) }).strict();

const rolls = z.number().int().min(0).max(LOOT_ROLLS_MAX);
const lootTableSchema = z
  .object({
    rolls: z.object({ min: rolls, max: rolls }).strict(),
    weights: z.object(Object.fromEntries(LOOT_CATEGORIES.map((c) => [c, z.number().int().min(0).max(1000).optional()]))).strict(),
    rarity: z.object({ min: z.enum(RARITIES), max: z.enum(RARITIES) }).strict(),
  })
  .strict();
const lootTablesSchema = z.object({ version: z.literal(LOOT_TABLES_VERSION), tables: z.record(slug, lootTableSchema) }).strict();

const zodIssues = (error: z.ZodError): MapIssue[] =>
  error.issues.slice(0, ISSUE_LIMIT).map((i) => ({ code: 'schema', path: i.path.join('.'), params: { message: i.message } }));

/** Pushes `duplicate_id` for every id seen before in the list. */
function checkUniqueIds(list: readonly { id: string }[], prefix: string, add: (issue: MapIssue) => void): void {
  const seen = new Set<string>();
  list.forEach((item, i) => {
    if (seen.has(item.id)) add({ code: 'duplicate_id', path: `${prefix}.${i}.id`, params: { id: item.id } });
    seen.add(item.id);
  });
}

/** Pushes `invalid_lock` when the lock breaks a rule. */
function checkLock(lock: Lock | undefined, path: string, add: (issue: MapIssue) => void): void {
  const reason = lock && lockProblem(lock);
  if (reason) add({ code: 'invalid_lock', path, params: { reason } });
}

export function validateCatalog(input: unknown): CatalogValidation {
  const parsed = catalogSchema.safeParse(input);
  if (!parsed.success) return { ok: false, issues: zodIssues(parsed.error) };
  const catalog = parsed.data as BattleCatalog;
  const issues: MapIssue[] = [];
  const seen = new Set<string>();
  catalog.textures.forEach((t, i) => {
    if (seen.has(`t:${t.id}`)) issues.push({ code: 'duplicate_id', path: `textures.${i}.id`, params: { id: t.id } });
    seen.add(`t:${t.id}`);
  });
  catalog.objects.forEach((o, i) => {
    if (seen.has(`o:${o.id}`)) issues.push({ code: 'duplicate_id', path: `objects.${i}.id`, params: { id: o.id } });
    seen.add(`o:${o.id}`);
  });
  return issues.length ? { ok: false, issues } : { ok: true, catalog, issues: [] };
}

export function validateLootTables(input: unknown): LootTablesValidation {
  const parsed = lootTablesSchema.safeParse(input);
  if (!parsed.success) return { ok: false, issues: zodIssues(parsed.error) };
  const tables = parsed.data as LootTables;
  const issues: MapIssue[] = [];
  for (const [id, t] of Object.entries(tables.tables)) {
    if (t.rolls.min > t.rolls.max) issues.push({ code: 'loot_rolls', path: `tables.${id}.rolls`, params: { min: t.rolls.min, max: t.rolls.max } });
    if (!Object.values(t.weights).some((w) => (w ?? 0) > 0)) issues.push({ code: 'loot_weights', path: `tables.${id}.weights` });
    if (RARITIES.indexOf(t.rarity.min) > RARITIES.indexOf(t.rarity.max)) {
      issues.push({ code: 'loot_rarity', path: `tables.${id}.rarity`, params: { min: t.rarity.min, max: t.rarity.max } });
    }
  }
  return issues.length ? { ok: false, issues } : { ok: true, tables, issues: [] };
}

/** The container catalog; with `loot` every `lootTable` must name one of its tables. */
export function validateContainerCatalog(input: unknown, loot?: LootTables): ContainerCatalogValidation {
  const parsed = containerCatalogSchema.safeParse(input);
  if (!parsed.success) return { ok: false, issues: zodIssues(parsed.error) };
  const catalog = parsed.data as ContainerCatalog;
  const issues: MapIssue[] = [];
  const add = (issue: MapIssue) => issues.push(issue);
  checkUniqueIds(catalog.containers, 'containers', add);
  catalog.containers.forEach((c, i) => {
    const { w, h } = c.footprint;
    if (!((w === 1 && h === 1) || (w === 2 && h === 1) || (w === 1 && h === 2))) add({ code: 'container_size', path: `containers.${i}.footprint`, params: { id: c.id, w, h } });
    if (loot && !Object.hasOwn(loot.tables, c.lootTable)) add({ code: 'unknown_loot_table', path: `containers.${i}.lootTable`, params: { id: c.id, table: c.lootTable } });
    checkLock(c.lockDefault, `containers.${i}.lockDefault`, add);
  });
  return issues.length ? { ok: false, issues } : { ok: true, catalog, issues: [] };
}

/** Full check of a map against the catalogs. On success `map` is the parsed map (missing lists filled with `[]`). */
export function validateBattleMap(input: unknown, catalog: BattleCatalog, options: MapValidationOptions = {}): MapValidation {
  const parsed = mapSchema.safeParse(input);
  if (!parsed.success) return { ok: false, issues: zodIssues(parsed.error), warnings: [] };
  const map = parsed.data as BattleMap & Required<Pick<BattleMap, 'entries' | 'portals' | 'containers'>>;
  const containers = options.containers ?? NO_CONTAINERS;
  const index = catalogIndex(catalog);
  const types = containerIndex(containers);
  const issues: MapIssue[] = [];
  const warnings: MapIssue[] = [];
  const add = (issue: MapIssue) => {
    if (issues.length < ISSUE_LIMIT) issues.push(issue);
  };
  const warn = (issue: MapIssue) => {
    if (warnings.length < ISSUE_LIMIT) warnings.push(issue);
  };

  if (RESERVED_MAP_IDS.includes(map.id)) add({ code: 'reserved_id', path: 'id', params: { id: map.id } });

  // Ground: exactly height x width known textures.
  let groundOk = map.ground.length === map.height;
  if (!groundOk) add({ code: 'ground_size', path: 'ground', params: { expected: map.height, actual: map.ground.length } });
  map.ground.forEach((row, y) => {
    if (row.length !== map.width) {
      groundOk = false;
      add({ code: 'ground_size', path: `ground.${y}`, params: { expected: map.width, actual: row.length } });
    }
    row.forEach((texture, x) => {
      if (!index.textures.has(texture)) add({ code: 'unknown_texture', path: `ground.${y}.${x}`, params: { id: texture } });
    });
  });

  // Objects: known, inside the map, `open` and `lock` only on openable ones, solid ones never share a cell.
  const solidAt = new Map<string, number>();
  /** Every cell of a solid object, with its id: containers and portals must not stand on them. */
  const solidObjectAt = new Map<string, string>();
  map.objects.forEach((obj, i) => {
    const def = index.objects.get(obj.id);
    if (!def) {
      add({ code: 'unknown_object', path: `objects.${i}.id`, params: { id: obj.id } });
      return;
    }
    if (!fitsInMap(map, obj, def)) {
      add({ code: 'out_of_bounds', path: `objects.${i}`, params: { id: obj.id, x: obj.x, y: obj.y } });
      return;
    }
    if (obj.open !== undefined && !def.openable) add({ code: 'not_openable', path: `objects.${i}.open`, params: { id: obj.id } });
    if (obj.lock !== undefined && !def.openable) add({ code: 'not_lockable', path: `objects.${i}.lock`, params: { id: obj.id } });
    checkLock(obj.lock, `objects.${i}.lock`, add);
    if (def.passable) return;
    for (const c of objectCells(obj, def)) solidObjectAt.set(`${c.x},${c.y}`, obj.id);
    for (const c of objectCells(obj, def)) {
      const key = `${c.x},${c.y}`;
      const other = solidAt.get(key);
      if (other !== undefined) {
        add({ code: 'overlap', path: `objects.${i}`, params: { id: obj.id, other: map.objects[other].id, x: c.x, y: c.y } });
        break;
      }
      solidAt.set(key, i);
    }
  });

  // Containers: a known type, inside the map, unique ids, never on a solid object or on another container.
  checkUniqueIds(map.containers, 'containers', add);
  const uids = new Set<string>();
  map.objects.forEach((o, i) => {
    if (o.uid === undefined) return;
    if (uids.has(o.uid)) add({ code: 'duplicate_id', path: `objects.${i}.uid`, params: { id: o.uid } });
    uids.add(o.uid);
  });
  const containerAt = new Map<string, string>();
  map.containers.forEach((box, i) => {
    const def = types.get(box.type);
    if (!def) {
      add({ code: 'unknown_container', path: `containers.${i}.type`, params: { id: box.id, type: box.type } });
      return;
    }
    if (!fitsInMap(map, box, def)) {
      add({ code: 'out_of_bounds', path: `containers.${i}`, params: { id: box.id, x: box.x, y: box.y } });
      return;
    }
    checkLock(box.lock, `containers.${i}.lock`, add);
    for (const c of objectCells(box, def)) {
      const key = `${c.x},${c.y}`;
      const other = containerAt.get(key) ?? solidObjectAt.get(key);
      if (other !== undefined) {
        add({ code: 'overlap', path: `containers.${i}`, params: { id: box.id, other, x: c.x, y: c.y } });
        break;
      }
    }
    for (const c of objectCells(box, def)) containerAt.set(`${c.x},${c.y}`, box.id);
  });

  // Roofs: inside the map, unique ids, a known texture (they may cover anything: they are only drawn).
  const roofs = map.roofs ?? [];
  checkUniqueIds(roofs, 'roofs', add);
  roofs.forEach((roof, i) => {
    if (!rectInMap(map, roof)) add({ code: 'out_of_bounds', path: `roofs.${i}`, params: { id: roof.id, x: roof.x, y: roof.y } });
    if (!index.textures.has(roof.texture)) add({ code: 'unknown_texture', path: `roofs.${i}.texture`, params: { id: roof.texture } });
  });

  // Portals: inside the map, unique ids, never on a solid object or a container (the cell must be walkable).
  checkUniqueIds(map.portals, 'portals', add);
  const portalOverlaps = new Set<number>();
  map.portals.forEach((portal, i) => {
    if (!rectInMap(map, portal)) {
      add({ code: 'out_of_bounds', path: `portals.${i}`, params: { id: portal.id, x: portal.x, y: portal.y } });
      portalOverlaps.add(i);
      return;
    }
    checkLock(portal.lock, `portals.${i}.lock`, add);
    for (const c of rectCells(portal.x, portal.y, portal.w, portal.h)) {
      const key = `${c.x},${c.y}`;
      const other = containerAt.get(key) ?? solidObjectAt.get(key);
      if (other !== undefined) {
        add({ code: 'overlap', path: `portals.${i}`, params: { id: portal.id, other, x: c.x, y: c.y } });
        portalOverlaps.add(i);
        break;
      }
    }
  });

  // Entries: inside the map, unique ids.
  checkUniqueIds(map.entries, 'entries', add);
  map.entries.forEach((e, i) => {
    if (!inBounds(map, e.x, e.y)) add({ code: 'out_of_bounds', path: `entries.${i}`, params: { id: e.id, x: e.x, y: e.y } });
  });

  // Cell overrides: inside the map, one per cell.
  const overridden = new Set<string>();
  map.cells.forEach((c, i) => {
    if (!inBounds(map, c.x, c.y)) add({ code: 'out_of_bounds', path: `cells.${i}`, params: { x: c.x, y: c.y } });
    const key = `${c.x},${c.y}`;
    if (overridden.has(key)) add({ code: 'duplicate_cell', path: `cells.${i}`, params: { x: c.x, y: c.y } });
    overridden.add(key);
  });

  // A portal on a cell made impassable by an override (objects and containers are reported above as `overlap`).
  const grid = groundOk ? deriveGrid(map, catalog, containers) : null;
  if (grid) {
    map.portals.forEach((portal, i) => {
      if (portalOverlaps.has(i)) return;
      const blocked = rectCells(portal.x, portal.y, portal.w, portal.h).find((c) => !grid[c.y][c.x].traversable);
      if (blocked) add({ code: 'portal_blocked', path: `portals.${i}`, params: { id: portal.id, x: blocked.x, y: blocked.y } });
    });
  }

  // Zones. Errors: a mark outside the map, the same cell marked twice in one zone. Warnings only: no start, no
  // exit, a mark on a cell nobody can stand on, an enemy spawn without a group.
  for (const zone of ZONES) {
    const list: Point[] = map.zones[zone];
    if (zone !== 'enemySpawn' && list.length === 0) warn({ code: 'zone_empty', path: `zones.${zone}` });
    const marked = new Set<string>();
    list.forEach((p, i) => {
      const path = `zones.${zone}.${i}`;
      if (!inBounds(map, p.x, p.y)) {
        add({ code: 'out_of_bounds', path, params: { x: p.x, y: p.y } });
        return;
      }
      const key = `${p.x},${p.y}`;
      if (marked.has(key)) add({ code: 'duplicate_cell', path, params: { x: p.x, y: p.y } });
      marked.add(key);
      if (grid && !grid[p.y][p.x].traversable) warn({ code: 'zone_blocked', path, params: { x: p.x, y: p.y } });
    });
  }
  // A patrol route: every point inside the map (an error), on a cell one can stand on (a warning).
  map.zones.enemySpawn.forEach((s, i) => {
    (s.patrol ?? []).forEach((p, j) => {
      const path = `zones.enemySpawn.${i}.patrol.${j}`;
      if (!inBounds(map, p.x, p.y)) add({ code: 'out_of_bounds', path, params: { x: p.x, y: p.y } });
      else if (grid && !grid[p.y][p.x].traversable) warn({ code: 'zone_blocked', path, params: { x: p.x, y: p.y } });
    });
  });
  map.zones.enemySpawn.forEach((p, i) => {
    if (p.group === undefined) warn({ code: 'enemy_no_group', path: `zones.enemySpawn.${i}`, params: { x: p.x, y: p.y } });
  });

  // The way out (a warning): from every start some exit cell should be reachable (a whole footprint blocks; doors
  // can be opened). Checked only on a map without errors and with at least one exit (no exit is its own warning).
  if (grid && !issues.length && map.zones.exit.length) {
    map.zones.playerStart.forEach((start, i) => {
      const reach = reachableCells(grid, [start]);
      if (!map.zones.exit.some((e) => reach[e.y][e.x])) warn({ code: 'exit_unreachable', path: `zones.playerStart.${i}`, params: { x: start.x, y: start.y } });
    });
  }

  // Exploration (warnings). A map with portals or containers is explored, so the hero needs a place to arrive;
  // a plain battle map (only zones) needs no entries.
  if (!map.entries.length && (map.portals.length || map.containers.length)) warn({ code: 'no_entries', path: 'entries' });
  map.entries.forEach((e, i) => {
    if (grid && inBounds(map, e.x, e.y) && !grid[e.y][e.x].traversable) warn({ code: 'entry_blocked', path: `entries.${i}`, params: { id: e.id, x: e.x, y: e.y } });
  });
  if (options.targets) {
    const targets = options.targets;
    map.portals.forEach((portal, i) => {
      const { map: target, entry } = portal.to;
      if (target === ZONE_EXIT) return;
      const entries = target === map.id ? map.entries.map((e) => e.id) : targets.get(target);
      if (!entries) warn({ code: 'portal_target_missing', path: `portals.${i}.to`, params: { id: portal.id, map: target, entry, reason: 'map' } });
      else if (!entries.includes(entry)) warn({ code: 'portal_target_missing', path: `portals.${i}.to`, params: { id: portal.id, map: target, entry, reason: 'entry' } });
    });
  }
  // From the entries every portal (one of its cells) and every container (one of its cells or a side neighbour,
  // since the hero searches it from next to it) should be reachable. Only on a map without errors.
  if (grid && !issues.length && map.entries.length) {
    const reach = reachableCells(grid, map.entries);
    const reached = (c: Point) => !!reach[c.y]?.[c.x];
    map.portals.forEach((portal, i) => {
      if (!rectCells(portal.x, portal.y, portal.w, portal.h).some(reached)) warn({ code: 'portal_unreachable', path: `portals.${i}`, params: { id: portal.id } });
    });
    map.containers.forEach((box, i) => {
      const def = types.get(box.type);
      if (!def) return;
      const near = objectCells(box, def).flatMap((c) => [c, { x: c.x + 1, y: c.y }, { x: c.x - 1, y: c.y }, { x: c.x, y: c.y + 1 }, { x: c.x, y: c.y - 1 }]);
      if (!near.some(reached)) warn({ code: 'container_unreachable', path: `containers.${i}`, params: { id: box.id } });
    });
  }

  return issues.length ? { ok: false, issues, warnings } : { ok: true, map, issues: [], warnings };
}
