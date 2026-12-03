import { modOf } from '../engine/dice';
import type { GameEngine, OpResult } from '../engine/game';
import { graphOf } from '../engine/graph';
import { heroSheet } from '../engine/hero/stats';
import { buyPrice } from '../engine/run/prices';
import { choiceBlocked, sceneDc } from '../engine/scenes/scenes';
import { effectiveDanger } from '../engine/world/common';
import { GameError, type ChoiceDef, type Content, type DomainEvent, type ItemDef, type RunState, type Stat } from '../engine/types';

export type BotStyle = 'cautious' | 'risky' | 'farmer';

export interface BotResult {
  style: BotStyle;
  seed: number;
  minutes: number;
  alive: boolean;
  deathCause: string | null;
  deathLocation: string | null;
  level: number;
  kills: number;
  clears: number;
  clearScore: number;
  earned: number;
  fights: number;
  rounds: number;
  attacks: number;
  hits: number;
  enemyAttacks: number;
  enemyHits: number;
  /** Attacks against enemies within one level of the hero (the balance target is measured on these). */
  evenAttacks: number;
  evenHits: number;
  /** Fights against enemies within one level of the hero and how many rounds they took. */
  evenFights: number;
  evenRounds: number;
  locationEncounters: number;
  roadEncounters: number;
  clearsByDanger: Record<number, number>;
}

const STYLE = {
  cautious: { stats: { dex: 2, con: 1 }, fleeAt: 0.3, homeAt: 0.55, food: 14, dangerBonus: 0, skipRisky: true, maxDanger: 99 },
  risky: { stats: { dex: 2, con: 1 }, fleeAt: 0.2, homeAt: 0.45, food: 11, dangerBonus: 1, skipRisky: false, maxDanger: 99 },
  // Farms only the safest points (danger 1) forever: checks that safe farming does not pay off.
  farmer: { stats: { dex: 2, con: 1 }, fleeAt: 0.3, homeAt: 0.55, food: 14, dangerBonus: 0, skipRisky: true, maxDanger: 1 },
} as const;

/**
 * A simple scripted player for balance runs. It plays through the same engine facade as the HTTP API
 * (it only peeks into the content to estimate its options, like an experienced player would).
 */
export class Bot {
  private run: RunState;
  private readonly graph;
  private readonly cfg;
  private readonly result: BotResult;
  private lastRound = 0;
  private lastLog = 0;
  private even = false;

  constructor(
    private readonly engine: GameEngine,
    private readonly content: Content,
    private readonly style: BotStyle,
    seed: number,
  ) {
    this.cfg = STYLE[style];
    this.graph = graphOf(content);
    this.run = engine.setClock(engine.createRun(1, seed, this.cfg.stats), { paused: false, speed: 4 }).run;
    this.result = {
      style, seed, minutes: 0, alive: true, deathCause: null, deathLocation: null, level: 1, kills: 0, clears: 0,
      clearScore: 0, earned: 0, fights: 0, rounds: 0, attacks: 0, hits: 0, enemyAttacks: 0, enemyHits: 0, evenAttacks: 0, evenHits: 0, evenFights: 0, evenRounds: 0,
      locationEncounters: 0, roadEncounters: 0, clearsByDanger: {},
    };
  }

  private apply(result: OpResult): void {
    this.run = result.run;
    this.observe(result.events);
  }

  private try(fn: () => OpResult): boolean {
    try {
      this.apply(fn());
      return true;
    } catch (e) {
      if (e instanceof GameError) return false;
      throw e;
    }
  }

  private observe(events: DomainEvent[]): void {
    for (const e of events) {
      if (e.type === 'PlayerEncounter' && e.data.kind !== 'allies') this.result.locationEncounters++;
      if (e.type === 'GroupArrivedAtPlayer' && !e.data.friendly) this.result.locationEncounters++;
      if (e.type === 'RoadEncounter') this.result.roadEncounters++;
      if (e.type === 'CombatStarted') {
        this.result.fights++;
        this.lastLog = 0;
      }
      if (e.type === 'PointCleared') {
        const d = this.content.locations.get(String(e.data.locationId))?.danger ?? 0;
        this.result.clearsByDanger[d] = (this.result.clearsByDanger[d] ?? 0) + 1;
      }
    }
    const log = this.run.combat?.log ?? this.run.lastOutcome?.log;
    if (this.run.combat) {
      this.even = Math.abs(this.run.combat.enemy.level - this.run.hero.level) <= 1;
      const fresh = this.run.combat.log.slice(this.lastLog);
      this.lastLog = this.run.combat.log.length;
      this.count(fresh);
      this.lastRound = this.run.combat.round;
      this.even = Math.abs(this.run.combat.enemy.level - this.run.hero.level) <= 1;
    } else if (log && this.lastRound > 0) {
      // The fight just ended: the tail of the log is in the outcome.
      this.count(log.slice(-2).filter((r) => r.who === 'player').slice(-1));
      this.result.rounds += this.lastRound;
      if (this.even) {
        this.result.evenFights++;
        this.result.evenRounds += this.lastRound;
      }
      this.lastRound = 0;
    }
  }

  private count(rolls: { type: string; who: string; degree: string }[]): void {
    for (const r of rolls) {
      const hit = r.degree === 'success' || r.degree === 'crit_success';
      if (r.who === 'player' && (r.type === 'attack' || r.type === 'melee')) {
        this.result.attacks++;
        if (hit) this.result.hits++;
        if (this.even) {
          this.result.evenAttacks++;
          if (hit) this.result.evenHits++;
        }
      } else if (r.type === 'enemy_attack') {
        this.result.enemyAttacks++;
        if (hit) this.result.enemyHits++;
      }
    }
  }

  private get hpPct(): number {
    return this.run.hero.hp / heroSheet(this.run, this.content).maxHp;
  }

  private healItem(): string | null {
    const ids = Object.keys(this.run.inventory).filter((id) => this.content.items.get(id)?.heal);
    return ids.sort((a, b) => (this.content.items.get(a)?.heal ?? 0) - (this.content.items.get(b)?.heal ?? 0))[0] ?? null;
  }

  // ---------- decisions ----------

  private levelUp(): void {
    const order: Stat[] = this.style === 'risky' ? ['dex', 'con', 'str', 'per', 'cha'] : ['dex', 'con', 'per', 'cha', 'str'];
    const max = this.content.balance.hero.maxStat;
    const stat = order.find((s) => this.run.hero.stats[s] < max);
    if (!this.try(() => this.engine.levelUp(this.run, stat))) this.apply(this.engine.levelUp(this.run));
  }

  /** A group on the bot's location: run when hurt, strike from cover when unseen (the farmer keeps still), else fight. */
  private standoff(): void {
    const enc = this.run.encounter;
    if (!enc) return;
    const tryAction = (action: string): boolean => this.try(() => this.engine.encounter(this.run, action));
    if (this.hpPct < this.cfg.homeAt && tryAction('flee')) return;
    if (!enc.noticed) {
      const first = this.style === 'farmer' ? 'wait' : 'ambush';
      if (tryAction(first)) return;
    }
    if (!tryAction('fight')) tryAction('flee');
  }

  private fight(): void {
    const { run } = this;
    const heal = this.healItem();
    if (this.hpPct < 0.45 && heal) return this.apply(this.engine.combat(run, 'item', heal));
    if (this.hpPct < this.cfg.fleeAt) return this.apply(this.engine.combat(run, 'flee'));
    if (!this.try(() => this.engine.combat(run, 'attack'))) this.apply(this.engine.combat(run, 'melee'));
  }

  private successChance(choice: ChoiceDef): number {
    const { run, content } = this;
    if (!choice.check || !run.scene) return 1;
    const sheet = heroSheet(run, content);
    const bonus = sheet.mods[choice.check.stat] + sheet.level + (choice.check.save ? sheet.anomalyResist : 0);
    const need = sceneDc(run, content, run.scene, choice) - bonus;
    return Math.max(0.05, Math.min(0.95, (21 - need) / 20));
  }

  private scoreChoice(choice: ChoiceDef): number {
    const outcomes = Object.values(choice.outcomes);
    const fights = outcomes.filter((o) => o.combat).length / outcomes.length;
    const retreats = outcomes.some((o) => o.travel === 'retreat' || o.exit);
    const healthy = this.hpPct > 0.6;
    if (!choice.check) {
      if (retreats) return this.style === 'cautious' ? (healthy ? 0.2 : 0.9) : healthy ? 0.05 : 0.6;
      if (fights > 0) return healthy ? (this.style === 'risky' ? 0.7 : 0.45) : 0.1;
      if (choice.id === 'backoff') return healthy ? 0.15 : 0.8;
      return 0.65;
    }
    return this.successChance(choice) * (healthy ? 1 : 0.7) - fights * (healthy ? 0.1 : 0.4);
  }

  private choose(): void {
    const { run, content } = this;
    const event = content.events.get(run.scene?.eventId ?? '');
    if (!event) throw new Error('scene without event');
    if (this.hpPct < 0.5 && this.healItem()) {
      if (this.try(() => this.engine.useItem(run, this.healItem() as string))) return;
    }
    const open = event.choices.filter((c) => !choiceBlocked(run, content, c));
    const best = open.sort((a, b) => this.scoreChoice(b) - this.scoreChoice(a))[0];
    this.apply(this.engine.choice(run, best.id));
  }

  private allowedDanger(): number {
    // The risky style goes one step deeper once it has a level and is in good shape.
    const bold = this.cfg.dangerBonus > 0 && this.run.hero.level >= 3 && this.hpPct > 0.7 ? this.cfg.dangerBonus : 0;
    return Math.min(this.cfg.maxDanger, 1 + Math.floor(this.run.hero.level / 2) + bold);
  }

  private nearestHub(): string {
    const from = this.run.locationId;
    return [...this.graph.hubs].sort(
      (a, b) => this.graph.routeHours(this.graph.path(from, a) ?? []) - this.graph.routeHours(this.graph.path(from, b) ?? []),
    )[0];
  }

  private pickTarget(): string | null {
    const { run, content } = this;
    // Hunger pushes out of the hub: with little food the bot accepts a more dangerous place.
    const max = Math.min(this.cfg.maxDanger, this.allowedDanger() + (run.food < 6 && run.coupons < 12 ? 1 : 0));
    const options = content.locationList.filter(
      (l) => l.kind === 'point' && effectiveDanger(run, content, l.id) <= max && run.points[l.id]?.state !== 'recovering',
    );
    const hours = (id: string) => this.graph.routeHours(this.graph.path(run.locationId, id) ?? []);
    // Prefer richer (more dangerous) places that are not too far.
    return options.sort((a, b) => b.danger * 3 - hours(b.id) - (a.danger * 3 - hours(a.id)))[0]?.id ?? null;
  }

  private goTo(to: string): boolean {
    if (this.run.mode === 'plan' && !this.try(() => this.engine.leavePlan(this.run))) return false;
    return this.try(() => this.engine.travel(this.run, to));
  }

  private wait(minutes: number): void {
    if (this.run.paused) this.apply(this.engine.setClock(this.run, { paused: false }));
    this.apply(this.engine.advance(this.run, minutes));
  }

  private bestGear(type: 'weapon' | 'armor'): ItemDef | null {
    const { run, content } = this;
    const str = run.hero.stats.str;
    const value = (i: ItemDef): number =>
      type === 'weapon'
        ? (i.weapon?.cls === 'ranged' ? 10 : 0) + (i.weapon ? this.avg(i.weapon.damageDice) + i.weapon.potency * 1.5 : 0)
        : (i.armor?.acBonus ?? 0) + Math.min(modOf(run.hero.stats.dex), i.armor?.dexCap ?? 9) - (str < (i.armor?.strReq ?? 0) ? 3 : 0);
    const owned = Object.keys(run.inventory)
      .map((id) => content.items.get(id))
      .filter((i): i is ItemDef => i?.type === type);
    const current = run.equipment[type] ? content.items.get(run.equipment[type] as string) : undefined;
    const best = owned.sort((a, b) => value(b) - value(a))[0];
    return best && (!current || value(best) > value(current)) ? best : null;
  }

  private avg(dice: string): number {
    const m = /^(\d+)d(\d+)([+-]\d+)?$/.exec(dice);
    return m ? (Number(m[1]) * (Number(m[2]) + 1)) / 2 + Number(m[3] ?? 0) : 0;
  }

  private manageGear(): boolean {
    for (const type of ['weapon', 'armor'] as const) {
      const best = this.bestGear(type);
      if (best && this.try(() => this.engine.equip(this.run, type, best.id))) return true;
    }
    const slots = heroSheet(this.run, this.content).artifactSlots;
    const spare = Object.keys(this.run.inventory).filter((id) => this.content.items.get(id)?.type === 'artifact');
    for (let i = 1; i <= slots; i++) {
      const slot = `artifact${i}` as 'artifact1';
      if (!this.run.equipment[slot] && spare.length && this.try(() => this.engine.equip(this.run, slot, spare[0]))) return true;
    }
    return false;
  }

  private shop(): void {
    const { content } = this;
    const hub = this.run.locationId;
    if (!this.try(() => this.engine.npc(this.run, 'trader', 'open'))) return;
    const buy = (id: string, qty: number) => qty > 0 && this.try(() => this.engine.npc(this.run, 'trader', 'buy', { itemId: id, qty }));
    const sell = (id: string, qty: number) => this.try(() => this.engine.npc(this.run, 'trader', 'sell', { itemId: id, qty }));

    const weaponAmmo = content.items.get(this.run.equipment.weapon ?? '')?.weapon?.ammo ?? null;
    for (const [id, qty] of Object.entries(this.run.inventory)) {
      const def = content.items.get(id);
      if (!def) continue;
      const keepArtifact = def.type === 'artifact' && Object.values(this.run.equipment).filter(Boolean).length < 2 + heroSheet(this.run, content).artifactSlots;
      if (def.type === 'loot' || (def.type === 'artifact' && !keepArtifact) || def.type === 'weapon' || def.type === 'armor') sell(id, qty);
      if (def.type === 'ammo' && id !== weaponAmmo) sell(id, qty);
    }
    const price = (id: string) => buyPrice(this.run, content, hub, id);
    const foodId = price('ration') !== null ? 'ration' : 'canned';
    const perFood = content.items.get(foodId)?.food ?? 1;
    buy(foodId, Math.ceil(Math.max(0, this.cfg.food - this.run.food) / perFood));
    if (weaponAmmo && price(weaponAmmo) !== null) buy(weaponAmmo, Math.max(0, 24 - (this.run.inventory[weaponAmmo] ?? 0)));
    buy('bandage', Math.max(0, 3 - (this.run.inventory.bandage ?? 0)));
    if (this.run.coupons > 60) buy('medkit', Math.max(0, 1 - (this.run.inventory.medkit ?? 0)));
    buy('camp_kit', Math.max(0, 1 - (this.run.inventory.camp_kit ?? 0)));

    // Upgrades: the best affordable weapon and armor, keeping a small reserve.
    const stock = content.hubs.get(hub)?.stock.map((s) => content.items.get(s.id)).filter((i): i is ItemDef => !!i) ?? [];
    const reserve = 25;
    const current = content.items.get(this.run.equipment.weapon ?? '');
    const weapons = stock
      .filter((i) => i.weapon?.cls === 'ranged' && this.avg(i.weapon.damageDice) + i.weapon.potency > this.avg(current?.weapon?.damageDice ?? '1d4') + (current?.weapon?.potency ?? 0))
      .filter((i) => (price(i.id) ?? 1e9) + reserve + 20 <= this.run.coupons)
      .sort((a, b) => b.price - a.price);
    if (weapons[0] && buy(weapons[0].id, 1) && weapons[0].weapon?.ammo) buy(weapons[0].weapon.ammo, 16);
    const armorNow = content.items.get(this.run.equipment.armor ?? '');
    const armors = stock
      .filter((i) => i.armor && i.armor.acBonus > (armorNow?.armor?.acBonus ?? 0) && i.armor.strReq <= this.run.hero.stats.str)
      .filter((i) => (price(i.id) ?? 1e9) + reserve <= this.run.coupons)
      .sort((a, b) => b.price - a.price);
    if (armors[0]) buy(armors[0].id, 1);
    this.try(() => this.engine.npc(this.run, 'trader', 'close'));
  }

  private shopped = false;

  private inHub(): void {
    if (this.run.action) return this.wait(30);
    if (!this.shopped) {
      this.shopped = true;
      return this.shop();
    }
    if (this.manageGear()) return;
    if (this.hpPct < 0.75) {
      if (this.try(() => this.engine.npc(this.run, 'doctor', 'open'))) {
        if (this.try(() => this.engine.npc(this.run, 'doctor', 'heal'))) return;
        this.try(() => this.engine.npc(this.run, 'doctor', 'close'));
      }
      if (this.try(() => this.engine.rest(this.run))) return;
    }
    const target = this.pickTarget();
    if (target && this.run.food >= 2) {
      this.shopped = false;
      if (this.goTo(target)) return;
    }
    // Nothing worth the trip right now (or no food and no money): wait in the hub.
    this.shopped = false;
    this.wait(30);
  }

  private atPoint(): void {
    const { run, content } = this;
    if (run.action) return this.wait(30);
    if (this.hpPct < 0.6 && this.healItem() && this.try(() => this.engine.useItem(run, this.healItem() as string))) return;
    const point = run.points[run.locationId];
    const location = content.locations.get(run.locationId);
    const needHome = this.hpPct < this.cfg.homeAt || run.food < 4;
    if (!needHome && point && point.state !== 'recovering' && location && effectiveDanger(run, content, location.id) <= this.allowedDanger()) {
      const spots = Object.entries(point.spots).filter(([, s]) => !s.searched && !(this.cfg.skipRisky && s.hint === 2 && this.hpPct < 0.8));
      const pick = spots.sort((a, b) => a[1].hint - b[1].hint)[0];
      if (pick && this.try(() => this.engine.searchSpot(run, pick[0]))) return;
    }
    if (this.manageGear()) return;
    const loot = Object.entries(run.inventory).reduce((sum, [id, q]) => sum + (content.items.get(id)?.type === 'loot' ? (content.items.get(id)?.price ?? 0) * q : 0), 0);
    const target = needHome || loot > 60 ? null : this.pickTarget();
    if (!this.goTo(target && target !== run.locationId ? target : this.nearestHub())) this.wait(30);
  }

  /** Plays until death or until `maxMinutes` of game time have passed. */
  play(maxMinutes: number): BotResult {
    const start = this.run.elapsedMinutes;
    let guard = 0;
    while (this.run.status === 'active' && this.run.elapsedMinutes - start < maxMinutes && guard++ < 400000) {
      const run = this.run;
      if (run.hero.pendingLevelUps > 0) this.levelUp();
      else if (run.mode === 'combat') this.fight();
      else if (run.mode === 'encounter') this.standoff();
      else if (run.mode === 'scene') this.choose();
      else if (run.mode === 'travel') {
        if (!run.action && run.edge) {
          if (!this.try(() => this.engine.travel(run, run.edge!.to))) this.wait(10);
        } else this.wait(30);
      } else if (run.mode === 'map') this.try(() => this.engine.enterPlan(run));
      else if (content_isHub(this.content, run.locationId)) this.inHub();
      else this.atPoint();
    }
    const r = this.result;
    const run = this.run;
    r.rounds += this.lastRound;
    r.minutes = run.elapsedMinutes - start;
    r.alive = run.status === 'active';
    r.deathCause = run.deathCause;
    r.deathLocation = r.alive ? null : run.edge ? 'road' : run.locationId;
    r.level = run.hero.level;
    r.kills = run.kills;
    r.clears = run.clears;
    r.clearScore = run.clearScore;
    r.earned = run.couponsEarnedTotal;
    return r;
  }

  get state(): RunState {
    return this.run;
  }
}

const content_isHub = (content: Content, id: string): boolean => content.locations.get(id)?.kind === 'hub';
