import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadRawContent } from '../src/content/loader';
import { SERVER_ROOT } from '../src/config';

const CLIENT = path.resolve(SERVER_ROOT, '..', 'client', 'src');
type Dict = { [key: string]: string | Dict };

function loadLocale(lang: string): Dict {
  const dir = path.join(CLIENT, 'locales', lang);
  const out: Dict = {};
  const merge = (target: Dict, src: Dict) => {
    for (const [k, v] of Object.entries(src)) {
      if (typeof v === 'object' && typeof target[k] === 'object') merge(target[k] as Dict, v);
      else target[k] = v;
    }
  };
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    merge(out, JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as Dict);
  }
  return out;
}

function flatten(dict: Dict, prefix = '', out = new Map<string, string>()): Map<string, string> {
  for (const [k, v] of Object.entries(dict)) {
    if (typeof v === 'string') out.set(prefix + k, v);
    else flatten(v, `${prefix}${k}.`, out);
  }
  return out;
}

const raw = loadRawContent();
const uk = flatten(loadLocale('uk'));
const en = flatten(loadLocale('en'));

/** Every key the content needs, by the naming convention the client uses. */
function contentKeys(): string[] {
  const keys: string[] = [];
  for (const l of raw.locations) {
    keys.push(`loc.${l.id}.name`, `loc.${l.id}.desc`, `locType.${l.type}`);
    for (const s of l.spots) keys.push(`loc.${l.id}.spots.${s.id}`);
  }
  for (const i of raw.items) keys.push(`items.${i.id}.name`, `items.${i.id}.desc`, `itemType.${i.type}`, `rarity.${i.rarity}`);
  for (const e of raw.enemies) keys.push(`enemies.${e.id}`, `kind.${e.kind}`, `kindOne.${e.kind}`);
  for (const s of raw.scenarios) keys.push(`sc.${s.id}.title`);
  for (const e of raw.events) {
    keys.push(`ev.${e.id}.text`);
    for (const c of e.choices) {
      keys.push(`ev.${e.id}.c.${c.id}`);
      for (const degree of Object.keys(c.outcomes)) keys.push(`ev.${e.id}.o.${c.id}.${degree}`);
    }
  }
  return keys;
}

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'locales' || e.name === 'assets' ? [] : sourceFiles(full);
    return /\.tsx?$/.test(e.name) ? [full] : [];
  });
}

describe('localisation', () => {
  it('both languages have exactly the same keys and no empty strings', () => {
    expect([...uk.keys()].filter((k) => !en.has(k))).toEqual([]);
    expect([...en.keys()].filter((k) => !uk.has(k))).toEqual([]);
    for (const [k, v] of [...uk, ...en]) expect(v.trim().length, k).toBeGreaterThan(0);
  });

  it('every piece of content has its texts in both languages', () => {
    const keys = contentKeys();
    expect(keys.length).toBeGreaterThan(500);
    expect(keys.filter((k) => !uk.has(k))).toEqual([]);
    expect(keys.filter((k) => !en.has(k))).toEqual([]);
  });

  it('every literal key used in the client code exists', () => {
    const used = new Set<string>();
    for (const file of sourceFiles(CLIENT)) {
      const text = fs.readFileSync(file, 'utf8');
      for (const m of text.matchAll(/\bt\(\s*'([A-Za-z0-9_.]+)'/g)) used.add(m[1]);
    }
    expect(used.size).toBeGreaterThan(150);
    expect([...used].filter((k) => !uk.has(k))).toEqual([]);
  });

  it('the game title is the same in both languages and Ukrainian texts are actually Ukrainian', () => {
    expect(uk.get('app.title')).toBe('The Home');
    expect(en.get('app.title')).toBe('The Home');
    const cyrillic = [...uk].filter(([k, v]) => k.startsWith('ev.') && /[а-яіїєґ]/i.test(v)).length;
    expect(cyrillic).toBe([...uk.keys()].filter((k) => k.startsWith('ev.')).length);
    expect([...en].filter(([k, v]) => k.startsWith('ev.') && /[а-яіїєґ]/i.test(v))).toEqual([]);
  });

  it('nothing in the code or content carries names from other games', () => {
    const banned = /s\.t\.a\.l\.k\.e\.r|сталкер|stalker|затон|скадовськ|снорк|чорнобил|chernobyl|pripyat|прип'ят/i;
    const all = [...uk.values(), ...en.values()].join('\n') + JSON.stringify(raw);
    expect(banned.test(all)).toBe(false);
  });
});

describe('icons', () => {
  const dir = path.join(CLIENT, 'assets', 'icons');
  const files = new Set(fs.readdirSync(dir).filter((f) => f.endsWith('.svg')).map((f) => f.slice(0, -4)));

  it('every icon_key in the content has a file', () => {
    const keys = new Set<string>();
    for (const l of raw.locations) {
      keys.add(l.icon);
      for (const s of l.spots) if (s.icon) keys.add(s.icon);
    }
    for (const i of raw.items) keys.add(i.icon);
    for (const e of raw.enemies) keys.add(e.icon);
    expect([...keys].filter((k) => !files.has(k))).toEqual([]);
    expect(files.has('default')).toBe(true);
  });

  it('icons are self-contained 64x64 SVGs drawn in currentColor', () => {
    expect(files.size).toBeGreaterThanOrEqual(60);
    for (const name of files) {
      const svg = fs.readFileSync(path.join(dir, `${name}.svg`), 'utf8');
      expect(svg, name).toContain('viewBox="0 0 64 64"');
      expect(svg, name).toContain('currentColor');
      expect(/href=|url\(http|<image/.test(svg), name).toBe(false);
    }
  });

  it('covers every required category', () => {
    for (const prefix of ['weapon_', 'armor_', 'artifact_', 'item_', 'status_', 'map_']) {
      expect([...files].filter((f) => f.startsWith(prefix)).length, prefix).toBeGreaterThanOrEqual(5);
    }
  });
});
