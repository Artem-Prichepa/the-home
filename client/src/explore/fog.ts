/**
 * Fog of war of the exploration screen. The server sends the cells the hero sees now and the cells seen at least once
 * as bit sets (bit `y * width + x`, least significant bit first in a byte, base64: see encodeExplored on the server).
 */

/** The set bits of `encoded` as a set of `y * width + x` (bits beyond the map are ignored; bad base64: nothing). */
export function decodeCells(encoded: string, width: number, height: number): Set<number> {
  const out = new Set<number>();
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
  } catch {
    return out;
  }
  const total = Math.min(width * height, bytes.length * 8);
  for (let bit = 0; bit < total; bit++) {
    if (bytes[bit >> 3] & (1 << (bit & 7))) out.add(bit);
  }
  return out;
}

/**
 * An SVG path (in map pixels, `cell` px per cell) that covers every cell for which `covered(index)` holds. Neighbours
 * in a row are joined, so a wide fogged area is a few rectangles and not one per cell.
 */
export function cellsPath(width: number, height: number, cell: number, covered: (index: number) => boolean): string {
  const parts: string[] = [];
  for (let y = 0; y < height; y++) {
    let x = 0;
    while (x < width) {
      if (!covered(y * width + x)) {
        x++;
        continue;
      }
      const start = x;
      while (x < width && covered(y * width + x)) x++;
      const w = (x - start) * cell;
      parts.push(`M${start * cell} ${y * cell}h${w}v${cell}h${-w}z`);
    }
  }
  return parts.join('');
}

export interface Fog {
  /** Never seen: fully covered. */
  dark: string;
  /** Seen before but not now: dimmed. */
  dim: string;
}

export function fogPaths(explored: string, visible: string, width: number, height: number, cell: number): Fog {
  const seenBefore = decodeCells(explored, width, height);
  const seenNow = decodeCells(visible, width, height);
  return {
    dark: cellsPath(width, height, cell, (i) => !seenBefore.has(i) && !seenNow.has(i)),
    dim: cellsPath(width, height, cell, (i) => seenBefore.has(i) && !seenNow.has(i)),
  };
}
