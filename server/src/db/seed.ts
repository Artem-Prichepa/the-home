import { pathToFileURL } from 'node:url';
import { loadDevTools, requireEnv } from '../config';
import { ensureDevTester } from '../dev/tester';
import { PrismaUserRepository } from '../repo/prisma';
import { buildContent, loadBalance, loadRawContent, validateContent, type RawContent } from '../content/loader';
import { createPrismaClient, type Db } from './prisma';

const json = (v: unknown): string | null => (v === undefined || v === null ? null : JSON.stringify(v));

/**
 * Idempotent: wipes the catalog tables and refills them from the JSON content in one transaction.
 * Player data (users, runs) is never touched. Rows go in parent-first order, deletes child-first,
 * so every foreign key holds at every statement.
 */
export async function seedCatalog(db: Db, raw: RawContent): Promise<void> {
  await db.$transaction(
    async (tx) => {
      await tx.hubStock.deleteMany();
      await tx.hub.deleteMany();
      await tx.eventOutcome.deleteMany();
      await tx.eventChoice.deleteMany();
      await tx.event.deleteMany();
      await tx.scenario.deleteMany();
      await tx.locationLink.deleteMany();
      await tx.locationSpot.deleteMany();
      await tx.location.deleteMany();
      await tx.enemy.deleteMany();
      await tx.weapon.deleteMany();
      await tx.item.deleteMany();

      await tx.location.createMany({
        data: raw.locations.map((l, i) => ({
          id: l.id,
          kind: l.kind,
          type: l.type,
          danger: l.danger,
          x: l.x,
          y: l.y,
          iconKey: l.icon,
          mode: l.mode,
          mapsJson: json(l.maps),
          startMap: l.startMap ?? null,
          startEntry: l.startEntry ?? null,
          sort: i,
        })),
      });
      await tx.locationSpot.createMany({
        data: raw.locations.flatMap((l) =>
          l.spots.map((s, j) => ({
            locationId: l.id,
            id: s.id,
            x: s.x,
            y: s.y,
            searchMinutes: s.searchMinutes ?? null,
            cover: s.cover ?? null,
            npc: s.npc ?? null,
            iconKey: s.icon ?? null,
            sort: j,
          })),
        ),
      });
      await tx.locationLink.createMany({ data: raw.links.map((l, i) => ({ aId: l.a, bId: l.b, distance: l.distance, hours: l.hours, sort: i })) });
      await tx.scenario.createMany({
        data: raw.scenarios.map((s, i) => ({ id: s.id, locationId: s.location, level: s.level, isAnomaly: !!s.anomaly, firstEventId: s.start, sort: i })),
      });
      await tx.event.createMany({
        data: raw.events.map((e, i) => ({
          id: e.id,
          scenarioId: e.scenarioId,
          context: e.context,
          kind: e.kind,
          category: e.category,
          weightDay: e.weightDay,
          weightNight: e.weightNight,
          sort: i,
        })),
      });
      await tx.eventChoice.createMany({
        data: raw.events.flatMap((e) =>
          e.choices.map((c, j) => ({
            eventId: e.id,
            id: c.id,
            checkStat: c.check?.stat ?? null,
            checkDcMod: c.check?.dcMod ?? null,
            isSave: !!c.check?.save,
            requiresJson: json(c.requires),
            sort: j,
          })),
        ),
      });
      // createMany keeps the order of `data`, so outcome ids grow in content order (the catalog reads them back by id).
      await tx.eventOutcome.createMany({
        data: raw.events.flatMap((e) =>
          e.choices.flatMap((c) =>
            Object.entries(c.outcomes).map(([degree, o]) => ({
              eventId: e.id,
              choiceId: c.id,
              degree,
              effectsJson: json(o.fx),
              winEffectsJson: json(o.winFx),
              combatJson: json(o.combat),
              nextEventId: o.next ?? null,
              exitFlag: !!o.exit,
              travel: o.travel ?? null,
            })),
          ),
        ),
      });
      await tx.enemy.createMany({
        data: raw.enemies.map((e, i) => ({
          id: e.id,
          kind: e.kind,
          level: e.level,
          hp: e.hp,
          ac: e.ac,
          attackBonus: e.attackBonus,
          damageDice: e.damageDice,
          savesJson: JSON.stringify(e.saves),
          xp: e.xp,
          weightDay: e.weightDay,
          weightNight: e.weightNight,
          iconKey: e.icon,
          sort: i,
        })),
      });
      const weapons = raw.items.flatMap((it, i) =>
        it.weapon
          ? [
              {
                id: it.id,
                class: it.weapon.cls,
                damageDice: it.weapon.damageDice,
                potency: it.weapon.potency,
                ammoItemId: it.weapon.ammo,
                price: it.price,
                rarity: it.rarity,
                iconKey: it.icon,
                sort: i,
              },
            ]
          : [],
      );
      const items = raw.items.flatMap((it, i) => {
        if (it.weapon) return [];
        const { id, type, price, rarity, icon, ...data } = it;
        return [{ id, type, price, rarity, iconKey: icon, dataJson: JSON.stringify(data), sort: i }];
      });
      await tx.weapon.createMany({ data: weapons });
      await tx.item.createMany({ data: items });
      const hubs = Object.entries(raw.hubs);
      await tx.hub.createMany({ data: hubs.map(([hubId, hub]) => ({ hubId, buyMult: hub.buyMult, sellMult: hub.sellMult })) });
      await tx.hubStock.createMany({
        data: hubs.flatMap(([hubId, hub]) => hub.stock.map((s, i) => ({ hubId, itemId: s.id, priceMult: s.mult, sort: i }))),
      });
    },
    // A remote database (Neon) needs more than the default 5 s for ~25 statements on a cold connection.
    { timeout: 60_000, maxWait: 20_000 },
  );
}

/** Loads the JSON content, validates it and seeds the database; invalid content is never written. */
export async function seedFromFiles(db: Db): Promise<void> {
  const raw = loadRawContent();
  const errors = validateContent(buildContent(raw, loadBalance()));
  if (errors.length) throw new Error(`Content is invalid:\n- ${errors.join('\n- ')}`);
  await seedCatalog(db, raw);
}

// `npm run db:seed` (prisma db seed) runs this file.
const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const db = createPrismaClient(requireEnv('DATABASE_URL'));
  try {
    await seedFromFiles(db);
    const [locations, links, scenarios, events, enemies, weapons, items] = await Promise.all([
      db.location.count(),
      db.locationLink.count(),
      db.scenario.count(),
      db.event.count(),
      db.enemy.count(),
      db.weapon.count(),
      db.item.count(),
    ]);
    // The local test user of the developer tools, only when they are on (never in production).
    const dev = loadDevTools();
    if (dev.warning) console.warn(dev.warning);
    if (dev.tools) console.log(`Test user "${dev.tools.login}": ${await ensureDevTester(new PrismaUserRepository(db), dev.tools)}`);
    console.log(
      `Seeded: ${locations} locations, ${links} links, ${scenarios} scenarios, ${events} events, ` +
        `${enemies} enemies, ${weapons} weapons, ${items} items`,
    );
  } finally {
    await db.$disconnect();
  }
}
