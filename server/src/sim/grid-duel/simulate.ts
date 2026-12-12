/**
 * Grid-duel bench: a level-1 hero of a class, with the class's real start (the common kit of balance.start plus the
 * class's startItems, full HP), against one or two enemies on a tiny test map, played by the real grid battle:
 * startBattle / heroCommand (commands.ts), the enemies' strategies (ai.ts), EnemyFactory for their stat blocks at
 * danger 1, heroSheet for the hero. The simulator only picks the hero's commands (policies.ts) and counts.
 *
 * Deterministic: fight `i` of a seed always has the same battle seed whatever the class, the map or the policy, so
 * two policies are compared on the same dice sources.
 */
import { startBattle, heroCommand } from '../../engine/battle/battle';
import { heroOf } from '../../engine/battle/state';
import type { BattleEnv, BattleState, CommandInput, GridContent } from '../../engine/battle/types';
import { EnemyFactory } from '../../engine/combat/enemyFactory';
import { createCtx } from '../../engine/events';
import { GameEngine } from '../../engine/game';
import { checkGearChoice } from '../../engine/hero/gear';
import { addItem, countItem, removeItem } from '../../engine/hero/inventory';
import { heroSheet } from '../../engine/hero/stats';
import { deriveRng } from '../../engine/rng';
import { GameError, type Content, type RunState } from '../../engine/types';
import { SIM_MAPS, simCatalog, type SimMapId } from './fixtures';
import { decide, DEFAULT_POLICY_OPTIONS, freshMemory, type PolicyId, type PolicyOptions } from './policies';

/** A battle that is still going after this many rounds counts as a draw (`timeout`): nobody gets anywhere. */
export const ROUND_CAP = 60;
/** The lowest danger whose enemy levels (balance.enemy.levelByDanger) include `level`; the highest one past them. */
export function dangerForLevel(content: Content, level: number): number {
  const table = content.balance.enemy.levelByDanger as Record<string, number[]>;
  const dangers = Object.keys(table).map(Number).sort((a, b) => a - b);
  return dangers.find((d) => table[String(d)][0] <= level && level <= table[String(d)][1]) ?? dangers.find((d) => table[String(d)][0] > level) ?? dangers[dangers.length - 1];
}

export interface DuelConfig {
  classId: string;
  /** Enemy template ids, one per enemy of the fight (1 or 2). */
  enemies: string[];
  map: SimMapId;
  fights: number;
  seed: number;
  policy: PolicyId;
  healing: boolean;
  /**
   * `start`: the start pistol in hand; `class`: the other start weapon in hand (the class's own one, else one of the
   * common kit, like the knife every hero starts with) when there is one; `best`: both are
   * played and the one with more victories is kept (the same as `start` when there is no other weapon).
   */
  weapon?: WeaponChoice;
  /** The hero's level (default 1): max HP, AC and attack of that level, the same characteristics and kit. */
  level?: number;
  /** The danger the enemies are made for (default: the lowest danger whose enemy levels include the hero's level). */
  danger?: number;
}

export type WeaponChoice = 'start' | 'class' | 'best';

export interface DuelResult {
  config: DuelConfig;
  /** The weapon in the hero's hand (with `best`: the one kept). */
  weapon: string | null;
  fights: number;
  wins: number;
  flees: number;
  deaths: number;
  timeouts: number;
  /** Deaths before the hero's first command (the enemies won the initiative and killed at once). */
  deathsBeforeFirstTurn: number;
  /** Fights in which the hero was first in the initiative order. */
  heroFirst: number;
  rounds: number;
  bandages: number;
  medkits: number;
  ammo: number;
  hpLeftOnWin: number;
  hpShareOnWin: number;
}

export interface DuelSummary {
  win: number;
  flee: number;
  death: number;
  timeout: number;
  deathBeforeFirstTurn: number;
  heroFirst: number;
  rounds: number;
  bandages: number;
  medkits: number;
  ammo: number;
  /** Mean HP left after a victory (absolute and as a share of max HP). */
  hpLeft: number;
  hpShareLeft: number;
}

export function summarize(r: DuelResult): DuelSummary {
  const n = Math.max(1, r.fights);
  return {
    win: r.wins / n,
    flee: r.flees / n,
    death: r.deaths / n,
    timeout: r.timeouts / n,
    deathBeforeFirstTurn: r.deathsBeforeFirstTurn / n,
    heroFirst: r.heroFirst / n,
    rounds: r.rounds / n,
    bandages: r.bandages / n,
    medkits: r.medkits / n,
    ammo: r.ammo / n,
    hpLeft: r.wins ? r.hpLeftOnWin / r.wins : 0,
    hpShareLeft: r.wins ? r.hpShareOnWin / r.wins : 0,
  };
}

/** Templates of the start of each class, built once by the engine's own createRun. */
export class DuelBench {
  private readonly engine: GameEngine;
  private readonly starts = new Map<string, RunState>();

  constructor(
    readonly content: Content,
    readonly grid: GridContent,
    readonly policyOptions: Omit<PolicyOptions, 'healing'> = DEFAULT_POLICY_OPTIONS,
  ) {
    this.engine = new GameEngine(content);
  }

  /**
   * A fresh start of the class: the engine's run, full HP. `class` weapon: the other start weapon put in hand (an equip
   * before the fight; the grid battle has no command to change weapons): the class's own, else one from the bag.
   */
  startOf(classId: string, weapon: 'start' | 'class' = 'start', level = 1): RunState {
    const key = `${classId}:${weapon}:${level}`;
    let start = this.starts.get(key);
    if (!start) {
      start = this.engine.createRun(1, 1, undefined, classId);
      start.mode = 'combat';
      // A hero who has grown to this level (no new characteristic points before level 4: balance.hero.statLevels).
      start.hero.level = level;
      if (weapon === 'class') {
        const isWeapon = (id: string) => this.content.items.get(id)?.type === 'weapon' && id !== start!.equipment.weapon;
        const own =
          this.content.classes?.find((c) => c.id === classId)?.startItems.find((i) => isWeapon(i.id)) ??
          Object.keys(start.inventory)
            .filter(isWeapon)
            .map((id) => ({ id }))[0];
        if (own) {
          // The swap of an equip action (actions/commands.ts EquipCommand), done before the fight.
          checkGearChoice(start, this.content, 'weapon', own.id);
          const current = start.equipment.weapon;
          removeItem(start, own.id, 1);
          if (current) addItem(start, this.content, current, 1);
          start.equipment.weapon = own.id;
        }
      }
      start.hero.hp = heroSheet(start, this.content).maxHp;
      this.starts.set(key, start);
    }
    return structuredClone(start);
  }

  /** Plays one fight; returns the battle at its end and the run after it. `best` plays the start weapon here. */
  fight(config: DuelConfig, index: number): { battle: BattleState; run: RunState; firstTurn: boolean; timeout: boolean } {
    const { content, grid } = this;
    const weapon = config.weapon === 'class' ? 'class' : 'start';
    const level = config.level ?? 1;
    const danger = config.danger ?? dangerForLevel(content, level);
    const run = this.startOf(config.classId, weapon, level);
    const ctx = createCtx(run, content);
    const sim = SIM_MAPS[config.map];
    // lootInCorpses: a victory rolls no kill loot into the bag, so what the bag lost is what the fight spent.
    // The policies never send endTurn with no actions left: the turn passes on by itself, as the old rule did.
    const env: BattleEnv = { ctx, grid: { ...grid, rules: { ...grid.rules, autoEndTurn: true } }, map: sim.map, catalog: simCatalog, lootInCorpses: true };
    const factory = new EnemyFactory(content);
    const statsRng = deriveRng(config.seed ^ 0x51a7, index);
    const cells = config.enemies.length === 1 ? [sim.one] : sim.two;
    const enemies = config.enemies.map((id, i) => {
      const template = content.enemies.find((e) => e.id === id);
      if (!template) throw new Error(`unknown enemy ${id}`);
      const enemy = factory.create({ kind: template.kind, danger, night: false, enemyId: id }, statsRng);
      return { enemy, at: cells[i] };
    });
    const seed = deriveRng(config.seed, index).int(1, 2 ** 31 - 2);
    const battle = startBattle(env, { seed, enemies, start: sim.hero });
    const memory = freshMemory();
    const opts: PolicyOptions = { ...this.policyOptions, healing: config.healing };
    let firstTurn = false;
    let timeout = false;
    for (let guard = 0; battle.status === 'active'; guard++) {
      if (battle.round > ROUND_CAP || guard > 5000) {
        timeout = true;
        break;
      }
      firstTurn = true;
      const input: CommandInput = decide(config.policy, env, battle, memory, opts);
      try {
        heroCommand(env, battle, input);
      } catch (e) {
        if (!(e instanceof GameError)) throw e;
        heroCommand(env, battle, { type: 'endTurn' });
      }
    }
    return { battle, run, firstTurn, timeout };
  }

  run(config: DuelConfig): DuelResult {
    if (config.weapon === 'best') {
      const pistol = this.run({ ...config, weapon: 'start' });
      const own = this.run({ ...config, weapon: 'class' });
      const kept = own.weapon !== pistol.weapon && own.wins > pistol.wins ? own : pistol;
      return { ...kept, config };
    }
    const before = this.startOf(config.classId, config.weapon === 'class' ? 'class' : 'start', config.level ?? 1);
    const result: DuelResult = {
      config,
      weapon: before.equipment.weapon,
      fights: 0,
      wins: 0,
      flees: 0,
      deaths: 0,
      timeouts: 0,
      deathsBeforeFirstTurn: 0,
      heroFirst: 0,
      rounds: 0,
      bandages: 0,
      medkits: 0,
      ammo: 0,
      hpLeftOnWin: 0,
      hpShareOnWin: 0,
    };
    for (let i = 0; i < config.fights; i++) {
      const { battle, run, firstTurn, timeout } = this.fight(config, i);
      result.fights += 1;
      if (battle.order[0] === 'hero') result.heroFirst += 1;
      result.rounds += battle.round;
      if (timeout) result.timeouts += 1;
      else if (battle.status === 'victory') {
        result.wins += 1;
        const hero = heroOf(battle);
        result.hpLeftOnWin += hero.hp;
        result.hpShareOnWin += hero.hp / hero.maxHp;
      } else if (battle.status === 'escaped') result.flees += 1;
      else if (battle.status === 'defeat') {
        result.deaths += 1;
        if (!firstTurn) result.deathsBeforeFirstTurn += 1;
      }
      result.bandages += countItem(before, 'bandage') - countItem(run, 'bandage');
      result.medkits += countItem(before, 'medkit') - countItem(run, 'medkit');
      const ammo = before.equipment.weapon ? ammoOf(this.content, before.equipment.weapon) : null;
      if (ammo) result.ammo += countItem(before, ammo) - countItem(run, ammo);
    }
    return result;
  }
}

/** The ammo item of a weapon, or null for a melee weapon. */
function ammoOf(c: Content, weaponId: string): string | null {
  return c.items.get(weaponId)?.weapon?.ammo ?? null;
}
