/**
 * Specializations: at each level of choice (specializations.json `levels`, 4 and 8) the hero picks one of two
 * specializations of their class, once. The choice is kept in `hero.specializations`; its effects are a stat layer
 * (./stats, SpecializationLayer), so every check reads them from the hero sheet like the bonuses of gear.
 *
 * The pending choice is not stored: it is the lowest level of choice the hero has reached without a specialization of
 * that level. So it appears the moment the level is confirmed, survives a reload, and heroes that were already past a
 * level when specializations came in get the choice too. It never blocks the game.
 */
import type { Ctx } from '../events';
import { CUSTOM_CLASS, GameError, type Content, type RunState, type SpecializationDef } from '../types';

export function specializationById(content: Pick<Content, 'specializations'>, id: string): SpecializationDef | undefined {
  return content.specializations?.list.find((s) => s.id === id);
}

/** The chosen specializations that still exist in the content, in the order chosen. */
export function chosenSpecializations(run: RunState, content: Pick<Content, 'specializations'>): SpecializationDef[] {
  return (run.hero.specializations ?? []).flatMap((id) => specializationById(content, id) ?? []);
}

/** The class whose specializations the hero gets: the run's class (runs made before classes: the own allocation). */
const classOf = (run: RunState): string => run.misc.classId ?? CUSTOM_CLASS;

/** The level of choice the hero has reached and not chosen for yet (the lowest one), or null. */
export function pendingSpecialization(run: RunState, content: Pick<Content, 'specializations'>): number | null {
  const catalog = content.specializations;
  if (!catalog) return null;
  const taken = new Set(chosenSpecializations(run, content).map((s) => s.level));
  return catalog.levels.find((level) => run.hero.level >= level && !taken.has(level)) ?? null;
}

/** What the hero may pick now: the specializations of their class at the pending level that their earlier pick allows. */
export function availableSpecializations(run: RunState, content: Pick<Content, 'specializations'>): SpecializationDef[] {
  const level = pendingSpecialization(run, content);
  if (level === null) return [];
  const chosen = new Set(run.hero.specializations ?? []);
  return content.specializations!.list.filter(
    (s) => s.classId === classOf(run) && s.level === level && (s.requires === undefined || chosen.has(s.requires)),
  );
}

/**
 * Picks a specialization. Refused (and the run left as it was) when the id is unknown (`unknown_specialization`),
 * of another class (`specialization_wrong_class`), when nothing is pending (`no_specialization_pending`), when its
 * level was already chosen or is not the pending one (`specialization_wrong_level`), or when it develops a
 * specialization the hero does not have (`specialization_requires`).
 */
export function chooseSpecialization(ctx: Ctx, id: string): void {
  const { run, content } = ctx;
  const spec = specializationById(content, id);
  if (!spec) throw new GameError('unknown_specialization', { id }, 400);
  if (spec.classId !== classOf(run)) throw new GameError('specialization_wrong_class', { id, classId: classOf(run) });
  const pending = pendingSpecialization(run, content);
  if (pending === null) throw new GameError('no_specialization_pending', { id });
  if (spec.level !== pending) throw new GameError('specialization_wrong_level', { id, level: spec.level, pending });
  if (spec.requires !== undefined && !(run.hero.specializations ?? []).includes(spec.requires)) {
    throw new GameError('specialization_requires', { id, requires: spec.requires });
  }
  run.hero.specializations = [...(run.hero.specializations ?? []), spec.id];
  ctx.emit('SpecializationChosen', { id: spec.id, level: spec.level, next: pendingSpecialization(run, content) });
}
