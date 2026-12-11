import { retreatOnRoad } from '../actions/commands';
import { startCombat } from '../combat/combat';
import { EnemyFactory, localKind } from '../combat/enemyFactory';
import { isNight } from '../clock';
import { rollCheck } from '../dice';
import type { Ctx } from '../events';
import { addItem, countItem, currentAmmo } from '../hero/inventory';
import { grantXp } from '../hero/leveling';
import { heroSheet } from '../hero/stats';
import type { Rng } from '../rng';
import { die } from '../run/lifecycle';
import {
  GameError,
  type ChoiceDef,
  type CombatState,
  type Content,
  type Degree,
  type Deltas,
  type EventDef,
  type Kind,
  type OutcomeKey,
  type RunMode,
  type RunState,
  type SceneState,
  type SpotResult,
  type SpotState,
} from '../types';
import { activeCampAt, controlOf, damageUnit, effectiveDanger, hostileToPlayer } from '../world/common';
import { applyEffects } from './effects';
import { markAbandoned, markCleared } from './points';

export const LEAVE_CHOICE = '__leave';

export interface OpenSceneOptions {
  context: SceneState['context'];
  scenarioId?: string | null;
  locationId?: string | null;
  spotId?: string | null;
  sourceKey?: string | null;
  sourceKind?: Kind | null;
  returnMode: RunMode;
}

export function openScene(ctx: Ctx, eventId: string, opts: OpenSceneOptions): void {
  if (!ctx.content.events.has(eventId)) throw new Error(`Unknown event ${eventId}`);
  ctx.run.scene = {
    context: opts.context,
    eventId,
    scenarioId: opts.scenarioId ?? null,
    locationId: opts.locationId ?? null,
    spotId: opts.spotId ?? null,
    sourceKey: opts.sourceKey ?? null,
    sourceKind: opts.sourceKind ?? null,
    step: 0,
    returnMode: opts.returnMode,
  };
  ctx.run.mode = 'scene';
}

/** Danger used for DCs and loot of the current scene. */
export function sceneDanger(run: RunState, content: Content, scene: SceneState): number {
  if (scene.context === 'road' && run.edge) {
    const a = content.locations.get(run.edge.from)?.danger ?? 1;
    const b = content.locations.get(run.edge.to)?.danger ?? 1;
    return Math.max(1, Math.round((a + b) / 2));
  }
  return Math.max(1, effectiveDanger(run, content, scene.locationId ?? run.locationId));
}

/** DC = dcBase + dcPerDanger * danger + scenario level + modifier of the choice. */
export function sceneDc(run: RunState, content: Content, scene: SceneState, choice: ChoiceDef): number {
  const cfg = content.balance.checks;
  const base = content.locations.get(scene.locationId ?? run.locationId)?.danger ?? 1;
  let danger = base;
  let level = 0;
  if (scene.context === 'scenario') level = content.scenarios.get(scene.scenarioId ?? '')?.level ?? base;
  else if (scene.context === 'spot') level = base;
  else if (scene.context === 'road') {
    danger = sceneDanger(run, content, scene);
    level = Math.floor(run.hero.level / 2);
  }
  return cfg.dcBase + cfg.dcPerDanger * danger + level + (choice.check?.dcMod ?? 0);
}

/** Why a choice cannot be taken right now (null when it can). */
export function choiceBlocked(run: RunState, content: Content, choice: ChoiceDef): string | null {
  const req = choice.requires;
  if (!req) return null;
  if (req.coupons !== undefined && run.coupons < req.coupons) return 'need_coupons';
  if (req.ammo !== undefined && (currentAmmo(run, content)?.count ?? 0) < req.ammo) return 'need_ammo';
  if (req.item !== undefined && countItem(run, req.item) < 1) return 'need_item';
  return null;
}

function outcomeKey(choice: ChoiceDef, degree: Degree): OutcomeKey {
  if (choice.outcomes[degree]) return degree;
  if (degree === 'crit_success' && choice.outcomes.success) return 'success';
  if (degree === 'crit_failure' && choice.outcomes.failure) return 'failure';
  return 'default';
}

function currentEvent(ctx: Ctx): { scene: SceneState; event: EventDef } {
  const scene = ctx.run.scene;
  if (!scene) throw new GameError('no_scene');
  const event = ctx.content.events.get(scene.eventId);
  if (!event) throw new Error(`Unknown event ${scene.eventId}`);
  return { scene, event };
}

function sinkDeltas(run: RunState): Deltas {
  if (!run.lastOutcome) run.lastOutcome = { context: 'clear', textKey: null, roll: null, deltas: {} };
  return run.lastOutcome.deltas;
}

function cloneDeltas(d: Deltas): Deltas {
  return { ...d, ...(d.items ? { items: d.items.map((i) => ({ ...i })) } : {}) };
}

/** Adds the numbers (and item counts) of `from` into `into`. */
function mergeDeltas(into: Deltas, from: Deltas): void {
  for (const key of ['hp', 'food', 'coupons', 'xp'] as const) {
    const value = from[key];
    if (value) into[key] = (into[key] ?? 0) + value;
  }
  if (!from.items?.length) return;
  if (!into.items) into.items = [];
  const list = into.items;
  for (const it of from.items) {
    const row = list.find((r) => r.id === it.id);
    if (row) row.qty += it.qty;
    else list.push({ ...it });
  }
}

/** The spot whose search owns the scene (scenario stages and generic spot events). */
function spotOfScene(run: RunState, scene: SceneState): SpotState | undefined {
  if (!scene.spotId || (scene.context !== 'scenario' && scene.context !== 'spot')) return undefined;
  return run.points[scene.locationId ?? run.locationId]?.spots[scene.spotId];
}

/** Remembers what a step of the search produced, so the plan can show it after the scene is over. */
function recordSpotResult(run: RunState, scene: SceneState, entry: SpotResult): void {
  const spot = spotOfScene(run, scene);
  if (!spot) return;
  if (!spot.results) spot.results = [];
  spot.results.push(entry);
}

/** The whole scenario is finished: the point is cleared, the player gets points, XP and (on anomalies) an artifact. */
function clearScenario(ctx: Ctx, rng: Rng, scene: SceneState): void {
  const { run, content } = ctx;
  const locationId = scene.locationId ?? run.locationId;
  const point = run.points[locationId];
  const scenario = content.scenarios.get(scene.scenarioId ?? '');
  const danger = effectiveDanger(run, content, locationId);
  const deltas = sinkDeltas(run);
  if (point) markCleared(point, ctx);
  ctx.emit('PointCleared', { locationId, danger, scenarioId: scene.scenarioId });
  grantXp(ctx, content.balance.points.clearXpPerDanger * danger, deltas);

  if (scenario?.anomaly) {
    // An artifact is guaranteed at the final stage of an anomaly.
    const base = content.locations.get(locationId)?.danger ?? 1;
    const pool = [...content.items.values()].filter((i) => i.type === 'artifact' && (i.tier ?? 1) <= base);
    const top = Math.max(...pool.map((i) => i.tier ?? 1));
    const artifact = rng.weighted(pool, (i) => ((i.tier ?? 1) === top ? 3 : 1));
    if (artifact) addItem(run, content, artifact.id, 1, deltas);
  }

  // Clearing a scenario hurts whoever claims the place.
  const harm = content.balance.points.controlHarm;
  const control = controlOf(run, locationId);
  const holder = control ? run.units.find((u) => u.id === control.unitId) : undefined;
  if (holder) damageUnit(ctx, holder, harm.unit);
  const camp = activeCampAt(run, locationId);
  if (camp && hostileToPlayer(camp.kind)) camp.pop = Math.max(0, camp.pop - harm.camp);

  if (run.lastOutcome) run.lastOutcome.cleared = true;
}

interface Continuation {
  next: string | null;
  exit: boolean;
  travel: 'retreat' | null;
}

/** Moves the scene to its next stage or closes it, depending on where it was happening. */
function continueScene(ctx: Ctx, rng: Rng, cont: Continuation): void {
  const { run } = ctx;
  const scene = run.scene;
  if (!scene) return;
  if (cont.next) {
    scene.eventId = cont.next;
    scene.step += 1;
    run.mode = 'scene';
    return;
  }
  run.scene = null;
  switch (scene.context) {
    case 'scenario': {
      if (cont.exit) {
        const point = run.points[scene.locationId ?? run.locationId];
        if (point) markAbandoned(point, ctx);
        ctx.emit('ScenarioAbandoned', { locationId: scene.locationId });
      } else {
        clearScenario(ctx, rng, scene);
      }
      run.mode = 'plan';
      break;
    }
    case 'spot':
      run.mode = 'plan';
      break;
    case 'road':
      run.mode = 'travel';
      if (cont.travel === 'retreat') retreatOnRoad(ctx);
      break;
    case 'friendly':
      run.mode = scene.returnMode;
      break;
  }
}

/** The player picks an option of the current event. */
export function choose(ctx: Ctx, rng: Rng, choiceId: string): void {
  const { run, content } = ctx;
  const { scene, event } = currentEvent(ctx);
  if (choiceId === LEAVE_CHOICE) return leaveScene(ctx);
  const choice = event.choices.find((c) => c.id === choiceId);
  if (!choice) throw new GameError('unknown_choice', { choiceId }, 400);
  const blocked = choiceBlocked(run, content, choice);
  if (blocked) throw new GameError('choice_unavailable', { reason: blocked });

  let key: OutcomeKey = 'default';
  let roll = null;
  if (choice.check) {
    const sheet = heroSheet(run, content);
    const stat = choice.check.stat;
    roll = rollCheck(rng, {
      type: choice.check.save ? 'save' : 'check',
      who: 'player',
      stat,
      parts: [
        { key: stat, value: sheet.mods[stat] },
        { key: 'level', value: sheet.level },
        { key: 'resist', value: choice.check.save ? sheet.anomalyResist : 0 },
        { key: 'penalty', value: stat === 'dex' ? -sheet.dexPenalty : 0 },
        { key: 'spec', value: sheet.bonuses[`scene_${stat}`] },
      ],
      target: sceneDc(run, content, scene, choice),
    });
    key = outcomeKey(choice, roll.degree);
  }
  const outcome = choice.outcomes[key];
  if (!outcome) throw new Error(`Event ${event.id}/${choice.id} has no outcome for ${key}`);

  const danger = sceneDanger(run, content, scene);
  const deltas: Deltas = {};
  run.lastOutcome = { context: scene.context, textKey: `ev.${event.id}.o.${choice.id}.${key}`, roll, deltas };
  applyEffects(ctx, rng, outcome.fx, deltas, danger);
  if (run.hero.hp <= 0) return die(ctx, `event:${event.id}`);
  recordSpotResult(run, scene, {
    textKey: `ev.${event.id}.o.${choice.id}.${key}`,
    degree: roll ? roll.degree : null,
    deltas: cloneDeltas(deltas),
    ...(outcome.combat ? { fought: true } : {}),
  });

  const cont: Continuation = { next: outcome.next ?? null, exit: outcome.exit === true, travel: outcome.travel ?? null };
  if (outcome.combat) {
    const spec = outcome.combat;
    const locationId = scene.locationId ?? run.locationId;
    const kind: Kind =
      spec.kind === 'local' || !spec.kind ? (scene.sourceKind ?? localKind(run, content, locationId, rng)) : spec.kind;
    const enemy = new EnemyFactory(content).create(
      { kind, danger, night: isNight(run.elapsedMinutes, content.balance), enemyId: spec.enemy },
      rng,
    );
    const unitId = scene.sourceKey?.startsWith('unit:') ? Number(scene.sourceKey.slice(5)) : null;
    startCombat(ctx, rng, enemy, {
      origin: 'scene',
      unitId,
      after: { ...cont, winFx: outcome.winFx ?? null },
      surprise: spec.surprise ?? null,
      returnMode: scene.returnMode,
    });
    return;
  }
  continueScene(ctx, rng, cont);
}

/** Walking away: allowed on a point (scenario or spot); a road event has to be answered. */
function leaveScene(ctx: Ctx): void {
  const { run } = ctx;
  const { scene } = currentEvent(ctx);
  if (scene.context !== 'scenario' && scene.context !== 'spot') throw new GameError('cannot_leave_scene');
  run.lastOutcome = { context: scene.context, textKey: 'scene.left', roll: null, deltas: {} };
  recordSpotResult(run, scene, { textKey: 'scene.left', degree: null, deltas: {} });
  run.scene = null;
  if (scene.context === 'scenario') {
    const point = run.points[scene.locationId ?? run.locationId];
    if (point) markAbandoned(point, ctx);
    ctx.emit('ScenarioAbandoned', { locationId: scene.locationId });
  }
  run.mode = 'plan';
}

/** Called by combat after a victory in a fight that an outcome started. */
export function afterCombatVictory(ctx: Ctx, rng: Rng, after: NonNullable<CombatState['after']>): void {
  const { run, content } = ctx;
  const scene = run.scene;
  if (!scene) return;
  const extra: Deltas = {};
  applyEffects(ctx, rng, after.winFx, extra, sceneDanger(run, content, scene));
  mergeDeltas(sinkDeltas(run), extra);
  const spot = spotOfScene(run, scene);
  const last = spot?.results?.[spot.results.length - 1];
  if (last) mergeDeltas(last.deltas, extra);
  if (run.hero.hp <= 0) return die(ctx, 'event:after_combat');
  continueScene(ctx, rng, { next: after.next, exit: after.exit, travel: after.travel });
}

/** Fleeing from a fight: the scenario (if any) is abandoned and the started point goes on cooldown. */
export function abortSceneOnFlee(ctx: Ctx): void {
  const { run } = ctx;
  const scene = run.scene;
  run.scene = null;
  const locationId = scene?.locationId ?? (run.edge ? null : run.locationId);
  const point = locationId ? run.points[locationId] : undefined;
  if (point && point.state === 'in_progress') {
    markAbandoned(point, ctx);
    ctx.emit('ScenarioAbandoned', { locationId });
  }
}
