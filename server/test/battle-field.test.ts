import { describe, expect, it } from 'vitest';
import { deriveGrid, type BattleMap, type Point } from '../src/battlemap/core';
import { battleGrid, costMap, coverBetween, distance, hasLineOfSight, lineCells, pathTo } from '../src/engine/battle/field';
import { loadDepot, mapOf, realCatalog, testCatalog } from './battle-helpers';

const gridOf = (map: BattleMap) => deriveGrid(map, testCatalog);
const costs = { difficultCost: 2 };

describe('grid battle: distance and lines', () => {
  it('counts range like PF2e: neighbours and the first diagonal are 1, every second diagonal costs 2', () => {
    const o = { x: 0, y: 0 };
    expect([{ x: 1, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 1 }, { x: 5, y: 0 }, { x: 4, y: 4 }].map((p) => distance(o, p))).toEqual([1, 1, 3, 3, 5, 6]);
    expect(distance({ x: 7, y: 2 }, { x: 3, y: 5 })).toBe(distance({ x: 3, y: 5 }, { x: 7, y: 2 }));
  });

  it('draws a Bresenham line with both ends and one cell per step', () => {
    expect(lineCells({ x: 0, y: 0 }, { x: 5, y: 2 })).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 2, y: 1 },
      { x: 3, y: 1 },
      { x: 4, y: 2 },
      { x: 5, y: 2 },
    ]);
    expect(lineCells({ x: 3, y: 3 }, { x: 3, y: 3 })).toEqual([{ x: 3, y: 3 }]);
    // On exact halves the two directions pass different cells: that is why sight tries both.
    const there = lineCells({ x: 0, y: 0 }, { x: 4, y: 2 });
    const back = lineCells({ x: 4, y: 2 }, { x: 0, y: 0 }).reverse();
    expect(there[1]).toEqual({ x: 1, y: 1 });
    expect(back[1]).toEqual({ x: 1, y: 0 });
  });
});

describe('grid battle: movement cost', () => {
  it('a difficult cell costs 2 to enter, a plain one 1, and only side neighbours are steps', () => {
    const map = mapOf(['S.~~..', '####.#', '......', '......']);
    const { dist } = costMap(gridOf(map), { x: 0, y: 0 }, costs);
    expect([1, 2, 3, 4, 5].map((x) => dist[0][x])).toEqual([1, 3, 5, 6, 7]);
    expect(dist[2][4]).toBe(8);
    // Walls are never entered; a diagonal is two steps.
    expect(dist[1][0]).toBe(Infinity);
    expect(dist[3][5]).toBe(10);
  });

  it('the cheapest way goes around mud when that is cheaper', () => {
    const map = mapOf(['S~~~.', '.....']);
    const from = { x: 0, y: 0 };
    const cm = costMap(gridOf(map), from, costs);
    expect(cm.dist[0][4]).toBe(6);
    const path = pathTo(cm, { x: 4, y: 0 });
    expect(path[0]).toEqual(from);
    expect(path.at(-1)).toEqual({ x: 4, y: 0 });
    expect(path.slice(1, -1).every((p) => p.y === 1)).toBe(true);
    // Straight through the mud it would be 2 + 2 + 2 + 1 = 7.
    expect(costMap(gridOf(mapOf(['S~~~.'])), from, costs).dist[0][4]).toBe(7);
  });

  it('closed doors stop movement, open ones do not; blocked cells (opponents) are walked around or stop the way', () => {
    const closed = mapOf(['#D#', '...', 'S..']);
    const grid = gridOf(closed);
    expect(costMap(grid, { x: 1, y: 1 }, costs).dist[0][1]).toBe(Infinity);
    expect(costMap(gridOf(mapOf(['#d#', '...', 'S..'])), { x: 1, y: 1 }, costs).dist[0][1]).toBe(1);
    // Planning may count a closed door as passable at an extra cost (enemy strategies open it on the way).
    expect(costMap(grid, { x: 1, y: 1 }, { ...costs, closedExtra: 5 }).dist[0][1]).toBe(6);
    expect(costMap(grid, { x: 0, y: 2 }, costs).dist[2][2]).toBe(2);
    const blocked = (x: number, y: number) => x === 1 && y === 2;
    expect(costMap(grid, { x: 0, y: 2 }, { ...costs, blocked }).dist[2][2]).toBe(4);
  });
});

describe('grid battle: line of sight and cover', () => {
  const at = (x: number, y: number): Point => ({ x, y });

  it('closed doors and windows block sight; open ones let it through; open windows still stop movement', () => {
    const rows = (mid: string) => ['..#..', `..${mid}..`, '..#..'];
    expect(hasLineOfSight(gridOf(mapOf(rows('.'))), at(0, 1), at(4, 1))).toBe(true);
    expect(hasLineOfSight(gridOf(mapOf(rows('#'))), at(0, 1), at(4, 1))).toBe(false);
    expect(hasLineOfSight(gridOf(mapOf(rows('D'))), at(0, 1), at(4, 1))).toBe(false);
    expect(hasLineOfSight(gridOf(mapOf(rows('d'))), at(0, 1), at(4, 1))).toBe(true);
    expect(hasLineOfSight(gridOf(mapOf(rows('W'))), at(0, 1), at(4, 1))).toBe(false);
    const window = gridOf(mapOf(rows('w')));
    expect(hasLineOfSight(window, at(0, 1), at(4, 1))).toBe(true);
    expect(costMap(window, at(0, 1), costs).dist[1][4]).toBe(Infinity);
  });

  it('the battle grid follows the current state of openable objects', () => {
    const map = mapOf(['..#..', '..D..', '..#..']);
    const door = map.objects.findIndex((o) => o.id === 'door-wood');
    const env = { map, catalog: testCatalog };
    expect(hasLineOfSight(battleGrid(env, { open: { [door]: false } }), at(0, 1), at(4, 1))).toBe(false);
    expect(hasLineOfSight(battleGrid(env, { open: { [door]: true } }), at(0, 1), at(4, 1))).toBe(true);
  });

  it('a diagonal squeeze between two blocking corners blocks sight; one corner does not', () => {
    expect(hasLineOfSight(gridOf(mapOf(['.#..', '#...', '....'])), at(0, 0), at(1, 1))).toBe(false);
    expect(hasLineOfSight(gridOf(mapOf(['.#..', '....', '....'])), at(0, 0), at(1, 1))).toBe(true);
  });

  it('sight is mutual on a real map', () => {
    const map = loadDepot();
    const grid = deriveGrid(map, realCatalog);
    let seen = 0;
    for (let i = 0; i < 400; i++) {
      const a = at((i * 7) % map.width, (i * 5) % map.height);
      const b = at((i * 11 + 3) % map.width, (i * 13 + 1) % map.height);
      const ab = hasLineOfSight(grid, a, b);
      expect(hasLineOfSight(grid, b, a)).toBe(ab);
      if (ab) seen += 1;
    }
    expect(seen).toBeGreaterThan(0);
    expect(seen).toBeLessThan(400);
  });

  it('cover comes from what stands next to the target on the line, not next to the shooter', () => {
    const map = mapOf(['.....', '.....', '..c..', '.....', '.....']);
    const grid = gridOf(map);
    expect(coverBetween(grid, at(2, 0), at(2, 3))).toBe('half');
    expect(coverBetween(grid, at(2, 3), at(2, 0))).toBe('none');
    expect(coverBetween(grid, at(0, 3), at(4, 3))).toBe('none');
    // An open window next to the target is half cover; a cell of full cover under the target is full cover.
    expect(coverBetween(gridOf(mapOf(['..#..', '.Sw.E', '..#..'])), at(0, 1), at(3, 1))).toBe('half');
    const trench = mapOf(['.....', '.....']);
    trench.cells = [{ x: 4, y: 1, cover: 'full' }];
    expect(coverBetween(gridOf(trench), at(0, 0), at(4, 1))).toBe('full');
    // No sight, no cover to speak of.
    expect(coverBetween(gridOf(mapOf(['..#..', '..D..', '..#..'])), at(0, 1), at(4, 1))).toBeNull();
  });
});
