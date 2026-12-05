import type { RawContent } from '../../content/loader';
import type { Db } from '../../db/prisma';
import type {
  ChoiceDef,
  EnemyDef,
  EventDef,
  HubDef,
  ItemDef,
  LinkDef,
  LocationDef,
  OutcomeDef,
  OutcomeKey,
  ScenarioDef,
  SpotDef,
} from '../../engine/types';
import type { CatalogRepository } from '../interfaces';

const parse = <T>(v: string | null): T | undefined => (v === null ? undefined : (JSON.parse(v) as T));

/** Reads the static catalog back into the same shape as the JSON content files. */
export class PrismaCatalogRepository implements CatalogRepository {
  constructor(private readonly db: Db) {}

  async loadAll(): Promise<RawContent> {
    const db = this.db;
    const [spotRows, locationRows, linkRows, scenarioRows, outcomeRows, choiceRows, eventRows, enemyRows, weaponRows, itemRows, hubRows, stockRows] =
      await db.$transaction([
        db.locationSpot.findMany({ orderBy: [{ locationId: 'asc' }, { sort: 'asc' }] }),
        db.location.findMany({ orderBy: { sort: 'asc' } }),
        db.locationLink.findMany({ orderBy: { sort: 'asc' } }),
        db.scenario.findMany({ orderBy: { sort: 'asc' } }),
        db.eventOutcome.findMany({ orderBy: { id: 'asc' } }),
        db.eventChoice.findMany({ orderBy: [{ eventId: 'asc' }, { sort: 'asc' }] }),
        db.event.findMany({ orderBy: { sort: 'asc' } }),
        db.enemy.findMany({ orderBy: { sort: 'asc' } }),
        db.weapon.findMany(),
        db.item.findMany(),
        db.hub.findMany({ orderBy: { hubId: 'asc' } }),
        db.hubStock.findMany({ orderBy: [{ hubId: 'asc' }, { sort: 'asc' }] }),
      ]);

    const spotsByLoc = new Map<string, SpotDef[]>();
    for (const r of spotRows) {
      const spot: SpotDef = { id: r.id, x: r.x, y: r.y };
      if (r.searchMinutes !== null) spot.searchMinutes = r.searchMinutes;
      if (r.cover !== null) spot.cover = r.cover;
      if (r.npc !== null) spot.npc = r.npc as SpotDef['npc'];
      if (r.iconKey !== null) spot.icon = r.iconKey;
      const list = spotsByLoc.get(r.locationId) ?? [];
      list.push(spot);
      spotsByLoc.set(r.locationId, list);
    }
    const locations = locationRows.map<LocationDef>((r) => {
      const l: LocationDef = {
        id: r.id,
        kind: r.kind,
        type: r.type,
        danger: r.danger,
        x: r.x,
        y: r.y,
        icon: r.iconKey,
        spots: spotsByLoc.get(r.id) ?? [],
        mode: r.mode,
      };
      // Only the fields locations.json has (as for the spots), so the catalog reads back exactly as loaded.
      const maps = parse<string[]>(r.mapsJson);
      if (maps) l.maps = maps;
      if (r.startMap !== null) l.startMap = r.startMap;
      if (r.startEntry !== null) l.startEntry = r.startEntry;
      return l;
    });
    const links = linkRows.map<LinkDef>((r) => ({ a: r.aId, b: r.bId, distance: r.distance, hours: r.hours }));
    const scenarios = scenarioRows.map<ScenarioDef>((r) => ({
      id: r.id,
      location: r.locationId,
      level: r.level,
      anomaly: r.isAnomaly,
      start: r.firstEventId,
    }));

    const outcomes = new Map<string, Partial<Record<OutcomeKey, OutcomeDef>>>();
    for (const r of outcomeRows) {
      const o: OutcomeDef = {};
      const fx = parse<OutcomeDef['fx']>(r.effectsJson);
      const winFx = parse<OutcomeDef['winFx']>(r.winEffectsJson);
      const combat = parse<OutcomeDef['combat']>(r.combatJson);
      if (fx) o.fx = fx;
      if (winFx) o.winFx = winFx;
      if (combat) o.combat = combat;
      if (r.nextEventId !== null) o.next = r.nextEventId;
      if (r.exitFlag) o.exit = true;
      if (r.travel !== null) o.travel = 'retreat';
      const key = `${r.eventId}/${r.choiceId}`;
      const map = outcomes.get(key) ?? {};
      map[r.degree as OutcomeKey] = o;
      outcomes.set(key, map);
    }
    const choices = new Map<string, ChoiceDef[]>();
    for (const r of choiceRows) {
      const c: ChoiceDef = { id: r.id, outcomes: outcomes.get(`${r.eventId}/${r.id}`) ?? {} };
      if (r.checkStat !== null) {
        c.check = { stat: r.checkStat as NonNullable<ChoiceDef['check']>['stat'], dcMod: Number(r.checkDcMod) };
        if (r.isSave) c.check.save = true;
      }
      const requires = parse<ChoiceDef['requires']>(r.requiresJson);
      if (requires) c.requires = requires;
      const list = choices.get(r.eventId) ?? [];
      list.push(c);
      choices.set(r.eventId, list);
    }
    const events = eventRows.map<EventDef>((r) => ({
      id: r.id,
      context: r.context,
      scenarioId: r.scenarioId,
      kind: (r.kind as EventDef['kind']) ?? null,
      category: r.category,
      weightDay: r.weightDay,
      weightNight: r.weightNight,
      choices: choices.get(r.id) ?? [],
    }));

    const enemies = enemyRows.map<EnemyDef>((r) => ({
      id: r.id,
      kind: r.kind as EnemyDef['kind'],
      level: r.level,
      hp: r.hp,
      ac: r.ac,
      attackBonus: r.attackBonus,
      damageDice: r.damageDice,
      saves: JSON.parse(r.savesJson) as EnemyDef['saves'],
      xp: r.xp,
      weightDay: r.weightDay,
      weightNight: r.weightNight,
      icon: r.iconKey,
    }));

    // Weapons and other items live in two tables but keep one order (the order of items.json).
    const sorted: { sort: number; item: ItemDef }[] = [];
    for (const r of weaponRows) {
      sorted.push({
        sort: r.sort,
        item: {
          id: r.id,
          type: 'weapon',
          price: r.price,
          rarity: r.rarity as ItemDef['rarity'],
          icon: r.iconKey,
          weapon: { cls: r.class, damageDice: r.damageDice, potency: r.potency, ammo: r.ammoItemId },
        },
      });
    }
    for (const r of itemRows) {
      sorted.push({
        sort: r.sort,
        item: {
          id: r.id,
          type: r.type as ItemDef['type'],
          price: r.price,
          rarity: r.rarity as ItemDef['rarity'],
          icon: r.iconKey,
          ...(JSON.parse(r.dataJson) as Partial<ItemDef>),
        },
      });
    }
    const items = sorted.sort((a, b) => a.sort - b.sort).map((s) => s.item);

    const hubs: Record<string, HubDef> = {};
    for (const r of hubRows) hubs[r.hubId] = { buyMult: r.buyMult, sellMult: r.sellMult, stock: [] };
    for (const r of stockRows) hubs[r.hubId]?.stock.push({ id: r.itemId, mult: r.priceMult });

    return { locations, links, enemies, items, scenarios, events, hubs };
  }
}
