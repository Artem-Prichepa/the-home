import type { Rng } from '../rng';
import type { CombatEnemy, Content, EnemyDef, Kind, RunState } from '../types';
import { activeCampAt, controlOf, hostileToPlayer } from '../world/common';

export interface EnemyRequest {
  kind: Kind;
  /** Effective danger of the place (base danger plus control and camp bonuses). */
  danger: number;
  night: boolean;
  /** Force a specific template (used by scripted fights). */
  enemyId?: string;
}

/**
 * Factory: creates a concrete enemy for a fight from a template, given the context
 * (kind of the group, time of day, danger of the location). The template is picked by day/night
 * weights near the target level and then scaled to that level.
 */
export class EnemyFactory {
  constructor(private readonly content: Content) {}

  targetLevel(danger: number, rng: Rng): number {
    const table = this.content.balance.enemy.levelByDanger as Record<string, number[]>;
    const keys = Object.keys(table).map(Number);
    const key = Math.max(Math.min(...keys), Math.min(Math.max(...keys), danger));
    const [min, max] = table[String(key)];
    return rng.int(min, max);
  }

  private pickTemplate(req: EnemyRequest, target: number, rng: Rng): EnemyDef {
    const { enemies } = this.content;
    if (req.enemyId) {
      const forced = enemies.find((e) => e.id === req.enemyId);
      if (forced) return forced;
    }
    const kind: Kind = hostileToPlayer(req.kind) ? req.kind : 'mutants';
    const ofKind = enemies.filter((e) => e.kind === kind);
    const weight = (e: EnemyDef): number => (req.night ? e.weightNight : e.weightDay) / (1 + 2 * Math.abs(e.level - target));
    // Only templates that can be scaled to the target level; if none is active now, take the nearest one.
    const near = ofKind.filter((e) => Math.abs(e.level - target) <= this.content.balance.enemy.maxLevelShift);
    const picked = rng.weighted(near, weight);
    if (picked) return picked;
    return [...ofKind].sort((a, b) => Math.abs(a.level - target) - Math.abs(b.level - target))[0];
  }

  create(req: EnemyRequest, rng: Rng): CombatEnemy {
    const { balance } = this.content;
    const target = this.targetLevel(req.danger, rng);
    const template = this.pickTemplate(req, target, rng);
    const shift = balance.enemy.maxLevelShift;
    const diff = Math.max(-shift, Math.min(shift, target - template.level));
    const scale = balance.enemy.scale;
    const level = template.level + diff;
    const hp = Math.max(4, template.hp + scale.hpPerLevel * diff);
    return {
      templateId: template.id,
      kind: template.kind,
      level,
      hp,
      maxHp: hp,
      ac: template.ac + scale.acPerLevel * diff,
      attackBonus: template.attackBonus + scale.attackPerLevel * diff,
      damageDice: template.damageDice,
      damageBonus: Math.trunc(diff / 2),
      fleeDc: balance.combat.fleeDcBase + level,
      xp: template.xp,
      icon: template.icon,
    };
  }
}

/** Who lives on a location when the content just says "whoever is local". */
export function localKind(run: RunState, content: Content, locationId: string, rng: Rng): Kind {
  const control = controlOf(run, locationId);
  if (control && hostileToPlayer(control.by)) return control.by;
  const camp = activeCampAt(run, locationId);
  if (camp && hostileToPlayer(camp.kind)) return camp.kind;
  const type = content.locations.get(locationId)?.type;
  if (type === 'lair' || type === 'wild' || type === 'anomaly') return 'mutants';
  return rng.chance(content.balance.enemy.localMutantChance) ? 'mutants' : 'mercs';
}
