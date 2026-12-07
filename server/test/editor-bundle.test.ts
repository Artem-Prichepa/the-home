import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SERVER_ROOT } from '../src/config';

const DIST = path.resolve(SERVER_ROOT, '..', 'client', 'dist');
const built = fs.existsSync(path.join(DIST, 'index.html'));

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? files(full) : /\.(js|css|html)$/.test(e.name) ? [full] : [];
  });
}

/**
 * The production bundle (`npm run build`) carries no part of the battle map editor: App.tsx imports the dev pages
 * only under `import.meta.env.DEV`, and the dev texts likewise. Skipped when the client has not been built.
 */
describe.skipIf(!built)('production bundle', () => {
  it('has no battle map editor: no dev API calls, no editor texts, no editor components', () => {
    const markers = ['/dev/battlemaps', 'Редактор карт бою', 'Battle map editor', 'battlemapEditor.', 'Граф локації', 'presetWall', 'graph-arrow-'];
    const hits = files(DIST).flatMap((f) => {
      const text = fs.readFileSync(f, 'utf8');
      return markers.filter((m) => text.includes(m)).map((m) => `${path.relative(DIST, f)}: ${m}`);
    });
    expect(hits).toEqual([]);
  });
});
