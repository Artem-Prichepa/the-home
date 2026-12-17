import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  catalogIndex,
  CELL_PX,
  containerIndex,
  deriveGrid,
  footprint,
  objectCells,
  type BattleMap,
  type CellInfo,
  type ContainerDef,
  type MapObject,
  type Point,
  type Rot,
} from '../../../server/src/battlemap/core';
import { api, type BattleCatalogResponse, type DomainEvent, type ExplorationView, type PublicMap, type RunView } from '../api';
import { BattleMapView, RoofLayer } from '../battle/BattleMapView';
import { rarityTextClass } from '../components/classMaps';
import { cx } from '../cx';
import { ItemIcon } from '../components/ItemIcon';
import { Btn, Panel } from '../components/ui';
import { decodeCells, fogPaths } from '../explore/fog';
import { useGame } from '../gameContext';
import ui from '../components/ui.module.css';
import s from './ExploreView.module.css';

type Battle = NonNullable<RunView['battle']>;
type Seen = ExplorationView['containers'][number];
type Lockish = { locked: boolean; methods: string[]; closed?: string[] };

/** What the player has clicked on and sees the actions of. */
type Target = { kind: 'enemy'; uid: string } | { kind: 'container'; id: string } | { kind: 'door'; index: number } | { kind: 'portal'; id: string };

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const inside = (r: Rect, c: Point): boolean => c.x >= r.x && c.x < r.x + r.w && c.y >= r.y && c.y < r.y + r.h;

type Approach = { kind: 'near' } | { kind: 'go'; x: number; y: number } | { kind: 'none' };

/**
 * The nearest free cell next to a rectangle (a container, a door, an enemy), by the shortest walk from `from`.
 * As on the server, the cell must be explored and the way never goes through a visible enemy (`enemies`, cell indices).
 */
function nearestApproach(grid: CellInfo[][], from: Point, rect: Rect, explored: Set<number>, enemies: Set<number>): Approach {
  const touches = (x: number, y: number): boolean =>
    ((x >= rect.x && x < rect.x + rect.w) && (y === rect.y - 1 || y === rect.y + rect.h)) ||
    ((y >= rect.y && y < rect.y + rect.h) && (x === rect.x - 1 || x === rect.x + rect.w));
  if (touches(from.x, from.y)) return { kind: 'near' };
  const h = grid.length;
  const w = grid[0]?.length ?? 0;
  const seen = new Uint8Array(w * h);
  const queue: Point[] = [{ x: from.x, y: from.y }];
  seen[from.y * w + from.x] = 1;
  for (let i = 0; i < queue.length; i += 1) {
    const c = queue[i];
    if (touches(c.x, c.y) && explored.has(c.y * w + c.x)) return { kind: 'go', x: c.x, y: c.y };
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const x = c.x + dx;
      const y = c.y + dy;
      if (x < 0 || y < 0 || x >= w || y >= h || seen[y * w + x] || !grid[y][x].passable || enemies.has(y * w + x)) continue;
      seen[y * w + x] = 1;
      queue.push({ x, y });
    }
  }
  return { kind: 'none' };
}

// The catalogs and the maps never change during a session: one request each.
let catalogRequest: Promise<BattleCatalogResponse> | null = null;
const loadCatalog = (): Promise<BattleCatalogResponse> => {
  if (!catalogRequest) {
    catalogRequest = api<BattleCatalogResponse>('GET', '/battlemap-catalog').catch((e: unknown) => {
      catalogRequest = null;
      throw e;
    });
  }
  return catalogRequest;
};
const mapCache = new Map<string, PublicMap>();

/** Whether each object of the map is open now (undefined: as the map has it), in the battle or on the walk. */
function openStates(pub: PublicMap, view: ExplorationView | null, battle: Battle | undefined): (boolean | undefined)[] {
  const live = view && view.mapId === pub.id ? view : null;
  return pub.objects.map((o, i) => (battle ? battle.open[String(i)] : live?.state.objects[o.uid ?? String(i)]?.open));
}

/** The map to draw: the public map with the doors as they are now (and no enemy spawns: they are not shown). */
function drawnMap(pub: PublicMap, states: (boolean | undefined)[]): BattleMap {
  return {
    ...pub,
    objects: pub.objects.map((o, i): MapObject => (states[i] === undefined ? o : { ...o, open: states[i] })),
    zones: { ...pub.zones, enemySpawn: [] },
  };
}

/** Index of the door, window or gate on a cell (closed or open), or -1. */
function doorAt(map: BattleMap, catalog: ReturnType<typeof catalogIndex>, cell: Point): number {
  for (let i = map.objects.length - 1; i >= 0; i--) {
    const obj = map.objects[i];
    const def = catalog.objects.get(obj.id);
    if (def?.openable && objectCells(obj, def).some((c) => c.x === cell.x && c.y === cell.y)) return i;
  }
  return -1;
}

function sprite(c: { id: string; type: string; x: number; y: number; rot: Rot }, def: ContainerDef | undefined, opened: boolean) {
  const left = c.x * CELL_PX;
  const top = c.y * CELL_PX;
  if (!def) return <rect key={c.id} x={left + 8} y={top + 8} width={CELL_PX - 16} height={CELL_PX - 16} fill="#6b5a3a" />;
  const { w, h } = footprint(def, c.rot);
  const bw = def.footprint.w * CELL_PX;
  const bh = def.footprint.h * CELL_PX;
  return (
    <g key={c.id} transform={`translate(${left + (w * CELL_PX) / 2} ${top + (h * CELL_PX) / 2}) rotate(${c.rot})`}>
      <rect x={-bw / 2 + 6} y={-bh / 2 + 6} width={bw - 12} height={bh - 12} rx={4} fill="#6b5a3a" fillOpacity={0.45} />
      <image href={opened ? def.openSprite : def.sprite} x={-bw / 2} y={-bh / 2} width={bw} height={bh} preserveAspectRatio="none" />
    </g>
  );
}

/** True on a phone or a small window: the battle controls then sit on the map itself. */
function useNarrow(): boolean {
  const q = '(max-width: 860px)';
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setNarrow(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return narrow;
}

export function ExploreView() {
  const { t } = useTranslation();
  const { run, foes, items, act, explore, busy, reload } = useGame();
  const [catalog, setCatalog] = useState<BattleCatalogResponse | null>(null);
  const [pub, setPub] = useState<PublicMap | null>(null);
  const [view, setView] = useState<ExplorationView | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  // A phone starts zoomed out: more of the map fits beside the dock and the vitals.
  const [scale, setScale] = useState(() => (typeof window !== 'undefined' && window.matchMedia('(max-width: 860px)').matches ? 0.4 : 0.6));
  // The attack variant (a weapon id or `fist`): kept between turns and fights; absent or gone, the first option.
  const [variantId, setVariantId] = useState<string | null>(null);
  const narrow = useNarrow();
  const [foeId, setFoeId] = useState<string | null>(null);
  // The member of a standoff group to kill from ambush.
  const [ambushUid, setAmbushUid] = useState<string | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const viewportRef = useRef<HTMLDivElement>(null);
  // Bumped by every action: an older poll answer that arrives after an action must not overwrite its newer state.
  const seq = useRef(0);

  const runId = run?.id;
  const mapId = run?.exploration?.mapId;
  const battle = run?.battle;
  const inBattle = !!battle;

  useEffect(() => {
    let alive = true;
    loadCatalog()
      .then((c) => alive && setCatalog(c))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [attempt]);

  useEffect(() => {
    if (!runId || !mapId) return;
    const cached = mapCache.get(mapId);
    if (cached) {
      setPub(cached);
      return;
    }
    let alive = true;
    api<{ map: PublicMap }>('GET', `/runs/${runId}/exploration/map`)
      .then((r) => {
        mapCache.set(mapId, r.map);
        if (alive) setPub(r.map);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [runId, mapId, attempt]);

  const refresh = useCallback(async () => {
    if (!runId) return;
    const mine = seq.current;
    try {
      const r = await api<{ exploration: ExplorationView | null }>('GET', `/runs/${runId}/exploration`);
      if (r.exploration && mine === seq.current) setView(r.exploration);
    } catch {
      // The next poll tries again.
    }
  }, [runId]);

  // The world goes on while the player stands still (enemies walk their routes): poll the map's state.
  useEffect(() => {
    void refresh();
  }, [refresh, mapId, inBattle]);
  useEffect(() => {
    if (inBattle) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [refresh, inBattle]);

  const catalogIdx = useMemo(() => (catalog?.catalog ? catalogIndex(catalog.catalog) : null), [catalog]);
  const containerDefs = useMemo(() => (catalog?.containers ? containerIndex(catalog.containers) : new Map<string, ContainerDef>()), [catalog]);

  const states = pub && pub.id === mapId ? openStates(pub, view, battle) : [];
  const statesKey = states.map((v) => (v === undefined ? '-' : v ? '1' : '0')).join('');
  const map = useMemo<BattleMap | null>(
    () => (pub && pub.id === mapId ? drawnMap(pub, states) : null),
    // `states` is rebuilt on every render; `statesKey` says when it really changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pub, mapId, statesKey],
  );
  const grid = useMemo(() => (map && catalog?.catalog ? deriveGrid(map, catalog.catalog, catalog.containers ?? undefined) : null), [map, catalog]);
  // In a fight the fog comes with the fight (the hero's moves there lift it too), else with the exploration view.
  const sight = battle && map && battle.mapId === map.id ? battle : view && map && view.mapId === map.id ? view : null;
  const fogExplored = sight?.explored;
  const fogVisible = sight?.visible;
  const fog = useMemo(
    () => (map && fogExplored !== undefined && fogVisible !== undefined ? fogPaths(fogExplored, fogVisible, map.width, map.height, CELL_PX) : null),
    [fogExplored, fogVisible, map],
  );

  const heroCell: Point | null = battle ? (battle.combatants.find((c) => c.side === 'hero') ?? null) : (view?.player ?? null);
  const hx = heroCell?.x;
  const hy = heroCell?.y;
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || hx === undefined || hy === undefined) return;
    el.scrollTo({ left: (hx + 0.5) * CELL_PX * scale - el.clientWidth / 2, top: (hy + 0.5) * CELL_PX * scale - el.clientHeight / 2, behavior: 'smooth' });
  }, [hx, hy, scale]);

  // A fight on a small screen: zoom so that the hero and every enemy are in view; the "fit" button repeats it.
  const fitFoes = useCallback(() => {
    const el = viewportRef.current;
    if (!el || !battle) return;
    const hero = battle.combatants.find((c) => c.side === 'hero');
    if (!hero) return;
    let dx = 2;
    let dy = 2;
    for (const c of battle.combatants) {
      if (c.side !== 'enemy' || c.hp <= 0) continue;
      dx = Math.max(dx, Math.abs(c.x - hero.x) + 2);
      dy = Math.max(dy, Math.abs(c.y - hero.y) + 2);
    }
    const next = Math.min(el.clientWidth / (2 * dx * CELL_PX), el.clientHeight / (2 * dy * CELL_PX));
    setScale(Math.max(0.3, Math.min(1, +next.toFixed(2))));
  }, [battle]);
  useEffect(() => {
    if (inBattle) fitFoes();
    // Only when a fight starts or ends: a later zoom by hand must not be taken back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inBattle]);

  const itemName = useCallback((id: string) => t(`items.${id}.name`, { defaultValue: id }), [t]);
  const enemyName = useCallback((id: string) => t(`enemies.${id}`, { defaultValue: id }), [t]);

  const notesOf = useCallback(
    (events: DomainEvent[]): string[] =>
      events.flatMap((e): string[] => {
        const d = e.data;
        switch (e.type) {
          case 'LockAttempted':
            if (d.unlocked === true) return [t('explore.result.unlocked')];
            if (d.interrupted === true) return [t('explore.result.unlockInterrupted')];
            return [t(d.degree === 'crit_failure' ? 'explore.result.unlockClosed' : 'explore.result.unlockFailed')];
          case 'ContainerSearched':
            return [t(d.interrupted === true ? 'explore.result.searchInterrupted' : 'explore.result.searched', { n: Number(d.found ?? 0) })];
          case 'ItemsTaken': {
            const list = Array.isArray(d.items) ? (d.items as { id: string; qty: number }[]) : [];
            return [t('explore.result.taken', { items: list.map((i) => `${itemName(i.id)} ×${i.qty}`).join(', ') })];
          }
          case 'ObjectToggled':
            return [t(d.open === true ? 'explore.result.doorOpened' : 'explore.result.doorClosed')];
          case 'MapEntered':
            return [t('explore.result.arrived')];
          case 'StandoffTalk':
            return [t(d.degree === 'crit_success' ? 'explore.standoff.left' : d.degree === 'success' ? 'explore.standoff.talked' : 'explore.standoff.failed')];
          default:
            return [];
        }
      }),
    [t, itemName],
  );

  /** One exploration action: the answer's map state replaces ours, what happened is written under the map. */
  const doExplore = useCallback(
    async (path: string, body: unknown): Promise<boolean> => {
      seq.current += 1;
      const res = await explore(path, body);
      if (!res) return false;
      seq.current += 1;
      if (res.exploration) setView(res.exploration);
      const lines = notesOf(res.events);
      if (lines.length) setNotes((cur) => [...lines, ...cur].slice(0, 6));
      return true;
    },
    [explore, notesOf],
  );

  if (!run) return null;

  if (failed || !catalogIdx || !map || !catalog?.catalog) {
    return (
      <div className={ui.gridMain}>
        <Panel title={t('explore.title')}>
          <p className={ui.dim} role="status">
            {failed ? t('explore.loadFailed') : t('explore.loading')}
          </p>
          {failed && (
            <Btn
              onClick={() => {
                setFailed(false);
                setAttempt((n) => n + 1);
                reload();
              }}
            >
              {t('explore.retry')}
            </Btn>
          )}
        </Panel>
      </div>
    );
  }
  const catalogDefs = catalogIdx;

  // ---------- what is on the map ----------
  const seenById = new Map<string, Seen>((view?.containers ?? []).map((c) => [c.id, c]));
  const known = new Set((map.containers ?? []).map((c) => c.id));
  const placed = [
    ...(map.containers ?? []).map((c) => ({ id: c.id, type: c.type, x: c.x, y: c.y, rot: c.rot })),
    // Corpses of killed enemies are containers of the run, not of the map.
    ...(view?.containers ?? []).filter((c) => !known.has(c.id)).map((c) => ({ id: c.id, type: c.type, x: c.x, y: c.y, rot: c.rot })),
  ];
  const doorOpen = (index: number): boolean => (states[index] ?? map.objects[index]?.open) === true;
  const lockOfDoor = (index: number) => {
    const o = map.objects[index];
    return view?.locks.find((l) => l.objectRef === (o?.uid ?? index));
  };

  const myTurn = !!battle && battle.status === 'active' && battle.turn === 'hero';
  // Mercenaries that stopped the hero: until the answer the map takes no other action.
  const standoff = !battle ? (view?.standoff ?? null) : null;
  const ambushTarget = standoff ? (standoff.enemies.find((e) => e.uid === ambushUid) ?? (standoff.enemies.length === 1 ? standoff.enemies[0] : null)) : null;

  // ---------- clicks ----------
  const onCell = (cell: Point) => {
    if (standoff) {
      // Only picking whom to strike first.
      const foe = standoff.enemies.find((e) => e.x === cell.x && e.y === cell.y);
      if (foe) setAmbushUid(foe.uid);
      return;
    }
    if (battle) {
      if (!myTurn || busy) return;
      const foe = battle.combatants.find((c) => c.side === 'enemy' && c.x === cell.x && c.y === cell.y);
      if (foe) return setFoeId(foe.id);
      const door = doorAt(map, catalogDefs, cell);
      if (door >= 0 && !doorOpen(door)) return void act('combat', { action: 'openObject', object: door });
      // A portal is picked as in exploration: its panel offers the way to it and the escape through it.
      const exit = view?.portals.find((p) => inside(p, cell));
      if (exit) return setTarget({ kind: 'portal', id: exit.id });
      return void act('combat', { action: 'move', x: cell.x, y: cell.y });
    }
    if (!view || busy) return;
    const enemy = view.enemies.find((e) => e.x === cell.x && e.y === cell.y);
    if (enemy) return setTarget({ kind: 'enemy', uid: enemy.uid });
    const container = view.containers.find((c) => inside(c, cell));
    if (container) return setTarget({ kind: 'container', id: container.id });
    const portal = view.portals.find((p) => inside(p, cell));
    if (portal) return setTarget({ kind: 'portal', id: portal.id });
    const door = doorAt(map, catalogDefs, cell);
    if (door >= 0 && !doorOpen(door)) return setTarget({ kind: 'door', index: door });
    setTarget(null);
    void doExplore('move', { x: cell.x, y: cell.y });
  };

  // ---------- the panel of what is selected ----------
  const unlockButtons = (lock: Lockish, type: 'container' | 'door' | 'portal', id: string | number) => (
    <div className={s.group}>
      <p className={ui.dim}>
        {t('explore.locked')}. {t('explore.lockedBy')}:
      </p>
      <div className={s.buttons}>
        {lock.methods.map((m) => (
          <Btn key={m} disabled={busy} onClick={() => void doExplore('unlock', { target: { type, id }, method: m })}>
            {t(`explore.method.${m}`)}
          </Btn>
        ))}
      </div>
      {!!lock.closed?.length && (
        <p className={ui.dim}>
          {t('explore.closedMethods')}: {lock.closed.map((m) => t(`explore.method.${m}`)).join(', ')}
        </p>
      )}
    </div>
  );

  const targetRect = ((): Rect | null => {
    if (!view || !target) return null;
    if (target.kind === 'enemy') {
      const e = view.enemies.find((x) => x.uid === target.uid);
      return e ? { x: e.x, y: e.y, w: 1, h: 1 } : null;
    }
    if (target.kind === 'container') return seenById.get(target.id) ?? null;
    if (target.kind === 'portal') return view.portals.find((p) => p.id === target.id) ?? null;
    const obj = map.objects[target.index];
    const def = obj && catalogDefs.objects.get(obj.id);
    if (!obj || !def) return null;
    const { w, h } = footprint(def, obj.rot);
    return { x: obj.x, y: obj.y, w, h };
  })();

  const targetPanel = () => {
    if (!view || !target || !targetRect) return null;
    const step: Approach = grid
      ? nearestApproach(
          grid,
          view.player,
          targetRect,
          decodeCells(view.explored, map.width, map.height),
          new Set(view.enemies.map((e) => e.y * map.width + e.x)),
        )
      : { kind: 'none' };
    const approachBtn = (
      <Btn
        disabled={busy || step.kind !== 'go'}
        title={step.kind === 'near' ? t('explore.near') : step.kind === 'none' ? t('explore.noApproach') : undefined}
        onClick={() => step.kind === 'go' && void doExplore('move', { x: step.x, y: step.y })}
      >
        {t('explore.walk')}
      </Btn>
    );
    if (target.kind === 'enemy') {
      const e = view.enemies.find((x) => x.uid === target.uid);
      if (!e) return null;
      return (
        <Panel title={enemyName(e.type)}>
          <p className={ui.dim}>
            {t(`explore.enemy.behavior.${e.behavior}`)}
            {e.alerted && ` · ${t('explore.enemy.alerted')}`}
          </p>
          <div className={s.buttons}>
            {approachBtn}
            <Btn primary danger disabled={busy} onClick={() => void doExplore('engage', { enemyUid: e.uid })}>
              {t('explore.enemy.attack')}
            </Btn>
          </div>
        </Panel>
      );
    }
    if (target.kind === 'container') {
      const c = seenById.get(target.id);
      if (!c) return null;
      const def = containerDefs.get(c.type);
      return (
        <Panel title={t(`explore.containers.${c.type}`, { defaultValue: def?.label ?? c.type })}>
          <div className={s.buttons}>{approachBtn}</div>
          {c.locked ? (
            unlockButtons(c, 'container', c.id)
          ) : (
            <div className={s.group}>
              <p className={ui.dim}>
                {c.searched === null ? t('explore.container.notSearched') : c.exhausted ? t('explore.container.exhausted') : t('explore.container.partly')}
              </p>
              <div className={s.buttons}>
                <Btn disabled={busy || c.exhausted} title={t('explore.container.quickTip')} onClick={() => void doExplore('search', { containerId: c.id, mode: 'quick' })}>
                  {t('explore.container.quick')}
                </Btn>
                <Btn primary disabled={busy || c.exhausted} title={t('explore.container.normalTip')} onClick={() => void doExplore('search', { containerId: c.id, mode: 'normal' })}>
                  {t('explore.container.normal')}
                </Btn>
              </div>
              {c.searched !== null && (
                <>
                  <h3>{t('explore.container.found')}</h3>
                  {c.items.length === 0 && <p className={ui.dim}>{t('explore.container.nothing')}</p>}
                  <ul className={s.loot}>
                    {c.items.map((it) => (
                      <li key={it.index}>
                        <span className={rarityTextClass[it.rarity as keyof typeof rarityTextClass]}>
                          {itemName(it.itemId)} ×{it.qty}
                        </span>
                        <Btn small disabled={busy} onClick={() => void doExplore('take', { containerId: c.id, index: it.index })}>
                          {t('explore.container.take')}
                        </Btn>
                      </li>
                    ))}
                  </ul>
                  {c.items.length > 1 && (
                    <Btn disabled={busy} onClick={() => void doExplore('take', { containerId: c.id, all: true })}>
                      {t('explore.container.takeAll')}
                    </Btn>
                  )}
                </>
              )}
            </div>
          )}
        </Panel>
      );
    }
    if (target.kind === 'portal') {
      const p = view.portals.find((x) => x.id === target.id);
      if (!p) return null;
      const portalSeen = decodeCells(sight?.explored ?? view.explored, map.width, map.height).has(p.y * map.width + p.x);
      if (battle) {
        // In a fight: walk there with the battle's own moves, then run through it (a locked one stays shut).
        const hero = heroFighter;
        const near = !!hero && Math.max(Math.max(p.x - hero.x, 0, hero.x - (p.x + p.w - 1)), Math.max(p.y - hero.y, 0, hero.y - (p.y + p.h - 1))) <= 1;
        return (
          <Panel title={p.label ?? t('explore.portal.title')}>
            {p.to.map === '$zone' && <p className={ui.dim}>{t('explore.portal.toZone')}</p>}
            {p.locked && <p className={ui.dim}>{t('explore.locked')}</p>}
            <div className={s.buttons}>
              <Btn
                disabled={busy || !myTurn || !portalSeen}
                title={portalSeen ? undefined : t('explore.noApproach')}
                onClick={() => void act('combat', { action: 'move', x: p.x, y: p.y })}
              >
                {t('explore.walk')}
              </Btn>
              <Btn
                primary
                disabled={busy || !myTurn || p.locked || !near || battle.actionsLeft < 1}
                title={near ? undefined : t('explore.battle.escapeFar')}
                onClick={() => {
                  setTarget(null);
                  void act('combat', { action: 'escape', portalId: p.id });
                }}
              >
                {t('explore.battle.escape')}
              </Btn>
            </div>
          </Panel>
        );
      }
      return (
        <Panel title={p.label ?? t('explore.portal.title')}>
          {p.to.map === '$zone' && <p className={ui.dim}>{t('explore.portal.toZone')}</p>}
          {p.locked ? (
            unlockButtons(p, 'portal', p.id)
          ) : (
            <div className={s.buttons}>
              <Btn
                disabled={busy || !portalSeen}
                title={portalSeen ? undefined : t('explore.noApproach')}
                onClick={() => void doExplore('move', { x: p.x, y: p.y })}
              >
                {t('explore.walk')}
              </Btn>
              <Btn primary disabled={busy} onClick={() => void doExplore('portal', { portalId: p.id })}>
                {t('explore.portal.use')}
              </Btn>
            </div>
          )}
        </Panel>
      );
    }
    const obj = map.objects[target.index];
    const lock = lockOfDoor(target.index);
    const open = doorOpen(target.index);
    const ref = obj?.uid ?? target.index;
    return (
      <Panel title={t('explore.door.title')}>
        <p className={ui.dim}>{open ? t('explore.door.opened') : t('explore.door.closed')}</p>
        <div className={s.buttons}>{approachBtn}</div>
        {lock?.locked ? (
          unlockButtons(lock, 'door', ref)
        ) : (
          <Btn primary disabled={busy} onClick={() => void doExplore('toggle', { objectRef: ref })}>
            {open ? t('explore.door.close') : t('explore.door.open')}
          </Btn>
        )}
      </Panel>
    );
  };

  // ---------- the panel of a battle ----------
  // The fallen are no longer among the combatants: their names come from the memory of the fight.
  const nameOf = (who: string) => {
    if (who === 'hero') return t('explore.battle.hero');
    const templateId = foes?.templates[who];
    return templateId ? enemyName(templateId) : t('explore.battle.unseenFoe');
  };
  const logLine = (l: Battle['log'][number]): string | null => {
    switch (l.kind) {
      case 'attack':
        return t(l.killed ? 'explore.battle.kill' : 'explore.battle.hit', {
          who: nameOf(l.who),
          target: nameOf(l.target),
          via:
            (!l.weapon ? '' : l.weapon === 'fist' ? t('explore.battle.viaFist') : t('explore.battle.via', { name: itemName(l.weapon) })) +
            (l.free ? t('explore.battle.freeBlow') : ''),
          degree: t(`degree.${l.roll.degree}`),
          d20: l.roll.d20,
          total: l.roll.total,
          dc: l.roll.target,
          dmg: l.roll.damage ? t('explore.battle.dmg', { n: l.roll.damage }) : '',
        });
      case 'sneak':
        return t('explore.battle.sneak', {
          who: nameOf(l.who),
          target: nameOf(l.target),
          via: l.weapon === 'fist' ? t('explore.battle.viaFist') : t('explore.battle.via', { name: itemName(l.weapon) }),
        });
      case 'move':
        return t('explore.battle.move', { who: nameOf(l.who) });
      case 'item':
        return t('explore.battle.item', { who: nameOf(l.who), item: itemName(l.item) });
      case 'object':
        return t('explore.battle.object', { who: nameOf(l.who) });
      case 'block':
        return t('explore.battle.blockLog');
      case 'escape':
        return t('explore.battle.escapeLog');
      default:
        return null;
    }
  };

  const liveFoes = battle ? battle.combatants.filter((c) => c.side === 'enemy' && c.hp > 0) : [];
  // The foe the finger touched; with a single enemy left it is the target without a touch.
  const chosenFoe = liveFoes.find((c) => c.id === foeId) ?? (liveFoes.length === 1 ? liveFoes[0] : null);
  const heroFighter = battle?.combatants.find((c) => c.side === 'hero') ?? null;

  // The attack variants (equipped weapon, the bag, a fist); a chosen firearm gets a "reload" button for its ammo.
  const variants = battle?.attackOptions ?? [];
  const variant = variants.find((o) => o.id === variantId) ?? variants[0] ?? null;
  const variantLabel = (o: (typeof variants)[number]) =>
    o.kind === 'fist' ? t('explore.battle.fist') : t(o.kind === 'ranged' ? 'explore.battle.shot' : 'explore.battle.blow', { name: itemName(o.id) });
  const bagCount = (id: string) => (run.inventory ?? []).find((i) => i.id === id)?.qty ?? 0;
  const reloadAmmo = variant?.kind === 'ranged' ? (variant.ammo ?? null) : null;
  const ammoHave = reloadAmmo ? bagCount(reloadAmmo) : 0;
  const loaded = variant?.loaded ?? 0;
  // Why the chosen firearm cannot shoot now (other variants stay available).
  const ammoBlock = reloadAmmo && loaded < 1 ? (ammoHave < 1 ? t('explore.battle.noAmmo') : t('explore.battle.needReload')) : null;
  const heals = (run.inventory ?? []).filter((i) => (items.get(i.id)?.heal ?? 0) > 0);
  const logLines = battle
    ? battle.log
        .slice(-12)
        .map(logLine)
        .filter((x): x is string => x !== null)
        .reverse()
    : [];

  // The turn at a glance: whose it is, and one orange pip for every action still left.
  const actionsMax = Math.max(3, (battle as { actionsMax?: number } | null)?.actionsMax ?? 0, battle?.actionsLeft ?? 0);
  const outOfActions = !!battle && myTurn && battle.actionsLeft < 1;
  const battleStatus = battle && (
    <div className={s.turnRow}>
      <span>{t('explore.battle.round', { n: battle.round })}</span>
      <b className={myTurn ? s.turnMine : s.turnTheirs}>{myTurn ? t('explore.battle.yourTurn') : t('explore.battle.enemyTurn')}</b>
      <span className={s.pips} role="img" aria-label={t('explore.battle.actions', { n: battle.actionsLeft })} title={t('explore.battle.actions', { n: battle.actionsLeft })}>
        {Array.from({ length: actionsMax }, (_, i) => (
          <i key={i} className={i < battle.actionsLeft ? s.pipOn : s.pipOff} />
        ))}
      </span>
      {heroFighter?.blocking && <span>{t('explore.battle.blocking')}</span>}
    </div>
  );

  const battleControls = battle && (
    <>
      {outOfActions && <p className={s.endHint}>{t('explore.battle.noActions')}</p>}
      {variants.length > 1 && (
        <div className={s.buttons} role="radiogroup" aria-label={t('explore.battle.variants')}>
          {variants.map((o) => (
            <Btn key={o.id} small role="radio" aria-checked={o.id === variant?.id} primary={o.id === variant?.id} onClick={() => setVariantId(o.id)}>
              {variantLabel(o)}
            </Btn>
          ))}
        </div>
      )}
      {chosenFoe && (
        <div className={s.foeCard}>
          <img
            key={chosenFoe.templateId}
            className={s.foePortrait}
            src={`/art/enemies/${chosenFoe.templateId}-portrait.webp`}
            alt=""
            width={48}
            height={48}
            onError={(e) => { e.currentTarget.style.display = 'none'; }}
          />
          <div>
            <b>{enemyName(chosenFoe.templateId)}</b>
            <div className={ui.dim}>{chosenFoe.hp}/{chosenFoe.maxHp}</div>
          </div>
        </div>
      )}
      <div className={s.buttons}>
        <div className={s.attackCol}>
          <Btn
            primary
            danger
            disabled={busy || !myTurn || battle.actionsLeft < 1 || !chosenFoe || !variant || !!ammoBlock}
            onClick={() => chosenFoe && variant && void act('combat', { action: 'attack', target: chosenFoe.id, weaponId: variant.id })}
          >
            {chosenFoe ? t('explore.battle.attackFoe', { name: enemyName(chosenFoe.templateId) }) : t('explore.battle.pickFoe')}
          </Btn>
          {reloadAmmo && <small className={ui.dim}>{ammoBlock ?? t('explore.battle.loaded', { n: loaded })}</small>}
        </div>
        {reloadAmmo && (
          <Btn disabled={busy || !myTurn || battle.actionsLeft < 1 || ammoHave < 1} onClick={() => void act('combat', { action: 'useItem', itemId: reloadAmmo })}>
            {t('explore.battle.reload')}
          </Btn>
        )}
        <Btn disabled={busy || !myTurn || battle.actionsLeft < 1 || !!heroFighter?.blocking} onClick={() => void act('combat', { action: 'block' })}>
          {t('explore.battle.block')}
        </Btn>
        <Btn primary className={outOfActions ? s.pulse : undefined} disabled={busy || !myTurn} onClick={() => void act('combat', { action: 'endTurn' })}>
          {t('explore.battle.endTurn')}
        </Btn>
      </div>
      {heals.length > 0 && (
        <div className={s.buttons}>
          {heals.map((i) => (
            <Btn key={i.id} small disabled={busy || !myTurn || battle.actionsLeft < 1} onClick={() => void act('combat', { action: 'useItem', itemId: i.id })}>
              {t('explore.battle.useItem', { item: itemName(i.id), n: i.qty })}
            </Btn>
          ))}
        </div>
      )}
    </>
  );

  // A wide screen: the panel beside the map. A narrow one: a dock on the map and the log in a sheet over it.
  const battlePanel = () =>
    battle &&
    !narrow && (
      <Panel title={t('explore.battle.title')} accent="danger">
        {battleStatus}
        {battleControls}
        <p className={ui.dim}>{myTurn ? t('explore.battle.hint') : t('explore.battle.waiting')}</p>
        <h3>{t('explore.battle.log')}</h3>
        <ul className={s.log}>
          {logLines.slice(0, 10).map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      </Panel>
    );

  const battleDock = battle && narrow ? <div className={s.dock}>{battleControls}</div> : null;

  // "Oh, stop!": the mercenaries, whom to strike first, and the three answers.
  const standoffPanel = standoff && (
    <Panel title={t('explore.standoff.title')} accent="danger">
      <p role="alert">{t('explore.standoff.text', { n: standoff.enemies.length })}</p>
      {standoff.enemies.length > 1 && <p className={ui.dim}>{t('explore.standoff.pick')}</p>}
      <div className={s.buttons} role="radiogroup" aria-label={t('explore.standoff.pick')}>
        {standoff.enemies.map((e) => (
          <Btn key={e.uid} small role="radio" aria-checked={e.uid === ambushTarget?.uid} primary={e.uid === ambushTarget?.uid} onClick={() => setAmbushUid(e.uid)}>
            {enemyName(e.type)}
          </Btn>
        ))}
      </div>
      <div className={s.buttons}>
        <Btn
          primary
          danger
          disabled={busy || !ambushTarget}
          onClick={() => ambushTarget && void doExplore('standoff', { choice: 'ambush', target: ambushTarget.uid })}
        >
          {ambushTarget ? t('explore.standoff.ambushOn', { name: enemyName(ambushTarget.type) }) : t('explore.standoff.ambush')}
        </Btn>
        <Btn disabled={busy} onClick={() => void doExplore('standoff', { choice: 'talk' })}>
          {t('explore.standoff.talk', { dc: standoff.talkDc })}
        </Btn>
        {standoff.backPortal && (
          <Btn disabled={busy} onClick={() => void doExplore('standoff', { choice: 'back' })}>
            {t('explore.standoff.back')}
          </Btn>
        )}
      </div>
      <p className={ui.dim}>{t('explore.standoff.busy')}</p>
    </Panel>
  );

  // ---------- drawing ----------
  const mid = (n: number) => n * CELL_PX + CELL_PX / 2;
  const classId = run.hero.classId ?? 'custom';
  /** Top-down sprites (art/characters, art/enemies); a wide one (the moth) is two cells across. */
  const spriteOf = (kind: 'hero' | 'enemy', id: string) => ({
    href: kind === 'hero' ? `/art/characters/hero-${id}-top.webp` : `/art/enemies/${id}-top.webp`,
    cells: kind === 'enemy' && id === 'nightmoth' ? 2 : 1,
  });
  const marker = (
    x: number,
    y: number,
    fill: string,
    label: string,
    key: string,
    hp?: { hp: number; max: number },
    art?: { kind: 'hero' | 'enemy'; id: string },
  ) => {
    const sp = art ? spriteOf(art.kind, art.id) : null;
    return (
    <g key={key}>
      <circle cx={mid(x)} cy={mid(y)} r={22} fill={fill} stroke="#ffffff" strokeWidth={3} />
      <text x={mid(x)} y={mid(y) + 6} fontSize={18} fontWeight={700} textAnchor="middle" fill="#ffffff">
        {label}
      </text>
      {sp && (
        <>
          <circle cx={mid(x)} cy={mid(y)} r={26} fill="none" stroke={fill} strokeWidth={3} strokeOpacity={0.9} />
          <image
            href={sp.href}
            x={x * CELL_PX}
            y={y * CELL_PX}
            width={CELL_PX * sp.cells}
            height={CELL_PX}
            onError={(e) => e.currentTarget.setAttribute('visibility', 'hidden')}
          />
        </>
      )}
      {hp && (
        <>
          <rect x={mid(x) - 22} y={mid(y) - 32} width={44} height={6} fill="#2b0f0f" />
          <rect x={mid(x) - 22} y={mid(y) - 32} width={(44 * Math.max(0, hp.hp)) / Math.max(1, hp.max)} height={6} fill="#d9534f" />
        </>
      )}
    </g>
    );
  };
  const initial = (id: string) => enemyName(id).slice(0, 1).toUpperCase();

  const layers = (
    <>
      {placed.map((c) => sprite(c, containerDefs.get(c.type), (seenById.get(c.id)?.searched ?? null) !== null))}
      {(view?.portals ?? []).map((p) => (
        <g key={p.id} pointerEvents="none">
          <rect x={p.x * CELL_PX + 3} y={p.y * CELL_PX + 3} width={p.w * CELL_PX - 6} height={p.h * CELL_PX - 6} fill="#6fd3ff" fillOpacity={0.18} stroke="#6fd3ff" strokeWidth={3} strokeDasharray="8 6" />
          <text x={p.x * CELL_PX + 8} y={p.y * CELL_PX + 20} fontSize={14} fill="#dff6ff">
            {p.locked ? '🔒 ' : ''}
            {p.label ?? ''}
          </text>
        </g>
      ))}
      {/* Roofs over the objects and below the fog; the one the hero stands under (in a fight: the battle's cell) fades. */}
      <RoofLayer roofs={map.roofs} hero={heroCell} catalog={catalog.catalog} />
      {fog && (
        <g pointerEvents="none">
          <path d={fog.dim} fill="#050507" fillOpacity={0.55} />
          <path d={fog.dark} fill="#050507" />
        </g>
      )}
      {targetRect && (
        <rect x={targetRect.x * CELL_PX + 2} y={targetRect.y * CELL_PX + 2} width={targetRect.w * CELL_PX - 4} height={targetRect.h * CELL_PX - 4} fill="none" stroke="var(--accent)" strokeWidth={4} pointerEvents="none" />
      )}
      {battle && chosenFoe && (
        <rect x={chosenFoe.x * CELL_PX + 2} y={chosenFoe.y * CELL_PX + 2} width={CELL_PX - 4} height={CELL_PX - 4} fill="none" stroke="#ff6a5f" strokeWidth={4} pointerEvents="none" />
      )}
      <g pointerEvents="none">
        {battle ? (
          battle.combatants.map((c) =>
            marker(c.x, c.y, c.side === 'hero' ? '#2f8f7e' : '#b8433f', c.side === 'hero' ? '★' : initial(c.templateId), c.id, { hp: c.hp, max: c.maxHp }, c.side === 'hero' ? { kind: 'hero', id: classId } : { kind: 'enemy', id: c.templateId }),
          )
        ) : (
          <>
            {(view?.enemies ?? []).map((e) => marker(e.x, e.y, e.peaceful ? '#4f7fb8' : e.alerted ? '#b8433f' : '#a8842a', initial(e.type), e.uid, undefined, { kind: 'enemy', id: e.type }))}
            {/* Those who stopped the hero are shown even in the fog: they called out. */}
            {(standoff?.enemies ?? [])
              .filter((e) => !(view?.enemies ?? []).some((v) => v.uid === e.uid))
              .map((e) => marker(e.x, e.y, '#b8433f', initial(e.type), e.uid, undefined, { kind: 'enemy', id: e.type }))}
            {ambushTarget && (
              <rect x={ambushTarget.x * CELL_PX + 2} y={ambushTarget.y * CELL_PX + 2} width={CELL_PX - 4} height={CELL_PX - 4} fill="none" stroke="#ff6a5f" strokeWidth={4} />
            )}
            {view && marker(view.player.x, view.player.y, '#2f8f7e', '★', 'hero', undefined, { kind: 'hero', id: classId })}
          </>
        )}
      </g>
    </>
  );

  return (
    <div className={ui.gridMain}>
      <div className={ui.col}>
        {!battle && (run.encounter || run.scene) && (
          <Panel>
            <p className={ui.dim} role="alert">
              {t('explore.pending')}
            </p>
          </Panel>
        )}
        <Panel title={map.name}>
          <div className={s.toolbar}>
            <Btn small onClick={() => setScale((v) => Math.max(0.3, +(v - 0.15).toFixed(2)))} aria-label={t('explore.zoomOut')}>
              −
            </Btn>
            <Btn small onClick={() => setScale((v) => Math.min(1.2, +(v + 0.15).toFixed(2)))} aria-label={t('explore.zoomIn')}>
              +
            </Btn>
            {battle && (
              <Btn small onClick={fitFoes} aria-label={t('explore.fit')} title={t('explore.fit')}>
                ⤢
              </Btn>
            )}
            {heroCell && <span className={ui.dim}>{t('explore.position', { x: heroCell.x, y: heroCell.y })}</span>}
          </div>
          <div className={s.mapWrap}>
            <div className={cx(s.viewport, battle && narrow && s.viewportBattle)} ref={viewportRef}>
              <BattleMapView map={map} catalog={catalog.catalog} scale={scale} onCellClick={onCell} roofs={false}>
                {layers}
              </BattleMapView>
            </div>
            {narrow && (
              <div className={s.hud} aria-label={t('explore.vitals')}>
                <span>
                  <ItemIcon id="status_hp" size={14} /> <b className={run.hero.hp / run.hero.maxHp < 0.35 ? s.low : undefined}>{run.hero.hp}/{run.hero.maxHp}</b>
                </span>
                <span>
                  <ItemIcon id="status_hunger" size={14} /> <b className={run.resources.food <= 3 ? s.low : undefined}>{run.resources.food}</b>
                </span>
                <span>
                  <ItemIcon id="item_ammo" size={14} /> <b>{run.resources.ammo ? run.resources.ammo.count : '—'}</b>
                </span>
                <span>
                  <ItemIcon id="status_ac" size={14} /> <b>{run.hero.ac}</b>
                </span>
              </div>
            )}
            {battle && narrow && <div className={s.roundBadge}>{battleStatus}</div>}
            {outOfActions && (
              <div className={s.endBanner} role="status">
                {t('explore.battle.noActionsShort')}
              </div>
            )}
          </div>
          {battleDock}
        </Panel>
        {!narrow && notes.length > 0 && (
          <Panel>
            <ul className={s.log} role="status">
              {notes.map((n, i) => (
                <li key={`${i}-${n}`}>{n}</li>
              ))}
            </ul>
          </Panel>
        )}
      </div>
      <div className={ui.col}>
        {battle
          ? (
              <>
                {battlePanel()}
                {target?.kind === 'portal' && targetPanel()}
              </>
            )
          : (standoffPanel || targetPanel() || (
              <Panel title={t('explore.title')}>
                <p className={ui.dim}>{t('explore.hint')}</p>
              </Panel>
            ))}
      </div>
    </div>
  );
}
