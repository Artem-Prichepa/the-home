import type { DomainEvent, RunView } from '../api';

/**
 * Who `e1`, `e2`, ... of the current fight are. The server lists only the living enemies the hero sees, but the log
 * still mentions the fallen and the hidden ones, so the client remembers every enemy it has been shown.
 */
export interface FoeNames {
  runId: RunView['id'];
  mapId: string;
  round: number;
  /** Combatant id → enemy template id. */
  templates: Record<string, string>;
}

const KEY = 'battleFoes';

/**
 * The memory after a server answer. It is dropped when there is no fight and starts anew with another one (the ids
 * repeat in every fight). `events` are those of the same answer: an enemy killed before it was ever listed (a strike
 * from ambush) is known only from its `EnemyKilled`.
 */
export function rememberFoes(prev: FoeNames | null, run: Pick<RunView, 'id' | 'battle'> | null, events: DomainEvent[]): FoeNames | null {
  const battle = run?.battle;
  if (!run || !battle) return null;
  const started = events.map((e) => e.type).lastIndexOf('ExplorationCombatStarted');
  const same = prev !== null && started < 0 && prev.runId === run.id && prev.mapId === battle.mapId && prev.round <= battle.round;
  const templates = same ? { ...prev.templates } : {};
  for (const c of battle.combatants) if (c.side === 'enemy') templates[c.id] = c.templateId;

  // The kills of this answer are the last kills of the log, in the same order.
  const killed = events.slice(started + 1).flatMap((e) => (e.type === 'EnemyKilled' && typeof e.data.enemy === 'string' ? [e.data.enemy] : []));
  const fallen = battle.log.flatMap((l) => ((l.kind === 'attack' || l.kind === 'sneak') && l.killed && l.target !== 'hero' ? [l.target] : []));
  for (let i = 1; i <= Math.min(killed.length, fallen.length); i++) templates[fallen[fallen.length - i]] = killed[killed.length - i];

  return { runId: run.id, mapId: battle.mapId, round: battle.round, templates };
}

/** The memory kept over a page reload in the middle of a fight. */
export function loadFoes(): FoeNames | null {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as FoeNames | null;
  } catch {
    return null;
  }
}

export function saveFoes(foes: FoeNames | null): void {
  try {
    if (foes) sessionStorage.setItem(KEY, JSON.stringify(foes));
    else sessionStorage.removeItem(KEY);
  } catch {
    // Without the storage the names only live until a reload.
  }
}
