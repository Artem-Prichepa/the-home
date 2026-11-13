import { pathToFileURL } from 'node:url';
import { config } from '../config';
import { buildContent, loadBalance, loadRawContent, validateContent, type RawContent } from '../content/loader';
import { openDatabase, type Db } from './database';

const CATALOG_TABLES = [
  'hub_stock',
  'hubs',
  'event_outcomes',
  'event_choices',
  'events',
  'scenarios',
  'location_links',
  'location_spots',
  'locations',
  'enemies',
  'weapons',
  'items',
];

const json = (v: unknown): string | null => (v === undefined || v === null ? null : JSON.stringify(v));

/**
 * Idempotent: wipes catalog tables and refills them from the JSON content in one transaction.
 * Player data (users, runs) is never touched.
 */
export function seedCatalog(db: Db, raw: RawContent): void {
  const tx = db.transaction(() => {
    db.pragma('defer_foreign_keys = ON');
    for (const t of CATALOG_TABLES) db.prepare(`DELETE FROM ${t}`).run();

    const insLoc = db.prepare('INSERT INTO locations (id, kind, type, danger, x, y, icon_key, sort) VALUES (?,?,?,?,?,?,?,?)');
    const insSpot = db.prepare(
      'INSERT INTO location_spots (location_id, id, x, y, search_minutes, cover, npc, icon_key, sort) VALUES (?,?,?,?,?,?,?,?,?)',
    );
    raw.locations.forEach((l, i) => {
      insLoc.run(l.id, l.kind, l.type, l.danger, l.x, l.y, l.icon, i);
      l.spots.forEach((s, j) =>
        insSpot.run(l.id, s.id, s.x, s.y, s.searchMinutes ?? null, s.cover ?? null, s.npc ?? null, s.icon ?? null, j),
      );
    });

    const insLink = db.prepare('INSERT INTO location_links (a_id, b_id, distance, hours, sort) VALUES (?,?,?,?,?)');
    raw.links.forEach((l, i) => insLink.run(l.a, l.b, l.distance, l.hours, i));

    const insSc = db.prepare('INSERT INTO scenarios (id, location_id, level, is_anomaly, first_event_id, sort) VALUES (?,?,?,?,?,?)');
    raw.scenarios.forEach((s, i) => insSc.run(s.id, s.location, s.level, s.anomaly ? 1 : 0, s.start, i));

    const insEv = db.prepare(
      'INSERT INTO events (id, scenario_id, context, kind, category, weight_day, weight_night, sort) VALUES (?,?,?,?,?,?,?,?)',
    );
    const insCh = db.prepare(
      'INSERT INTO event_choices (event_id, id, check_stat, check_dc_mod, is_save, requires_json, sort) VALUES (?,?,?,?,?,?,?)',
    );
    const insOut = db.prepare(
      `INSERT INTO event_outcomes (event_id, choice_id, degree, effects_json, win_effects_json, combat_json, next_event_id, exit_flag, travel)
       VALUES (?,?,?,?,?,?,?,?,?)`,
    );
    raw.events.forEach((e, i) => {
      insEv.run(e.id, e.scenarioId, e.context, e.kind, e.category, e.weightDay, e.weightNight, i);
      e.choices.forEach((c, j) => {
        insCh.run(e.id, c.id, c.check?.stat ?? null, c.check?.dcMod ?? null, c.check?.save ? 1 : 0, json(c.requires), j);
        for (const [degree, o] of Object.entries(c.outcomes)) {
          insOut.run(e.id, c.id, degree, json(o.fx), json(o.winFx), json(o.combat), o.next ?? null, o.exit ? 1 : 0, o.travel ?? null);
        }
      });
    });

    const insEnemy = db.prepare(
      `INSERT INTO enemies (id, kind, level, hp, ac, attack_bonus, damage_dice, saves_json, xp, weight_day, weight_night, icon_key, sort)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    );
    raw.enemies.forEach((e, i) =>
      insEnemy.run(e.id, e.kind, e.level, e.hp, e.ac, e.attackBonus, e.damageDice, JSON.stringify(e.saves), e.xp, e.weightDay, e.weightNight, e.icon, i),
    );

    const insWeapon = db.prepare(
      'INSERT INTO weapons (id, class, damage_dice, potency, ammo_item_id, price, rarity, icon_key, sort) VALUES (?,?,?,?,?,?,?,?,?)',
    );
    const insItem = db.prepare('INSERT INTO items (id, type, price, rarity, icon_key, data_json, sort) VALUES (?,?,?,?,?,?,?)');
    raw.items.forEach((it, i) => {
      if (it.weapon) {
        insWeapon.run(it.id, it.weapon.cls, it.weapon.damageDice, it.weapon.potency, it.weapon.ammo, it.price, it.rarity, it.icon, i);
      } else {
        const { id, type, price, rarity, icon, ...data } = it;
        insItem.run(id, type, price, rarity, icon, JSON.stringify(data), i);
      }
    });

    const insHub = db.prepare('INSERT INTO hubs (hub_id, buy_mult, sell_mult) VALUES (?,?,?)');
    const insStock = db.prepare('INSERT INTO hub_stock (hub_id, item_id, price_mult, sort) VALUES (?,?,?,?)');
    for (const [hubId, hub] of Object.entries(raw.hubs)) {
      insHub.run(hubId, hub.buyMult, hub.sellMult);
      hub.stock.forEach((s, i) => insStock.run(hubId, s.id, s.mult, i));
    }
  });
  tx();
}

/** Loads JSON content, validates it and seeds the database. Returns the number of problems (0 = ok). */
export function seedFromFiles(db: Db): void {
  const raw = loadRawContent();
  const errors = validateContent(buildContent(raw, loadBalance()));
  if (errors.length) throw new Error(`Content is invalid:\n- ${errors.join('\n- ')}`);
  seedCatalog(db, raw);
}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const db = openDatabase(config.dbPath);
  seedFromFiles(db);
  const count = (t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
  console.log(
    `Seeded ${config.dbPath}: ${count('locations')} locations, ${count('location_links')} links, ` +
      `${count('scenarios')} scenarios, ${count('events')} events, ${count('enemies')} enemies, ` +
      `${count('weapons')} weapons, ${count('items')} items`,
  );
  db.close();
}
