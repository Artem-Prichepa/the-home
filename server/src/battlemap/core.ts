/**
 * Battle maps: a square grid seen strictly from above, assembled from catalog objects on ground textures.
 *
 * Pure code without Node or library imports: the server (validator, dev API, tests) and the client (BattleMapView,
 * the /dev/editor page) use the same types and the same rules. The zod schemas live in ./validate.ts (server only).
 */

/** Version every map is saved in. Version 1 maps (no entries, portals or containers) are still read and validated. */
export const BATTLEMAP_VERSION = 2;
export const BATTLEMAP_VERSIONS = [1, 2] as const;
export type BattleMapVersion = (typeof BATTLEMAP_VERSIONS)[number];
/** Version of the catalog files (objects.json, containers.json); separate from the map format. */
export const CATALOG_VERSION = 1;
/** A catalog folder: lower-case segments joined by `/`, no empty segments, no dots (so no `..`). */
export const FOLDER_RE = /^[a-z0-9_-]+(\/[a-z0-9_-]+)*$/;
/** Map ids are file names: lower-case letters, digits and dashes only (no dots, no slashes). */
export const MAP_ID_RE = /^[a-z0-9-]+$/;
/** The catalog files (objects.json, containers.json) share the folder with the maps, so no map may take their ids. */
export const RESERVED_MAP_IDS: readonly string[] = ['objects', 'containers', 'locations', 'graph', 'validate'];
/**
 * Target map of a portal that leads out of the location to the Zone map (the visit ends there). It is not a map id
 * (`$` is not allowed in one), and the target entry of such a portal is not used.
 */
export const ZONE_EXIT = '$zone';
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
/** What enemies of a spawn do before they notice the hero (exploration, a later step). */
export const SPAWN_BEHAVIORS = ['sleep', 'patrol', 'guard'] as const;
export type SpawnBehavior = (typeof SPAWN_BEHAVIORS)[number];
export const RARITIES = ['common', 'uncommon', 'rare', 'epic', 'legendary'] as const;
export type ContainerRarity = (typeof RARITIES)[number];

/**
 * Ways to open a lock (the rolls are a later step, see docs/SUBLOCATIONS.md): lockpick and knife use Dexterity
 * (the knife is harder), force (a crowbar, a rifle butt) and bare hands use Strength, a key needs no roll.
 */
export const LOCK_METHODS = ['lockpick', 'knife', 'force', 'hands', 'key'] as const;
export type LockMethod = (typeof LOCK_METHODS)[number];
/** Difficulty class of a lock: whole numbers in this range (PF2e: 10 is trivial, 40 is beyond a level 7 hero). */
export const LOCK_DC = { min: 5, max: 40 } as const;

/** An optional lock of a door, a window, a portal or a container. Breaking it only changes its state. */
export interface Lock {
  dc: number;
  /** At least one method, no repeats; `key` needs `keyId`. */
  methods: LockMethod[];
  /** Item id of the key that opens it without a roll. */
  keyId?: string;
}

/** Item ids of keys (`lock.keyId`), like the ids of the item catalog. */
export const ITEM_ID_RE = /^[a-z0-9_-]+$/;

/** What is wrong with a lock (the `reason` of an `invalid_lock` issue of the validator), or null. */
export function lockProblem(lock: Lock): string | null {
  if (!Number.isInteger(lock.dc) || lock.dc < LOCK_DC.min || lock.dc > LOCK_DC.max) return 'dc';
  if (lock.methods.length === 0) return 'no_methods';
  if (lock.methods.some((m) => !(LOCK_METHODS as readonly string[]).includes(m))) return 'unknown_method';
  if (new Set(lock.methods).size !== lock.methods.length) return 'duplicate_method';
  const key = lock.methods.includes('key');
  if (key && !lock.keyId) return 'key_without_id';
  if (!key && lock.keyId !== undefined) return 'key_id_without_key';
  if (lock.keyId !== undefined && !ITEM_ID_RE.test(lock.keyId)) return 'key_id';
  return null;
}

export interface Point {
  x: number;
  y: number;
}

/** A placed object: catalog id, top-left corner of its (rotated) footprint, rotation, initial state if openable. */
export interface MapObject {
  id: string;
  /**
   * Stable name of this object on its map (unique within the map, `^[a-z0-9-]+$`): the run state of a door is keyed by
   * it, so adding or removing other objects does not move it. Assigned on save (`<id>-<n>`) when absent.
   */
  uid?: string;
  x: number;
  y: number;
  rot: Rot;
  open?: boolean;
  /** Only on an openable object (a door, a window, a gate). */
  lock?: Lock;
}

/** A named cell where the hero appears when arriving on this map (from the Zone map or through a portal). */
export interface MapEntry extends Point {
  id: string;
}

/** A rectangle of cells that leads to an entry of another map (stairs, a doorway into a building). */
export interface MapPortal extends Point {
  id: string;
  /** Size in cells (1 when absent in the input; always written on save). */
  w: number;
  h: number;
  /** `map` is another map of the location, or ZONE_EXIT (back to the Zone map; `entry` is then not used). */
  to: { map: string; entry: string };
  /** Readable caption (Ukrainian), e.g. "Нагору". */
  label?: string;
  lock?: Lock;
}

/**
 * A roof over a building: a rectangle of cells drawn with a texture above the objects (below the fog). It hides while
 * the hero stands inside it (see roofHidden), so the rooms under it can be seen.
 */
export interface MapRoof extends Point {
  id: string;
  w: number;
  h: number;
  /** A texture of the catalog (`rust-roof`, say). */
  texture: string;
}

/** Whether a roof is hidden: the hero (in exploration or in a fight) stands inside its rectangle, edges included. */
export function roofHidden(roof: Pick<MapRoof, 'x' | 'y' | 'w' | 'h'>, hero: Point | null | undefined): boolean {
  return !!hero && hero.x >= roof.x && hero.x < roof.x + roof.w && hero.y >= roof.y && hero.y < roof.y + roof.h;
}

/** An item the map author put into a container (a key, say): it is there on top of the rolled loot. */
export interface PlacedItem {
  /** Id of an item of items.json. */
  itemId: string;
  qty: number;
}

/** At most this many placed lines in one container, each of at most PLACED_QTY_MAX pieces. */
export const PLACED_ITEMS_MAX = 8;
export const PLACED_QTY_MAX = 99;

/** A searchable container on the map: a type from containers.json, placed like an object. */
export interface MapContainer extends Point {
  id: string;
  type: string;
  rot: Rot;
  lock?: Lock;
  /** Items always inside, before the rolled loot (found by a search like any other line). */
  items?: PlacedItem[];
}

/** An optional override of one cell; fields left out keep the values derived from the ground and the objects. */
export interface CellOverride {
  x: number;
  y: number;
  passable?: boolean;
  /** Blocks the line of sight (a wall); absent: as the objects on the cell make it. */
  blocksLos?: boolean;
  cover?: Cover;
  difficult?: boolean;
  hazard?: string;
}

export interface SpawnPoint extends Point {
  /** Enemies of one group appear together (group numbers start at 1). A spawn without one only gets a warning. */
  group?: number;
  /** Before the alarm (exploration): asleep, walking around, standing guard. */
  behavior?: SpawnBehavior;
  /** Distance in cells at which they notice the hero. */
  alertRadius?: number;
  /**
   * Exploration: the cells a `patrol` group walks between, in order and round again (the first spawn of the group
   * that has them gives the route). Without one a patrol stands still.
   */
  patrol?: Point[];
}

/** Most points of one patrol route. */
export const PATROL_MAX = 16;

export interface MapZones {
  playerStart: Point[];
  enemySpawn: SpawnPoint[];
  exit: Point[];
}

export interface BattleMap {
  version: BattleMapVersion;
  id: string;
  name: string;
  tags: string[];
  width: number;
  height: number;
  /** Texture ids, `height` rows of `width` cells. */
  ground: string[][];
  objects: MapObject[];
  /** Version 2: where the hero appears on this map (absent in version 1, always written on save). */
  entries?: MapEntry[];
  /** Version 2: transitions to other maps of the location. */
  portals?: MapPortal[];
  /** Version 2: searchable containers (types from containers.json). */
  containers?: MapContainer[];
  /** Roofs over buildings (absent or empty: none; then the field is not written at all). */
  roofs?: MapRoof[];
  cells: CellOverride[];
  zones: MapZones;
  /** Computed on save (never edited by hand): every sprite id the map needs, both states of openable objects and containers. */
  sprites?: string[];
  /** Computed on save: every texture id used in `ground` and by the roofs. */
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
  version: typeof CATALOG_VERSION;
  textures: TextureDef[];
  objects: ObjectDef[];
}

/** A type of searchable container (containers.json): a box, a nightstand, a wardrobe, a crate, a body, a safe. */
export interface ContainerDef {
  id: string;
  label: string;
  folder?: string;
  /** Only 1x1, 2x1 or 1x2 (it can be rotated). */
  footprint: { w: number; h: number };
  rarity: ContainerRarity;
  /** Multiplier of the amount of loot. */
  capacity: number;
  /** Key of a table in server/content/loot-tables.json. */
  lootTable: string;
  /** /art/battle/objects/<id>.webp and <id>-open.webp (searched). */
  sprite: string;
  openSprite: string;
  blocksLos: boolean;
  /** False when absent in the input (always written by the validator). */
  passable: boolean;
  cover: Cover;
  /** The lock a newly placed container of this type gets in the editor. */
  lockDefault?: Lock;
}

export interface ContainerCatalog {
  version: typeof CATALOG_VERSION;
  containers: ContainerDef[];
}

/** The catalog of a map without containers (version 1 maps, tests, the battle core). */
export const NO_CONTAINERS: ContainerCatalog = { version: CATALOG_VERSION, containers: [] };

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

const containerIndexes = new WeakMap<ContainerCatalog, Map<string, ContainerDef>>();

/** Container types by id (built once per catalog object). */
export function containerIndex(containers: ContainerCatalog): Map<string, ContainerDef> {
  let index = containerIndexes.get(containers);
  if (!index) {
    index = new Map(containers.containers.map((c) => [c.id, c]));
    containerIndexes.set(containers, index);
  }
  return index;
}

/** Something placed on the grid with a rotation: an object or a container. */
type Placed = Pick<MapObject, 'x' | 'y' | 'rot'>;

/** Footprint after rotation: at 90 and 270 degrees width and height swap places. */
export function footprint(def: Pick<ObjectDef, 'footprint'>, rot: Rot): { w: number; h: number } {
  return rot === 90 || rot === 270 ? { w: def.footprint.h, h: def.footprint.w } : { ...def.footprint };
}

/** Cells of a rectangle (a portal, a footprint), row by row. */
export function rectCells(x: number, y: number, w: number, h: number): Point[] {
  const cells: Point[] = [];
  for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) cells.push({ x: x + dx, y: y + dy });
  return cells;
}

/** Every cell the object (or container) covers (some may lie outside the map if it does not fit). */
export function objectCells<T extends Placed>(obj: T, def: Pick<ObjectDef, 'footprint'>): Point[] {
  const { w, h } = footprint(def, obj.rot);
  return rectCells(obj.x, obj.y, w, h);
}

export function inBounds(map: Pick<BattleMap, 'width' | 'height'>, x: number, y: number): boolean {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < map.width && y < map.height;
}

export function fitsInMap<T extends Placed>(map: Pick<BattleMap, 'width' | 'height'>, obj: T, def: Pick<ObjectDef, 'footprint'>): boolean {
  const { w, h } = footprint(def, obj.rot);
  return inBounds(map, obj.x, obj.y) && obj.x + w <= map.width && obj.y + h <= map.height;
}

/** Whether a whole rectangle lies inside the map. */
export function rectInMap(map: Pick<BattleMap, 'width' | 'height'>, r: { x: number; y: number; w: number; h: number }): boolean {
  return inBounds(map, r.x, r.y) && r.x + r.w <= map.width && r.y + r.h <= map.height;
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

/** Auto-tiled walls (see ./autotile): one tile for each of the 16 masks of side neighbours. */
export const MASK_COUNT = 16;

/** `wall-<style>-auto`, the style in group 1. */
export const AUTO_WALL_RE = /^wall-([a-z0-9]+)-auto$/;

export function isAutoWall(id: string): boolean {
  return AUTO_WALL_RE.test(id);
}

/** Style of an auto-tiled wall (`brick` of `wall-brick-auto`), or null for any other object. */
export function autoWallStyle(id: string): string | null {
  return AUTO_WALL_RE.exec(id)?.[1] ?? null;
}

export function autoWallId(style: string): string {
  return `wall-${style}-auto`;
}

/** `m00` … `m15`. */
export function tileName(mask: number): string {
  return `m${String(mask).padStart(2, '0')}`;
}

/** Picture of the tile of a mask, beside the catalog sprite (`…/m00.webp` → `…/m05.webp`). */
export function autotileSprite(def: Pick<ObjectDef, 'sprite'>, mask: number): string {
  const slash = def.sprite.lastIndexOf('/');
  const dot = def.sprite.lastIndexOf('.');
  const ext = dot > slash ? def.sprite.slice(dot) : '.webp';
  return `${def.sprite.slice(0, slash + 1)}${tileName(mask)}${ext}`;
}

/**
 * Sprite id of a tile: `wall-<style>-auto-mNN`. The file names (`m00`…) repeat in every style folder, so the id
 * carries the object id (sprite ids are otherwise file names, see `spriteId`).
 */
export function autotileSpriteId(def: Pick<ObjectDef, 'id'>, mask: number): string {
  return `${def.id}-${tileName(mask)}`;
}

/** All 16 tiles of an auto-tiled wall: id and picture. */
export function autotileSprites(def: Pick<ObjectDef, 'id' | 'sprite'>): { id: string; path: string }[] {
  return Array.from({ length: MASK_COUNT }, (_, mask) => ({ id: autotileSpriteId(def, mask), path: autotileSprite(def, mask) }));
}

const COVER_RANK: Record<Cover, number> = { none: 0, half: 1, full: 2 };
const maxCover = (a: Cover, b: Cover): Cover => (COVER_RANK[b] > COVER_RANK[a] ? b : a);

/**
 * The derived grid, `[y][x]`. Ground gives `difficult`; objects take the strictest values of everything on a cell
 * (one impassable object makes the cell impassable, the best cover wins); a cell override replaces single fields.
 * Containers count like objects that never open (searching one does not change the cell); without their catalog
 * (the battle core) they are left out. Unknown ids and cells outside the map are skipped (the validator reports them).
 */
export function deriveGrid(map: BattleMap, catalog: BattleCatalog, containers: ContainerCatalog = NO_CONTAINERS): CellInfo[][] {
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
  const types = containerIndex(containers);
  for (const box of map.containers ?? []) {
    const def = types.get(box.type);
    if (!def) continue;
    for (const { x, y } of objectCells(box, def)) {
      const cell = grid[y]?.[x];
      if (!cell) continue;
      cell.passable &&= def.passable;
      cell.traversable &&= def.passable;
      cell.blocksLos ||= def.blocksLos;
      cell.cover = maxCover(cell.cover, def.cover);
    }
  }
  for (const o of map.cells) {
    const cell = grid[o.y]?.[o.x];
    if (!cell) continue;
    if (o.passable !== undefined) cell.passable = cell.traversable = o.passable;
    if (o.blocksLos !== undefined) cell.blocksLos = o.blocksLos;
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

/**
 * Sprite ids the map needs (both states of openable objects and of containers, all 16 tiles of an auto-tiled wall)
 * and texture ids of its ground, sorted and unique.
 */
export function collectSprites(
  map: Pick<BattleMap, 'ground' | 'objects' | 'containers' | 'roofs'>,
  catalog: BattleCatalog,
  containers: ContainerCatalog = NO_CONTAINERS,
): { sprites: string[]; textures: string[] } {
  const index = catalogIndex(catalog);
  const sprites = new Set<string>();
  for (const obj of map.objects) {
    const def = index.objects.get(obj.id);
    if (!def) continue;
    if (isAutoWall(def.id)) {
      for (const tile of autotileSprites(def)) sprites.add(tile.id);
      continue;
    }
    sprites.add(spriteId(def.sprite));
    if (def.openable && def.openSprite) sprites.add(spriteId(def.openSprite));
  }
  const types = containerIndex(containers);
  for (const box of map.containers ?? []) {
    const def = types.get(box.type);
    if (!def) continue;
    sprites.add(spriteId(def.sprite));
    sprites.add(spriteId(def.openSprite));
  }
  const textures = new Set([...map.ground.flat(), ...(map.roofs ?? []).map((r) => r.texture)]);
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
