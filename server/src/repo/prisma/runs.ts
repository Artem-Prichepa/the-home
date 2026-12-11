import type { Db } from '../../db/prisma';
import { Prisma } from '../../generated/prisma/client';
import type { ActionState, Camp, Control, Cooldown, DomainEvent, EncounterState, PointState, RunState, Slot, Unit } from '../../engine/types';
import { parseExplorationPos, parseMapRunState, type MapRunState } from '../../engine/explore/state';
import { SLOTS } from '../../engine/types';
import { ActiveRunExistsError, type RunRepository } from '../interfaces';

type Client = Db | Prisma.TransactionClient;

const j = (v: unknown): string | null => (v === null || v === undefined ? null : JSON.stringify(v));
const p = <T>(v: string | null, fallback: T): T => (v === null ? fallback : (JSON.parse(v) as T));

/** Child rows of a run, in the order the SQLite version read them (by primary key). */
const CHILDREN = {
  items: { orderBy: { itemId: 'asc' } },
  points: { orderBy: { locationId: 'asc' } },
  camps: { orderBy: { id: 'asc' } },
  units: { orderBy: { id: 'asc' } },
  control: { orderBy: { locationId: 'asc' } },
  action: true,
  events: { orderBy: { id: 'asc' } },
  cooldowns: { orderBy: { sourceKey: 'asc' } },
  mapStates: { orderBy: { mapId: 'asc' } },
} satisfies Prisma.RunInclude;

type RunRow = Prisma.RunGetPayload<{ include: typeof CHILDREN }>;

/** The run row without the id and the timestamps. */
function runData(s: RunState): Omit<Prisma.RunUncheckedCreateInput, 'id' | 'createdAt' | 'endedAt'> {
  return {
    userId: s.userId,
    status: s.status,
    mode: s.mode,
    elapsedMinutes: s.elapsedMinutes,
    paused: s.paused,
    speed: s.speed,
    autoPause: s.autoPause,
    rngSeed: s.rngSeed,
    worldSeed: s.worldSeed,
    season: s.season,
    tickCounter: s.tickCounter,
    level: s.hero.level,
    xp: s.hero.xp,
    hp: s.hero.hp,
    pendingLevelUps: s.hero.pendingLevelUps,
    statPoints: s.hero.statPoints,
    specializationsJson: JSON.stringify(s.hero.specializations),
    str: s.hero.stats.str,
    dex: s.hero.stats.dex,
    con: s.hero.stats.con,
    per: s.hero.stats.per,
    cha: s.hero.stats.cha,
    food: s.food,
    coupons: s.coupons,
    couponsEarnedTotal: s.couponsEarnedTotal,
    kills: s.kills,
    clears: s.clears,
    clearScore: s.clearScore,
    locationId: s.locationId,
    prevLocationId: s.prevLocationId,
    edgeJson: j(s.edge),
    sceneJson: j(s.scene),
    combatJson: j(s.combat),
    lastOutcomeJson: j(s.lastOutcome),
    modal: s.modal,
    visitedJson: JSON.stringify(s.visited),
    // The standoff state rides inside misc_json, as in the SQLite version; so does the position inside a `map` location.
    miscJson: JSON.stringify({ ...s.misc, encounter: s.encounter, exploration: s.exploration }),
    deathCause: s.deathCause,
  };
}

/** Inserts of all child rows of the aggregate (lazy: they run when awaited or batched in a transaction). */
function childWrites(db: Client, s: RunState): Prisma.PrismaPromise<unknown>[] {
  const runId = s.id;
  const writes: Prisma.PrismaPromise<unknown>[] = [];
  const items: Prisma.RunItemCreateManyInput[] = Object.entries(s.inventory)
    .filter(([, qty]) => qty > 0)
    .map(([itemId, qty]) => ({ runId, itemId, qty, equippedSlot: '' }));
  for (const slot of SLOTS) {
    const itemId = s.equipment[slot];
    if (itemId) items.push({ runId, itemId, qty: 1, equippedSlot: slot });
  }
  if (items.length) writes.push(db.runItem.createMany({ data: items }));
  const points = Object.values(s.points).map((pt) => ({
    runId,
    locationId: pt.locationId,
    state: pt.state,
    scenarioId: pt.scenarioId,
    refreshAtMinutes: pt.refreshAt,
    cleared: pt.cleared,
    spotsJson: JSON.stringify(pt.spots),
  }));
  if (points.length) writes.push(db.runPoint.createMany({ data: points }));
  if (s.camps.length) {
    writes.push(
      db.runCamp.createMany({
        data: s.camps.map((c) => ({
          runId,
          id: c.id,
          kind: c.kind,
          locationId: c.locationId,
          pop: c.pop,
          state: c.state,
          vacantUntilMinutes: c.vacantUntil,
          spawnReadyMinutes: c.spawnReadyAt,
        })),
      }),
    );
  }
  if (s.units.length) {
    writes.push(
      db.runUnit.createMany({
        data: s.units.map((u) => ({
          runId,
          id: u.id,
          kind: u.kind,
          size: u.size,
          homeCampId: u.homeCampId,
          atLocationId: u.at,
          edgeFrom: u.edge?.from ?? null,
          edgeTo: u.edge?.to ?? null,
          edgeElapsed: u.edge?.elapsed ?? null,
          edgeTotal: u.edge?.total ?? null,
          state: u.state,
          targetLocationId: u.target,
          waitUntilMinutes: u.waitUntil,
          holdSinceMinutes: u.holdSince,
          stops: u.stops,
          bornAtMinutes: u.bornAt,
        })),
      }),
    );
  }
  if (s.control.length) {
    writes.push(
      db.runLocationControl.createMany({
        data: s.control.map((c) => ({ runId, locationId: c.locationId, controlledBy: c.by, unitId: c.unitId, sinceMinutes: c.since })),
      }),
    );
  }
  if (s.action) {
    writes.push(
      db.runAction.create({
        data: {
          runId,
          type: s.action.type,
          elapsedMinutes: s.action.elapsed,
          durationMinutes: s.action.duration,
          startedAtMinutes: s.action.startedAt,
          payloadJson: JSON.stringify(s.action.payload),
        },
      }),
    );
  }
  if (s.journal.length) {
    writes.push(db.runEvent.createMany({ data: s.journal.map((e) => ({ runId, minute: e.minute, type: e.type, dataJson: JSON.stringify(e.data) })) }));
  }
  if (s.cooldowns.length) {
    writes.push(db.runExposureCooldown.createMany({ data: s.cooldowns.map((c) => ({ runId, sourceKey: c.sourceKey, untilMinutes: c.until })) }));
  }
  const mapStates = Object.values(s.mapStates).map((m) => ({ runId, mapId: m.mapId, stateJson: JSON.stringify(m) }));
  if (mapStates.length) writes.push(db.runMapState.createMany({ data: mapStates }));
  return writes;
}

/** Map states as stored; a row whose JSON is broken or does not fit MapRunState is dropped (the map starts afresh). */
function hydrateMapStates(rows: RunRow['mapStates']): Record<string, MapRunState> {
  const out: Record<string, MapRunState> = {};
  for (const row of rows) {
    let raw: unknown = null;
    try {
      raw = JSON.parse(row.stateJson);
    } catch {
      continue;
    }
    const state = parseMapRunState(raw);
    if (state && state.mapId === row.mapId) out[row.mapId] = state;
  }
  return out;
}

function hydrate(r: RunRow): RunState {
  const {
    encounter: storedEncounter,
    exploration: storedExploration,
    ...miscRest
  } = p(r.miscJson, {} as RunState['misc'] & { encounter?: EncounterState | null; exploration?: unknown });
  const inventory: Record<string, number> = {};
  const equipment: Record<Slot, string | null> = { weapon: null, armor: null, artifact1: null, artifact2: null, artifact3: null };
  for (const it of r.items) {
    if (it.equippedSlot === '') inventory[it.itemId] = it.qty;
    else equipment[it.equippedSlot as Slot] = it.itemId;
  }
  const points: Record<string, PointState> = {};
  for (const pt of r.points) {
    points[pt.locationId] = {
      locationId: pt.locationId,
      state: pt.state,
      scenarioId: pt.scenarioId,
      refreshAt: pt.refreshAtMinutes,
      cleared: pt.cleared,
      spots: p(pt.spotsJson, {}),
    };
  }
  const camps = r.camps.map<Camp>((c) => ({
    id: c.id,
    kind: c.kind as Camp['kind'],
    locationId: c.locationId,
    pop: c.pop,
    state: c.state,
    vacantUntil: c.vacantUntilMinutes,
    spawnReadyAt: c.spawnReadyMinutes,
  }));
  const units = r.units.map<Unit>((u) => ({
    id: u.id,
    kind: u.kind as Unit['kind'],
    size: u.size,
    homeCampId: u.homeCampId,
    at: u.atLocationId,
    edge: u.edgeFrom === null ? null : { from: u.edgeFrom, to: String(u.edgeTo), elapsed: Number(u.edgeElapsed), total: Number(u.edgeTotal) },
    state: u.state,
    target: u.targetLocationId,
    waitUntil: u.waitUntilMinutes,
    holdSince: u.holdSinceMinutes,
    stops: u.stops,
    bornAt: u.bornAtMinutes,
  }));
  const control = r.control.map<Control>((c) => ({
    locationId: c.locationId,
    by: c.controlledBy as Control['by'],
    unitId: c.unitId,
    since: c.sinceMinutes,
  }));
  const action: ActionState | null = r.action
    ? {
        type: r.action.type as ActionState['type'],
        elapsed: r.action.elapsedMinutes,
        duration: r.action.durationMinutes,
        startedAt: r.action.startedAtMinutes,
        payload: p(r.action.payloadJson, {}),
      }
    : null;
  const journal = r.events.map<DomainEvent>((e) => ({ type: e.type, minute: e.minute, data: p(e.dataJson, {}) }));
  const cooldowns = r.cooldowns.map<Cooldown>((c) => ({ sourceKey: c.sourceKey, until: c.untilMinutes }));

  return {
    id: r.id,
    userId: r.userId,
    status: r.status,
    mode: r.mode as RunState['mode'],
    elapsedMinutes: r.elapsedMinutes,
    paused: r.paused,
    speed: r.speed as RunState['speed'],
    autoPause: r.autoPause,
    rngSeed: r.rngSeed,
    worldSeed: r.worldSeed,
    season: r.season,
    tickCounter: r.tickCounter,
    hero: {
      stats: { str: r.str, dex: r.dex, con: r.con, per: r.per, cha: r.cha },
      level: r.level,
      xp: r.xp,
      hp: r.hp,
      pendingLevelUps: r.pendingLevelUps,
      statPoints: r.statPoints,
      specializations: p(r.specializationsJson, []),
    },
    food: r.food,
    coupons: r.coupons,
    couponsEarnedTotal: r.couponsEarnedTotal,
    kills: r.kills,
    clears: r.clears,
    clearScore: r.clearScore,
    locationId: r.locationId,
    prevLocationId: r.prevLocationId,
    edge: p(r.edgeJson, null),
    inventory,
    equipment,
    action,
    scene: p(r.sceneJson, null),
    combat: p(r.combatJson, null),
    encounter: storedEncounter ?? null,
    lastOutcome: p(r.lastOutcomeJson, null),
    modal: (r.modal as RunState['modal']) ?? null,
    points,
    camps,
    units,
    control,
    cooldowns,
    journal,
    visited: p(r.visitedJson, []),
    deathCause: r.deathCause,
    // Runs saved before the exploration existed have neither: not exploring, no map states.
    exploration: parseExplorationPos(storedExploration),
    mapStates: hydrateMapStates(r.mapStates),
    misc: miscRest,
  };
}

/** Everything `save` writes for a run: its row, then every child table emptied and written again. */
function saveWrites(db: Client, s: RunState): Prisma.PrismaPromise<unknown>[] {
  const where = { runId: s.id };
  return [
    db.run.update({ where: { id: s.id }, data: runData(s) }),
    ...(s.status === 'dead' ? [db.run.updateMany({ where: { id: s.id, endedAt: null }, data: { endedAt: new Date() } })] : []),
    db.runItem.deleteMany({ where }),
    db.runPoint.deleteMany({ where }),
    db.runCamp.deleteMany({ where }),
    db.runUnit.deleteMany({ where }),
    db.runLocationControl.deleteMany({ where }),
    db.runAction.deleteMany({ where }),
    db.runEvent.deleteMany({ where }),
    db.runExposureCooldown.deleteMany({ where }),
    db.runMapState.deleteMany({ where }),
    ...childWrites(db, s),
  ];
}

/** The run aggregate: the `runs` row plus its run_* child rows, always written together in one transaction. */
export class PrismaRunRepository implements RunRepository {
  constructor(private readonly db: Db) {}

  async create(state: RunState): Promise<RunState> {
    return this.db.$transaction(async (tx) => {
      const row = await tx.run.create({ data: { ...runData(state), endedAt: state.status === 'dead' ? new Date() : null } });
      const created: RunState = { ...state, id: row.id };
      for (const write of childWrites(tx, created)) await write;
      return created;
    });
  }

  async save(s: RunState): Promise<void> {
    // One batch transaction: the row, then all child rows replaced. ended_at is written once, on death.
    await this.db.$transaction(saveWrites(this.db, s));
  }

  async replaceActiveRun(abandoned: RunState | null, fresh: RunState): Promise<RunState> {
    try {
      return await this.db.$transaction(async (tx) => {
        if (abandoned) {
          // Only while it is still active: a run another request already ended keeps its own (newer) state.
          const { count } = await tx.run.updateMany({ where: { id: abandoned.id, status: 'active' }, data: runData(abandoned) });
          if (count) for (const write of saveWrites(tx, abandoned)) await write;
        }
        // The partial unique index uq_runs_one_active refuses a second active run of the player (P2002).
        const row = await tx.run.create({ data: { ...runData(fresh), endedAt: fresh.status === 'dead' ? new Date() : null } });
        const created: RunState = { ...fresh, id: row.id };
        for (const write of childWrites(tx, created)) await write;
        return created;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ActiveRunExistsError(fresh.userId);
      throw e;
    }
  }

  async findById(id: number): Promise<RunState | null> {
    const row = await this.db.run.findUnique({ where: { id }, include: CHILDREN });
    return row ? hydrate(row) : null;
  }

  async findActiveByUser(userId: number): Promise<RunState | null> {
    const row = await this.db.run.findFirst({ where: { userId, status: 'active' }, orderBy: { id: 'desc' }, include: CHILDREN });
    return row ? hydrate(row) : null;
  }

  async findLatestByUser(userId: number): Promise<RunState | null> {
    const row = await this.db.run.findFirst({ where: { userId }, orderBy: { id: 'desc' }, include: CHILDREN });
    return row ? hydrate(row) : null;
  }
}
