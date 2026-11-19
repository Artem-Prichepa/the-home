import type { Ctx } from '../events';
import type { Camp, Content, Kind, RunState, Unit } from '../types';

const HOSTILE: Record<Kind, Kind[]> = {
  mutants: ['mercs', 'allies'],
  mercs: ['mutants', 'allies'],
  allies: ['mutants', 'mercs'],
};

/** Every pair of factions that fight each other when they meet. */
export const HOSTILE_PAIRS: [Kind, Kind][] = [
  ['mutants', 'mercs'],
  ['allies', 'mutants'],
  ['allies', 'mercs'],
];

export const areHostile =(a: Kind, b: Kind): boolean => HOSTILE[a].includes(b);
export const hostileToPlayer = (kind: Kind): boolean => kind !== 'allies';

export const isHub = (content: Content, locationId: string): boolean => content.locations.get(locationId)?.kind === 'hub';

export const activeCampAt = (run: RunState, locationId: string): Camp | undefined =>
  run.camps.find((c) => c.state === 'active' && c.locationId === locationId);

export const campById = (run: RunState, id: number | null): Camp | undefined =>
  id === null ? undefined : run.camps.find((c) => c.id === id && c.state === 'active');

export const unitsAt = (run: RunState, locationId: string): Unit[] => run.units.filter((u) => u.at === locationId);

export const controlOf = (run: RunState, locationId: string) => run.control.find((c) => c.locationId === locationId);

/** Danger of a location right now: base value, +1 while mercenaries hold it, +1 next to a hostile camp. */
export function effectiveDanger(run: RunState, content: Content, locationId: string): number {
  const base = content.locations.get(locationId)?.danger ?? 1;
  const held = controlOf(run, locationId) ? 1 : 0;
  const camp = activeCampAt(run, locationId);
  const campBonus = camp && hostileToPlayer(camp.kind) ? content.balance.enemy.campDangerBonus : 0;
  return base + held + campBonus;
}

export function isOnCooldown(run: RunState, sourceKey: string): boolean {
  return run.cooldowns.some((c) => c.sourceKey === sourceKey && c.until > run.elapsedMinutes);
}

export function setCooldown(run: RunState, sourceKey: string, hours: number): void {
  const until = run.elapsedMinutes + Math.round(hours * 60);
  const existing = run.cooldowns.find((c) => c.sourceKey === sourceKey);
  if (existing) existing.until = Math.max(existing.until, until);
  else run.cooldowns.push({ sourceKey, until });
}

export function pruneCooldowns(run: RunState): void {
  run.cooldowns = run.cooldowns.filter((c) => c.until > run.elapsedMinutes);
}

/** Removes a unit from the world and frees whatever it was holding. */
export function removeUnit(ctx: Ctx, unit: Unit): void {
  const { run } = ctx;
  run.units = run.units.filter((u) => u.id !== unit.id);
  releaseControl(ctx, unit);
}

export function releaseControl(ctx: Ctx, unit: Unit): void {
  const held = ctx.run.control.filter((c) => c.unitId === unit.id);
  if (!held.length) return;
  ctx.run.control = ctx.run.control.filter((c) => c.unitId !== unit.id);
  for (const c of held) ctx.emit('LocationControlChanged', { locationId: c.locationId, by: null, previous: c.by });
}

/** Shrinks a unit (after a fight with the player or a skirmish); removes it when nobody is left. */
export function damageUnit(ctx: Ctx, unit: Unit, loss: number): boolean {
  unit.size -= loss;
  if (unit.size <= 0) {
    removeUnit(ctx, unit);
    return true;
  }
  return false;
}
