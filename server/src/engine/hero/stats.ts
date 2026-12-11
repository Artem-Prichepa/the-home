import { modOf } from '../dice';
import { chosenSpecializations } from './specializations';
import {
  BONUS_KEYS,
  STATS,
  type BonusKey,
  type Content,
  type HeroState,
  type ItemDef,
  type ModKey,
  type Mods,
  type RunState,
  type Stat,
} from '../types';

/**
 * Decorator pattern: effective hero characteristics are computed as layers.
 * BaseHero is the core component; every specialization, piece of gear or temporary effect wraps the previous
 * source and only adds its own modifiers: base -> specializations -> armor -> weapon -> artifacts -> temporary effects.
 */
export interface LayerInfo {
  source: 'base' | 'spec' | 'armor' | 'weapon' | 'artifact' | 'temp';
  id: string;
  mods: Mods;
}

export interface StatSource {
  get(key: ModKey): number;
  /** Highest Dexterity modifier that counts towards armor class. */
  dexCap(): number;
  describe(): LayerInfo[];
}

const NO_CAP = 99;

export class BaseHero implements StatSource {
  constructor(private readonly hero: HeroState) {}

  get(key: ModKey): number {
    return (STATS as readonly string[]).includes(key) ? this.hero.stats[key as Stat] : 0;
  }

  dexCap(): number {
    return NO_CAP;
  }

  describe(): LayerInfo[] {
    return [{ source: 'base', id: 'hero', mods: { ...this.hero.stats } }];
  }
}

/** Base decorator: delegates to the wrapped source and adds this layer's modifiers. */
export abstract class StatLayer implements StatSource {
  protected constructor(
    protected readonly inner: StatSource,
    private readonly info: LayerInfo,
  ) {}

  get(key: ModKey): number {
    return this.inner.get(key) + (this.info.mods[key] ?? 0);
  }

  dexCap(): number {
    return this.inner.dexCap();
  }

  describe(): LayerInfo[] {
    return [...this.inner.describe(), this.info];
  }
}

/** A chosen specialization (specializations.json): small situation bonuses, never a characteristic. */
export class SpecializationLayer extends StatLayer {
  constructor(inner: StatSource, id: string, mods: Mods) {
    super(inner, { source: 'spec', id, mods });
  }
}

export class ArmorLayer extends StatLayer {
  private readonly cap: number;

  constructor(inner: StatSource, item: ItemDef, strReqPenalty: number) {
    const armor = item.armor ?? { acBonus: 0, dexCap: NO_CAP, strReq: 0 };
    const mods: Mods = { ...(item.mods ?? {}), ac: armor.acBonus + (item.mods?.ac ?? 0) };
    // Not enough Strength for the armor: a penalty to Dexterity-based rolls.
    if (inner.get('str') < armor.strReq) mods.dexPenalty = strReqPenalty;
    super(inner, { source: 'armor', id: item.id, mods });
    this.cap = armor.dexCap;
  }

  override dexCap(): number {
    return Math.min(this.inner.dexCap(), this.cap);
  }
}

export class WeaponLayer extends StatLayer {
  constructor(inner: StatSource, item: ItemDef) {
    super(inner, { source: 'weapon', id: item.id, mods: { attack: item.weapon?.potency ?? 0 } });
  }
}

export class ArtifactLayer extends StatLayer {
  constructor(inner: StatSource, item: ItemDef) {
    const mods: Mods = { ...(item.mods ?? {}) };
    for (const [k, v] of Object.entries(item.malus ?? {})) {
      mods[k as ModKey] = (mods[k as ModKey] ?? 0) + (v ?? 0);
    }
    super(inner, { source: 'artifact', id: item.id, mods });
  }
}

export class TempEffectLayer extends StatLayer {
  constructor(inner: StatSource, id: string, mods: Mods) {
    super(inner, { source: 'temp', id, mods });
  }
}

export interface TempEffect {
  id: string;
  mods: Mods;
}

/** Wraps the base hero into all active layers in the fixed order. */
export function buildStatSource(run: RunState, content: Content, temp: TempEffect[] = []): StatSource {
  let source: StatSource = new BaseHero(run.hero);
  for (const spec of chosenSpecializations(run, content)) source = new SpecializationLayer(source, spec.id, spec.effects);
  const armor = run.equipment.armor ? content.items.get(run.equipment.armor) : undefined;
  if (armor) source = new ArmorLayer(source, armor, content.balance.hero.strReqPenalty);
  const weapon = run.equipment.weapon ? content.items.get(run.equipment.weapon) : undefined;
  if (weapon) source = new WeaponLayer(source, weapon);
  for (const slot of ['artifact1', 'artifact2', 'artifact3'] as const) {
    const id = run.equipment[slot];
    const item = id ? content.items.get(id) : undefined;
    if (item) source = new ArtifactLayer(source, item);
  }
  for (const t of temp) source = new TempEffectLayer(source, t.id, t.mods);
  return source;
}

export interface HeroSheet {
  level: number;
  stats: Record<Stat, number>;
  mods: Record<Stat, number>;
  maxHp: number;
  ac: number;
  /** Bonus from gear and effects that applies to attack rolls (potency and the like). */
  attackBonus: number;
  dexPenalty: number;
  hungerPct: number;
  regenPerHour: number;
  anomalyResist: number;
  artifactSlots: number;
  weapon: ItemDef | null;
  /** Situation bonuses (from specializations): checks, attacks by weapon class, critical range, noise, prices. */
  bonuses: Record<BonusKey, number>;
  layers: LayerInfo[];
}

export function artifactSlotsAt(level: number, content: Content): number {
  let slots = 0;
  for (const row of content.balance.hero.artifactSlots) if (level >= row.level) slots = row.slots;
  return slots;
}

export function maxHpFor(level: number, conMod: number, content: Content): number {
  const h = content.balance.hero;
  return Math.max(1, h.hpBase + (h.hpPerLevel + conMod) * (level - 1) + conMod);
}

export function heroSheet(run: RunState, content: Content, temp: TempEffect[] = []): HeroSheet {
  const source = buildStatSource(run, content, temp);
  const stats = {} as Record<Stat, number>;
  const mods = {} as Record<Stat, number>;
  for (const s of STATS) {
    stats[s] = source.get(s);
    mods[s] = modOf(stats[s]);
  }
  const level = run.hero.level;
  const weapon = run.equipment.weapon ? (content.items.get(run.equipment.weapon) ?? null) : null;
  return {
    level,
    stats,
    mods,
    maxHp: maxHpFor(level, mods.con, content),
    // AC = 10 + level + min(Dex mod, armor cap) + armor + artifacts + temporary effects
    ac: 10 + level + Math.min(mods.dex, source.dexCap()) + source.get('ac'),
    attackBonus: source.get('attack'),
    dexPenalty: source.get('dexPenalty'),
    hungerPct: source.get('hungerPct'),
    regenPerHour: source.get('regenPerHour'),
    anomalyResist: source.get('anomalyResist'),
    artifactSlots: artifactSlotsAt(level, content),
    weapon,
    bonuses: Object.fromEntries(BONUS_KEYS.map((k) => [k, source.get(k)])) as Record<BonusKey, number>,
    layers: source.describe(),
  };
}

/** Keeps current HP within the (possibly changed) maximum. */
export function clampHp(run: RunState, content: Content): void {
  const max = heroSheet(run, content).maxHp;
  if (run.hero.hp > max) run.hero.hp = max;
}
