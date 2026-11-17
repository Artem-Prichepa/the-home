import { hourOf, isNightHour } from '../clock';
import { distance, segmentCircle, type Graph, type Point } from '../graph';
import type { Balance, Content, Kind, RunState } from '../types';

/** Zone of influence: a circle around a camp or a group (a moving group carries its zone along). */
export interface Zone {
  key: string;
  kind: Kind;
  x: number;
  y: number;
  r: number;
  /** Camp population or group size. */
  strength: number;
  /** A group that holds (controls) its location projects a wider zone. */
  holding: boolean;
  locationId: string | null;
}

export function zonesOf(run: RunState, content: Content, graph: Graph): Zone[] {
  const cfg = content.balance.world.zones;
  const zones: Zone[] = [];
  for (const camp of run.camps) {
    if (camp.state !== 'active') continue;
    const p = graph.position(camp.locationId);
    zones.push({
      key: `camp:${camp.id}`,
      kind: camp.kind,
      x: p.x,
      y: p.y,
      r: Math.min(cfg.campMax, cfg.campBase[camp.kind] + cfg.campPerPop * camp.pop),
      strength: camp.pop,
      holding: false,
      locationId: camp.locationId,
    });
  }
  for (const unit of run.units) {
    const p = unit.edge ? graph.edgePoint(unit.edge) : graph.position(unit.at as string);
    const holding = run.control.some((c) => c.unitId === unit.id);
    zones.push({
      key: `unit:${unit.id}`,
      kind: unit.kind,
      x: p.x,
      y: p.y,
      r: Math.min(cfg.unitMax, cfg.unitBase[unit.kind] + cfg.unitPerSize * unit.size) + (holding ? cfg.holdBonus : 0),
      strength: unit.size,
      holding,
      locationId: unit.at,
    });
  }
  return zones.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/**
 * Strategy pattern: the hourly chance of a road event inside a zone depends on the kind of its owner.
 * Shared shape: base * (1 + k * strength) * time-of-day factor, clamped to [min, max].
 */
export interface RoadChanceStrategy {
  hourly(zone: Zone, hour: number, balance: Balance): number;
}

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

/** Mutants are far more active at night. */
class MutantRoadChance implements RoadChanceStrategy {
  hourly(zone: Zone, hour: number, balance: Balance): number {
    const cfg = balance.world.road;
    const tod = isNightHour(hour, balance) ? cfg.timeOfDay.mutants.night : cfg.timeOfDay.mutants.day;
    return clamp(cfg.baseChance.mutants * (1 + cfg.k * zone.strength) * tod, cfg.minChance, cfg.maxChance);
  }
}

/** Mercenaries watch the roads by day, and a group that holds a location checks everyone. */
class MercRoadChance implements RoadChanceStrategy {
  hourly(zone: Zone, hour: number, balance: Balance): number {
    const cfg = balance.world.road;
    const tod = isNightHour(hour, balance) ? cfg.timeOfDay.mercs.night : cfg.timeOfDay.mercs.day;
    const hold = zone.holding ? cfg.holdMult : 1;
    return clamp(cfg.baseChance.mercs * (1 + cfg.k * zone.strength) * tod * hold, cfg.minChance, cfg.maxChance);
  }
}

/** Allies do not lie in wait: the chance to meet them does not grow with numbers as steeply and has no floor. */
class AllyRoadChance implements RoadChanceStrategy {
  hourly(zone: Zone, hour: number, balance: Balance): number {
    const cfg = balance.world.road;
    const tod = isNightHour(hour, balance) ? cfg.timeOfDay.allies.night : cfg.timeOfDay.allies.day;
    return clamp(cfg.baseChance.allies * (1 + cfg.k * cfg.alliesKFactor * zone.strength) * tod, cfg.alliesMinChance, cfg.maxChance);
  }
}

export const roadChanceStrategies: Record<Kind, RoadChanceStrategy> = {
  mutants: new MutantRoadChance(),
  mercs: new MercRoadChance(),
  allies: new AllyRoadChance(),
};

export function hourlyChance(zone: Zone, minutes: number, balance: Balance): number {
  return roadChanceStrategies[zone.kind].hourly(zone, hourOf(minutes), balance);
}

/** Per-substep chance derived from the hourly rate, so the distribution does not depend on the step size. */
export function stepChance(pHour: number, stepMinutes: number): number {
  return 1 - Math.pow(1 - pHour, stepMinutes / 60);
}

export type RiskLevel = 'low' | 'medium' | 'high';

export function riskLevel(pHour: number, balance: Balance): RiskLevel {
  const { medium, high } = balance.world.road.riskLevels;
  return pHour >= high ? 'high' : pHour >= medium ? 'medium' : 'low';
}

export const insideZone = (p: Point, z: Zone): boolean => distance(p, z) <= z.r;

/** Hubs and their approaches are safe: nothing happens within hubSafeRadius of a hub. */
export function inHubSafety(p: Point, graph: Graph, balance: Balance): boolean {
  return graph.hubs.some((hub) => distance(p, graph.position(hub)) <= balance.map.hubSafeRadius);
}

export interface RoadSegment {
  key: string;
  kind: Kind;
  /** Part of the road inside the zone, as fractions of the edge a -> b. */
  t0: number;
  t1: number;
  risk: RiskLevel;
}

/** Dangerous stretches of the road a-b for the given zones (segment vs circle intersection). */
export function roadSegments(a: string, b: string, zones: Zone[], graph: Graph, minutes: number, balance: Balance): RoadSegment[] {
  const p1 = graph.position(a);
  const p2 = graph.position(b);
  const out: RoadSegment[] = [];
  for (const z of zones) {
    const hit = segmentCircle(p1, p2, z, z.r);
    if (!hit) continue;
    out.push({ key: z.key, kind: z.kind, t0: hit[0], t1: hit[1], risk: riskLevel(hourlyChance(z, minutes, balance), balance) });
  }
  return out;
}
