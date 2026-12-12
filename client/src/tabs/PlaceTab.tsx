import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ItemView, RunView } from '../api';
import { ItemIcon } from '../components/ItemIcon';
import { classOf, rarityTextClass, riskLevelClass, swatchHintClass, type Hint } from '../components/classMaps';
import { Bar, Btn, Deltas, Panel, Tip } from '../components/ui';
import { clockText, dayOf, useDuration } from '../format';
import { useGame } from '../gameContext';
import { ItemEffects } from './HeroBagTabs';
import { SpotRoom } from './SpotRoom';
import { ExploreView } from './ExploreView';
import { cx } from '../cx';
import s from './PlaceTab.module.css';
import ui from '../components/ui.module.css';

type Plan = NonNullable<RunView['plan']>;
type Spot = Plan['spots'][number];

const RISK = ['quiet', 'uneasy', 'dangerous'] as const satisfies readonly Hint[];

// Value -> CSS-module class tables (module class names are hashed, so they cannot be built from strings).
const hintTextClass: Record<Hint, string> = { quiet: s.hintQuiet, uneasy: s.hintUneasy, dangerous: s.hintDangerous };
const spotHintClass: Record<Hint | 'done' | 'npc', string> = {
  quiet: s.spotQuiet,
  uneasy: s.spotUneasy,
  dangerous: s.spotDangerous,
  done: s.spotDone,
  npc: s.spotNpc,
};
const resultClass: Record<NonNullable<Spot['results']>[number]['degree'] & string, string> = {
  crit_success: s.resultCritSuccess,
  success: s.resultSuccess,
  failure: s.resultFailure,
  crit_failure: s.resultCritFailure,
};

/** Where the hub's services stand on the painted camp-yard background (percent of the frame). */
const HUB_SPOTS: Record<string, { x: number; y: number }> = {
  doctor: { x: 29, y: 30 },
  trader: { x: 74, y: 28 },
  rest: { x: 73, y: 64 },
  exit: { x: 48, y: 88 },
};

interface PlanArt {
  src: string;
  /** Open ground and landmarks of the painting where search spots stand (percent of the frame), best first. */
  slots: { x: number; y: number }[];
  /** Where the way out of the yard is. */
  exit: { x: number; y: number };
  /** Named spots of one particular place (spot id -> position), when the painting was matched to it. */
  spots?: Record<string, { x: number; y: number }>;
}

/** Painted plans for the places other than the hub. Spots stand at landmarks of the picture. */
const PLAN_ART: Record<string, PlanArt> = {
  ruins: {
    src: '/art/locations/ruins.webp',
    slots: [{ x: 50, y: 25 }, { x: 12, y: 40 }, { x: 88, y: 30 }, { x: 80, y: 66 }, { x: 34, y: 58 }, { x: 55, y: 52 }, { x: 22, y: 82 }, { x: 62, y: 38 }],
    exit: { x: 46, y: 90 },
  },
  depot: {
    src: '/art/locations/depot.webp',
    slots: [{ x: 50, y: 30 }, { x: 17, y: 40 }, { x: 15, y: 55 }, { x: 80, y: 47 }, { x: 80, y: 66 }, { x: 50, y: 56 }, { x: 32, y: 66 }, { x: 68, y: 62 }],
    exit: { x: 50, y: 88 },
  },
  tower: {
    src: '/art/locations/radio-tower.webp',
    slots: [{ x: 54, y: 40 }, { x: 30, y: 52 }, { x: 20, y: 66 }, { x: 82, y: 52 }, { x: 50, y: 64 }, { x: 70, y: 70 }, { x: 84, y: 30 }, { x: 38, y: 74 }],
    exit: { x: 50, y: 88 },
  },
  anomaly: {
    src: '/art/locations/anomaly.webp',
    slots: [{ x: 50, y: 48 }, { x: 27, y: 15 }, { x: 84, y: 43 }, { x: 78, y: 72 }, { x: 18, y: 58 }, { x: 35, y: 82 }, { x: 68, y: 22 }, { x: 60, y: 66 }],
    exit: { x: 50, y: 92 },
  },
  lair: {
    src: '/art/locations/lair.webp',
    slots: [{ x: 50, y: 22 }, { x: 22, y: 46 }, { x: 80, y: 42 }, { x: 74, y: 72 }, { x: 15, y: 76 }, { x: 46, y: 60 }, { x: 34, y: 82 }, { x: 88, y: 86 }],
    exit: { x: 50, y: 93 },
  },
  wild: {
    src: '/art/locations/wild.webp',
    slots: [{ x: 52, y: 52 }, { x: 82, y: 45 }, { x: 22, y: 42 }, { x: 40, y: 26 }, { x: 26, y: 70 }, { x: 88, y: 25 }, { x: 75, y: 22 }, { x: 55, y: 82 }],
    exit: { x: 14, y: 82 },
  },
  checkpoint: {
    src: '/art/locations/checkpoint.webp',
    slots: [{ x: 28, y: 42 }, { x: 55, y: 45 }, { x: 80, y: 58 }, { x: 36, y: 60 }, { x: 72, y: 40 }, { x: 92, y: 65 }, { x: 50, y: 70 }, { x: 45, y: 25 }],
    exit: { x: 50, y: 90 },
  },
};

/** Which paintings suit a place type; the place id picks one, so a place always looks the same. */
const PLAN_VARIANTS: Record<string, string[]> = {
  ruins: ['ruins'],
  depot: ['depot', 'tower', 'checkpoint'],
  wild: ['wild', 'checkpoint'],
  anomaly: ['anomaly'],
  lair: ['lair'],
};

/** Place id -> painting and where each of its named spots stands on it. */
const PLACE_ART: Record<string, { art: string; spots: Record<string, { x: number; y: number }> }> = {
  tower: { art: 'tower', spots: { base: { x: 30, y: 52 }, stairs: { x: 34, y: 36 }, cabin: { x: 54, y: 40 }, generator: { x: 20, y: 66 } } },
  depot: { art: 'depot', spots: { hangar: { x: 80, y: 47 }, office: { x: 50, y: 28 }, crates: { x: 16, y: 45 }, tanks: { x: 80, y: 66 }, watchtower: { x: 84, y: 14 } } },
  pump: { art: 'depot', spots: { hall: { x: 50, y: 28 }, control: { x: 80, y: 47 }, pipes: { x: 80, y: 66 }, reservoir: { x: 16, y: 45 }, booth: { x: 84, y: 14 } } },
  dock: { art: 'depot', spots: { crane: { x: 84, y: 14 }, containers: { x: 16, y: 45 }, customs: { x: 50, y: 28 }, slip: { x: 50, y: 58 }, tug: { x: 80, y: 66 } } },
  rail: { art: 'checkpoint', spots: { wagons: { x: 80, y: 58 }, signalbox: { x: 28, y: 42 }, platform: { x: 55, y: 48 }, tunnel: { x: 47, y: 14 }, workshop: { x: 36, y: 62 } } },
  grove: { art: 'wild', spots: { clearing: { x: 60, y: 72 }, hut: { x: 22, y: 42 }, ravine: { x: 40, y: 26 }, truck: { x: 82, y: 45 }, well: { x: 26, y: 70 } } },
  shoal: { art: 'wild', spots: { barge: { x: 66, y: 74 }, sandbar: { x: 44, y: 64 }, pier: { x: 52, y: 52 }, boathouse: { x: 82, y: 45 } } },
  greenhouse: { art: 'ruins', spots: { beds: { x: 34, y: 58 }, boiler: { x: 12, y: 40 }, shed: { x: 88, y: 30 }, glasshall: { x: 50, y: 25 } } },
  den: { art: 'lair', spots: { burrows: { x: 50, y: 22 }, bonepit: { x: 78, y: 42 }, cellar: { x: 22, y: 46 }, orchard: { x: 74, y: 72 }, barn: { x: 15, y: 76 } } },
  mine: { art: 'lair', spots: { shaft: { x: 50, y: 24 }, bones: { x: 78, y: 42 }, eggs: { x: 15, y: 76 } } },
};

function artFor(plan: { id: string; type: string }): PlanArt | undefined {
  const place = PLACE_ART[plan.id];
  if (place) return { ...PLAN_ART[place.art], spots: place.spots };
  const variants = PLAN_VARIANTS[plan.type];
  if (!variants) return undefined;
  return PLAN_ART[variants[Math.floor(hash(plan.id) * variants.length) % variants.length]];
}

/** Field camp controls: shown on a point and on a halted road. */
export function CampBox() {
  const { t } = useTranslation();
  const { run, act, busy } = useGame();
  if (!run) return null;
  const { camp } = run;
  if (camp.blocked === 'not_here' || camp.blocked === 'in_hub') return null;
  if (run.action?.type === 'camp') {
    return (
      <div className={s.campbox}>
        <p className={cx(s.label, ui.label)}>{t('camp.title')}</p>
        <p>{t('camp.resting')}</p>
        {camp.attackRisk && <p className={classOf(riskLevelClass, camp.attackRisk)}>{t('camp.attackRisk', { risk: t(`risk.${camp.attackRisk}`) })}</p>}
        <Btn small onClick={() => void act('action/cancel', { how: 'cancel' })}>
          {t('camp.breakCamp')}
        </Btn>
      </div>
    );
  }
  return (
    <div className={s.campbox}>
      <p className={cx(s.label, ui.label)}>{t('camp.title')}</p>
      <p className={cx(ui.dim, ui.small)}>{t('camp.cost', { food: camp.cost.food, kits: camp.cost.kits })}</p>
      {camp.blocked && <p className={cx(ui.warnText, ui.small)}>{t(`camp.blocked.${camp.blocked}`)}</p>}
      <div className={ui.row}>
        {camp.hoursOptions.map((h) => (
          <Btn key={h} small disabled={busy || camp.blocked !== null} onClick={() => void act('camp', { hours: h })}>
            {t('camp.hours', { n: h })}
          </Btn>
        ))}
      </div>
    </div>
  );
}

/** Simple deterministic number from a string: keeps the generated plan stable. */
function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967295;
}

interface Dot {
  x: number;
  y: number;
  k: number;
}

/**
 * Top-down sketch of the place. Everything is generated from the place id, so the plan looks the same every time:
 * a fenced yard with a gate, roads, buildings with rooms, windows and roofs, and scenery that depends on the
 * place type (trees, rubble, containers and rails, anomaly rings, tents). No text: the SVG is stretched.
 */
function PlanSketch({ plan }: { plan: Plan }) {
  const entry = plan.spots.find((sp) => sp.npc === 'exit') ?? { x: 50, y: 96 };
  const h = (key: string) => hash(`${plan.id}:${key}`);
  const buildings = plan.spots.map((sp) => ({
    id: sp.id,
    x: sp.x,
    y: sp.y,
    w: 14 + hash(`${plan.id}${sp.id}w`) * 14,
    h: 12 + hash(`${plan.id}${sp.id}h`) * 12,
    round: hash(`${sp.id}r`) > 0.7,
  }));
  /** A point is free when it is inside the fence and not on a building, the gate or the entry road. */
  const free = (x: number, y: number, pad: number) =>
    x > 5 && x < 95 && y > 7 && y < 93 && Math.hypot(x - entry.x, (y - entry.y) * 1.6) > 7 && buildings.every((b) => Math.abs(x - b.x) > b.w / 2 + pad && Math.abs(y - b.y) > b.h / 2 + pad);
  /** Objects that already stand somewhere: new ones keep their distance so nothing piles up. */
  const taken: Dot[] = [];
  const scatter = (key: string, count: number, pad: number, solid = true): Dot[] => {
    const out: Dot[] = [];
    for (let i = 0; i < count * 6 && out.length < count; i++) {
      const x = 5 + h(`${key}${i}x`) * 90;
      const y = 7 + h(`${key}${i}y`) * 86;
      if (!free(x, y, pad)) continue;
      if (solid && taken.some((q) => Math.hypot((x - q.x) * 1.6, y - q.y) < pad + 5)) continue;
      const dot = { x, y, k: h(`${key}${i}k`) };
      out.push(dot);
      if (solid) taken.push(dot);
    }
    return out;
  };

  const type = plan.type;
  const trees = type === 'wild' || type === 'lair' ? scatter('tree', 14, 3) : type === 'ruins' ? scatter('tree', 5, 3) : [];
  const rubble = scatter('rub', type === 'ruins' || type === 'lair' ? 4 : 2, 1.5);
  const crates = scatter('crate', type === 'depot' ? 6 : 2, 2);
  const crystals = type === 'anomaly' ? scatter('crys', 7, 2) : [];
  const tents = type === 'hub' ? scatter('tent', 3, 4) : [];
  const grass = scatter('grass', 18, 0.5, false);
  const core = type === 'anomaly' ? scatter('core', 1, 8)[0] : undefined;
  const railY = 12 + h('rail') * 10;
  const gate = Math.max(12, Math.min(88, entry.x));
  /** Places a small object at (x, y) and cancels the horizontal stretch of the frame (aspect 16:10). */
  const at = (x: number, y: number) => `translate(${x} ${y}) scale(0.625 1)`;
  const barrels = scatter('barrel', type === 'hub' ? 4 : type === 'depot' ? 5 : 1, 1.8);
  const puddles = scatter('pud', 2, 3);
  const benches = type === 'hub' ? scatter('bench', 3, 2.5) : [];
  const stones = scatter('stone', 4, 1, false);
  const lamps = type === 'hub' ? [10, 30, 50, 70, 90].map((x) => ({ x, y: 7 })).concat([10, 90].map((x) => ({ x, y: 50 }))) : [];
  const wire = Array.from({ length: 22 }, (_, i) => 6 + i * 4);

  /** Furniture seen through the roof: tables, cots, shelves, crates and a stove, laid along the walls. */
  const furnish = (b: (typeof buildings)[number]) => {
    const left = b.x - b.w / 2 + 1.6;
    const top = b.y - b.h / 2 + 1.6;
    const w = b.w - 3.2;
    const hh = b.h - 3.2;
    const n = 4 + Math.floor(hash(`${b.id}n`) * 4);
    return Array.from({ length: n }, (_, i) => {
      const k = hash(`${b.id}f${i}`);
      const side = i % 4;
      const fw = 1.6 + hash(`${b.id}fw${i}`) * 1.8;
      const fh = 1 + hash(`${b.id}fh${i}`) * 1.2;
      const x = side === 1 ? left + w - fw : side === 3 ? left : left + hash(`${b.id}fx${i}`) * (w - fw);
      const y = side === 0 ? top : side === 2 ? top + hh - fh : top + hash(`${b.id}fy${i}`) * (hh - fh);
      if (k < 0.25) return <g key={i} className={s.planFurn}><rect x={x} y={y} width={fw + 1} height={fh} /><line x1={x + 0.7} y1={y} x2={x + 0.7} y2={y + fh} /></g>;
      if (k < 0.5) return <g key={i} className={s.planFurn}><rect x={x} y={y} width={fw} height={fh} /><circle cx={x + fw / 2} cy={y + fh / 2} r={0.3} /></g>;
      if (k < 0.75) return <g key={i} className={s.planFurn}><rect x={x} y={y} width={fw + 0.8} height={0.8} /><line x1={x + 0.9} y1={y} x2={x + 0.9} y2={y + 0.8} /><line x1={x + 1.8} y1={y} x2={x + 1.8} y2={y + 0.8} /></g>;
      return <rect key={i} className={cx(s.planFurn, s.planFurnBox)} x={x} y={y} width={1.3} height={1.3} />;
    });
  };

  return (
    <svg className={s.planSvg} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <pattern id="plan-grid" width="5" height="5" patternUnits="userSpaceOnUse">
          <path d="M5 0H0V5" fill="none" stroke="#c6c6c8" strokeOpacity="0.06" strokeWidth="0.15" />
        </pattern>
        <pattern id="plan-metal" width="22" height="22" patternUnits="userSpaceOnUse">
          <image href="/art/textures/metal-roof.webp" width="22" height="22" preserveAspectRatio="none" />
        </pattern>
        <pattern id="plan-dirt" width="30" height="30" patternUnits="userSpaceOnUse">
          <image href="/art/textures/dirt-ground.webp" width="30" height="30" preserveAspectRatio="none" />
        </pattern>
        <pattern id="plan-hatch"width="2" height="2" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="2" stroke="#c6c6c8" strokeOpacity="0.14" strokeWidth="0.35" />
        </pattern>
      </defs>
      <rect width="100" height="100" fill="#141416" />
      {[0, 1, 2, 3, 4].map((i) => (
        <ellipse key={`g${i}`} className={s.planGround} cx={12 + h(`g${i}x`) * 76} cy={14 + h(`g${i}y`) * 72} rx={10 + h(`g${i}w`) * 14} ry={6 + h(`g${i}h`) * 8} />
      ))}
      <rect width="100" height="100" fill="url(#plan-grid)" />
      {grass.map((p, i) => (
        <g key={`gr${i}`} transform={at(p.x, p.y)}>
          <path className={s.planTick} d={`M0 0l${0.2 + p.k * 0.3} ${-0.7 - p.k * 0.4}M0.4 0l-0.15 -0.6`} />
        </g>
      ))}

      {type === 'depot' && (
        <g className={s.planRail}>
          <line x1="0" y1={railY} x2="100" y2={railY} />
          <line x1="0" y1={railY + 1.6} x2="100" y2={railY + 1.6} />
          {Array.from({ length: 34 }, (_, i) => (
            <line key={i} className={s.planTie} x1={i * 3 + 1} y1={railY - 0.5} x2={i * 3 + 1} y2={railY + 2.1} />
          ))}
        </g>
      )}
      {core && (
        <g className={s.planAnomaly}>
          {[5, 9, 14].map((r) => (
            <ellipse key={r} cx={core.x} cy={core.y} rx={r} ry={r * 0.9} />
          ))}
        </g>
      )}

      <path className={s.planFence} d={`M4 5H96V95H${gate + 6}M${gate - 6} 95H4V5`} />
      <rect className={s.planPost} x={gate - 6.4} y="94" width="0.8" height="2" />
      <rect className={s.planPost} x={gate + 5.6} y="94" width="0.8" height="2" />
      {[
        [4, 5],
        [96, 5],
        [96, 95],
        [4, 95],
      ].map(([x, y]) => (
        <rect key={`${x}-${y}`} className={s.planPost} x={x - 0.5} y={y - 0.6} width="1" height="1.2" />
      ))}

      {plan.spots.map((sp) => {
        const d = `M${entry.x} ${entry.y} Q ${(entry.x + sp.x) / 2 + (hash(sp.id) - 0.5) * 20} ${(entry.y + sp.y) / 2} ${sp.x} ${sp.y}`;
        return (
          <g key={`p-${sp.id}`}>
            <path className={s.planRoadBase} d={d} />
            <path className={s.planRoad} d={d} />
            <path className={s.planPath} d={d} />
          </g>
        );
      })}

      {/* The sketch is stretched to the frame, so small round things are drawn in a counter-scaled group to stay round. */}
      {puddles.map((p, i) => (
        <g key={`pud${i}`} transform={at(p.x, p.y)}>
          <ellipse className={s.planPuddle} rx={1.6 + p.k * 1.6} ry={0.9 + p.k * 0.7} />
        </g>
      ))}
      {stones.map((p, i) => (
        <g key={`st${i}`} transform={at(p.x, p.y)}>
          <circle className={s.planStone} r={0.25 + p.k * 0.3} />
        </g>
      ))}
      {wire.map((x) => (
        <g key={`w${x}`} transform={at(x, 6.4)}>
          <path className={s.planWire} d="M-0.5 0l0.5 -0.7l0.5 0.7M-0.5 -0.7l1 0.7" />
        </g>
      ))}
      {[-1, 1].flatMap((side) =>
        [0, 1, 2].map((i) => (
          <g key={`sb${side}${i}`} transform={at(gate + side * (8 + i * 2.6), 90.6)}>
            <rect className={s.planSandbag} x="-1.1" y="-0.55" width="2.2" height="1.1" rx="0.5" />
          </g>
        )),
      )}
      {lamps.map((p, i) => (
        <g key={`lamp${i}`} className={s.planLamp} transform={at(p.x, p.y)}>
          <circle className={s.planLampGlow} r="5" />
          <circle r="0.55" />
        </g>
      ))}
      {benches.map((p, i) => (
        <g key={`bench${i}`} className={s.planBench} transform={at(p.x, p.y)}>
          <rect x="-1.6" y="-0.35" width="3.2" height="0.7" />
          <line x1="-1.6" y1="-0.8" x2="1.6" y2="-0.8" />
        </g>
      ))}
      {barrels.map((p, i) => (
        <g key={`bar${i}`} className={s.planBarrel} transform={at(p.x, p.y)}>
          <circle r="0.8" />
          <circle r="0.4" />
        </g>
      ))}
      {type === 'hub' &&
        [0, 1, 2, 3, 4, 5].map((i) => {
          const fy = Math.max(60, entry.y - 14);
          return (
            <g key={`log${i}`} transform={at(entry.x, fy)}>
              <rect className={s.planLog} x={Math.cos((i * Math.PI) / 3) * 2.6 - 0.8} y={Math.sin((i * Math.PI) / 3) * 2.6 - 0.3} width="1.6" height="0.6" rx="0.3" />
            </g>
          );
        })}
      {tents.map((p, i) => (
        <path key={`tent${i}`} className={s.planTent} d={`M${p.x - 2.4} ${p.y + 1.6}L${p.x} ${p.y - 2}L${p.x + 2.4} ${p.y + 1.6}ZM${p.x} ${p.y - 2}V${p.y + 1.6}`} />
      ))}
      {tents.length > 0 && <circle className={s.planFire} cx={entry.x} cy={Math.max(60, entry.y - 14)} r="1.3" />}
      {trees.map((p, i) => (
        <g key={`tree${i}`} className={s.planTree} transform={at(p.x, p.y)}>
          <circle r={1 + p.k * 0.9} />
          <circle cx={-0.3} cy={-0.3} r={0.45 + p.k * 0.35} />
        </g>
      ))}
      {rubble.map((p, i) => (
        <g key={`rub${i}`} transform={at(p.x, p.y)}>
          <path className={s.planRubble} d={`M-1.2 0.5l0.5 -1l1.1 -0.4l1 0.6l-0.3 0.9l-1.4 0.3zM1.4 0.8l0.6 -0.4l0.5 0.4l-0.4 0.4z`} />
          <path className={s.planRubbleCrack} d="M-0.6 -0.2l0.8 0.6" />
        </g>
      ))}
      {crystals.map((p, i) => (
        <path key={`cr${i}`} className={s.planCrystal} d={`M${p.x} ${p.y}l${0.7} ${-2 - p.k * 1.4}l${0.7} ${2 + p.k * 1.4}z`} />
      ))}
      {crates.map((p, i) => (
        <g key={`crate${i}`} className={s.planCrate} transform={at(p.x, p.y)}>
          <rect className={s.planPallet} x="-2" y="-1.4" width="4" height="2.8" />
          {p.k > 0.55 ? <circle cx={-0.7} cy={0} r="0.8" /> : <rect x="-1.6" y="-1" width="1.6" height="1.6" />}
          {p.k < 0.6 && <rect x="0.2" y="-0.8" width="1.5" height="1.4" />}
        </g>
      ))}

      {buildings.map((b) => {
        const left = b.x - b.w / 2;
        const top = b.y - b.h / 2;
        const windows = Math.max(2, Math.floor(b.w / 5));
        const split = hash(`${b.id}d`);
        return (
          <g key={b.id} className={s.planBuilding}>
            {b.round ? (
              <>
                <ellipse className={s.planShadow} cx={b.x + 0.9} cy={b.y + 1} rx={b.w / 2} ry={b.h / 2} />
                <ellipse cx={b.x} cy={b.y} rx={b.w / 2} ry={b.h / 2} />
                <ellipse className={s.planRoof} cx={b.x} cy={b.y} rx={b.w / 2 - 0.6} ry={b.h / 2 - 0.6} />
                <ellipse className={s.planInner} cx={b.x} cy={b.y} rx={b.w / 4} ry={b.h / 4} />
                <ellipse cx={b.x} cy={b.y} rx={b.w / 2 - 0.6} ry={b.h / 2 - 0.6} fill="url(#plan-hatch)" stroke="none" />
                <circle className={s.planVent} cx={b.x} cy={b.y} r="0.9" />
                {Array.from({ length: 6 }, (_, i) => (
                  <line key={i} className={s.planRidge} x1={b.x} y1={b.y} x2={b.x + Math.cos((i * Math.PI) / 3) * (b.w / 2 - 0.8)} y2={b.y + Math.sin((i * Math.PI) / 3) * (b.h / 2 - 0.8)} />
                ))}
              </>
            ) : (
              <>
                <rect className={s.planShadow} x={left + 0.9} y={top + 1} width={b.w} height={b.h} rx="0.6" />
                <rect x={left} y={top} width={b.w} height={b.h} rx="0.6" />
                <rect className={s.planRoof} x={left + 0.6} y={top + 0.6} width={b.w - 1.2} height={b.h - 1.2} />
                <rect x={left + 0.6} y={top + 0.6} width={b.w - 1.2} height={b.h - 1.2} fill="url(#plan-hatch)" stroke="none" />
                {furnish(b)}
                <line className={s.planRidge} x1={left + 1} y1={b.y} x2={left + b.w - 1} y2={b.y} />
                <rect className={s.planVent} x={left + b.w - 3.2} y={top + 1.2} width="1.6" height="1.6" />
                {hash(`${b.id}ch`) > 0.5 && <rect className={s.planChimney} x={left + 1.6} y={top + 1.2} width="1.4" height="1.4" />}
                {split > 0.4 && <line x1={left + b.w * (0.35 + split * 0.3)} y1={top} x2={left + b.w * (0.35 + split * 0.3)} y2={top + b.h * 0.65} />}
                {split > 0.7 && <line x1={left} y1={top + b.h * 0.55} x2={left + b.w * 0.45} y2={top + b.h * 0.55} />}
                {Array.from({ length: windows }, (_, i) => (
                  <line key={i} className={s.planWindow} x1={left + ((i + 1) * b.w) / (windows + 1)} y1={top - 0.5} x2={left + ((i + 1) * b.w) / (windows + 1)} y2={top + 0.6} />
                ))}
                <line className={s.planDoor} x1={b.x - 1.2} y1={top + b.h} x2={b.x + 1.2} y2={top + b.h} />
                {type === 'ruins' && hash(`${b.id}c`) > 0.35 && <path className={s.planBreach} d={`M${left + b.w} ${top}l${-4 - hash(`${b.id}k`) * 3} 0l${2} ${3.2}l${2} ${-0.8}z`} />}
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}

interface View {
  k: number;
  x: number;
  y: number;
}

const MAX_ZOOM = 4;

function clampView(v: View, w: number, h: number): View {
  const k = Math.min(MAX_ZOOM, Math.max(1, v.k));
  return { k, x: Math.min(0, Math.max(w - w * k, v.x)), y: Math.min(0, Math.max(h - h * k, v.y)) };
}

/** Frame of the plan with zoom (wheel or buttons) and drag-to-pan. Spots keep their size while the map scales. */
/** `picture`: the plan is a painted picture, so the frame keeps its proportions on narrow screens too. */
function ZoomPlan({ dim, picture = false, children }: { dim: boolean; picture?: boolean; children: ReactNode }) {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; sx: number; sy: number; vx: number; vy: number } | null>(null);
  const [view, setView] = useState<View>({ k: 1, x: 0, y: 0 });

  const zoomAt = useCallback((factor: number, cx?: number, cy?: number) => {
    const el = box.current;
    if (!el) return;
    const { width: w, height: h } = el.getBoundingClientRect();
    const px = cx ?? w / 2;
    const py = cy ?? h / 2;
    setView((v) => {
      const k = Math.min(MAX_ZOOM, Math.max(1, v.k * factor));
      const r = k / v.k;
      return clampView({ k, x: px - (px - v.x) * r, y: py - (py - v.y) * r }, w, h);
    });
  }, []);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      zoomAt(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX - rect.left, e.clientY - rect.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (view.k <= 1 || (e.target as HTMLElement).closest(`.${s.spot}, .${s.planZoom}`)) return;
    drag.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const el = box.current;
    if (!d || d.id !== e.pointerId || !el) return;
    const { width: w, height: h } = el.getBoundingClientRect();
    setView((v) => clampView({ k: v.k, x: d.vx + e.clientX - d.sx, y: d.vy + e.clientY - d.sy }, w, h));
  };
  const onPointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id === e.pointerId) drag.current = null;
  };

  const layer = { transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, '--k': view.k } as CSSProperties;
  return (
    <div
      ref={box}
      className={cx(s.plan, picture && s.planPicture, dim && s.planDim, view.k > 1 && s.planZoomed)}
      style={view.k > 1 ? { touchAction: 'none' } : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
    >
      <div className={s.planLayer} style={layer}>
        {children}
      </div>
      <div className={s.planCompass} aria-hidden="true">
        <span>N</span>
      </div>
      <div className={s.planZoom} role="group" aria-label={t('plan.zoomHint')}>
        <button type="button" onClick={() => zoomAt(1.4)} disabled={view.k >= MAX_ZOOM} aria-label={t('plan.zoomIn')} title={t('plan.zoomIn')}>
          +
        </button>
        <button type="button" onClick={() => zoomAt(1 / 1.4)} disabled={view.k <= 1} aria-label={t('plan.zoomOut')} title={t('plan.zoomOut')}>
          −
        </button>
        <button type="button" onClick={() => setView({ k: 1, x: 0, y: 0 })} disabled={view.k === 1} aria-label={t('plan.zoomReset')} title={t('plan.zoomReset')}>
          ⤢
        </button>
      </div>
    </div>
  );
}

/** What the search of a spot produced, stage by stage. */
function SpotResults({ spot }: { spot: Spot }) {
  const { t } = useTranslation();
  const results = spot.results ?? [];
  return (
    <div className={s.spotResults}>
      <p className={cx(s.label, ui.label)}>{t('plan.result')}</p>
      {results.length === 0 && <p className={cx(ui.dim, ui.small)}>{t('plan.resultMissing')}</p>}
      {results.map((r, i) => {
        const text = r.textKey ? t(r.textKey, { defaultValue: '' }) : '';
        const nothing = Object.keys(r.deltas).length === 0 && !text;
        return (
          <div key={i} className={cx(s.spotResult, r.degree && resultClass[r.degree])}>
            <div className={ui.tags}>
              {results.length > 1 && <span className={ui.tag}>{t('plan.resultStep', { n: i + 1 })}</span>}
              {r.degree && <span className={ui.tag}>{t(`degree.${r.degree}`)}</span>}
            </div>
            {text && <p>{text}</p>}
            <Deltas deltas={r.deltas} />
            {nothing && <p className={cx(ui.dim, ui.small)}>{t('plan.resultNothing')}</p>}
            {r.fought && <p className={cx(ui.dim, ui.small)}>{t('plan.resultFought')}</p>}
          </div>
        );
      })}
    </div>
  );
}

function TradeModal({ plan }: { plan: Plan }) {
  const { t } = useTranslation();
  const { run, act, items, busy } = useGame();
  const [pick, setPick] = useState<{ side: 'buy' | 'sell'; id: string } | null>(null);
  const [qty, setQty] = useState(1);
  useEffect(() => setQty(1), [pick?.id, pick?.side]);
  if (!run || !plan.hub) return null;
  const hub = plan.hub;
  const row = (side: 'buy' | 'sell', id: string, price: number, def: ItemView, have?: number) => (
    <button key={`${side}-${id}`} type="button" className={cx(s.tradeRow, pick?.side === side && pick.id === id && s.on)} onClick={() => setPick({ side, id })}>
      <ItemIcon id={def.icon} rarity={def.rarity} size={30} malus={!!def.malus} />
      <span className={s.tradeName}>
        {t(`items.${id}.name`)}
        {have !== undefined && <i> ×{have}</i>}
      </span>
      <b>{price}</b>
    </button>
  );
  const current = pick ? items.get(pick.id) : undefined;
  const price = pick ? (pick.side === 'buy' ? hub.stock.find((offer) => offer.id === pick.id)?.price : hub.sell.find((offer) => offer.id === pick.id)?.price) ?? 0 : 0;
  const have = pick ? (run.inventory.find((i) => i.id === pick.id)?.qty ?? 0) : 0;
  const maxQty = pick?.side === 'sell' ? have : price > 0 ? Math.floor(run.resources.coupons / price) : 0;
  const amount = Math.max(1, Math.min(qty, Math.max(1, maxQty)));
  return (
    <div className={ui.modalBack} role="dialog" aria-modal="true" aria-label={t('trade.title')}>
      <div className={cx(ui.modal, s.modalWide)}>
        <div className={ui.modalHead}>
          <h1>
            {t('trade.title')} · {t(`loc.${plan.id}.spots.trader`)}
          </h1>
          <span className={ui.dim}>
            {t('res.coupons')}: <b>{run.resources.coupons}</b>
          </span>
          <Btn primary onClick={() => void act('npc', { npcId: 'trader', action: 'close' })}>
            {t('trade.done')}
          </Btn>
        </div>
        <div className={s.trade}>
          <Panel title={t('trade.yours')} className={s.panel}>
            {hub.sell.length === 0 && <p className={ui.dim}>{t('trade.nothing')}</p>}
            {hub.sell.map((offer) => {
              const def = items.get(offer.id);
              const inv = run.inventory.find((i) => i.id === offer.id);
              return def && inv ? row('sell', offer.id, offer.price, def, inv.qty) : null;
            })}
          </Panel>
          <Panel title={t('trade.stock')} className={s.panel}>
            {hub.stock.map((offer) => {
              const def = items.get(offer.id);
              return def ? row('buy', offer.id, offer.price, def) : null;
            })}
          </Panel>
          <Panel title={pick ? t(`trade.${pick.side}`) : t('trade.pick')} className={s.panel}>
            {current && pick ? (
              <>
                <div className={ui.itemHead}>
                  <ItemIcon id={current.icon} rarity={current.rarity} size={52} malus={!!current.malus} />
                  <div>
                    <h1>{t(`items.${current.id}.name`)}</h1>
                    <span className={cx(ui.rarityText, classOf(rarityTextClass, current.rarity))}>{t(`rarity.${current.rarity}`)}</span>
                  </div>
                </div>
                <p className={cx(ui.dim, ui.small)}>{t(`items.${current.id}.desc`)}</p>
                <ItemEffects item={current} />
                <div className={ui.stepper}>
                  <button type="button" onClick={() => setQty(Math.max(1, amount - 1))} aria-label="−">
                    −
                  </button>
                  <b>{amount}</b>
                  <button type="button" onClick={() => setQty(amount + 1)} disabled={amount >= maxQty} aria-label="+">
                    +
                  </button>
                  <button type="button" onClick={() => setQty(Math.max(1, maxQty))} disabled={maxQty <= 1}>
                    {t('trade.max')}
                  </button>
                </div>
                <dl className={ui.kv}>
                  <dt>{t('trade.price')}</dt>
                  <dd>{price}</dd>
                  <dt>{t('trade.total')}</dt>
                  <dd>{price * amount}</dd>
                </dl>
                <Btn primary disabled={busy || maxQty < 1} onClick={() => void act('npc', { npcId: 'trader', action: pick.side, itemId: pick.id, qty: amount })}>
                  {t(`trade.${pick.side}`)}
                </Btn>
                {run.lastOutcome?.context === 'npc' && <Deltas deltas={run.lastOutcome.deltas} />}
              </>
            ) : (
              <p className={ui.dim}>{t('trade.hint')}</p>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}

function DoctorModal({ plan }: { plan: Plan }) {
  const { t } = useTranslation();
  const { run, act, busy } = useGame();
  const duration = useDuration();
  if (!run || !plan.hub) return null;
  const cost = plan.hub.doctorCost;
  return (
    <div className={ui.modalBack} role="dialog" aria-modal="true" aria-label={t('doctor.title')}>
      <Panel className={ui.modal} title={t(`loc.${plan.id}.spots.doctor`)}>
        <h1>{t('doctor.title')}</h1>
        <p>{cost > 0 ? t('doctor.offer', { cost, time: duration(30) }) : t('doctor.healthy')}</p>
        <p className={cx(ui.dim, ui.small)}>{t('doctor.note')}</p>
        <div className={ui.row}>
          <Btn primary disabled={busy || cost <= 0 || run.resources.coupons < cost} onClick={() => void act('npc', { npcId: 'doctor', action: 'heal' })}>
            {t('doctor.heal', { cost })}
          </Btn>
          <Btn onClick={() => void act('npc', { npcId: 'doctor', action: 'close' })}>{t('common.close')}</Btn>
        </div>
      </Panel>
    </div>
  );
}

function SpotPanel({ plan, spot, inside, onEnter, onBack }: { plan: Plan; spot: Spot; inside: boolean; onEnter: () => void; onBack: () => void }) {
  const { t } = useTranslation();
  const { run, act, busy, goTo } = useGame();
  const duration = useDuration();
  if (!run) return null;
  const name = t(`loc.${plan.id}.spots.${spot.id}`);
  const idle = !run.action && run.mode === 'plan';

  if (spot.npc) {
    const hub = plan.hub;
    return (
      <Panel title={t('plan.service')}>
        <h1>{name}</h1>
        <p className={ui.dim}>{t(`npc.${spot.npc}.desc`)}</p>
        {spot.npc === 'doctor' && (
          <Btn primary disabled={busy || !idle} onClick={() => void act('npc', { npcId: 'doctor', action: 'open' })}>
            {t('npc.doctor.open')}
          </Btn>
        )}
        {spot.npc === 'trader' && (
          <Btn primary disabled={busy || !idle} onClick={() => void act('npc', { npcId: 'trader', action: 'open' })}>
            {t('npc.trader.open')}
          </Btn>
        )}
        {spot.npc === 'rest' &&
          (run.action?.type === 'rest' ? (
            <Btn onClick={() => void act('action/cancel', {})}>{t('npc.rest.stop')}</Btn>
          ) : (
            <Btn primary disabled={busy || !idle || run.hero.hp >= run.hero.maxHp || run.resources.coupons < (hub?.restFee ?? 0)} onClick={() => void act('rest')}>
              {t('npc.rest.start', { fee: hub?.restFee ?? 0 })}
            </Btn>
          ))}
        {spot.npc === 'exit' && (
          <Btn
            primary
            disabled={busy || !idle}
            onClick={async () => {
              if (await act('plan', { open: false })) goTo('map');
            }}
          >
            {t('npc.exit.open')}
          </Btn>
        )}
      </Panel>
    );
  }

  const hint = RISK[spot.hint ?? 0];
  const searching = run.action?.type === 'search' && run.action.payload.spotId === spot.id;
  return (
    <Panel title={t('plan.spot')}>
      <h1>{name}</h1>
      <dl className={ui.kv}>
        <dt>{t('plan.risk')}</dt>
        <dd className={hintTextClass[hint]}>
          <Tip text={t(`hintTip.${hint}`)}>
            <span tabIndex={0}>{spot.searched ? t('plan.searched') : t(`hint.${hint}`)}</span>
          </Tip>
        </dd>
        <dt>{t('plan.searchTime')}</dt>
        <dd>{duration(spot.searchMinutes ?? 30)}</dd>
        <dt>{t('plan.cover')}</dt>
        <dd>
          <Tip text={t('coverTip')}>
            <span tabIndex={0}>{t(`cover.${spot.cover ?? 0}`)}</span>
          </Tip>
        </dd>
      </dl>
      <p className={cx(ui.dim, ui.small)}>{t('plan.riskNote')}</p>
      {inside ? (
        <Btn onClick={onBack}>{t('plan.backToYard')}</Btn>
      ) : (
        <Btn disabled={!!run.action} onClick={onEnter}>
          {t('plan.enter')}
        </Btn>
      )}
      {searching && <p>{t('plan.searching')}</p>}
      {spot.searched && <SpotResults spot={spot} />}
    </Panel>
  );
}

export function PlaceTab() {
  const { t } = useTranslation();
  const { run, act, goTo, busy } = useGame();
  const duration = useDuration();
  const [selected, setSelected] = useState<string | null>(null);
  /** The spot whose interior is shown instead of the yard plan (purely a view: no game time passes). */
  const [insideId, setInsideId] = useState<string | null>(null);
  const planId = run?.plan?.id;
  useEffect(() => {
    setSelected(null);
    setInsideId(null);
  }, [planId]);
  if (!run) return null;

  // A `map` location: the hero walks its battle map instead of looking at the plan.
  if (run.exploration) return <ExploreView />;

  if (!run.plan) {
    const edge = run.position.edge;
    return (
      <div className={ui.gridMain}>
        <Panel title={t('map.onRoad')}>
          {edge && (
            <>
              <h1>
                {t(`loc.${edge.from}.name`)} → {t(`loc.${edge.to}.name`)}
              </h1>
              <Bar value={edge.elapsed} max={edge.total} tone="plain" label={`${t(`loc.${edge.from}.name`)} → ${t(`loc.${edge.to}.name`)}`} />
              <p className={ui.dim}>{t('plan.roadLeft', { time: duration(edge.total - edge.elapsed) })}</p>
            </>
          )}
          <p className={ui.dim}>{t('plan.roadNote')}</p>
          <Btn onClick={() => goTo('map')}>{t('journal.toMap')}</Btn>
          {!run.action && <CampBox />}
        </Panel>
      </div>
    );
  }

  const plan = run.plan;
  const art = artFor(plan);
  const insideSpot = plan.spots.find((sp) => sp.id === insideId && !sp.npc);
  const spot = insideSpot ?? plan.spots.find((sp) => sp.id === selected) ?? plan.spots[0];
  const inPlan = run.mode === 'plan';
  const searchingHere = !!insideSpot && run.action?.type === 'search' && run.action.payload.spotId === insideSpot.id;
  const stateKey = plan.pointState ? `point.${plan.pointState}${plan.pointState === 'recovering' && plan.cleared ? '_cleared' : ''}` : null;

  return (
    <div className={ui.gridMain}>
      <div className={ui.col}>
        <div className={s.planHead}>
          <div>
            <h1>
              {t(`loc.${plan.id}.name`)}
              {insideSpot && ` › ${t(`loc.${plan.id}.spots.${insideSpot.id}`)}`}
            </h1>
            <span className={ui.dim}>
              {t(`locType.${plan.type}`)}
              {plan.kind === 'point' && ` · ${t('map.danger')} ${plan.danger}`}
              {stateKey && ` · ${t(stateKey)}`}
              {plan.refreshAt !== null && ` · ${t('plan.refresh', { day: dayOf(plan.refreshAt), time: clockText(plan.refreshAt) })}`}
            </span>
          </div>
          {run.mode === 'map' ? (
            <Btn onClick={() => void act('plan', { open: true })}>{t('map.openPlan')}</Btn>
          ) : (
            <Btn
              disabled={busy || !inPlan || !!run.action}
              onClick={async () => {
                if (await act('plan', { open: false })) goTo('map');
              }}
            >
              {t('plan.leave')}
            </Btn>
          )}
        </div>
        {insideSpot ? (
          <SpotRoom
            plan={plan}
            spot={insideSpot}
            canSearch={!busy && inPlan && !run.action && !insideSpot.searched && plan.pointState !== 'recovering'}
            searching={searchingHere}
            onSearch={() => void act('spot', { spotId: insideSpot.id })}
            onExit={() => setInsideId(null)}
          />
        ) : (
        <>
        <ZoomPlan key={plan.id} dim={!inPlan} picture={plan.type === 'hub' || !!art}>
          {plan.type === 'hub' ? (
            <img className={s.planArt} src="/art/locations/camp-yard.webp" alt="" width={1280} height={801} decoding="async" draggable={false} />
          ) : art ? (
            <img className={s.planArt} src={art.src} alt="" width={1280} height={801} decoding="async" draggable={false} />
          ) : (
            <PlanSketch plan={plan} />
          )}
          {plan.spots.map((sp, i) => {
            const hint = sp.npc ? 'npc' : sp.searched ? 'done' : RISK[sp.hint ?? 0];
            // The painted plans have fixed buildings and landmarks, so the spots stand at them.
            const isExit = sp.npc === 'exit' || sp.icon === 'map_exit';
            const hubKey = plan.type === 'hub' ? (sp.npc ?? (isExit ? 'exit' : '')) : '';
            let pos = HUB_SPOTS[hubKey] ?? { x: sp.x, y: sp.y };
            if (art) {
              const slot = plan.spots.slice(0, i).filter((o) => !(o.npc === 'exit' || o.icon === 'map_exit')).length;
              pos = isExit ? art.exit : (art.spots?.[sp.id] ?? art.slots[slot] ?? { x: sp.x, y: sp.y });
            }
            return (
              <button
                key={sp.id}
                type="button"
                className={cx(s.spot, spotHintClass[hint], spot?.id === sp.id && s.on)}
                style={{ left: `${pos.x}%`, top: `${pos.y}%` }}
                onClick={() => setSelected(sp.id)}
                aria-pressed={spot?.id === sp.id}
              >
                <span className={s.spotN}>{sp.icon ? <ItemIcon id={sp.icon} size={22} /> : i + 1}</span>
                <span className={s.spotName}>{t(`loc.${plan.id}.spots.${sp.id}`)}</span>
              </button>
            );
          })}
        </ZoomPlan>
        {plan.kind === 'point' && (
          <div className={ui.legend}>
            {RISK.map((r) => (
              <span key={r}>
                <i className={cx(ui.swatch, swatchHintClass[r])} /> {t(`hint.${r}`)}
              </span>
            ))}
            <span>
              <i className={cx(ui.swatch, ui.swatchDone)} /> {t('plan.searched')}
            </span>
          </div>
        )}
        </>
        )}
      </div>
      <div className={ui.col}>
        {spot && <SpotPanel plan={plan} spot={spot} inside={!!insideSpot} onEnter={() => setInsideId(spot.id)} onBack={() => setInsideId(null)} />}
        {plan.kind === 'point' && (
          <Panel title={t('camp.panel')}>
            <CampBox />
          </Panel>
        )}
        {run.lastOutcome && run.lastOutcome.context === 'npc' && !run.modal && (
          <Panel title={t('journal.outcome')}>
            {run.lastOutcome.textKey && <p>{t(run.lastOutcome.textKey)}</p>}
            <Deltas deltas={run.lastOutcome.deltas} />
          </Panel>
        )}
      </div>
      {run.modal === 'trade' && <TradeModal plan={plan} />}
      {run.modal === 'doctor' && <DoctorModal plan={plan} />}
    </div>
  );
}
