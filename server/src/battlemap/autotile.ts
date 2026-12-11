/**
 * Solid walls (`agent-task-walls-1.md`): a wall cell of an auto-tiled style (`wall-<style>-auto`, 1x1) is drawn with
 * one of 16 tiles picked by which of its four side neighbours are walls too, so the outline and the shadow stay only
 * on the sides that face the floor and a row of cells reads as one wall.
 *
 * The mask is never stored in the map: it is computed whenever the map is drawn (the editor, the game). Pure code
 * without Node or library imports, like ./core.
 *
 * Tiles: `client/public/art/battle/objects/walls/autotile/<style>/m00.webp … m15.webp`; the catalog sprite of the
 * object is `m00` (a wall with no neighbours, also the fallback) and the other tiles sit beside it.
 */
import {
  autotileSprite,
  catalogIndex,
  isAutoWall,
  objectCells,
  objectState,
  type BattleCatalog,
  type BattleMap,
  type MapObject,
  type ObjectDef,
} from './core';

export { AUTO_WALL_RE, autotileSprite, autotileSpriteId, autotileSprites, autoWallId, autoWallStyle, isAutoWall, MASK_COUNT, tileName } from './core';

/** Bits of the mask: the neighbour above, to the right, below, to the left is a wall. */
export const MASK = { up: 1, right: 2, down: 4, left: 8 } as const;

/** Folders of the catalog whose objects close a wall line when they are shut (doors, windows). */
const WALL_OPENING_FOLDERS = ['buildings/doors', 'buildings/windows'];

/**
 * Whether the object counts as a wall for its neighbours: an auto-tiled wall of any style, or a door or a window
 * (folders `buildings/doors`, `buildings/windows`) while it is shut; one that never opens (a broken window) always.
 * Open doors and windows, doorways, old wall pieces and everything else leave a gap.
 */
export function joinsWalls(obj: MapObject, def: ObjectDef): boolean {
  if (isAutoWall(def.id)) return true;
  const folder = def.folder ?? '';
  if (!WALL_OPENING_FOLDERS.some((f) => folder === f || folder.startsWith(`${f}/`))) return false;
  return !(def.openable && obj.open);
}

export function maskOf(n: { up: boolean; right: boolean; down: boolean; left: boolean }): number {
  return (n.up ? MASK.up : 0) | (n.right ? MASK.right : 0) | (n.down ? MASK.down : 0) | (n.left ? MASK.left : 0);
}

/**
 * Masks of the auto-tiled walls of a map, by index in `map.objects` (other objects are not in the result). A
 * neighbour cell outside the map is no wall. Doors and windows count in their state in `map.objects` (`open`): the
 * editor passes the initial state, a battle the current one.
 */
export function autoWallMasks(map: Pick<BattleMap, 'width' | 'height' | 'objects'>, catalog: BattleCatalog): Map<number, number> {
  const index = catalogIndex(catalog);
  const wall: boolean[][] = Array.from({ length: map.height }, () => new Array<boolean>(map.width).fill(false));
  const autos: number[] = [];
  map.objects.forEach((obj, i) => {
    const def = index.objects.get(obj.id);
    if (!def || !joinsWalls(obj, def)) return;
    if (isAutoWall(def.id)) autos.push(i);
    for (const { x, y } of objectCells(obj, def)) if (wall[y] && x >= 0 && x < map.width) wall[y][x] = true;
  });
  const at = (x: number, y: number) => wall[y]?.[x] === true;
  const masks = new Map<number, number>();
  for (const i of autos) {
    const { x, y } = map.objects[i];
    masks.set(i, maskOf({ up: at(x, y - 1), right: at(x + 1, y), down: at(x, y + 1), left: at(x - 1, y) }));
  }
  return masks;
}

/** The picture an object is drawn with: the tile of its mask for an auto-tiled wall, else its sprite in its state. */
export function drawnSprite(obj: MapObject, def: ObjectDef, mask: number | undefined): string {
  return mask !== undefined && isAutoWall(def.id) ? autotileSprite(def, mask) : objectState(obj, def).sprite;
}
