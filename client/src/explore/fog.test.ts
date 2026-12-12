import { describe, expect, it } from 'vitest';
import { cellsPath, decodeCells, fogPaths } from './fog';

/** The server's encoding (encodeExplored), repeated here so that the test needs nothing of the server. */
function encode(cells: [number, number][], width: number, height: number): string {
  const bytes = new Uint8Array(Math.ceil((width * height) / 8));
  for (const [x, y] of cells) bytes[(y * width + x) >> 3] |= 1 << ((y * width + x) & 7);
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  let binary = '';
  for (let i = 0; i < end; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

describe('decodeCells', () => {
  it('reads the cells the server encoded', () => {
    const cells: [number, number][] = [[0, 0], [3, 0], [2, 2], [4, 3]];
    const decoded = decodeCells(encode(cells, 5, 4), 5, 4);
    expect([...decoded].sort((a, b) => a - b)).toEqual([0, 3, 12, 19]);
  });

  it('gives nothing for an empty or broken value', () => {
    expect(decodeCells('', 5, 4).size).toBe(0);
    expect(decodeCells('%%%', 5, 4).size).toBe(0);
  });

  it('ignores bits beyond the map', () => {
    const wide = encode([[7, 0]], 8, 1);
    expect(decodeCells(wide, 4, 1).size).toBe(0);
  });
});

describe('cellsPath', () => {
  it('joins neighbours of a row into one rectangle', () => {
    const covered = new Set([0, 1, 2, 5]);
    expect(cellsPath(4, 2, 64, (i) => covered.has(i))).toBe('M0 0h192v64h-192zM64 64h64v64h-64z');
  });

  it('is empty when nothing is covered', () => {
    expect(cellsPath(3, 3, 64, () => false)).toBe('');
  });
});

describe('fogPaths', () => {
  it('covers what was never seen and dims what is out of sight now', () => {
    const explored = encode([[0, 0], [1, 0]], 3, 1);
    const visible = encode([[0, 0]], 3, 1);
    const fog = fogPaths(explored, visible, 3, 1, 10);
    expect(fog.dark).toBe('M20 0h10v10h-10z');
    expect(fog.dim).toBe('M10 0h10v10h-10z');
  });
});
