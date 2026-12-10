/**
 * The art the catalogs point at (objects.json, containers.json) against the files in client/public: every `sprite`,
 * `openSprite` and texture `sprite` exists, is a WebP and has the size of its footprint (64 px a cell, 0 px off;
 * textures 512 x 512). Mismatches already known are listed in KNOWN_MISMATCHES (the art is fixed by hand, not here):
 * the test fails on a new one, and on a listed one that is gone (then take it off the list).
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FOLDER_RE } from '../src/battlemap/core';
import { buildFolderTree, objectsInFolder, type FolderNode } from '../src/battlemap/folders';
import { BATTLEMAPS_DIR, CATALOG_FILE, CONTAINERS_FILE } from '../src/battlemap/store';

const PUBLIC_DIR = path.resolve(__dirname, '../../client/public');
const CELL_PX = 64;
const TEXTURE_PX = 512;

interface Footprint {
  w: number;
  h: number;
}
interface CatalogEntry {
  id: string;
  folder?: string;
  footprint: Footprint;
  sprite: string;
  openSprite?: string;
}

const read = (file: string) => JSON.parse(fs.readFileSync(path.join(BATTLEMAPS_DIR, file), 'utf8'));
const objects = read(CATALOG_FILE) as { textures: { id: string; sprite: string }[]; objects: CatalogEntry[] };
const containers = read(CONTAINERS_FILE) as { containers: CatalogEntry[] };

/** Width and height of a WebP file (lossy `VP8 `, lossless `VP8L`, extended `VP8X`), or null when it is not one. */
export function webpSize(buf: Buffer): { w: number; h: number } | null {
  if (buf.length < 30 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return null;
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
  if (chunk === 'VP8L') {
    if (buf[20] !== 0x2f) return null;
    const bits = buf.readUInt32LE(21);
    return { w: 1 + (bits & 0x3fff), h: 1 + ((bits >> 14) & 0x3fff) };
  }
  if (chunk === 'VP8 ') {
    if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) return null;
    return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
  }
  return null;
}

/** What is wrong with one picture: `missing`, `not_webp` or `size <w>x<h>, expected <w>x<h>`; null when nothing. */
function problemOf(sprite: string, expected: Footprint): string | null {
  const file = path.join(PUBLIC_DIR, sprite);
  if (!sprite.startsWith('/') || !file.startsWith(PUBLIC_DIR) || !fs.existsSync(file)) return 'missing';
  const size = webpSize(fs.readFileSync(file));
  if (!size) return 'not_webp';
  return size.w === expected.w && size.h === expected.h ? null : `size ${size.w}x${size.h}, expected ${expected.w}x${expected.h}`;
}

/** Every picture of both catalogs with the size it must have (a sprite shared by two entries is checked once). */
function pictures(): Map<string, Footprint> {
  const all = new Map<string, Footprint>();
  for (const t of objects.textures) all.set(t.sprite, { w: TEXTURE_PX, h: TEXTURE_PX });
  for (const e of [...objects.objects, ...containers.containers]) {
    const px = { w: e.footprint.w * CELL_PX, h: e.footprint.h * CELL_PX };
    all.set(e.sprite, px);
    if (e.openSprite) all.set(e.openSprite, px);
  }
  return all;
}

/** `<sprite>: <problem>` for every picture that does not match (sorted). */
export function mismatches(): string[] {
  const out: string[] = [];
  for (const [sprite, px] of pictures()) {
    const problem = problemOf(sprite, px);
    if (problem) out.push(`${sprite}: ${problem}`);
  }
  return out.sort();
}

/** Known mismatches of the art at step 7 of the sublocations (see docs/DECISIONS.md); the art gets fixed by hand. */
export const KNOWN_MISMATCHES: readonly string[] = [
  // Placeholders of step 1 that never got art (old catalog entries, no file at the path).
  "/art/battle/objects/box-small-open.webp: missing",
  "/art/battle/objects/box-small.webp: missing",
  "/art/battle/objects/car-wreck.webp: missing",
  "/art/battle/objects/corpse-open.webp: missing",
  "/art/battle/objects/corpse.webp: missing",
  "/art/battle/objects/crate-supplies-open.webp: missing",
  "/art/battle/objects/crate-supplies.webp: missing",
  "/art/battle/objects/crate-wood.webp: missing",
  "/art/battle/objects/door-wood-open.webp: missing",
  "/art/battle/objects/door-wood.webp: missing",
  "/art/battle/objects/gate-metal-open.webp: missing",
  "/art/battle/objects/gate-metal.webp: missing",
  "/art/battle/objects/rock-large-1.webp: missing",
  "/art/battle/objects/window-frame-open.webp: missing",
  "/art/battle/objects/window-frame.webp: missing",
  // The first textures are 1024 x 1024; the new ones are 512 x 512.
  "/art/textures/asphalt.webp: size 1024x1024, expected 512x512",
  "/art/textures/cobble.webp: size 1024x1024, expected 512x512",
  "/art/textures/cracked-concrete.webp: size 1024x1024, expected 512x512",
  "/art/textures/grass.webp: size 1024x1024, expected 512x512",
  "/art/textures/mud.webp: size 1024x1024, expected 512x512",
  "/art/textures/planks.webp: size 1024x1024, expected 512x512",
  "/art/textures/rust-roof.webp: size 1024x1024, expected 512x512",
  "/art/textures/swamp.webp: size 1024x1024, expected 512x512",
];

describe('art of the battle map catalogs', () => {
  it('every sprite, open sprite and texture is a WebP file in client/public of its footprint size (known mismatches aside)', () => {
    const found = mismatches();
    expect(found.filter((m) => !KNOWN_MISMATCHES.includes(m)), 'new mismatches').toEqual([]);
    expect(KNOWN_MISMATCHES.filter((m) => !found.includes(m)), 'fixed: take them off KNOWN_MISMATCHES').toEqual([]);
  });

  it('ids are unique across objects, containers and textures; folders match the validator', () => {
    const ids = [...objects.objects, ...containers.containers].map((e) => e.id);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    const textures = objects.textures.map((t) => t.id);
    expect(textures.filter((id, i) => textures.indexOf(id) !== i)).toEqual([]);
    for (const e of [...objects.objects, ...containers.containers]) if (e.folder !== undefined) expect(e.folder, e.id).toMatch(FOLDER_RE);
  });

  it('the editor palette (its folder tree) shows the new folders, and openable objects have an open picture', () => {
    const paths = (n: FolderNode): string[] => [n.path, ...n.children.flatMap(paths)];
    const tree = paths(buildFolderTree(objects.objects));
    for (const folder of ['buildings/walls', 'buildings/doors', 'buildings/windows', 'props/junk', 'props/crates', 'nature/water', 'barriers/fences']) {
      expect(tree, folder).toContain(folder);
      expect(objectsInFolder(objects.objects, folder, false).length, folder).toBeGreaterThan(0);
    }
    expect(tree.filter((p) => p.startsWith('interior/')).length).toBeGreaterThanOrEqual(10);
    expect(paths(buildFolderTree(containers.containers))).toEqual(expect.arrayContaining(['interior/industrial', 'interior/rare', 'storage']));
    // The palette and the map draw `sprite` / `openSprite` as given, so pictures in subfolders (topdown/, outdoor/) are found.
    const openable = (objects.objects as (CatalogEntry & { openable?: boolean })[]).filter((o) => o.openable);
    expect(openable.length).toBeGreaterThan(5);
    for (const o of openable) expect(o.openSprite, o.id).toBeDefined();
  });

  it('reads the size of every kind of WebP', () => {
    const riff = (chunk: string, body: number[]) => Buffer.from([...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WEBP'), ...Buffer.from(chunk), 0, 0, 0, 0, ...body, ...new Array(16).fill(0)]);
    // VP8X: 24-bit width - 1 and height - 1 after 4 flag bytes.
    expect(webpSize(riff('VP8X', [0, 0, 0, 0, 127, 0, 0, 63, 0, 0]))).toEqual({ w: 128, h: 64 });
    // VP8L: signature 0x2f, then 14 bits width - 1, 14 bits height - 1.
    const bits = (64 - 1) | ((192 - 1) << 14);
    expect(webpSize(riff('VP8L', [0x2f, bits & 255, (bits >> 8) & 255, (bits >> 16) & 255, (bits >> 24) & 255]))).toEqual({ w: 64, h: 192 });
    // VP8: 3 bytes of frame tag, start code 9d 01 2a, 16-bit width and height.
    expect(webpSize(riff('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, 0, 2, 0, 2]))).toEqual({ w: 512, h: 512 });
    expect(webpSize(Buffer.from('\x89PNG\r\n\x1a\n' + '0'.repeat(40)))).toBeNull();
  });
});
