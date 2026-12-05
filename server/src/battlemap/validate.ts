/**
 * Validation of battle maps and of the object catalog: zod for the shape, then pure checks of the content.
 * Errors (bad shape, out of bounds, ground size, unknown ids, overlapping solid objects) block saving. The zone
 * rules (a start and an exit exist, every exit is reachable, marks stand on passable cells, enemies have a
 * group) only give warnings: the map is saved anyway and the editor shows them.
 * The same functions serve the tests and the save endpoint of the dev API.
 */
import { z } from 'zod';
import {
  BATTLEMAP_VERSION,
  catalogIndex,
  COVERS,
  deriveGrid,
  fitsInMap,
  FOLDER_RE,
  inBounds,
  MAP_ID_RE,
  MAP_SIZE,
  objectCells,
  reachableCells,
  RESERVED_MAP_IDS,
  ROTATIONS,
  ZONES,
  type BattleCatalog,
  type BattleMap,
  type Point,
} from './core';

/** One problem: a code the editor translates, where it is (a JSON path) and details. */
export interface MapIssue {
  code: string;
  path: string;
  params?: Record<string, string | number>;
}

/** `issues` are errors (nothing is saved); `warnings` never block saving. */
export type MapValidation = { ok: true; map: BattleMap; issues: []; warnings: MapIssue[] } | { ok: false; issues: MapIssue[]; warnings: MapIssue[] };
export type CatalogValidation = { ok: true; catalog: BattleCatalog; issues: [] } | { ok: false; issues: MapIssue[] };

/** More issues than this are cut off: a wrong map size alone would otherwise list hundreds of cells. */
export const ISSUE_LIMIT = 100;

const slug = z.string().regex(MAP_ID_RE).max(64);
const coord = z.number().int().min(0).max(MAP_SIZE.max - 1);
const cover = z.enum(COVERS);
const rot = z.union([z.literal(ROTATIONS[0]), z.literal(ROTATIONS[1]), z.literal(ROTATIONS[2]), z.literal(ROTATIONS[3])]);
const point = z.object({ x: coord, y: coord }).strict();
const spritePath = z.string().regex(/^\/art\/[a-z0-9/_-]+\.(webp|png|svg)$/);

const mapSchema = z
  .object({
    version: z.literal(BATTLEMAP_VERSION),
    id: slug,
    name: z.string().trim().min(1).max(80),
    tags: z.array(slug).max(16),
    width: z.number().int().min(MAP_SIZE.min).max(MAP_SIZE.max),
    height: z.number().int().min(MAP_SIZE.min).max(MAP_SIZE.max),
    ground: z.array(z.array(z.string().max(64)).max(MAP_SIZE.max)).max(MAP_SIZE.max),
    objects: z
      .array(z.object({ id: slug, x: coord, y: coord, rot, open: z.boolean().optional() }).strict())
      .max(MAP_SIZE.max * MAP_SIZE.max)
      .default([]),
    cells: z
      .array(
        z
          .object({
            x: coord,
            y: coord,
            passable: z.boolean().optional(),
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
        enemySpawn: z.array(z.object({ x: coord, y: coord, group: z.number().int().min(1).max(9).optional() }).strict()).max(64).default([]),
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
    version: z.literal(BATTLEMAP_VERSION),
    textures: z.array(z.object({ id: slug, sprite: spritePath, difficult: z.boolean() }).strict()).min(1),
    objects: z.array(objectDefSchema),
  })
  .strict();

const zodIssues = (error: z.ZodError): MapIssue[] =>
  error.issues.slice(0, ISSUE_LIMIT).map((i) => ({ code: 'schema', path: i.path.join('.'), params: { message: i.message } }));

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

/** Full check of a map against a catalog. On success `map` is the parsed map (missing lists filled with `[]`). */
export function validateBattleMap(input: unknown, catalog: BattleCatalog): MapValidation {
  const parsed = mapSchema.safeParse(input);
  if (!parsed.success) return { ok: false, issues: zodIssues(parsed.error), warnings: [] };
  const map = parsed.data as BattleMap;
  const index = catalogIndex(catalog);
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

  // Objects: known, inside the map, `open` only on openable ones, solid ones never share a cell.
  const solidAt = new Map<string, number>();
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
    if (def.passable) return;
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

  // Cell overrides: inside the map, one per cell.
  const overridden = new Set<string>();
  map.cells.forEach((c, i) => {
    if (!inBounds(map, c.x, c.y)) add({ code: 'out_of_bounds', path: `cells.${i}`, params: { x: c.x, y: c.y } });
    const key = `${c.x},${c.y}`;
    if (overridden.has(key)) add({ code: 'duplicate_cell', path: `cells.${i}`, params: { x: c.x, y: c.y } });
    overridden.add(key);
  });

  // Zones. Errors: a mark outside the map, the same cell marked twice in one zone. Warnings only: no start, no
  // exit, a mark on a cell nobody can stand on, an enemy spawn without a group.
  const grid = groundOk ? deriveGrid(map, catalog) : null;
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

  return issues.length ? { ok: false, issues, warnings } : { ok: true, map, issues: [], warnings };
}
