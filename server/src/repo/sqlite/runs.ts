import type { Db } from '../../db/database';
import type {
  ActionState,
  Camp,
  Control,
  Cooldown,
  DomainEvent,
  EncounterState,
  PointState,
  RunState,
  Slot,
  Unit,
} from '../../engine/types';
import { SLOTS } from '../../engine/types';
import type { RunRepository } from '../interfaces';

type Row = Record<string, unknown>;
const j = (v: unknown): string | null => (v === null || v === undefined ? null : JSON.stringify(v));
const p = <T>(v: unknown, fallback: T): T => (typeof v === 'string' ? (JSON.parse(v) as T) : fallback);
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

const RUN_COLUMNS = [
  'user_id', 'status', 'mode', 'elapsed_minutes', 'paused', 'speed', 'auto_pause', 'rng_seed', 'tick_counter',
  'level', 'xp', 'hp', 'pending_level_ups', 'str', 'dex', 'con', 'per', 'cha', 'food', 'coupons',
  'coupons_earned_total', 'kills', 'clears', 'clear_score', 'location_id', 'prev_location_id', 'edge_json',
  'scene_json', 'combat_json', 'last_outcome_json', 'modal', 'visited_json', 'misc_json', 'death_cause', 'ended_at',
] as const;

const CHILD_TABLES = [
  'run_items', 'run_points', 'run_camps', 'run_units', 'run_location_control', 'run_actions', 'run_events',
  'run_exposure_cooldowns',
];

export class SqliteRunRepository implements RunRepository {
  constructor(private readonly db: Db) {}

  private runValues(s: RunState): unknown[] {
    return [
      s.userId, s.status, s.mode, s.elapsedMinutes, s.paused ? 1 : 0, s.speed, s.autoPause, s.rngSeed, s.tickCounter,
      s.hero.level, s.hero.xp, s.hero.hp, s.hero.pendingLevelUps,
      s.hero.stats.str, s.hero.stats.dex, s.hero.stats.con, s.hero.stats.per, s.hero.stats.cha,
      s.food, s.coupons, s.couponsEarnedTotal, s.kills, s.clears, s.clearScore,
      s.locationId, s.prevLocationId, j(s.edge), j(s.scene), j(s.combat), j(s.lastOutcome), s.modal,
      // The standoff state rides inside misc_json, so the schema does not change.
      JSON.stringify(s.visited), JSON.stringify({ ...s.misc, encounter: s.encounter }), s.deathCause,
      s.status === 'dead' ? new Date().toISOString() : null,
    ];
  }

  create(state: RunState): RunState {
    const created = this.db.transaction(() => {
      const info = this.db
        .prepare(`INSERT INTO runs (${RUN_COLUMNS.join(', ')}) VALUES (${RUN_COLUMNS.map(() => '?').join(', ')})`)
        .run(...this.runValues(state));
      const withId: RunState = { ...state, id: Number(info.lastInsertRowid) };
      this.writeChildren(withId);
      return withId;
    })();
    return created;
  }

  save(s: RunState): void {
    this.db.transaction(() => {
      // ended_at is written once, on the transition to dead.
      const cols = RUN_COLUMNS.filter((c) => c !== 'ended_at');
      this.db
        .prepare(`UPDATE runs SET ${cols.map((c) => `${c} = ?`).join(', ')}, ended_at = COALESCE(ended_at, ?) WHERE id = ?`)
        .run(...this.runValues(s), s.id);
      for (const t of CHILD_TABLES) this.db.prepare(`DELETE FROM ${t} WHERE run_id = ?`).run(s.id);
      this.writeChildren(s);
    })();
  }

  private writeChildren(s: RunState): void {
    const id = s.id;
    const insItem = this.db.prepare('INSERT INTO run_items (run_id, item_id, qty, equipped_slot) VALUES (?,?,?,?)');
    for (const [itemId, qty] of Object.entries(s.inventory)) if (qty > 0) insItem.run(id, itemId, qty, '');
    for (const slot of SLOTS) {
      const itemId = s.equipment[slot];
      if (itemId) insItem.run(id, itemId, 1, slot);
    }
    const insPoint = this.db.prepare(
      'INSERT INTO run_points (run_id, location_id, state, scenario_id, refresh_at_minutes, cleared, spots_json) VALUES (?,?,?,?,?,?,?)',
    );
    for (const pt of Object.values(s.points)) {
      insPoint.run(id, pt.locationId, pt.state, pt.scenarioId, pt.refreshAt, pt.cleared ? 1 : 0, JSON.stringify(pt.spots));
    }
    const insCamp = this.db.prepare(
      'INSERT INTO run_camps (run_id, id, kind, location_id, pop, state, vacant_until_minutes, spawn_ready_minutes) VALUES (?,?,?,?,?,?,?,?)',
    );
    for (const c of s.camps) insCamp.run(id, c.id, c.kind, c.locationId, c.pop, c.state, c.vacantUntil, c.spawnReadyAt);
    const insUnit = this.db.prepare(
      `INSERT INTO run_units (run_id, id, kind, size, home_camp_id, at_location_id, edge_from, edge_to, edge_elapsed, edge_total,
        state, target_location_id, wait_until_minutes, hold_since_minutes, stops, born_at_minutes)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    );
    for (const u of s.units) {
      insUnit.run(
        id, u.id, u.kind, u.size, u.homeCampId, u.at, u.edge?.from ?? null, u.edge?.to ?? null, u.edge?.elapsed ?? null,
        u.edge?.total ?? null, u.state, u.target, u.waitUntil, u.holdSince, u.stops, u.bornAt,
      );
    }
    const insCtl = this.db.prepare(
      'INSERT INTO run_location_control (run_id, location_id, controlled_by, unit_id, since_minutes) VALUES (?,?,?,?,?)',
    );
    for (const c of s.control) insCtl.run(id, c.locationId, c.by, c.unitId, c.since);
    if (s.action) {
      this.db
        .prepare(
          'INSERT INTO run_actions (run_id, type, elapsed_minutes, duration_minutes, started_at_minutes, payload_json) VALUES (?,?,?,?,?,?)',
        )
        .run(id, s.action.type, s.action.elapsed, s.action.duration, s.action.startedAt, JSON.stringify(s.action.payload));
    }
    const insEvent = this.db.prepare('INSERT INTO run_events (run_id, minute, type, data_json) VALUES (?,?,?,?)');
    for (const e of s.journal) insEvent.run(id, e.minute, e.type, JSON.stringify(e.data));
    const insCd = this.db.prepare('INSERT INTO run_exposure_cooldowns (run_id, source_key, until_minutes) VALUES (?,?,?)');
    for (const c of s.cooldowns) insCd.run(id, c.sourceKey, c.until);
  }

  findById(id: number): RunState | null {
    const row = this.db.prepare('SELECT * FROM runs WHERE id = ?').get(id) as Row | undefined;
    return row ? this.hydrate(row) : null;
  }

  findActiveByUser(userId: number): RunState | null {
    const row = this.db
      .prepare("SELECT * FROM runs WHERE user_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1")
      .get(userId) as Row | undefined;
    return row ? this.hydrate(row) : null;
  }

  findLatestByUser(userId: number): RunState | null {
    const row = this.db.prepare('SELECT * FROM runs WHERE user_id = ? ORDER BY id DESC LIMIT 1').get(userId) as Row | undefined;
    return row ? this.hydrate(row) : null;
  }

  private children(table: string, id: number, order = ''): Row[] {
    return this.db.prepare(`SELECT * FROM ${table} WHERE run_id = ? ${order}`).all(id) as Row[];
  }

  private hydrate(r: Row): RunState {
    const { encounter: storedEncounter, ...miscRest } = p(r.misc_json, {} as RunState['misc'] & { encounter?: EncounterState | null });
    const id = Number(r.id);
    const inventory: Record<string, number> = {};
    const equipment: Record<Slot, string | null> = { weapon: null, armor: null, artifact1: null, artifact2: null, artifact3: null };
    for (const it of this.children('run_items', id)) {
      const slot = String(it.equipped_slot);
      if (slot === '') inventory[String(it.item_id)] = Number(it.qty);
      else equipment[slot as Slot] = String(it.item_id);
    }
    const points: Record<string, PointState> = {};
    for (const pt of this.children('run_points', id)) {
      points[String(pt.location_id)] = {
        locationId: String(pt.location_id),
        state: pt.state as PointState['state'],
        scenarioId: str(pt.scenario_id),
        refreshAt: Number(pt.refresh_at_minutes),
        cleared: Number(pt.cleared) === 1,
        spots: p(pt.spots_json, {}),
      };
    }
    const camps = this.children('run_camps', id, 'ORDER BY id').map<Camp>((c) => ({
      id: Number(c.id),
      kind: c.kind as Camp['kind'],
      locationId: String(c.location_id),
      pop: Number(c.pop),
      state: c.state as Camp['state'],
      vacantUntil: Number(c.vacant_until_minutes),
      spawnReadyAt: Number(c.spawn_ready_minutes),
    }));
    const units = this.children('run_units', id, 'ORDER BY id').map<Unit>((u) => ({
      id: Number(u.id),
      kind: u.kind as Unit['kind'],
      size: Number(u.size),
      homeCampId: u.home_camp_id === null ? null : Number(u.home_camp_id),
      at: str(u.at_location_id),
      edge:
        u.edge_from === null
          ? null
          : { from: String(u.edge_from), to: String(u.edge_to), elapsed: Number(u.edge_elapsed), total: Number(u.edge_total) },
      state: u.state as Unit['state'],
      target: str(u.target_location_id),
      waitUntil: Number(u.wait_until_minutes),
      holdSince: Number(u.hold_since_minutes),
      stops: Number(u.stops),
      bornAt: Number(u.born_at_minutes),
    }));
    const control = this.children('run_location_control', id, 'ORDER BY location_id').map<Control>((c) => ({
      locationId: String(c.location_id),
      by: c.controlled_by as Control['by'],
      unitId: Number(c.unit_id),
      since: Number(c.since_minutes),
    }));
    const actionRow = this.children('run_actions', id)[0];
    const action: ActionState | null = actionRow
      ? {
          type: actionRow.type as ActionState['type'],
          elapsed: Number(actionRow.elapsed_minutes),
          duration: Number(actionRow.duration_minutes),
          startedAt: Number(actionRow.started_at_minutes),
          payload: p(actionRow.payload_json, {}),
        }
      : null;
    const journal = this.children('run_events', id, 'ORDER BY id').map<DomainEvent>((e) => ({
      type: String(e.type),
      minute: Number(e.minute),
      data: p(e.data_json, {}),
    }));
    const cooldowns = this.children('run_exposure_cooldowns', id, 'ORDER BY source_key').map<Cooldown>((c) => ({
      sourceKey: String(c.source_key),
      until: Number(c.until_minutes),
    }));

    return {
      id,
      userId: Number(r.user_id),
      status: r.status as RunState['status'],
      mode: r.mode as RunState['mode'],
      elapsedMinutes: Number(r.elapsed_minutes),
      paused: Number(r.paused) === 1,
      speed: Number(r.speed) as RunState['speed'],
      autoPause: str(r.auto_pause),
      rngSeed: Number(r.rng_seed),
      tickCounter: Number(r.tick_counter),
      hero: {
        stats: { str: Number(r.str), dex: Number(r.dex), con: Number(r.con), per: Number(r.per), cha: Number(r.cha) },
        level: Number(r.level),
        xp: Number(r.xp),
        hp: Number(r.hp),
        pendingLevelUps: Number(r.pending_level_ups),
      },
      food: Number(r.food),
      coupons: Number(r.coupons),
      couponsEarnedTotal: Number(r.coupons_earned_total),
      kills: Number(r.kills),
      clears: Number(r.clears),
      clearScore: Number(r.clear_score),
      locationId: String(r.location_id),
      prevLocationId: str(r.prev_location_id),
      edge: p(r.edge_json, null),
      inventory,
      equipment,
      action,
      scene: p(r.scene_json, null),
      combat: p(r.combat_json, null),
      encounter: storedEncounter ?? null,
      lastOutcome: p(r.last_outcome_json, null),
      modal: (str(r.modal) as RunState['modal']) ?? null,
      points,
      camps,
      units,
      control,
      cooldowns,
      journal,
      visited: p(r.visited_json, []),
      deathCause: str(r.death_cause),
      misc: miscRest,
    };
  }
}
