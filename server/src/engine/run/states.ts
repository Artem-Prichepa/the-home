import {
  CampCommand,
  commandFor,
  enterMapLocation,
  EquipCommand,
  SearchCommand,
  startCommand,
  TravelCommand,
} from '../actions/commands';
import { advanceCore } from '../advance';
import type { CommandInput } from '../battle/types';
import { combatAction } from '../combat/combat';
import { escapeThroughPortal, explorationBattle, explorationBattleCommand } from '../explore/combat';
import { EncounterCommand } from '../encounter/encounter';
import type { Ctx } from '../events';
import { activeExploration, leaveExploration } from '../explore/explore';
import { countItem, itemDef, removeItem } from '../hero/inventory';
import { heroSheet } from '../hero/stats';
import type { Rng } from '../rng';
import { changeHp } from '../scenes/effects';
import { choose } from '../scenes/scenes';
import { GameError, type RunMode, type Slot } from '../types';
import { npcAction, type NpcParams } from './npc';

/** Fields of a grid battle command besides its type (`action`) and item (`itemId`). */
export interface BattleParams {
  x?: number;
  y?: number;
  target?: string;
  melee?: boolean;
  /** `attack`: the variant, a weapon id (equipped or in the bag) or `fist`. */
  weaponId?: string;
  object?: number;
  open?: boolean;
  /** `escape`: the portal of the map to leave the fight through. */
  portalId?: string;
}

/** A combat action of a grid battle as the battle engine takes it (it checks every field itself). */
function battleInput(action: string, itemId: string | undefined, p: BattleParams): CommandInput {
  switch (action) {
    case 'move':
      return { type: 'move', x: p.x ?? -1, y: p.y ?? -1 };
    case 'attack':
      return {
        type: 'attack',
        target: p.target ?? '',
        ...(p.melee === undefined ? {} : { melee: p.melee }),
        ...(p.weaponId === undefined ? {} : { weaponId: p.weaponId }),
      };
    case 'useItem':
      return { type: 'useItem', item: itemId ?? '' };
    case 'openObject':
      return p.open === undefined ? { type: 'openObject', object: p.object ?? -1 } : { type: 'openObject', object: p.object ?? -1, open: p.open };
    case 'block':
      return { type: 'block' };
    case 'endTurn':
      return { type: 'endTurn' };
    default:
      throw new GameError('unknown_combat_action', { action }, 400);
  }
}

/** Every player operation that depends on the mode of the run. */
export interface PlayerOps {
  travel(to: string): void;
  cancelAction(how: 'stop' | 'return' | 'cancel'): void;
  enterPlan(): void;
  leavePlan(): void;
  searchSpot(spotId: string): void;
  npc(npcId: string, action: string, params: NpcParams): void;
  camp(hours: number): void;
  choice(choiceId: string): void;
  combat(action: string, itemId?: string, params?: BattleParams): void;
  equip(slot: Slot, itemId: string | null): void;
  useItem(itemId: string): void;
  encounter(action: string): void;
}

/**
 * State pattern: the run is always in exactly one mode (map, travel, plan, scene, combat, dead),
 * and each mode is a class that implements only the operations allowed in it.
 * Everything else falls through to the base class and returns a clear error.
 */
export abstract class ModeState implements PlayerOps {
  abstract readonly mode: RunMode;

  constructor(
    protected readonly ctx: Ctx,
    protected readonly rng: () => Rng,
  ) {}

  protected deny(action: string): never {
    throw new GameError('action_not_allowed', { mode: this.mode, action });
  }

  travel(_to: string): void {
    this.deny('travel');
  }
  cancelAction(_how: 'stop' | 'return' | 'cancel'): void {
    this.deny('cancel');
  }
  enterPlan(): void {
    this.deny('enter_plan');
  }
  leavePlan(): void {
    this.deny('leave_plan');
  }
  searchSpot(_spotId: string): void {
    this.deny('search');
  }
  npc(_npcId: string, _action: string, _params: NpcParams): void {
    this.deny('npc');
  }
  camp(_hours: number): void {
    this.deny('camp');
  }
  choice(_choiceId: string): void {
    this.deny('choice');
  }
  combat(_action: string, _itemId?: string, _params?: BattleParams): void {
    this.deny('combat');
  }
  equip(_slot: Slot, _itemId: string | null): void {
    this.deny('equip');
  }
  encounter(_action: string): void {
    this.deny('encounter');
  }
  useItem(_itemId: string): void {
    this.deny('use_item');
  }

  // ----- shared implementations that several modes reuse -----

  protected doCancel(how: 'stop' | 'return' | 'cancel'): void {
    const action = this.ctx.run.action;
    if (!action) throw new GameError('no_action');
    const reason = action.type === 'travel' ? (how === 'return' ? 'return' : 'stop') : 'cancel';
    commandFor(action).interrupt(this.ctx, reason);
  }

  protected doUseItem(itemId: string): void {
    const { run, content } = this.ctx;
    const def = itemDef(content, itemId);
    if (!def.heal) throw new GameError('not_usable', { itemId });
    if (countItem(run, itemId) < 1) throw new GameError('not_enough_items', { id: itemId });
    if (run.hero.hp >= heroSheet(run, content).maxHp) throw new GameError('already_healthy');
    const deltas = {};
    removeItem(run, itemId, 1, deltas);
    changeHp(this.ctx, def.heal, deltas);
    run.lastOutcome = { context: 'npc', textKey: null, roll: null, deltas };
  }

  /**
   * Changing gear takes equipMinutes of game time. On pause that time passes at once, the way walking in a map
   * location does (the world ticks too), so the swap is done when the call returns; an auto-pause on the way (a
   * scene, a fight) stops it, and the rest finishes once the clock runs again. With the clock running nothing changes.
   */
  protected doEquip(slot: Slot, itemId: string | null): void {
    const { run, content } = this.ctx;
    startCommand(this.ctx, EquipCommand.create(this.ctx, slot, itemId));
    if (run.paused) advanceCore(this.ctx, content.balance.actions.equipMinutes, { ignorePause: true });
  }
}

/** On the map at a location: the player may set out, open the plan, manage gear. */
class MapState extends ModeState {
  readonly mode = 'map';

  override travel(to: string): void {
    const { run, content, graph } = this.ctx;
    if (run.action) throw new GameError('action_in_progress', { action: run.action.type });
    if (!content.locations.has(to) || to === run.locationId) throw new GameError('bad_destination', { to }, 400);
    const route = graph.path(run.locationId, to);
    if (!route) throw new GameError('no_route', { to });
    startCommand(this.ctx, TravelCommand.create(this.ctx, route));
  }
  override cancelAction(how: 'stop' | 'return' | 'cancel'): void {
    this.doCancel(how);
  }
  override enterPlan(): void {
    this.ctx.run.mode = 'plan';
    enterMapLocation(this.ctx);
  }
  override equip(slot: Slot, itemId: string | null): void {
    this.doEquip(slot, itemId);
  }
  override useItem(itemId: string): void {
    this.doUseItem(itemId);
  }
}

/** On a road: moving, or halted in the middle of it. */
class TravelState extends ModeState {
  readonly mode = 'travel';

  /** While halted, continue to either end of the current road. */
  override travel(to: string): void {
    if (this.ctx.run.action) throw new GameError('action_in_progress', { action: this.ctx.run.action.type });
    startCommand(this.ctx, TravelCommand.resume(this.ctx, to));
  }
  override cancelAction(how: 'stop' | 'return' | 'cancel'): void {
    this.doCancel(how);
  }
  override camp(hours: number): void {
    startCommand(this.ctx, CampCommand.create(this.ctx, hours));
  }
  override useItem(itemId: string): void {
    this.doUseItem(itemId);
  }
}

/** On the plan of a location (a point with spots or a hub with services). */
class PlanState extends ModeState {
  readonly mode = 'plan';

  override leavePlan(): void {
    const { run } = this.ctx;
    if (run.action) throw new GameError('action_in_progress', { action: run.action.type });
    if (run.modal) throw new GameError('modal_open', { modal: run.modal });
    // A `map` location is left only through its way out to the Zone (a portal to $zone).
    if (activeExploration(run)) throw new GameError('exit_via_portal');
    run.mode = 'map';
    leaveExploration(run);
  }
  override cancelAction(how: 'stop' | 'return' | 'cancel'): void {
    this.doCancel(how);
  }
  override searchSpot(spotId: string): void {
    startCommand(this.ctx, SearchCommand.create(this.ctx, spotId));
  }
  override npc(npcId: string, action: string, params: NpcParams): void {
    npcAction(this.ctx, npcId, action, params);
  }
  override camp(hours: number): void {
    startCommand(this.ctx, CampCommand.create(this.ctx, hours));
  }
  override equip(slot: Slot, itemId: string | null): void {
    this.doEquip(slot, itemId);
  }
  override useItem(itemId: string): void {
    this.doUseItem(itemId);
  }
}

/** A choice of an event is on the screen. */
class SceneModeState extends ModeState {
  readonly mode = 'scene';

  override choice(choiceId: string): void {
    choose(this.ctx, this.rng(), choiceId);
  }
  override useItem(itemId: string): void {
    this.doUseItem(itemId);
  }
}

/** Turn-based fight: only combat actions exist (a fight that started in exploration is a grid battle on the map). */
class CombatModeState extends ModeState {
  readonly mode = 'combat';

  override combat(action: string, itemId?: string, params: BattleParams = {}): void {
    if (explorationBattle(this.ctx.run) && action === 'escape') escapeThroughPortal(this.ctx, params.portalId ?? '');
    else if (explorationBattle(this.ctx.run)) explorationBattleCommand(this.ctx, battleInput(action, itemId, params));
    else combatAction(this.ctx, this.rng(), action, itemId);
  }
}

/** A group shows up on the player's location: turn-based standoff, only its actions (and healing) are allowed. */
class EncounterModeState extends ModeState {
  readonly mode = 'encounter';

  override encounter(action: string): void {
    new EncounterCommand(this.ctx, this.rng, action).execute();
  }
  override useItem(itemId: string): void {
    this.doUseItem(itemId);
  }
}

/** The run is over: nothing is allowed. */
class DeadState extends ModeState {
  readonly mode = 'dead';
}

const STATES: Record<RunMode, new (ctx: Ctx, rng: () => Rng) => ModeState> = {
  map: MapState,
  travel: TravelState,
  plan: PlanState,
  scene: SceneModeState,
  combat: CombatModeState,
  encounter: EncounterModeState,
  dead: DeadState,
};

export function modeStateFor(ctx: Ctx, rng: () => Rng): ModeState {
  return new STATES[ctx.run.mode](ctx, rng);
}
