/**
 * Migration of one map to auto-tiled walls (`npm run maps:autowall -- <id>`, `agent-task-walls-1.md`): the old wall
 * pieces of a style (`wall-<style>-1x1-a..d`, `wall-<style>-h`, `wall-<style>-v`) become `wall-<style>-auto`, cell
 * for cell, so the map blocks exactly the same cells and its walls join when drawn. Pure code like ./core.
 *
 * Breaches, doorways and the pieces of a style without an auto-tiled wall in the catalog stay as they are. Maps are
 * never migrated by themselves: the script is run on one map at a time, by hand.
 */
import { autoWallId, catalogIndex, inBounds, isAutoWall, objectCells, type BattleCatalog, type BattleMap, type MapObject } from './core';

/** The old wall pieces: style in group 1. */
export const OLD_WALL_RE = /^wall-([a-z0-9]+)-(?:1x1-[a-d]|h|v)$/;

export interface AutowallResult {
  map: BattleMap;
  /** Old wall objects replaced. */
  replaced: number;
  /** Auto-tiled wall cells put in their place (a 2x1 piece gives two; a cell that already has one gets none). */
  walls: number;
  /** Styles met, sorted. */
  styles: string[];
}

/**
 * The map with every old wall piece replaced by auto-tiled walls on its cells, in its place in the drawing order.
 * The old `uid` is dropped (walls never open, so no run state is keyed by it); new ones are assigned on save.
 */
export function autowallMap(map: BattleMap, catalog: BattleCatalog): AutowallResult {
  const index = catalogIndex(catalog);
  const key = (x: number, y: number) => `${x},${y}`;
  const taken = new Set(map.objects.filter((o) => isAutoWall(o.id)).map((o) => key(o.x, o.y)));
  const styles = new Set<string>();
  let replaced = 0;
  let walls = 0;
  const objects: MapObject[] = [];
  for (const obj of map.objects) {
    const style = OLD_WALL_RE.exec(obj.id)?.[1];
    const def = index.objects.get(obj.id);
    const auto = style ? autoWallId(style) : null;
    if (!style || !def || !auto || !index.objects.has(auto)) {
      objects.push(obj);
      continue;
    }
    replaced += 1;
    styles.add(style);
    for (const { x, y } of objectCells(obj, def)) {
      if (!inBounds(map, x, y) || taken.has(key(x, y))) continue;
      taken.add(key(x, y));
      objects.push({ id: auto, x, y, rot: 0 });
      walls += 1;
    }
  }
  return { map: replaced ? { ...map, objects } : map, replaced, walls, styles: [...styles].sort() };
}
