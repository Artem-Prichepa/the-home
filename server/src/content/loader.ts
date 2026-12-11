import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { MAP_ID_RE } from '../battlemap/core';
import { CONTENT_DIR } from '../config';
import { parseGridContent } from '../engine/battle/content';
import { loadBestiary, loadClasses, validateBestiary, validateClasses } from './classes';
import { loadSpecializations, validateSpecializations } from './specializations';
import type { GridContent } from '../engine/battle/types';
import type {
  Balance,
  ChoiceDef,
  Content,
  EnemyDef,
  EventContext,
  EventDef,
  HubDef,
  ItemDef,
  Kind,
  LinkDef,
  LocationDef,
  ScenarioDef,
} from '../engine/types';
import { LOCATION_MODES } from '../engine/types';

/** Plain arrays, as stored in JSON files and in catalog tables. */
export interface RawContent {
  locations: LocationDef[];
  links: LinkDef[];
  enemies: EnemyDef[];
  items: ItemDef[];
  scenarios: ScenarioDef[];
  events: EventDef[];
  hubs: Record<string, HubDef>;
}

function readJson<T>(dir: string, file: string): T {
  return JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as T;
}

export function loadBalance(dir: string = CONTENT_DIR): Balance {
  return readJson<Balance>(dir, 'balance.json');
}

/** Road time: distance / distancePerHour, rounded, at least minEdgeHours. */
export function computeLink(a: LocationDef, b: LocationDef, balance: Balance): LinkDef {
  const k = balance.map.unitsPerPercent;
  const distance = Math.round(Math.hypot((a.x - b.x) * k, (a.y - b.y) * k));
  const hours = Math.max(balance.map.minEdgeHours, Math.round(distance / balance.map.distancePerHour));
  return { a: a.id, b: b.id, distance, hours };
}

const mapId = z.string().max(64).regex(MAP_ID_RE);
/**
 * The mode fields of a location line (the other fields are read as they are). `mode` defaults to `plan`; the rules
 * of the `map` mode (maps, start map and entry) are checked by validateContent and the location graph check.
 */
const locationModeSchema = z.object({
  mode: z.enum(LOCATION_MODES).default('plan'),
  maps: z.array(mapId).max(32).optional(),
  startMap: mapId.optional(),
  startEntry: mapId.optional(),
});

/** A location line of locations.json with its mode filled in; throws on a malformed mode field. */
function withMode(l: Omit<LocationDef, 'mode'> & { mode?: unknown }): LocationDef {
  const parsed = locationModeSchema.safeParse(l);
  if (!parsed.success) throw new Error(`locations.json, ${l.id}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return { ...l, ...parsed.data };
}

interface RawEventJson {
  id: string;
  context?: EventContext;
  kind?: Kind;
  category?: string;
  weightDay?: number;
  weightNight?: number;
  choices: ChoiceDef[];
}

/** A weapon line; the grid fields (range, magazine, noise, ...) are read by loadGridContent. */
interface RawWeaponJson {
  id: string;
  /** `melee` or `ranged` (plus `heavy` on the grid): the class of the map combat comes from here. */
  tags: string[];
  damageDice: string;
  potency: number;
  ammo: string | null;
  price: number;
  rarity: ItemDef['rarity'];
  icon: string;
}

function toEvent(e: RawEventJson, context: EventContext, scenarioId: string | null): EventDef {
  return {
    id: e.id,
    context: e.context ?? context,
    scenarioId,
    kind: e.kind ?? null,
    category: e.category ?? null,
    weightDay: e.weightDay ?? 1,
    weightNight: e.weightNight ?? 1,
    choices: e.choices,
  };
}

export function loadRawContent(dir: string = CONTENT_DIR): RawContent {
  const balance = loadBalance(dir);
  const loc = readJson<{ locations: Omit<LocationDef, 'mode'>[]; links: [string, string][] }>(dir, 'locations.json');
  const locations = loc.locations.map(withMode);
  const byId = new Map(locations.map((l) => [l.id, l]));
  const links = loc.links.map(([a, b]) => {
    const la = byId.get(a);
    const lb = byId.get(b);
    if (!la || !lb) throw new Error(`Unknown location in link ${a}-${b}`);
    return computeLink(la, lb, balance);
  });

  const weapons = readJson<RawWeaponJson[]>(dir, 'weapons.json').map<ItemDef>((w) => ({
    id: w.id,
    type: 'weapon',
    price: w.price,
    rarity: w.rarity,
    icon: w.icon,
    weapon: { cls: w.tags.includes('melee') ? 'melee' : 'ranged', damageDice: w.damageDice, potency: w.potency, ammo: w.ammo },
  }));
  // `tactics` is grid data (loadGridContent); the catalog of the map game, and so the database, keeps its fields.
  const enemies = readJson<(EnemyDef & { tactics?: unknown })[]>(dir, 'enemies.json').map(({ tactics: _tactics, ...enemy }) => enemy);
  const items = [...weapons, ...readJson<ItemDef[]>(dir, 'items.json')];

  const scenariosJson = readJson<(Omit<ScenarioDef, 'start'> & { events: RawEventJson[] })[]>(dir, 'scenarios.json');
  const scenarios: ScenarioDef[] = [];
  const events: EventDef[] = [];
  for (const s of scenariosJson) {
    scenarios.push({ id: s.id, location: s.location, level: s.level, anomaly: s.anomaly, start: s.events[0].id });
    for (const e of s.events) events.push(toEvent(e, 'scenario', s.id));
  }
  for (const e of readJson<RawEventJson[]>(dir, 'spot-events.json')) events.push(toEvent(e, 'spot', null));
  for (const e of readJson<RawEventJson[]>(dir, 'road-events.json')) events.push(toEvent(e, 'road', null));

  return {
    locations,
    links,
    enemies,
    items,
    scenarios,
    events,
    hubs: readJson<Record<string, HubDef>>(dir, 'hubs.json'),
  };
}

export function buildContent(raw: RawContent, balance: Balance): Content {
  return {
    balance,
    locations: new Map(raw.locations.map((l) => [l.id, l])),
    locationList: raw.locations,
    links: raw.links,
    enemies: raw.enemies,
    items: new Map(raw.items.map((i) => [i.id, i])),
    scenarios: new Map(raw.scenarios.map((s) => [s.id, s])),
    events: new Map(raw.events.map((e) => [e.id, e])),
    hubs: new Map(Object.entries(raw.hubs)),
  };
}

/** Content straight from JSON files: used by tests, the simulator and the seed. */
export function loadContentFromFiles(dir: string = CONTENT_DIR): Content {
  return withFileContent(buildContent(loadRawContent(dir), loadBalance(dir)), dir);
}

/**
 * Adds what lives only in files (classes, bestiary, specializations) to content built from the catalog; throws when
 * they break a rule.
 */
export function withFileContent(content: Content, dir: string = CONTENT_DIR): Content {
  content.classes = loadClasses(dir);
  content.bestiary = loadBestiary(dir);
  content.specializations = loadSpecializations(dir);
  const errors = [
    ...validateClasses(content.classes, content),
    ...validateBestiary(content.bestiary, content),
    ...validateSpecializations(content.specializations, content.classes),
  ];
  if (errors.length) throw new Error(errors.join('\n'));
  return content;
}

/**
 * Rules of the grid battle and the grid properties of weapons and enemies, straight from the JSON files (like the
 * battle maps, they are not stored in the database). Throws when the files are broken.
 */
export function loadGridContent(dir: string = CONTENT_DIR): GridContent {
  return parseGridContent(readJson(dir, 'grid-combat.json'), readJson(dir, 'weapons.json'), readJson(dir, 'enemies.json'));
}

/** Every structural problem found in the content (empty array means valid). */
export function validateContent(c: Content): string[] {
  const errors: string[] = [];
  const need = (ok: boolean, msg: string) => {
    if (!ok) errors.push(msg);
  };
  if (c.classes) errors.push(...validateClasses(c.classes, c));
  if (c.bestiary) errors.push(...validateBestiary(c.bestiary, c));
  if (c.specializations) errors.push(...validateSpecializations(c.specializations, c.classes ?? []));
  // The `map` mode: its maps, the start map among them, a start entry (that the entry exists on the start map, and
  // that every map can be reached, is the location graph check: it needs the map files).
  for (const l of c.locationList) {
    if (l.mode !== 'map') continue;
    const maps = l.maps ?? [];
    need(maps.length > 0, `location ${l.id}: the map mode needs maps`);
    need(new Set(maps).size === maps.length, `location ${l.id}: a map is listed twice`);
    need(!!l.startMap && maps.includes(l.startMap), `location ${l.id}: startMap must be one of maps`);
    need(!!l.startEntry, `location ${l.id}: the map mode needs startEntry`);
  }
  for (const l of c.links) {
    need(c.locations.has(l.a) && c.locations.has(l.b), `link ${l.a}-${l.b}: unknown location`);
    need(l.hours >= 1, `link ${l.a}-${l.b}: hours < 1`);
  }
  for (const s of c.scenarios.values()) {
    need(c.locations.has(s.location), `scenario ${s.id}: unknown location`);
    need(c.events.has(s.start), `scenario ${s.id}: unknown start event`);
  }
  const checkFx = (where: string, fx?: { items?: { id: string }[]; loot?: string }) => {
    if (!fx) return;
    for (const it of fx.items ?? []) need(c.items.has(it.id), `${where}: unknown item ${it.id}`);
    if (fx.loot && fx.loot !== 'tier') need(fx.loot in c.balance.loot, `${where}: unknown loot table ${fx.loot}`);
  };
  for (const e of c.events.values()) {
    need(e.choices.length > 0, `event ${e.id}: no choices`);
    for (const ch of e.choices) {
      const keys = Object.keys(ch.outcomes);
      need(keys.length > 0, `event ${e.id}/${ch.id}: no outcomes`);
      if (ch.check) need('success' in ch.outcomes && 'failure' in ch.outcomes, `event ${e.id}/${ch.id}: check needs success and failure`);
      else need('default' in ch.outcomes, `event ${e.id}/${ch.id}: needs default outcome`);
      for (const [k, o] of Object.entries(ch.outcomes)) {
        const where = `event ${e.id}/${ch.id}/${k}`;
        if (o.next) {
          const next = c.events.get(o.next);
          need(!!next && next.scenarioId === e.scenarioId, `${where}: bad next ${o.next}`);
        }
        if (o.combat?.enemy) need(c.enemies.some((x) => x.id === o.combat?.enemy), `${where}: unknown enemy`);
        checkFx(where, o.fx);
        checkFx(where, o.winFx ?? undefined);
      }
    }
  }
  for (const [tableId, table] of Object.entries(c.balance.loot)) {
    for (const row of table.items as (string | number)[][]) {
      const id = String(row[0]);
      need(id === 'none' || c.items.has(id), `loot ${tableId}: unknown item ${id}`);
    }
  }
  for (const [hubId, hub] of c.hubs) {
    need(c.locations.get(hubId)?.kind === 'hub', `hub stock ${hubId}: not a hub`);
    for (const s of hub.stock) need(c.items.has(s.id), `hub ${hubId}: unknown item ${s.id}`);
  }
  for (const it of c.items.values()) {
    if (it.weapon?.ammo) need(c.items.has(it.weapon.ammo), `weapon ${it.id}: unknown ammo`);
  }
  return errors;
}
