import type { RawContent } from '../../content/loader';
import type { Db } from '../../db/database';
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

type Row = Record<string, unknown>;
const parse = <T>(v: unknown): T | undefined => (typeof v === 'string' ? (JSON.parse(v) as T) : undefined);

export class SqliteCatalogRepository implements CatalogRepository {
  constructor(private readonly db: Db) {}

  private all(sql: string): Row[] {
    return this.db.prepare(sql).all() as Row[];
  }

  loadAll(): RawContent {
    const spotsByLoc = new Map<string, SpotDef[]>();
    for (const r of this.all('SELECT * FROM location_spots ORDER BY location_id, sort')) {
      const spot: SpotDef = { id: String(r.id), x: Number(r.x), y: Number(r.y) };
      if (r.search_minutes !== null) spot.searchMinutes = Number(r.search_minutes);
      if (r.cover !== null) spot.cover = Number(r.cover);
      if (r.npc !== null) spot.npc = r.npc as SpotDef['npc'];
      if (r.icon_key !== null) spot.icon = String(r.icon_key);
      const list = spotsByLoc.get(String(r.location_id)) ?? [];
      list.push(spot);
      spotsByLoc.set(String(r.location_id), list);
    }
    const locations = this.all('SELECT * FROM locations ORDER BY sort').map<LocationDef>((r) => ({
      id: String(r.id),
      kind: r.kind as LocationDef['kind'],
      type: String(r.type),
      danger: Number(r.danger),
      x: Number(r.x),
      y: Number(r.y),
      icon: String(r.icon_key),
      spots: spotsByLoc.get(String(r.id)) ?? [],
    }));
    const links = this.all('SELECT * FROM location_links ORDER BY sort').map<LinkDef>((r) => ({
      a: String(r.a_id),
      b: String(r.b_id),
      distance: Number(r.distance),
      hours: Number(r.hours),
    }));
    const scenarios = this.all('SELECT * FROM scenarios ORDER BY sort').map<ScenarioDef>((r) => ({
      id: String(r.id),
      location: String(r.location_id),
      level: Number(r.level),
      anomaly: Number(r.is_anomaly) === 1,
      start: String(r.first_event_id),
    }));

    const outcomes = new Map<string, Partial<Record<OutcomeKey, OutcomeDef>>>();
    for (const r of this.all('SELECT * FROM event_outcomes ORDER BY id')) {
      const o: OutcomeDef = {};
      const fx = parse<OutcomeDef['fx']>(r.effects_json);
      const winFx = parse<OutcomeDef['winFx']>(r.win_effects_json);
      const combat = parse<OutcomeDef['combat']>(r.combat_json);
      if (fx) o.fx = fx;
      if (winFx) o.winFx = winFx;
      if (combat) o.combat = combat;
      if (r.next_event_id !== null) o.next = String(r.next_event_id);
      if (Number(r.exit_flag) === 1) o.exit = true;
      if (r.travel !== null) o.travel = 'retreat';
      const key = `${String(r.event_id)}/${String(r.choice_id)}`;
      const map = outcomes.get(key) ?? {};
      map[r.degree as OutcomeKey] = o;
      outcomes.set(key, map);
    }
    const choices = new Map<string, ChoiceDef[]>();
    for (const r of this.all('SELECT * FROM event_choices ORDER BY event_id, sort')) {
      const c: ChoiceDef = { id: String(r.id), outcomes: outcomes.get(`${String(r.event_id)}/${String(r.id)}`) ?? {} };
      if (r.check_stat !== null) {
        c.check = { stat: r.check_stat as NonNullable<ChoiceDef['check']>['stat'], dcMod: Number(r.check_dc_mod) };
        if (Number(r.is_save) === 1) c.check.save = true;
      }
      const requires = parse<ChoiceDef['requires']>(r.requires_json);
      if (requires) c.requires = requires;
      const list = choices.get(String(r.event_id)) ?? [];
      list.push(c);
      choices.set(String(r.event_id), list);
    }
    const events = this.all('SELECT * FROM events ORDER BY sort').map<EventDef>((r) => ({
      id: String(r.id),
      context: r.context as EventDef['context'],
      scenarioId: r.scenario_id === null ? null : String(r.scenario_id),
      kind: (r.kind as EventDef['kind']) ?? null,
      category: r.category === null ? null : String(r.category),
      weightDay: Number(r.weight_day),
      weightNight: Number(r.weight_night),
      choices: choices.get(String(r.id)) ?? [],
    }));

    const enemies = this.all('SELECT * FROM enemies ORDER BY sort').map<EnemyDef>((r) => ({
      id: String(r.id),
      kind: r.kind as EnemyDef['kind'],
      level: Number(r.level),
      hp: Number(r.hp),
      ac: Number(r.ac),
      attackBonus: Number(r.attack_bonus),
      damageDice: String(r.damage_dice),
      saves: JSON.parse(String(r.saves_json)) as EnemyDef['saves'],
      xp: Number(r.xp),
      weightDay: Number(r.weight_day),
      weightNight: Number(r.weight_night),
      icon: String(r.icon_key),
    }));

    const sorted: { sort: number; item: ItemDef }[] = [];
    for (const r of this.all('SELECT * FROM weapons')) {
      sorted.push({
        sort: Number(r.sort),
        item: {
          id: String(r.id),
          type: 'weapon',
          price: Number(r.price),
          rarity: r.rarity as ItemDef['rarity'],
          icon: String(r.icon_key),
          weapon: {
            cls: r.class as 'melee' | 'ranged',
            damageDice: String(r.damage_dice),
            potency: Number(r.potency),
            ammo: r.ammo_item_id === null ? null : String(r.ammo_item_id),
          },
        },
      });
    }
    for (const r of this.all('SELECT * FROM items')) {
      sorted.push({
        sort: Number(r.sort),
        item: {
          id: String(r.id),
          type: r.type as ItemDef['type'],
          price: Number(r.price),
          rarity: r.rarity as ItemDef['rarity'],
          icon: String(r.icon_key),
          ...(JSON.parse(String(r.data_json)) as Partial<ItemDef>),
        },
      });
    }
    const items = sorted.sort((a, b) => a.sort - b.sort).map((s) => s.item);

    const hubs: Record<string, HubDef> = {};
    for (const r of this.all('SELECT * FROM hubs')) {
      hubs[String(r.hub_id)] = { buyMult: Number(r.buy_mult), sellMult: Number(r.sell_mult), stock: [] };
    }
    for (const r of this.all('SELECT * FROM hub_stock ORDER BY hub_id, sort')) {
      hubs[String(r.hub_id)]?.stock.push({ id: String(r.item_id), mult: Number(r.price_mult) });
    }

    return { locations, links, enemies, items, scenarios, events, hubs };
  }
}
