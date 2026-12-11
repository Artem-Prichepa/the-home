/**
 * Solid walls (`agent-task-walls-1.md`): the mask of an auto-tiled wall from its side neighbours, the tiles it is
 * drawn with, the wall brush of the editor and the migration of old wall pieces (`npm run maps:autowall`). The tiles
 * themselves are not drawn yet: the tests use the paths, not the pictures.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { autotileSprite, autoWallMasks, drawnSprite, joinsWalls, MASK, maskOf, tileName } from '../src/battlemap/autotile';
import { autowallMap, OLD_WALL_RE } from '../src/battlemap/autowall';
import { autoWallStyle, catalogIndex, collectSprites, deriveGrid, isAutoWall, type BattleCatalog, type BattleMap, type MapObject } from '../src/battlemap/core';
import { createMap, eraseCell, placeObject, placeWall } from '../src/battlemap/edit';
import { normalizeBattleMap, serializeBattleMap } from '../src/battlemap/serialize';
import { BATTLEMAPS_DIR, BattleMapStore, CATALOG_FILE, CONTAINERS_FILE } from '../src/battlemap/store';
import { validateBattleMap, validateCatalog } from '../src/battlemap/validate';
import { autowallCommand } from '../src/tools/maps-autowall';

const readJson = (file: string): unknown => JSON.parse(fs.readFileSync(path.join(BATTLEMAPS_DIR, file), 'utf8'));
const catalogResult = validateCatalog(readJson(CATALOG_FILE));
if (!catalogResult.ok) throw new Error('objects.json is broken');
const catalog: BattleCatalog = catalogResult.catalog;
const def = (id: string) => catalogIndex(catalog).objects.get(id)!;

const W = 'wall-concrete-auto';

/**
 * A map drawn with characters: `#` concrete auto wall, `b` brick auto wall, `D`/`d` closed / open wooden door,
 * `W` closed window, `x` an old concrete block, `c` a crate, `.` floor.
 */
function mapOf(rows: string[]): BattleMap {
  const objects: MapObject[] = [];
  rows.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      if (ch === '#') objects.push({ id: W, x, y, rot: 0 });
      if (ch === 'b') objects.push({ id: 'wall-brick-auto', x, y, rot: 0 });
      if (ch === 'D' || ch === 'd') objects.push({ id: 'door-wood', x, y, rot: 0, open: ch === 'd' });
      if (ch === 'W') objects.push({ id: 'window-frame', x, y, rot: 0, open: false });
      if (ch === 'x') objects.push({ id: 'wall-concrete-1x1-a', x, y, rot: 0 });
      if (ch === 'c') objects.push({ id: 'crate-wood', x, y, rot: 0 });
    }),
  );
  const map = createMap({ id: 'walls', name: 'Стіни', width: rows[0].length, height: rows.length, texture: 'asphalt' });
  return { ...map, objects };
}

/** Mask of the auto wall on a cell. */
function maskAt(map: BattleMap, x: number, y: number): number | undefined {
  const masks = autoWallMasks(map, catalog);
  const i = map.objects.findIndex((o) => o.x === x && o.y === y && isAutoWall(o.id));
  return masks.get(i);
}

const { up: U, right: R, down: D, left: L } = MASK;

describe('auto-tiled walls: the catalog', () => {
  it('one 1x1 auto wall per style: impassable, blocks sight, full cover, sprite m00 in walls/autotile/<style>/', () => {
    for (const style of ['brick', 'concrete']) {
      const d = def(`wall-${style}-auto`);
      expect(d, style).toMatchObject({ footprint: { w: 1, h: 1 }, passable: false, blocksLos: true, cover: 'full', folder: 'buildings/walls' });
      expect(d.sprite).toBe(`/art/battle/objects/walls/autotile/${style}/m00.webp`);
      expect(d.openable).toBeUndefined();
      expect(autoWallStyle(d.id)).toBe(style);
    }
    // The old pieces stay: maps on them keep working.
    for (const id of ['wall-brick-1x1-a', 'wall-brick-h', 'wall-brick-v', 'wall-concrete-1x1-d', 'wall-concrete-h', 'wall-concrete-v']) expect(def(id), id).toBeDefined();
    expect(isAutoWall('wall-brick-h')).toBe(false);
    expect(isAutoWall('wall-unit')).toBe(false);
  });

  it('the tile of a mask sits beside m00; ids carry the style, so the two folders do not clash', () => {
    expect(tileName(0)).toBe('m00');
    expect(tileName(15)).toBe('m15');
    expect(autotileSprite(def(W), 5)).toBe('/art/battle/objects/walls/autotile/concrete/m05.webp');
    const map = mapOf(['#b']);
    const { sprites } = collectSprites(map, catalog);
    expect(sprites).toHaveLength(32);
    expect(sprites).toContain('wall-concrete-auto-m00');
    expect(sprites).toContain('wall-brick-auto-m15');
    expect(sprites.some((id) => id === 'm00')).toBe(false);
  });

  it('walls/autotile/<style>/ has either all 16 tiles of 64x64 or none yet (the art comes later)', () => {
    const publicDir = path.resolve(BATTLEMAPS_DIR, '..', '..', '..', 'client', 'public');
    for (const style of ['brick', 'concrete']) {
      const files = Array.from({ length: 16 }, (_, m) => path.join(publicDir, autotileSprite(def(`wall-${style}-auto`), m)));
      const present = files.filter((f) => fs.existsSync(f)).length;
      expect([0, 16], style).toContain(present);
    }
  });
});

describe('auto-tiled walls: the mask', () => {
  it('bits: up 1, right 2, down 4, left 8; all 16 combinations are distinct', () => {
    const seen = new Set<number>();
    for (let m = 0; m < 16; m++) {
      const n = { up: !!(m & 1), right: !!(m & 2), down: !!(m & 4), left: !!(m & 8) };
      expect(maskOf(n)).toBe(m);
      seen.add(maskOf(n));
    }
    expect(seen.size).toBe(16);
  });

  it('every one of the 16 neighbour combinations around a wall gives its mask on a map', () => {
    for (let m = 0; m < 16; m++) {
      const rows = ['.....', '.....', '..#..', '.....', '.....'].map((r) => [...r]);
      if (m & U) rows[1][2] = '#';
      if (m & R) rows[2][3] = '#';
      if (m & D) rows[3][2] = '#';
      if (m & L) rows[2][1] = '#';
      expect(maskAt(mapOf(rows.map((r) => r.join(''))), 2, 2), String(m)).toBe(m);
    }
  });

  it('a wall alone is m00, also at the edge of the map (outside is no wall)', () => {
    expect(maskAt(mapOf(['...', '.#.', '...']), 1, 1)).toBe(0);
    expect(maskAt(mapOf(['#']), 0, 0)).toBe(0);
  });

  it('a row of three: ends open on one side, the middle joins both', () => {
    const map = mapOf(['.....', '.###.', '.....']);
    expect([maskAt(map, 1, 1), maskAt(map, 2, 1), maskAt(map, 3, 1)]).toEqual([R, L | R, L]);
    const column = mapOf(['#', '#', '#']);
    expect([maskAt(column, 0, 0), maskAt(column, 0, 1), maskAt(column, 0, 2)]).toEqual([D, U | D, U]);
  });

  it('a corner, a T and a cross', () => {
    const corner = mapOf(['##', '#.']);
    expect(maskAt(corner, 0, 0)).toBe(R | D);
    const t = mapOf(['###', '.#.']);
    expect(maskAt(t, 1, 0)).toBe(L | R | D);
    const cross = mapOf(['.#.', '###', '.#.']);
    expect(maskAt(cross, 1, 1)).toBe(15);
  });

  it('closed doors and windows join the wall, an open door leaves a gap; other objects never join', () => {
    expect(maskAt(mapOf(['#D#']), 0, 0)).toBe(R);
    expect(maskAt(mapOf(['#D#']), 2, 0)).toBe(L);
    expect(maskAt(mapOf(['#d#']), 0, 0)).toBe(0);
    expect(maskAt(mapOf(['#W#']), 2, 0)).toBe(L);
    expect(maskAt(mapOf(['#c#']), 0, 0)).toBe(0);
    // An old wall piece is not part of the auto-tiled wall (it has its own outline).
    expect(maskAt(mapOf(['#x']), 0, 0)).toBe(0);
    // Any two auto-tiled styles join each other.
    expect(maskAt(mapOf(['#b']), 0, 0)).toBe(R);
    // A door of 3 cells (rotated to stand) joins along its whole length.
    const map = mapOf(['.#.', '...', '...', '...', '.#.']);
    map.objects.push({ id: 'door-oak-h', x: 1, y: 1, rot: 90, open: false });
    expect(maskAt(map, 1, 0)).toBe(D);
    expect(maskAt(map, 1, 4)).toBe(U);
    expect(joinsWalls({ id: 'window-broken-h', x: 0, y: 0, rot: 0 }, def('window-broken-h'))).toBe(true);
    expect(joinsWalls({ id: 'wall-doorway-h', x: 0, y: 0, rot: 0 }, def('wall-doorway-h'))).toBe(false);
  });

  it('the mask is not stored: the drawn picture follows the neighbours and the door state', () => {
    const map = mapOf(['#D']);
    expect(drawnSprite(map.objects[0], def(W), maskAt(map, 0, 0))).toMatch(/autotile\/concrete\/m02\.webp$/);
    const open = { ...map, objects: map.objects.map((o) => (o.id === 'door-wood' ? { ...o, open: true } : o)) };
    expect(drawnSprite(open.objects[0], def(W), maskAt(open, 0, 0))).toMatch(/m00\.webp$/);
    // Any other object is drawn with its sprite in its state.
    expect(drawnSprite(open.objects[1], def('door-wood'), undefined)).toBe(def('door-wood').openSprite);
    const normalized = normalizeBattleMap(map, catalog);
    expect(normalized.objects[0]).toEqual({ id: W, uid: `${W}-1`, x: 0, y: 0, rot: 0 });
  });
});

describe('auto-tiled walls: the editor brush', () => {
  it('paints a wall; a wall of another style is replaced; other objects and the same wall are left alone', () => {
    let map = createMap({ id: 'brush', name: 'Пензель', width: 4, height: 3, texture: 'asphalt' });
    map = placeWall(map, catalog, 'concrete', 1, 1);
    expect(map.objects).toEqual([{ id: W, x: 1, y: 1, rot: 0 }]);
    expect(placeWall(map, catalog, 'concrete', 1, 1)).toBe(map);
    const brick = placeWall(map, catalog, 'brick', 1, 1);
    expect(brick.objects).toEqual([{ id: 'wall-brick-auto', x: 1, y: 1, rot: 0 }]);
    const crate = placeObject(map, catalog, 'crate-wood', 2, 1);
    expect(placeWall(crate, catalog, 'concrete', 2, 1)).toBe(crate);
    expect(placeWall(map, catalog, 'concrete', 9, 9)).toBe(map);
    expect(placeWall(map, catalog, 'marble', 0, 0)).toBe(map);
  });

  it('a stroke joins the walls as they are painted; erasing one opens its neighbours again', () => {
    let map = createMap({ id: 'brush', name: 'Пензель', width: 5, height: 3, texture: 'asphalt' });
    for (const x of [1, 2, 3]) map = placeWall(map, catalog, 'concrete', x, 1);
    expect([maskAt(map, 1, 1), maskAt(map, 2, 1), maskAt(map, 3, 1)]).toEqual([R, L | R, L]);
    map = eraseCell(map, catalog, 2, 1);
    expect([maskAt(map, 1, 1), maskAt(map, 3, 1)]).toEqual([0, 0]);
  });

  it('auto walls pass the validator and block like any wall', () => {
    const map = mapOf(['.....', '.###.', '.....', '.....']);
    const r = validateBattleMap(map, catalog);
    expect(r.issues).toEqual([]);
    const grid = deriveGrid(map, catalog);
    expect(grid[1][2]).toMatchObject({ passable: false, traversable: false, blocksLos: true, cover: 'full' });
  });
});

describe('maps:autowall: old wall pieces to auto-tiled walls', () => {
  it('replaces 1x1, h and v pieces cell for cell; the derived grid stays the same', () => {
    let map = createMap({ id: 'old', name: 'Старі стіни', width: 6, height: 5, texture: 'asphalt' });
    map = placeObject(map, catalog, 'wall-concrete-1x1-b', 0, 0);
    map = placeObject(map, catalog, 'wall-concrete-h', 1, 0);
    map = placeObject(map, catalog, 'wall-concrete-v', 0, 1);
    map = placeObject(map, catalog, 'wall-brick-h', 3, 4, 0);
    map = placeObject(map, catalog, 'wall-brick-v', 5, 0, 0);
    map = placeObject(map, catalog, 'crate-wood', 3, 2);
    map = placeObject(map, catalog, 'wall-brick-breach-h', 2, 2);
    // An old piece on a cell that already has an auto wall adds nothing there.
    map = placeWall(map, catalog, 'concrete', 4, 1);
    map = placeObject(map, catalog, 'wall-concrete-1x1-c', 4, 1);
    const r = autowallMap(map, catalog);
    expect(r).toMatchObject({ replaced: 6, walls: 9, styles: ['brick', 'concrete'] });
    expect(r.map.objects.filter((o) => OLD_WALL_RE.test(o.id))).toEqual([]);
    expect(r.map.objects.filter((o) => isAutoWall(o.id)).map((o) => `${o.id}@${o.x},${o.y}`).sort()).toEqual(
      [
        'wall-concrete-auto@4,1',
        'wall-concrete-auto@0,0',
        'wall-concrete-auto@1,0',
        'wall-concrete-auto@2,0',
        'wall-concrete-auto@0,1',
        'wall-concrete-auto@0,2',
        'wall-brick-auto@3,4',
        'wall-brick-auto@4,4',
        'wall-brick-auto@5,0',
        'wall-brick-auto@5,1',
      ].sort(),
    );
    // Breaches and other objects stay, the cells block exactly as before.
    expect(r.map.objects.some((o) => o.id === 'wall-brick-breach-h')).toBe(true);
    expect(r.map.objects.some((o) => o.id === 'crate-wood')).toBe(true);
    expect(deriveGrid(r.map, catalog)).toEqual(deriveGrid(map, catalog));
    // The corner of the old pieces now joins.
    expect(maskAt(r.map, 0, 0)).toBe(R | D);
    // A map without old pieces is returned as it is.
    expect(autowallMap(r.map, catalog).map).toBe(r.map);
  });

  describe('the command', () => {
    let dir: string;
    const logs: string[] = [];
    const log = (line: string) => logs.push(line);
    beforeAll(async () => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'battlemaps-autowall-'));
      for (const f of [CATALOG_FILE, CONTAINERS_FILE]) fs.copyFileSync(path.join(BATTLEMAPS_DIR, f), path.join(dir, f));
      let map = createMap({ id: 'old-walls', name: 'Старі стіни', width: 6, height: 4, texture: 'asphalt' });
      map = placeObject(map, catalog, 'wall-concrete-h', 0, 0);
      map = placeObject(map, catalog, 'wall-concrete-1x1-a', 2, 0);
      const store = new BattleMapStore(dir);
      expect((await store.save(map)).issues).toEqual([]);
    });
    afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

    it('a dry run reports and writes nothing; a real run saves the canonical, valid map', async () => {
      const file = path.join(dir, 'old-walls.json');
      const before = fs.readFileSync(file, 'utf8');
      expect(await autowallCommand(['old-walls', '--dry-run', '--dir', dir], log)).toBe(0);
      expect(logs.at(-1)).toContain('2 old wall pieces → 3 auto-tiled wall cells (concrete); valid (dry run');
      expect(fs.readFileSync(file, 'utf8')).toBe(before);

      expect(await autowallCommand(['old-walls', '--dir', dir], log)).toBe(0);
      const text = fs.readFileSync(file, 'utf8');
      const saved = JSON.parse(text) as BattleMap;
      expect(saved.objects.map((o) => [o.id, o.x, o.y])).toEqual([
        [W, 0, 0],
        [W, 1, 0],
        [W, 2, 0],
      ]);
      const r = validateBattleMap(saved, catalog);
      expect(r.ok).toBe(true);
      if (r.ok) expect(serializeBattleMap(normalizeBattleMap(r.map, catalog))).toBe(text);
      // Run again: nothing left to replace.
      expect(await autowallCommand(['old-walls', '--dir', dir], log)).toBe(0);
      expect(logs.at(-1)).toContain('0 old wall pieces');
    });

    it('wrong arguments and a missing map are refused', async () => {
      expect(await autowallCommand([], log)).toBe(2);
      expect(await autowallCommand(['a', 'b', '--dir', dir], log)).toBe(2);
      expect(await autowallCommand(['old-walls', '--force', '--dir', dir], log)).toBe(2);
      expect(await autowallCommand(['nowhere', '--dir', dir], log)).toBe(2);
    });
  });
});

describe('depot-1 «Склад 1»: a version 2 map with solid concrete walls', () => {
  it('a hangar with two rooms and a yard: auto walls only, 6-8 containers (one locked), 2-3 enemies, a portal to the Zone', () => {
    const containers = new BattleMapStore().containers();
    return containers.then((cat) => {
      const r = validateBattleMap(readJson('depot-1.json'), catalog, { containers: cat });
      expect(r.issues).toEqual([]);
      expect(r.warnings).toEqual([]);
      if (!r.ok) return;
      const map = r.map;
      expect(map).toMatchObject({ version: 2, id: 'depot-1', name: 'Склад 1' });
      const walls = map.objects.filter((o) => /^wall-/.test(o.id));
      expect(walls.length).toBeGreaterThan(40);
      expect(walls.every((o) => o.id === W)).toBe(true);
      expect(map.containers!.length).toBeGreaterThanOrEqual(6);
      expect(map.containers!.length).toBeLessThanOrEqual(8);
      expect(map.containers!.filter((c) => c.lock)).toHaveLength(1);
      expect(map.zones.enemySpawn.length).toBeGreaterThanOrEqual(2);
      expect(map.zones.enemySpawn.length).toBeLessThanOrEqual(3);
      expect(map.portals!.some((p) => p.to.map === '$zone')).toBe(true);
      // The walls join: the corners and the crossings of the inner walls are there.
      const masks = [...autoWallMasks(map, catalog).values()];
      expect(masks).toContain(R | D);
      expect(masks).toContain(L | R | D);
      expect(masks).toContain(U | D | R);
    });
  });
});
