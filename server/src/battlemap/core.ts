/**
 * Battle maps: a square grid seen strictly from above, assembled from catalog objects on ground textures.
 *
 * Pure code without Node or library imports: the server (validator, dev API, tests) and the client (BattleMapView,
 * the /dev/editor page) use the same types and the same rules. The zod schemas live in ./validate.ts (server only).
 */

export const BATTLEMAP_VERSION = 1;
/** A catalog folder: lower-case segments joined by `/`, no empty segments, no dots (so no `..`). */
export const FOLDER_RE = /^[a-z0-9_-]+(\/[a-z0-9_-]+)*$/;
/** Map ids are file names: lower-case letters, digits and dashes only (no dots, no slashes). */
export const MAP_ID_RE = /^[a-z0-9-]+$/;
/** `objects` is the catalog file (objects.json) in the same folder, so no map may take that id. */
export const RESERVED_MAP_IDS: readonly string[] = ['objects'];
/** Width and height in cells (the JSON body limit of the API keeps a 48x48 map well inside 100 kB). */
export const MAP_SIZE = { min: 4, max: 48 } as const;
/** Size of one cell on screen, in pixels. */
export const CELL_PX = 64;

export const COVERS = ['none', 'half', 'full'] as const;
export type Cover = (typeof COVERS)[number];
export const ROTATIONS = [0, 90, 180, 270] as const;
export type Rot = (typeof ROTATIONS)[number];
export const ZONES = ['playerStart', 'enemySpawn', 'exit'] as const;
export type ZoneName = (typeof ZONES)[number];

export interface Point {
  x: number;
  y: number;
}

/** A placed object: catalog id, top-left corner of its (rotated) footprint, rotation, initial state if openable. */
export interface MapObject {
  id: string;
  x: number;
  y: number;
  rot: Rot;
  open?: boolean;
}

/** An optional override of one cell; fields left out keep the values derived from the ground and the objects. */
export interface CellOverride {
  x: number;
  y: number;
  passable?: boolean;
  cover?: Cover;
  difficult?: boolean;
  hazard?: string;
}

export interface SpawnPoint extends Point {
  /** Enemies of one group appear together (group numbers start at 1). A spawn without one only gets a warning. */
  group?: number;
}

export interface MapZones {
  playerStart: Point[];
  enemySpawn: SpawnPoint[];
  exit: Point[];
}

export interface BattleMap {
  version: typeof BATTLEMAP_VERSION;
  id: string;
  name: string;
  tags: string[];
  width: number;
  height: number;
  /** Texture ids, `height` rows of `width` cells. */
  ground: string[][];
  objects: MapObject[];
  cells: CellOverride[];
  zones: MapZones;
  /** Computed on save (never edited by hand): every sprite id the map needs, both states of openable objects. */
  sprites?: string[];
  /** Computed on save: every texture id used in `ground`. */
  textures?: string[];
}

export interface ObjectDef {
  id: string;
  /** Folder of the editor's object tree, segments joined by `/` (e.g. `nature/rocks`); none means "no folder". */
  folder?: string;
  /** Readable name in the editor (Ukrainian); the id is shown when it is missing. */
  label?: string;
  footprint: { w: number; h: number };
  passable: boolean;
  blocksLos: boolean;
  cover: Cover;
  /** Path of the picture, e.g. /art/battle/objects/<id>.webp. */
  sprite: string;
  /** Doors, gates, wickets, windows: the only state an object has (objects are never destroyed). */
  openable?: boolean;
  openPassable?: boolean;
  openBlocksLos?: boolean;
  openCover?: Cover;
  openSprite?: string;
}

export interface TextureDef {
  id: string;
  sprite: string;
  /** Mud and swamp: moving into such a cell costs double. */
  difficult: boolean;
}

export interface BattleCatalog {
  version: typeof BATTLEMAP_VERSION;
  textures: TextureDef[];
  objects: ObjectDef[];
}

/** What a cell is like after the ground, the objects (in their current state) and the overrides. */
export interface CellInfo {
  passable: boolean;
  /** Passable now or after opening an object on it (a closed door): what reachability checks use. */
  traversable: boolean;
  blocksLos: boolean;
  cover: Cover;
  difficult: boolean;
  hazard?: string;
}

interface CatalogIndex {
  objects: Map<string, ObjectDef>;
  textures: Map<string, TextureDef>;
}

const indexes = new WeakMap<BattleCatalog, CatalogIndex>();

/** Lookup tables of a catalog (built once per catalog object). */
export function catalogIndex(catalog: BattleCatalog): CatalogIndex {
  let index = indexes.get(catalog);
  if (!index) {
    index = {
      objects: new Map(catalog.objects.map((o) => [o.id, o])),
      textures: new Map(catalog.textures.map((t) => [t.id, t])),
    };
    indexes.set(catalog, index);
  }
  return index;
}

/** Footprint after rotation: at 90 and 270 degrees width and height swap places. */
export function footprint(def: Pick<ObjectDef, 'footprint'>, rot: Rot): { w: number; h: number } {
  return rot === 90 || rot === 270 ? { w: def.footprint.h, h: def.footprint.w } : { ...def.footprint };
}

/** Every cell the object covers (some may lie outside the map if the object does not fit). */
export function objectCells(obj: MapObject, def: Pick<ObjectDef, 'footprint'>): Point[] {
  const { w, h } = footprint(def, obj.rot);
  const cells: Point[] = [];
  for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) cells.push({ x: obj.x + dx, y: obj.y + dy });
  return cells;
}

export function inBounds(map: Pick<BattleMap, 'width' | 'height'>, x: number, y: number): boolean {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < map.width && y < map.height;
}

export function fitsInMap(map: Pick<BattleMap, 'width' | 'height'>, obj: MapObject, def: Pick<ObjectDef, 'footprint'>): boolean {
  const { w, h } = footprint(def, obj.rot);
  return inBounds(map, obj.x, obj.y) && obj.x + w <= map.width && obj.y + h <= map.height;
}

/** Properties of an object in its current state (open or closed). */
export function objectState(obj: MapObject, def: ObjectDef): { passable: boolean; blocksLos: boolean; cover: Cover; sprite: string } {
  if (def.openable && obj.open) {
    return {
      passable: def.openPassable ?? def.passable,
      blocksLos: def.openBlocksLos ?? def.blocksLos,
      cover: def.openCover ?? def.cover,
      sprite: def.openSprite ?? def.sprite,
    };
  }
  return { passable: def.passable, blocksLos: def.blocksLos, cover: def.cover, sprite: def.sprite };
}

/** A sprite id is the file name of its picture without the folder and the extension. */
export function spriteId(path: string): string {
  const file = path.slice(path.lastIndexOf('/') + 1);
  const dot = file.lastIndexOf('.');
  return dot > 0 ? file.slice(0, dot) : file;
}

const COVER_RANK: Record<Cover, number> = { none: 0, half: 1, full: 2 };
const maxCover = (a: Cover, b: Cover): Cover => (COVER_RANK[b] > COVER_RANK[a] ? b : a);

/**
 * The derived grid, `[y][x]`. Ground gives `difficult`; objects take the strictest values of everything on a cell
 * (one impassable object makes the cell impassable, the best cover wins); a cell override replaces single fields.
 * Unknown ids and cells outside the map are skipped (the validator reports them).
 */
export function deriveGrid(map: BattleMap, catalog: BattleCatalog): CellInfo[][] {
  const index = catalogIndex(catalog);
  const grid: CellInfo[][] = [];
  for (let y = 0; y < map.height; y++) {
    const row: CellInfo[] = [];
    for (let x = 0; x < map.width; x++) {
      const texture = index.textures.get(map.ground[y]?.[x] ?? '');
      row.push({ passable: true, traversable: true, blocksLos: false, cover: 'none', difficult: texture?.difficult ?? false });
    }
    grid.push(row);
  }
  for (const obj of map.objects) {
    const def = index.objects.get(obj.id);
    if (!def) continue;
    const state = objectState(obj, def);
    const canOpen = !!def.openable && (def.openPassable ?? def.passable);
    for (const { x, y } of objectCells(obj, def)) {
      const cell = grid[y]?.[x];
      if (!cell) continue;
      cell.passable &&= state.passable;
      cell.traversable &&= state.passable || def.passable || canOpen;
      cell.blocksLos ||= state.blocksLos;
      cell.cover = maxCover(cell.cover, state.cover);
    }
  }
  for (const o of map.cells) {
    const cell = grid[o.y]?.[o.x];
    if (!cell) continue;
    if (o.passable !== undefined) cell.passable = cell.traversable = o.passable;
    if (o.cover !== undefined) cell.cover = o.cover;
    if (o.difficult !== undefined) cell.difficult = o.difficult;
    if (o.hazard !== undefined) cell.hazard = o.hazard;
  }
  return grid;
}

const STEPS: readonly Point[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
];

/**
 * Breadth-first search over traversable cells from `starts`, moving only to the four side neighbours (a diagonal
 * squeeze between two blocked corners never counts, so whatever is reachable here is reachable in combat too).
 * Returns `[y][x]` flags.
 */
export function reachableCells(grid: CellInfo[][], starts: Point[]): boolean[][] {
  const seen = grid.map((row) => row.map(() => false));
  const queue: Point[] = [];
  for (const s of starts) {
    if (grid[s.y]?.[s.x]?.traversable && !seen[s.y][s.x]) {
      seen[s.y][s.x] = true;
      queue.push(s);
    }
  }
  for (let i = 0; i < queue.length; i++) {
    const { x, y } = queue[i];
    for (const step of STEPS) {
      const nx = x + step.x;
      const ny = y + step.y;
      if (grid[ny]?.[nx]?.traversable && !seen[ny][nx]) {
        seen[ny][nx] = true;
        queue.push({ x: nx, y: ny });
      }
    }
  }
  return seen;
}

/** Sprite ids the map needs (both states of openable objects) and texture ids of its ground, sorted and unique. */
export function collectSprites(map: Pick<BattleMap, 'ground' | 'objects'>, catalog: BattleCatalog): { sprites: string[]; textures: string[] } {
  const index = catalogIndex(catalog);
  const sprites = new Set<string>();
  for (const obj of map.objects) {
    const def = index.objects.get(obj.id);
    if (!def) continue;
    sprites.add(spriteId(def.sprite));
    if (def.openable && def.openSprite) sprites.add(spriteId(def.openSprite));
  }
  const textures = new Set(map.ground.flat());
  return { sprites: [...sprites].sort(), textures: [...textures].sort() };
}

/** Index of the topmost object (the last one drawn) covering the cell, or -1. */
export function objectAt(map: BattleMap, catalog: BattleCatalog, x: number, y: number): number {
  const index = catalogIndex(catalog);
  for (let i = map.objects.length - 1; i >= 0; i--) {
    const obj = map.objects[i];
    const def = index.objects.get(obj.id);
    if (!def) {
      if (obj.x === x && obj.y === y) return i;
      continue;
    }
    const { w, h } = footprint(def, obj.rot);
    if (x >= obj.x && x < obj.x + w && y >= obj.y && y < obj.y + h) return i;
  }
  return -1;
}
