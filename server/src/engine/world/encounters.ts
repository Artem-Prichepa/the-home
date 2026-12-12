import { interruptAction } from '../actions/commands';
import { isNight } from '../clock';
import { startCombat } from '../combat/combat';
import { EnemyFactory, localKind } from '../combat/enemyFactory';
import { rollCheck } from '../dice';
import { autoWait, openEncounter } from '../encounter/encounter';
import type { Ctx } from '../events';
import { alreadyArrived, exploringMap, groupArrivesOnMap } from '../explore/arrivals';
import { heroSheet } from '../hero/stats';
import type { Rng } from '../rng';
import { ScenarioFactory } from '../scenes/points';
import { openScene } from '../scenes/scenes';
import type { EventDef, Kind } from '../types';
import { hostileToPlayer, isHub, isOnCooldown, setCooldown, unitsAt } from './common';
import { hourlyChance, inHubSafety, insideZone, stepChance, zonesOf, type Zone } from './zones';

function pickEvent(ctx: Ctx, rng: Rng, context: EventDef['context'], kind: Kind): EventDef | null {
  return new ScenarioFactory(ctx.content).pickEvent(context, kind, isNight(ctx.run.elapsedMinutes, ctx.content.balance), rng);
}

/** Tells the player when the road takes them into a zone of influence and out of it again. */
function trackZones(ctx: Ctx, zones: Zone[]): void {
  const { run } = ctx;
  const here = run.edge ? ctx.graph.edgePoint(run.edge) : null;
  const inside = here ? zones.filter((z) => insideZone(here, z)) : [];
  const keys = new Set(inside.map((z) => z.key));
  for (const key of run.misc.zonesEntered) {
    if (keys.has(key)) continue;
    const kind = key.startsWith('camp:')
      ? run.camps.find((c) => `camp:${c.id}` === key)?.kind
      : run.units.find((u) => `unit:${u.id}` === key)?.kind;
    ctx.emit('RoadZoneLeft', { kind: kind ?? null, sourceKey: key });
  }
  for (const zone of inside) {
    if (!run.misc.zonesEntered.includes(zone.key)) ctx.emit('RoadZoneEntered', { kind: zone.kind, sourceKey: zone.key });
  }
  run.misc.zonesEntered = inside.map((z) => z.key);
}

/**
 * Road events: only inside a zone of influence. Each substep in a zone has a chance derived from the
 * hourly rate; at most one event per zone per passage, and the source then goes on cooldown.
 */
function checkRoad(ctx: Ctx, rng: Rng): void {
  const { run, content } = ctx;
  if (!run.edge || run.mode !== 'travel') {
    run.misc.zonesEntered = [];
    return;
  }
  const zones = zonesOf(run, content, ctx.graph);
  trackZones(ctx, zones);
  if (run.action?.type === 'camp') return;
  const here = ctx.graph.edgePoint(run.edge);
  if (inHubSafety(here, ctx.graph, content.balance)) return;
  const cfg = content.balance.world.road;
  const step = content.balance.time.stepMinutes;
  for (const zone of zones) {
    if (!insideZone(here, zone)) continue;
    if (run.misc.zonesTriggered.includes(zone.key) || isOnCooldown(run, zone.key)) continue;
    const pStep = stepChance(hourlyChance(zone, run.elapsedMinutes, content.balance), step);
    if (!rng.chance(pStep)) continue;
    const event = pickEvent(ctx, rng, 'road', zone.kind);
    if (!event) continue;
    run.misc.zonesTriggered.push(zone.key);
    setCooldown(run, zone.key, cfg.exposureCooldownHours);
    ctx.emit('RoadEncounter', { kind: zone.kind, eventId: event.id, sourceKey: zone.key });
    openScene(ctx, event.id, { context: 'road', sourceKey: zone.key, sourceKind: zone.kind, returnMode: 'travel' });
    return;
  }
}

/**
 * A group and the player on the same location. A hostile group opens a turn-based standoff
 * (auto-pause, the player chooses: hide, ambush, wait, flee, fight, parley). Allies never attack:
 * they bring a friendly event instead. Only the player's own location is checked, so groups under
 * the fog of war never trigger anything.
 */
function checkLocation(ctx: Ctx, rng: Rng): void {
  const { run, content } = ctx;
  if (run.edge || (run.mode !== 'plan' && run.mode !== 'map') || isHub(content, run.locationId)) return;
  const enc = content.balance.world.encounter;
  const here = unitsAt(run, run.locationId).sort((a, b) => a.id - b.id);

  const onMap = exploringMap(ctx);
  // A map location gives the hero `standoff.arrivalGraceMinutes` after entering before any group can come in.
  const grace = onMap && run.elapsedMinutes - (run.misc.mapEnteredMinute ?? -Infinity) < content.balance.exploration.standoff.arrivalGraceMinutes;
  const hostile = grace ? undefined : here.find((u) => hostileToPlayer(u.kind) && !isOnCooldown(run, `unit:${u.id}`) && !(onMap && alreadyArrived(ctx, u)));
  if (hostile) {
    // The player walked in during this world step, or the group came to the player.
    const walkedIn = run.elapsedMinutes - (run.misc.lastArrivalMinute ?? -Infinity) < content.balance.time.stepMinutes;
    // On a `map` location the group comes onto the map as its enemies: no standoff, the clock goes on.
    if (onMap) groupArrivesOnMap(ctx, rng, hostile, walkedIn ? 'player' : 'unit');
    else openEncounter(ctx, rng, hostile, walkedIn ? 'player' : 'unit');
    return;
  }

  if (run.action) return;
  const friend = here.find((u) => u.kind === 'allies' && !isOnCooldown(run, `unit:${u.id}`));
  if (!friend) return;
  const event = pickEvent(ctx, rng, 'friendly', 'allies');
  if (!event) return;
  setCooldown(run, `unit:${friend.id}`, enc.friendlyCooldownHours);
  ctx.emit('GroupArrivedAtPlayer', { unitId: friend.id, kind: 'allies', size: friend.size, locationId: run.locationId, friendly: true });
  openScene(ctx, event.id, {
    context: 'friendly',
    locationId: run.locationId,
    sourceKey: `unit:${friend.id}`,
    sourceKind: 'allies',
    returnMode: run.mode,
  });
}

/** Hourly chance that a field camp is attacked (already clamped). */
export function campAttackChance(ctx: Ctx): number {
  const { run, content } = ctx;
  const action = run.action;
  if (!action || action.type !== 'camp') return 0;
  const cfg = content.balance.camp.attack;
  const danger = Number(action.payload.danger ?? 1);
  const cover = Math.max(0, Math.min(cfg.coverMult.length - 1, Number(action.payload.cover ?? 0)));
  const perMod = Math.max(0, heroSheet(run, content).mods.per);
  let p = cfg.basePerHour + cfg.perDanger * danger;
  if (isNight(run.elapsedMinutes, content.balance)) p *= cfg.nightMult;
  p *= Math.max(0.25, 1 - cfg.perPerMod * perMod);
  p *= cfg.coverMult[cover];
  const alliesNear = run.edge
    ? false
    : run.camps.some((c) => c.kind === 'allies' && c.state === 'active' && ctx.graph.hops(c.locationId, run.locationId) <= 1) ||
      run.units.some((u) => u.kind === 'allies' && u.at !== null && ctx.graph.hops(u.at, run.locationId) <= 1);
  if (alliesNear) p *= cfg.alliesNearMult;
  return Math.max(cfg.min, Math.min(cfg.max, p));
}

/** Night raid on a field camp: a Perception check decides how surprised the hero is. */
function checkCampAttack(ctx: Ctx, rng: Rng): void {
  const { run, content } = ctx;
  if (run.action?.type !== 'camp') return;
  const p = stepChance(campAttackChance(ctx), content.balance.time.stepMinutes);
  if (!rng.chance(p)) return;
  const danger = Number(run.action.payload.danger ?? 1);
  const sheet = heroSheet(run, content);
  const watch = rollCheck(rng, {
    type: 'surprise',
    who: 'player',
    stat: 'per',
    parts: [
      { key: 'per', value: sheet.mods.per },
      { key: 'level', value: sheet.level },
      { key: 'spec', value: sheet.bonuses.watch },
    ],
    target: content.balance.camp.attack.surpriseDcBase + 2 * danger,
  });
  const returnMode = run.mode;
  interruptAction(ctx, 'attack');
  const kind = run.edge
    ? rng.chance(content.balance.enemy.localMutantChance)
      ? 'mutants'
      : 'mercs'
    : localKind(run, content, run.locationId, rng);
  const enemy = new EnemyFactory(content).create({ kind, danger, night: isNight(run.elapsedMinutes, content.balance) }, rng);
  ctx.emit('PlayerEncounter', { kind, locationId: run.edge ? null : run.locationId, camp: true });
  const surprise = watch.degree === 'crit_success' ? 'player' : watch.degree === 'success' ? null : 'enemy';
  startCombat(ctx, rng, enemy, { origin: 'camp', returnMode, surprise });
  if (run.combat) {
    run.combat.log.unshift(watch);
    // A critical failure on watch: the enemy also lands the first blow harder.
    if (watch.degree === 'crit_failure') run.combat.enemyBonusNext += content.balance.combat.surpriseBonus;
  }
}

/** A hostile group one road away from the player: warn, and slow the clock down if configured. */
function checkThreat(ctx: Ctx): void {
  const { run, content } = ctx;
  if (run.edge || isHub(content, run.locationId)) {
    run.misc.threats = [];
    return;
  }
  const near = run.units.filter((u) => {
    if (!hostileToPlayer(u.kind)) return false;
    if (u.edge) return u.edge.to === run.locationId;
    return u.at !== null && u.at !== run.locationId && ctx.graph.isAdjacent(u.at, run.locationId);
  });
  const ids = near.map((u) => u.id);
  for (const u of near) {
    if (run.misc.threats.includes(u.id)) continue;
    ctx.emit('ThreatNear', { kind: u.kind, unitId: u.id, locationId: run.locationId, from: u.edge ? u.edge.from : u.at });
  }
  run.misc.threats = ids;
}

/** Everything in the world step that concerns the player. Runs right after the world itself has moved. */
export function playerWorldChecks(ctx: Ctx, rng: Rng): void {
  const { run } = ctx;
  if (run.status !== 'active') return;
  // A standoff in progress: without the auto-pause the hero who does not answer keeps still.
  if (run.encounter) {
    if (!ctx.content.balance.autoPause.encounter) autoWait(ctx, rng);
    return;
  }
  checkThreat(ctx);
  if (run.mode === 'travel' && run.action?.type !== 'camp') checkRoad(ctx, rng);
  if (run.scene || run.combat) return;
  checkCampAttack(ctx, rng);
  if (run.scene || run.combat) return;
  checkLocation(ctx, rng);
}
