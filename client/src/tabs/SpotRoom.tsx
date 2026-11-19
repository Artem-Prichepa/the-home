import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { RunView } from '../api';
import { cx } from '../cx';
import s from './SpotRoom.module.css';
import ui from '../components/ui.module.css';

type Plan = NonNullable<RunView['plan']>;
type Spot = Plan['spots'][number];

export type RoomKind =
  | 'cabinet'
  | 'locker'
  | 'crate'
  | 'shelf'
  | 'generator'
  | 'workbench'
  | 'barrel'
  | 'pipes'
  | 'bed'
  | 'table'
  | 'stove'
  | 'stairs'
  | 'rubble'
  | 'tree'
  | 'well'
  | 'vehicle';

/** Things you can open and rummage through; one of them in every room is the real search. */
const CONTAINERS = new Set<RoomKind>(['cabinet', 'locker', 'crate', 'shelf']);

const THEMES: Record<string, RoomKind[]> = {
  tech: ['generator', 'cabinet', 'workbench', 'barrel', 'pipes', 'locker'],
  living: ['bed', 'cabinet', 'table', 'stove', 'shelf', 'crate'],
  storage: ['crate', 'shelf', 'barrel', 'locker', 'pipes', 'cabinet'],
  outdoor: ['rubble', 'crate', 'barrel', 'tree', 'well', 'vehicle'],
  stairwell: ['stairs', 'locker', 'pipes', 'rubble', 'crate', 'barrel'],
};

const THEME_OF: Record<string, string> = {
  generator: 'tech',
  boiler: 'tech',
  control: 'tech',
  signalbox: 'tech',
  lamproom: 'tech',
  headframe: 'tech',
  crane: 'tech',
  washery: 'tech',
  tug: 'tech',
  workshop: 'tech',
  hangar: 'tech',
  tanks: 'tech',
  pipes: 'tech',
  booth: 'tech',
  reservoir: 'tech',
  beds: 'living',
  cabin: 'living',
  hut: 'living',
  boathouse: 'living',
  office: 'living',
  customs: 'living',
  base: 'living',
  hall: 'living',
  crates: 'storage',
  containers: 'storage',
  wagons: 'storage',
  truck: 'storage',
  barn: 'storage',
  cellar: 'storage',
  shed: 'storage',
  stairs: 'stairwell',
};

/** Free places in the room (viewBox 100 x 64). The hero stands by the door at the bottom. */
const SLOTS: [number, number][] = [
  [14, 13],
  [38, 11],
  [62, 13],
  [86, 15],
  [13, 36],
  [88, 38],
  [36, 34],
  [64, 35],
];

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967295;
}

interface RoomObject {
  kind: RoomKind;
  x: number;
  y: number;
  main: boolean;
}

/** The same place always gives the same room: objects come from the theme of the spot, ordered by a hash. */
function buildRoom(planId: string, spotId: string): RoomObject[] {
  const theme = THEMES[THEME_OF[spotId] ?? 'outdoor'];
  const rank = (s: string) => hash(`${planId}:${spotId}:${s}`);
  const kinds = [...theme].sort((a, b) => rank(a) - rank(b)).slice(0, 5);
  if (!kinds.some((k) => CONTAINERS.has(k))) kinds[kinds.length - 1] = theme.find((k) => CONTAINERS.has(k)) ?? 'crate';
  const slots = SLOTS.map((s, i) => ({ s, r: rank(`slot${i}`) }))
    .sort((a, b) => a.r - b.r)
    .slice(0, kinds.length)
    .map((o) => o.s);
  const mainIdx = kinds.findIndex((k) => CONTAINERS.has(k));
  return kinds.map((kind, i) => ({ kind, x: slots[i][0], y: slots[i][1], main: i === mainIdx }));
}

/** Top-down shapes of the objects, drawn around (0, 0). */
function Glyph({ kind, open }: { kind: RoomKind; open: boolean }): ReactNode {
  switch (kind) {
    case 'cabinet':
      return (
        <>
          <rect x="-6" y="-4" width="12" height="8" rx="0.6" />
          <line x1="0" y1="-4" x2="0" y2="4" />
          <circle cx="-1.6" cy="0" r="0.5" />
          <circle cx="1.6" cy="0" r="0.5" />
          {open && <path d="M-6 4l-3.4 3M6 4l3.4 3" />}
        </>
      );
    case 'locker':
      return (
        <>
          <rect x="-3.5" y="-5" width="7" height="10" rx="0.5" />
          <path d="M-2 -3.5h4M-2 -2.5h4M-2 -1.5h4" />
          <circle cx="2" cy="1.4" r="0.45" />
          {open && <path d="M3.5 -5l3.4 2.4v7.6" />}
        </>
      );
    case 'crate':
      return (
        <>
          <rect x="-4" y="-4" width="8" height="8" rx="0.4" />
          <path d="M-4 -4l8 8M4 -4l-8 8" />
          {open && <path d="M-4 -4l-2.4 -2.4h8" />}
        </>
      );
    case 'shelf':
      return (
        <>
          <rect x="-7" y="-2.4" width="14" height="4.8" rx="0.4" />
          <path d="M-3.5 -2.4v4.8M0 -2.4v4.8M3.5 -2.4v4.8" />
          <rect x="-6" y="-1.6" width="2" height="3.2" />
        </>
      );
    case 'generator':
      return (
        <>
          <rect x="-7" y="-4.5" width="14" height="9" rx="0.8" />
          <circle cx="-2.6" cy="0" r="2.6" />
          <path d="M-2.6 -1.6v3.2M-4.2 0h3.2" />
          <path d="M2.6 -2.8l2 1.8l-2 1.4l2 1.8" />
        </>
      );
    case 'workbench':
      return (
        <>
          <rect x="-8" y="-3.4" width="16" height="6.8" rx="0.4" />
          <path d="M-5 -1v2M-3 -1.8v3.6M5 -1.2h2M5 0.4h2.6" />
        </>
      );
    case 'barrel':
      return (
        <>
          <circle cx="0" cy="0" r="3.4" />
          <circle cx="0" cy="0" r="2.2" />
        </>
      );
    case 'pipes':
      return (
        <>
          <path d="M-8 -1.4h11l3 3h2.4M-8 1.6h8" />
          <circle cx="3" cy="-1.4" r="1" />
        </>
      );
    case 'bed':
      return (
        <>
          <rect x="-7" y="-3.6" width="14" height="7.2" rx="0.8" />
          <rect x="-6" y="-2.6" width="4" height="5.2" rx="1" />
          <path d="M1 -3.6v7.2" />
        </>
      );
    case 'table':
      return (
        <>
          <rect x="-5" y="-3" width="10" height="6" rx="0.5" />
          <circle cx="-7" cy="0" r="1.2" />
          <circle cx="7" cy="0" r="1.2" />
          <circle cx="1.6" cy="-0.4" r="0.8" />
        </>
      );
    case 'stove':
      return (
        <>
          <rect x="-4" y="-4" width="8" height="8" rx="0.8" />
          <circle cx="-1.6" cy="-1.6" r="1" />
          <circle cx="1.6" cy="-1.6" r="1" />
          <circle cx="-1.6" cy="1.6" r="1" />
          <circle cx="1.6" cy="1.6" r="1" />
        </>
      );
    case 'stairs':
      return (
        <>
          <rect x="-5" y="-6" width="10" height="12" />
          <path d="M-5 -4h10M-5 -2h10M-5 0h10M-5 2h10M-5 4h10" />
          <path d="M0 5.6v-9.6M-1.6 -2.4l1.6 -1.8l1.6 1.8" />
        </>
      );
    case 'rubble':
      return (
        <>
          <path d="M-5 2l2.4 -4l3.6 1.2l2.4 -2.6l3 4.6l-3.4 2.2z" />
          <path d="M-1 0l1.6 1.2M2 -0.6l1 1.6" />
        </>
      );
    case 'tree':
      return (
        <>
          <circle cx="0" cy="0" r="4.4" />
          <circle cx="-1" cy="-1" r="2.2" />
          <path d="M-3 3l1 1.6M3 3l-1 1.6" />
        </>
      );
    case 'well':
      return (
        <>
          <circle cx="0" cy="0" r="4" />
          <circle cx="0" cy="0" r="2.4" />
          <path d="M-4 -0.4h8" />
        </>
      );
    case 'vehicle':
      return (
        <>
          <rect x="-8" y="-3.6" width="16" height="7.2" rx="1.6" />
          <rect x="-5" y="-2.4" width="5" height="4.8" rx="0.8" />
          <path d="M-7 -3.6v-1M-7 3.6v1M6 -3.6v-1M6 3.6v1" />
        </>
      );
  }
}

interface SpotRoomProps {
  plan: Plan;
  spot: Spot;
  canSearch: boolean;
  searching: boolean;
  onSearch: () => void;
  /** Leaves the room back to the yard plan (the door at the bottom). */
  onExit: () => void;
}

/**
 * A small top-down picture of what is inside the spot: the door, the hero, furniture and equipment.
 * Hover or tap an object to read about it; the highlighted container is the real search of the spot.
 */
export function SpotRoom({ plan, spot, canSearch, searching, onSearch, onExit }: SpotRoomProps) {
  const { t } = useTranslation();
  const objects = useMemo(() => buildRoom(plan.id, spot.id), [plan.id, spot.id]);
  const [hover, setHover] = useState<number | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const mainIdx = objects.findIndex((o) => o.main);
  const shown = hover ?? picked ?? mainIdx;
  const current = objects[shown];

  // Things lying on the floor next to the opened container: one mark per kind of loot that was found.
  const results = spot.results ?? [];
  const found =
    spot.searched && mainIdx >= 0
      ? results.flatMap((r) => [...(r.deltas.coupons && r.deltas.coupons > 0 ? ['coupons'] : []), ...(r.deltas.items ?? []).filter((i) => i.qty > 0).map((i) => i.id)]).slice(0, 5)
      : [];

  const activate = (i: number) => setPicked(i);
  const onKey = (e: KeyboardEvent<SVGGElement>, i: number) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      activate(i);
    }
  };

  const status = current.main
    ? spot.searched
      ? t('room.mainOpen')
      : searching
        ? t('plan.searching')
        : canSearch
          ? t('room.mainHint')
          : t('room.mainBlocked')
    : CONTAINERS.has(current.kind)
      ? t('room.empty')
      : null;
  const showSearch = current.main && !spot.searched && !searching;

  return (
    <div className={s.room}>
      <svg className={s.roomSvg} viewBox="0 0 100 64" role="group" aria-label={t('room.title')}>
        <defs>
          <pattern id="room-tiles" width="8" height="8" patternUnits="userSpaceOnUse">
            <path d="M8 0H0V8" fill="none" stroke="#c9c8b0" strokeOpacity="0.07" strokeWidth="0.25" />
          </pattern>
          <pattern id="room-concrete" width="50" height="50" patternUnits="userSpaceOnUse">
            <image href="/art/textures/concrete.webp" width="50" height="50" preserveAspectRatio="none" />
          </pattern>
          <pattern id="room-wood" width="50" height="50" patternUnits="userSpaceOnUse">
            <image href="/art/textures/wood-floor.webp" width="50" height="50" preserveAspectRatio="none" />
          </pattern>
        </defs>
        <rect width="100" height="64" className={s.roomFloor} style={{ fill: `url(#room-${plan.type === 'hub' || plan.type === 'wild' ? 'wood' : 'concrete'})` }} />
        <rect width="100" height="64" fill="url(#room-tiles)" />
        <path className={s.roomWall} d="M2 2H98V62H56M44 62H2V2" />
        <g
          className={s.roomExit}
          role="button"
          tabIndex={0}
          aria-label={t('room.exit')}
          onClick={onExit}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onExit();
            }
          }}
        >
          <title>{t('room.exit')}</title>
          <rect className={s.roomHit} x="40" y="54" width="20" height="10" />
          <path className={s.roomDoor} d="M44 62H56" />
          <path className={s.roomDoorArc} d="M44 62a12 12 0 0 1 12 -12" />
        </g>

        {objects.map((o, i) => {
          const open = o.main && spot.searched;
          const cls = cx(s.roomObj, o.main && s.roomMain, open && s.roomOpen, shown === i && s.roomOn);
          return (
            <g
              key={`${o.kind}${i}`}
              className={cls}
              transform={`translate(${o.x} ${o.y})`}
              role="button"
              tabIndex={0}
              aria-label={`${t(`room.obj.${o.kind}`)}. ${t(`room.look.${o.kind}`)}`}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
              onClick={() => activate(i)}
              onKeyDown={(e) => onKey(e, i)}
            >
              <title>{t(`room.obj.${o.kind}`)}</title>
              <circle className={s.roomHit} r="8" />
              <Glyph kind={o.kind} open={open} />
            </g>
          );
        })}

        {found.map((_, i) => {
          const m = objects[mainIdx];
          return <path key={`loot${i}`} className={s.roomLoot} d={`M${m.x - 6 + i * 3} ${m.y + 8}l1 -1.4l1 1.4l-1 1.4z`} />;
        })}

        <g className={s.roomHero} transform="translate(50 54)">
          <circle r="2.6" />
          <path d="M0 -2.6v-2.4M-1.4 -3.6l1.4 -1.4l1.4 1.4" />
        </g>
        <text className={s.roomLabel} x="50" y="48.6" textAnchor="middle">
          {t('room.you')}
        </text>
      </svg>
      <div className={s.roomInfo} aria-live="polite">
        <b>{t(`room.obj.${current.kind}`)}</b>
        <span>{t(`room.look.${current.kind}`)}</span>
        {status && <em className={spot.searched ? s.roomDone : s.roomTodo}>{status}</em>}
        {showSearch && (
          <button type="button" className={cx(ui.btn, ui.btnPrimary, s.roomSearch)} disabled={!canSearch} onClick={onSearch}>
            {t('plan.search')}
          </button>
        )}
      </div>
    </div>
  );
}
