/**
 * A fight that starts in exploration, on the same battle map: the grid battle of ../battle (its state, its commands,
 * its enemy strategies), nothing parallel to it. The exploration is frozen while it lasts (`MapRunState.pendingCombat`
 * holds the battle; the run is in the usual `combat` mode, so the clock and every other action wait), and the battle's
 * end is written back to the map: the fallen become corpse containers, the survivors stay where the fight left them.
 *
 * - Start: the hero where they stand, the enemy that triggered it and every living enemy of the map within
 *   `exploration.combat.joinRadius` of the hero at their own cells; doors as they are in the run, containers as
 *   obstacles. Initiative is the grid battle's own (d20 + Dexterity): it has no surprise rule, so neither side gets one.
 * - Commands: the grid battle's (`move`, `attack`, `useItem`, `openObject`, `block`, `endTurn`) through POST /runs/:id/combat.
 * - End: victory or the hero's escape write the battle back; defeat is the death the battle already caused.
 */
import { containerIndex, inBounds, type BattleMap, type MapContainer, type Point, type Rot } from '../../battlemap/core';
import { heroCommand, startBattle } from '../battle/battle';
import { costMap, distance, hasLineOfSight, battleGrid } from '../battle/field';
import { isAlive } from '../battle/state';
import type { BattleEnv, BattleLogEntry, BattleState, Combatant, CommandInput } from '../battle/types';
import { isNight } from '../clock';
import { EnemyFactory } from '../combat/enemyFactory';
import type { Ctx } from '../events';
import { GameError, type CombatEnemy, type Content, type RunState } from '../types';
import { effectiveDanger } from '../world/common';
import { ensureContents, findContainer } from './containers';
import { activeExploration, lookAround, type Exploring } from './explore';
import { keyedRng, mapWorldRng } from './seed';
import { setObjectOpen, withCorpses, type CombatTrigger, type MapRunState, type PendingCombat } from './state';
import { liveMap } from './vision';

/** The map state that holds the fight in progress, or null (there is at most one: the run is in one fight at a time). */
export function explorationBattle(run: Pick<RunState, 'mapStates'>): MapRunState | null {
  return Object.values(run.mapStates).find((s) => s.pendingCombat) ?? null;
}

/** Everything a battle command needs; the map is the exploration's, with its doors as they stood when it started. */
function battleEnv(ctx: Ctx, map: BattleMap, state: MapRunState): BattleEnv {
  const library = ctx.content.exploration;
  if (!library?.grid) throw new GameError('battle_unavailable', {}, 500);
  return { ctx, grid: library.grid, map: liveMap(withCorpses(map, state), state), catalog: library.catalog, containers: library.containers, lootInCorpses: true };
}

/** The stat block of an enemy of the map: the one it fought with before, or a fresh one of its template. */
function statsOf(ctx: Ctx, locationId: string, mapId: string, group: number, index: number, type: string, kept: CombatEnemy | undefined): CombatEnemy {
  if (kept) return structuredClone(kept);
  const { run, content } = ctx;
  const template = content.enemies.find((e) => e.id === type);
  // The enemy's stat block belongs to the world; the dice of the fight below are the run's own.
  const rng = mapWorldRng(run, `enemy:${mapId}:${group}:${index}`, 'enemy', mapId, group, index);
  const night = isNight(run.elapsedMinutes, content.balance);
  return new EnemyFactory(content).create({ kind: template?.kind ?? 'mutants', danger: effectiveDanger(run, content, locationId), night, enemyId: type }, rng);
}

/**
 * Starts a fight on the current map: `focus` is the enemy that saw the hero or that the hero attacks. Puts the run in
 * the `combat` mode with the battle kept in the map state; enemies that win the initiative act at once (the battle
 * may even be over then, and is written back at once).
 */
export function startCombatFromExploration(ctx: Ctx, where: Exploring, trigger: CombatTrigger, focus: { group: number; index: number }): PendingCombat {
  const { run, content } = ctx;
  const { location, map, state } = where;
  if (state.pendingCombat) throw new GameError('in_combat');
  const cfg = content.balance.exploration.combat;
  const participants: PendingCombat['participants'] = [];
  for (const g of Object.values(state.enemies).sort((a, b) => a.group - b.group)) {
    g.enemies.forEach((e, index) => {
      const isFocus = g.group === focus.group && index === focus.index;
      if (e.alive && (isFocus || distance(e, state.player) <= cfg.joinRadius)) participants.push({ group: g.group, index });
    });
  }
  if (!participants.length) throw new GameError('enemy_not_found', { ...focus }, 404);
  const env = battleEnv(ctx, map, state);
  const enemies = participants.map(({ group, index }) => {
    const e = state.enemies[String(group)].enemies[index];
    return { enemy: statsOf(ctx, location.id, map.id, group, index, e.type, e.stats), at: { x: e.x, y: e.y } };
  });
  const seed = keyedRng(run, `battle:${map.id}:${run.elapsedMinutes}`).int(1, 2 ** 31 - 2);
  // The mode first: enemies that win the initiative act inside startBattle, and a death there sets the mode `dead`.
  run.mode = 'combat';
  const battle = startBattle(env, { seed, enemies, start: { ...state.player } });
  const pending: PendingCombat = { trigger, startedAt: run.elapsedMinutes, participants, battle };
  state.pendingCombat = pending;
  ctx.emit('ExplorationCombatStarted', { mapId: map.id, trigger, enemies: participants.length });
  if (battle.status !== 'active') finishCombatToExploration(ctx);
  return pending;
}

/** The exploration map (from the library) of the map state that holds a fight. */
function mapOf(content: Content, state: MapRunState): BattleMap {
  const map = content.exploration?.maps.get(state.mapId);
  if (!map) throw new GameError('battle_broken', { mapId: state.mapId }, 500);
  return map;
}

/** A command of the hero in the fight of the exploration, then the enemies' turns; the end is written back at once. */
export function explorationBattleCommand(ctx: Ctx, input: CommandInput): BattleState {
  const state = explorationBattle(ctx.run);
  if (!state?.pendingCombat) throw new GameError('no_combat');
  const battle = state.pendingCombat.battle;
  heroCommand(battleEnv(ctx, mapOf(ctx.content, state), state), battle, input);
  if (battle.status !== 'active') finishCombatToExploration(ctx);
  return battle;
}

/** The next corpse id of a map state: `corpse-<n>`, the smallest n not taken. */
function corpseId(state: MapRunState): string {
  const taken = new Set((state.corpses ?? []).map((c) => c.id));
  let n = 1;
  while (taken.has(`corpse-${n}`)) n++;
  return `corpse-${n}`;
}

/** A corpse lying from the cell where the enemy fell: down if it fits, else across, else up from the cell. */
function corpseAt(map: BattleMap, content: Content, id: string, p: Point): MapContainer {
  const type = content.balance.exploration.combat.corpseType;
  const def = containerIndex(content.exploration!.containers).get(type);
  const { w, h } = def?.footprint ?? { w: 1, h: 1 };
  const fits = (x: number, y: number, rot: Rot) => {
    const [cw, ch] = rot === 90 || rot === 270 ? [h, w] : [w, h];
    return inBounds(map, x, y) && inBounds(map, x + cw - 1, y + ch - 1);
  };
  if (fits(p.x, p.y, 0)) return { id, type, x: p.x, y: p.y, rot: 0 };
  if (fits(p.x, p.y, 90)) return { id, type, x: p.x, y: p.y, rot: 90 };
  return { id, type, x: p.x, y: Math.max(0, p.y - (h - 1)), rot: 0 };
}

/**
 * The nearest cell (by the hero's own way over the map) from which no living enemy is within `escapeRadius`. When
 * every cell the hero can reach is that near some enemy, the reachable cell farthest from the nearest enemy (the
 * nearest such by way); the hero's own cell when nothing else is reachable.
 */
function safeCell(map: BattleMap, state: MapRunState, grid: ReturnType<typeof battleGrid>, from: Point, radius: number): Point {
  const enemies = Object.values(state.enemies).flatMap((g) => g.enemies.filter((e) => e.alive));
  const taken = new Set(enemies.map((e) => `${e.x},${e.y}`));
  const costs = costMap(grid, from, { difficultCost: 1, diagonal: true, blocked: (x, y) => taken.has(`${x},${y}`) });
  const away = (p: Point) => Math.min(Infinity, ...enemies.map((e) => distance(e, p)));
  let best: Point | null = null;
  let bestAway = -1;
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const d = costs.dist[y][x];
      if (!Number.isFinite(d)) continue;
      const a = Math.min(away({ x, y }), radius + 1);
      if (!best || a > bestAway || (a === bestAway && d < costs.dist[best.y][best.x])) {
        best = { x, y };
        bestAway = a;
      }
    }
  }
  return best ?? from;
}

/**
 * Writes the end of the fight back to the map (the battle itself already gave XP at each kill and caused the death
 * on a defeat):
 * - every enemy that fell is gone from the map, and a corpse container lies where it fell, filled at once
 *   from the loot table of the corpse container type (`exploration.combat.corpseType`) by the containers' own
 *   `generateLoot` (the victory rolls no kill loot);
 * - survivors stay where the fight left them, with their wounds, alerted: they go to look where the hero was;
 * - the hero stays on the cell where the fight ended; after an escape they get to the nearest cell with no enemy
 *   within `escapeRadius` (or, with none, the reachable cell farthest from them);
 * - doors keep the state the fight left them in; the fog and the containers are as they were.
 */
export function finishCombatToExploration(ctx: Ctx): void {
  const { run, content } = ctx;
  const state = explorationBattle(run);
  const pending = state?.pendingCombat;
  if (!state || !pending || pending.battle.status === 'active') return;
  const { battle } = pending;
  state.pendingCombat = null;
  if (battle.status === 'defeat' || run.status === 'dead') {
    ctx.emit('ExplorationCombatEnded', { mapId: state.mapId, status: battle.status });
    return;
  }
  const map = mapOf(content, state);
  const hero = battle.combatants.find((c) => c.side === 'hero')!;
  const killed: string[] = [];
  pending.participants.forEach(({ group, index }, n) => {
    const c = battle.combatants.find((x) => x.id === `e${n + 1}`);
    const e = state.enemies[String(group)]?.enemies[index];
    if (!c || !e) return;
    if (!isAlive(c)) {
      e.alive = false;
      const id = corpseId(state);
      (state.corpses ??= []).push(corpseAt(map, content, id, c));
      killed.push(id);
      return;
    }
    e.x = c.x;
    e.y = c.y;
    if (c.enemy) e.stats = { ...c.enemy, hp: c.hp };
    e.alerted = true;
    e.heard = { x: hero.x, y: hero.y };
    e.mode = 'investigate';
    delete e.searchLeft;
  });
  // Doors as the fight left them.
  for (const [key, open] of Object.entries(battle.open)) setObjectOpen(map, state, Number(key), open);
  const full = withCorpses(map, state);
  for (const id of killed) ensureContents(run, content, state, findContainer(content, full, id));
  state.player = { x: hero.x, y: hero.y };
  if (battle.status === 'escaped') {
    const env = battleEnv(ctx, map, state);
    state.player = safeCell(map, state, battleGrid(env, { open: {} }), state.player, content.balance.exploration.combat.escapeRadius);
  }
  if (Object.values(state.enemies).every((g) => g.enemies.every((e) => !e.alive))) state.cleared = true;
  run.mode = 'plan';
  if (activeExploration(run)?.mapId === state.mapId) lookAround(content, full, state);
  ctx.emit('ExplorationCombatEnded', { mapId: state.mapId, status: battle.status, corpses: killed });
}

// ---------- what the client sees ----------

/** A combatant as the client sees it (an enemy the hero cannot see is not shown at all). */
export interface CombatantView {
  id: string;
  side: Combatant['side'];
  templateId: string;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  icon: string | null;
  /** In a block (`block`): more armor until the start of its next turn. */
  blocking: boolean;
}

export interface ExplorationCombatView {
  mapId: string;
  trigger: CombatTrigger;
  round: number;
  /** Whose turn it is (`hero` when the hero may act). */
  turn: string;
  actionsLeft: number;
  status: BattleState['status'];
  loaded: number;
  /** Openable objects by their index in the map's objects. */
  open: Record<string, boolean>;
  combatants: CombatantView[];
  log: BattleLogEntry[];
}

/**
 * The fight as the client may see it: enemies only where the hero sees them (the battle's line of sight within the
 * exploration's vision radius), and the log without the moves and initiative of those it does not see.
 */
export function explorationCombatView(run: RunState, content: Content): ExplorationCombatView | null {
  const state = explorationBattle(run);
  const pending = state?.pendingCombat;
  if (!state || !pending) return null;
  const { battle } = pending;
  const map = content.exploration?.maps.get(state.mapId);
  const hero = battle.combatants.find((c) => c.side === 'hero')!;
  const grid = map ? battleGrid({ map: liveMap(withCorpses(map, state), state), catalog: content.exploration!.catalog, containers: content.exploration!.containers }, battle) : null;
  const radius = content.balance.exploration.visionRadius;
  const seen = (c: Combatant) => c.side === 'hero' || (!!grid && distance(hero, c) <= radius && hasLineOfSight(grid, hero, c));
  const shown = new Set(battle.combatants.filter((c) => isAlive(c) || c.side === 'hero').filter(seen).map((c) => c.id));
  const known = (who: string) => who === 'hero' || shown.has(who) || battle.combatants.some((c) => c.id === who && !isAlive(c));
  return {
    mapId: state.mapId,
    trigger: pending.trigger,
    round: battle.round,
    turn: battle.order[battle.turn] ?? 'hero',
    actionsLeft: battle.actionsLeft,
    status: battle.status,
    loaded: battle.loaded,
    open: { ...battle.open },
    combatants: battle.combatants
      .filter((c) => shown.has(c.id))
      .map((c) => ({ id: c.id, side: c.side, templateId: c.templateId, x: c.x, y: c.y, hp: c.hp, maxHp: c.maxHp, icon: c.enemy?.icon ?? null, blocking: !!c.blocking })),
    log: battle.log.filter((l) => !('who' in l) || l.kind === 'attack' || known(l.who)),
  };
}
