import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ContentView, Kind, RunView } from '../api';
import { ItemIcon } from '../components/ItemIcon';
import { classOf, swatchKindClass, type RiskLevel } from '../components/classMaps';
import { Bar, Btn, Panel } from '../components/ui';
import { findRoute, roadKey, useDuration } from '../format';
import { useGame } from '../gameContext';
import { CampBox } from './PlaceTab';
import { cx } from '../cx';
import s from './MapTab.module.css';
import ui from '../components/ui.module.css';

const KINDS: Kind[] = ['mutants', 'mercs', 'allies'];
type Filter = Kind | 'zones' | 'risk';

// Value -> CSS-module class tables (module class names are hashed, so they cannot be built from strings).
const zoneClass: Record<Kind, string> = { mutants: s.zoneMutants, mercs: s.zoneMercs, allies: s.zoneAllies };
const dotsClass: Record<Kind, string> = { mutants: s.dotsMutants, mercs: s.dotsMercs, allies: s.dotsAllies };
const riskKindClass: Record<Kind, string> = { mutants: s.riskMutants, mercs: s.riskMercs, allies: s.riskAllies };
const riskLevelClass: Record<RiskLevel, string | undefined> = { low: undefined, medium: s.riskMedium, high: s.riskHigh };
const riskTextClass: Record<Kind, string> = { mutants: s.riskTextMutants, mercs: s.riskTextMercs, allies: s.riskTextAllies };

interface Pt {
  x: number;
  y: number;
}

const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** Small deterministic scatter so camp dots do not jump between renders. */
function ring(index: number, count: number, radius: number): Pt {
  const angle = (index / Math.max(1, count)) * Math.PI * 2 + (index % 2) * 0.4;
  const r = radius * (0.72 + 0.28 * ((index * 7) % 3) * 0.5);
  return { x: Math.cos(angle) * r, y: Math.sin(angle) * r };
}

function Danger({ value }: { value: number }) {
  return (
    <span className={s.pips} aria-label={String(value)}>
      {[1, 2, 3, 4, 5].map((i) => (
        <i key={i} className={i <= value ? s.on : undefined} />
      ))}
    </span>
  );
}

function useMapModel(run: RunView, content: ContentView) {
  return useMemo(() => {
    const pos = new Map(content.locations.map((l) => [l.id, { x: l.x, y: l.y }]));
    const world = new Map(run.world.locations.map((l) => [l.id, l]));
    const roads = new Map(run.world.roads.map((r) => [r.key, r]));
    return { pos, world, roads };
  }, [run.world, content.locations]);
}

export function MapTab() {
  const { run, content } = useGame();
  if (!run || !content) return null;
  return <MapView run={run} content={content} />;
}

function MapView({ run, content }: { run: RunView; content: ContentView }) {
  const { t } = useTranslation();
  const { act, busy } = useGame();
  const duration = useDuration();
  const [selected, setSelected] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [filters, setFilters] = useState<Record<Filter, boolean>>({ mutants: true, mercs: true, allies: true, zones: true, risk: true });
  const model = useMapModel(run, content);
  const at = (id: string): Pt => model.pos.get(id) ?? { x: 0, y: 0 };

  const running = !run.clock.paused && !run.clock.autoPause;
  const secPerMin = content.config.time.realSecondsPerMinute;
  const step = content.config.time.stepMinutes;
  const stepSeconds = (step * secPerMin) / run.clock.speed;

  const edge = run.position.edge;
  const here = run.position.locationId;
  const moving = edge !== null && run.action?.type === 'travel';
  const playerPos = edge ? lerp(at(edge.from), at(edge.to), Math.min(1, (edge.elapsed + (moving && running ? run.clock.speed : 0)) / edge.total)) : at(here);

  const target = selected && selected !== here ? selected : null;
  const route = target && !edge ? findRoute(content, here, target) : null;
  const routeEdges = new Set<string>();
  if (route) for (let i = 0; i + 1 < route.nodes.length; i++) routeEdges.add(roadKey(route.nodes[i], route.nodes[i + 1]));
  if (edge) routeEdges.add(roadKey(edge.from, edge.to));

  const routeRisks = route
    ? route.nodes.slice(0, -1).flatMap((from, i) => {
        const to = route.nodes[i + 1];
        const road = model.roads.get(roadKey(from, to));
        return (road?.segments ?? []).map((seg) => {
          // The stretch is closer to whichever end of the road it touches.
          const near = (seg.t0 + seg.t1) / 2 < 0.5 ? road?.a : road?.b;
          return { key: `${from}-${to}-${seg.kind}-${seg.t0}`, kind: seg.kind, risk: seg.risk, near: near ?? to };
        });
      })
    : [];

  const go = async (to: string) => {
    if (run.mode === 'plan' && !(await act('plan', { open: false }))) return;
    await act('travel', { to });
  };

  const sel = selected ?? here;
  const selDef = content.locations.find((l) => l.id === sel);
  const selWorld = model.world.get(sel);
  const selCamp = run.world.camps.find((c) => c.locationId === sel);
  const selUnits = run.world.units.filter((u) => u.at === sel);
  const toggle = (f: Filter) => setFilters({ ...filters, [f]: !filters[f] });
  const shown = (k: Kind) => filters[k];

  return (
    <div className={cx(ui.gridMain, s.gridMap)}>
      <div className={ui.col}>
        <div className={s.mapToolbar}>
          <div className={ui.segmented} role="group" aria-label={t('map.filters')}>
            {(['mutants', 'mercs', 'allies', 'zones', 'risk'] as Filter[]).map((f) => (
              <button key={f} type="button" className={filters[f] ? ui.on : undefined} onClick={() => toggle(f)} aria-pressed={filters[f]}>
                {f === 'zones' ? t('map.filter.zones') : f === 'risk' ? t('map.filter.risk') : t(`kind.${f}`)}
              </button>
            ))}
          </div>
          <div className={s.zoom} role="group" aria-label={t('map.zoom')}>
            <button type="button" onClick={() => setZoom(Math.max(1, zoom - 0.5))} disabled={zoom <= 1} aria-label={t('map.zoomOut')}>
              −
            </button>
            <span>×{zoom}</span>
            <button type="button" onClick={() => setZoom(Math.min(2.5, zoom + 0.5))} disabled={zoom >= 2.5} aria-label={t('map.zoomIn')}>
              +
            </button>
          </div>
        </div>
        <div className={s.mapViewport}>
          <div className={s.map} style={{ width: `calc(${zoom} * min(100%, 100vh - 270px))` }}>
            <svg viewBox="0 0 100 100" className={s.mapSvg} aria-hidden="true">
              <defs>
                <filter id="map-noise" x="0" y="0" width="100%" height="100%">
                  <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="4" seed="7" />
                  <feColorMatrix values="0 0 0 0 0.20  0 0 0 0 0.23  0 0 0 0 0.15  0 0 0 0.9 -0.25" />
                </filter>
                <filter id="map-blur">
                  <feGaussianBlur stdDeviation="3" />
                </filter>
                <pattern id="map-grid" width="10" height="10" patternUnits="userSpaceOnUse">
                  <path d="M10 0H0V10" fill="none" stroke="#c9c8b0" strokeOpacity="0.05" strokeWidth="0.2" />
                </pattern>
              </defs>
              <rect width="100" height="100" fill="#161a11" />
              <rect width="100" height="100" filter="url(#map-noise)" />
              <path d="M62 0C58 14 70 22 66 36S52 52 58 64 72 78 66 100" fill="none" stroke="#2b3a36" strokeWidth="2.6" strokeOpacity="0.7" />
              <path d="M0 58C14 54 22 62 34 60" fill="none" stroke="#2b3a36" strokeWidth="1.2" strokeOpacity="0.5" />
              <rect width="100" height="100" fill="url(#map-grid)" />

              {filters.zones &&
                run.world.zones
                  .filter((z) => shown(z.kind))
                  .map((z) => (
                    <circle
                      key={z.key}
                      className={cx(s.zone, zoneClass[z.kind])}
                      r={z.r}
                      style={{ transform: `translate(${z.x}px, ${z.y}px)`, transition: z.key.startsWith('unit') && running ? `transform ${stepSeconds}s linear` : 'none' }}
                    />
                  ))}

              {content.links.map((l) => {
                const a = at(l.a);
                const b = at(l.b);
                const key = roadKey(l.a, l.b);
                return <line key={key} className={cx(s.road, routeEdges.has(key) && s.roadRoute)} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />;
              })}

              {filters.risk &&
                run.world.roads.flatMap((r) =>
                  r.segments
                    .filter((seg) => shown(seg.kind))
                    .map((seg, i) => {
                      const p1 = lerp(at(r.a), at(r.b), seg.t0);
                      const p2 = lerp(at(r.a), at(r.b), seg.t1);
                      const cls = cx(s.risk, riskKindClass[seg.kind], classOf(riskLevelClass, seg.risk));
                      return <line key={`${r.key}-${i}`} className={cls} x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} />;
                    }),
                )}

              {run.world.camps
                .filter((c) => shown(c.kind))
                .map((c) => {
                  const p = at(c.locationId);
                  const n = Math.min(14, c.pop);
                  return (
                    <g key={c.id} className={dotsClass[c.kind]} transform={`translate(${p.x} ${p.y})`}>
                      {Array.from({ length: n }, (_, i) => {
                        const d = ring(i, n, 4.4);
                        return <circle key={i} cx={d.x} cy={d.y} r={0.55} />;
                      })}
                    </g>
                  );
                })}

              {run.world.units
                .filter((u) => shown(u.kind))
                .map((u) => {
                  const p = u.edge
                    ? lerp(at(u.edge.from), at(u.edge.to), Math.min(1, (u.edge.elapsed + (running ? step : 0)) / u.edge.total))
                    : { x: at(u.at ?? here).x + 2.6, y: at(u.at ?? here).y - 2.6 };
                  const n = Math.min(6, u.size);
                  return (
                    <g
                      key={u.id}
                      className={cx(s.unit, dotsClass[u.kind])}
                      style={{ transform: `translate(${p.x}px, ${p.y}px)`, transition: u.edge && running ? `transform ${stepSeconds}s linear` : 'transform 0.4s' }}
                    >
                      <circle className={s.unitRing} r={1.9} />
                      {Array.from({ length: n }, (_, i) => {
                        const d = ring(i, n, 1.1);
                        return <circle key={i} cx={d.x} cy={d.y} r={0.42} />;
                      })}
                    </g>
                  );
                })}

              {run.world.clashes.map((c, i) => {
                const p = at(c.locationId);
                return (
                  <g key={`${c.locationId}-${c.a}-${c.b}`} transform={`translate(${p.x} ${p.y})`} aria-label={t('map.clash')}>
                    <title>{t('map.clash')}</title>
                    <circle className={s.clashRing} r={3.2} />
                    <g className={cx(s.clashA, dotsClass[c.a])} style={{ animationDelay: `${i * 0.15}s` }}>
                      <circle cx={-2.1} cy={0} r={1} />
                    </g>
                    <g className={cx(s.clashB, dotsClass[c.b])} style={{ animationDelay: `${i * 0.15 + 0.55}s` }}>
                      <circle cx={2.1} cy={0} r={1} />
                    </g>
                    <path className={s.clashSpark} d="M-0.9 -1.6 L0 -0.4 L0.9 -1.6 M-1.2 0.2 L0 0 L1.2 0.2 M-0.9 1.6 L0 0.4 L0.9 1.6" />
                  </g>
                );
              })}

              {run.world.locations
                .filter((l) => !l.visible)
                .map((l) => {
                  const p = at(l.id);
                  return <circle key={l.id} className={s.fog} cx={p.x} cy={p.y} r={9} filter="url(#map-blur)" />;
                })}

              <g style={{ transform: `translate(${playerPos.x}px, ${playerPos.y}px)`, transition: moving && running ? 'transform 1s linear' : 'transform 0.3s' }}>
                <circle className={s.playerPulse} r={3.4} />
                <circle className={s.playerDot} r={1.3} />
              </g>
            </svg>

            {content.locations.map((l) => {
              const w = model.world.get(l.id);
              const cls = cx(s.loc, l.kind === 'hub' && s.locHub, sel === l.id && s.on, !w?.visited && s.locUnvisited, w?.controlledBy && s.locHeld);
              return (
                <button key={l.id} type="button" className={cls} style={{ left: `${l.x}%`, top: `${l.y}%` }} onClick={() => setSelected(l.id)} aria-pressed={sel === l.id}>
                  <ItemIcon id={l.icon} size={26} className={s.icon} />
                  <span className={s.locName}>
                    {t(`loc.${l.id}.name`)}
                    {l.kind === 'point' && <i> {w?.danger ?? l.danger}</i>}
                  </span>
                  {!edge && here === l.id && <span className={s.locYou}>{t('map.youAreHere')}</span>}
                </button>
              );
            })}
          </div>
        </div>
        <div className={ui.legend}>
          {KINDS.map((k) => (
            <span key={k}>
              <i className={cx(ui.swatch, swatchKindClass[k])} /> {t(`kind.${k}`)}
            </span>
          ))}
          <span>
            <i className={cx(ui.swatch, ui.swatchZone)} /> {t('map.legend.zone')}
          </span>
          <span>
            <i className={cx(ui.swatch, ui.swatchRisk)} /> {t('map.legend.risk')}
          </span>
          <span>
            <i className={cx(ui.swatch, ui.swatchFog)} /> {t('map.legend.fog')}
          </span>
        </div>
      </div>

      <div className={ui.col}>
        {selDef && (
          <Panel title={sel === here && !edge ? t('map.current') : t('map.selected')}>
            <div className={ui.itemHead}>
              <ItemIcon id={selDef.icon} size={44} />
              <div>
                <h1>{t(`loc.${sel}.name`)}</h1>
                <span className={ui.dim}>{t(`locType.${selDef.type}`)}</span>
              </div>
            </div>
            <p className={cx(ui.dim, ui.small)}>{t(`loc.${sel}.desc`)}</p>
            <dl className={ui.kv}>
              {selDef.kind === 'point' && (
                <>
                  <dt>{t('map.danger')}</dt>
                  <dd>
                    <Danger value={selWorld?.danger ?? selDef.danger} />
                  </dd>
                  <dt>{t('map.state')}</dt>
                  <dd>{selWorld?.pointState ? t(`point.${selWorld.pointState}${selWorld.pointState === 'recovering' && selWorld.cleared ? '_cleared' : ''}`) : t('map.unknown')}</dd>
                </>
              )}
              {selDef.kind === 'hub' && (
                <>
                  <dt>{t('map.state')}</dt>
                  <dd className={ui.good}>{t('map.safe')}</dd>
                </>
              )}
              {selWorld?.controlledBy && (
                <>
                  <dt>{t('map.heldBy')}</dt>
                  <dd className={ui.bad}>{t(`kindOne.${selWorld.controlledBy}`)}</dd>
                </>
              )}
              {selCamp && (
                <>
                  <dt>{t(`campName.${selCamp.kind}`)}</dt>
                  <dd>{t('map.pop', { n: selCamp.pop })}</dd>
                </>
              )}
              {selUnits.map((u) => (
                <div key={u.id} className={s.kvRow}>
                  <dt>{t('map.group', { kind: t(`kind.${u.kind}`) })}</dt>
                  <dd>{t('map.pop', { n: u.size })}</dd>
                </div>
              ))}
              {!selWorld?.visible && (
                <>
                  <dt>{t('map.fog')}</dt>
                  <dd className={ui.dim}>{t('map.fogNote')}</dd>
                </>
              )}
              {route && route.nodes.length > 1 && (
                <>
                  <dt>{t('map.route')}</dt>
                  <dd>{route.nodes.slice(1).map((id) => t(`loc.${id}.name`)).join(' → ')}</dd>
                  <dt>{t('map.travelTime')}</dt>
                  <dd>{duration(route.hours * 60)}</dd>
                </>
              )}
            </dl>
            {routeRisks.length > 0 && (
              <ul className={s.risks}>
                {routeRisks.map((r) => (
                  <li key={r.key} className={riskTextClass[r.kind]}>
                    {t('map.riskLine', { kind: t(`kindOne.${r.kind}`), near: t(`loc.${r.near}.name`), risk: t(`risk.${r.risk}`) })}
                  </li>
                ))}
              </ul>
            )}
            {route && route.nodes.length > 1 && routeRisks.length === 0 && <p className={cx(ui.dim, ui.small)}>{t('map.noKnownRisk')}</p>}
            {target && !edge && (
              <Btn primary disabled={busy || !!run.action || run.status !== 'active' || !!run.scene || !!run.combat || !!run.encounter} onClick={() => void go(target)}>
                {t('map.go')}
              </Btn>
            )}
            {!target && !edge && run.mode === 'map' && (
              <Btn onClick={() => void act('plan', { open: true })}>{t('map.openPlan')}</Btn>
            )}
          </Panel>
        )}

        {edge && (
          <Panel title={t('map.onRoad')}>
            <p>
              {t(`loc.${edge.from}.name`)} → {t(`loc.${edge.to}.name`)}
            </p>
            <Bar value={edge.elapsed} max={edge.total} tone="plain" label={`${t(`loc.${edge.from}.name`)} → ${t(`loc.${edge.to}.name`)}`} />
            <p className={cx(ui.dim, ui.small)}>{duration(edge.total - edge.elapsed)}</p>
            {run.action?.type === 'travel' && (
              <div className={ui.row}>
                <Btn small onClick={() => void act('action/cancel', { how: 'stop' })}>
                  {t('action.halt')}
                </Btn>
                <Btn small onClick={() => void act('action/cancel', { how: 'return' })}>
                  {t('action.turnBack')}
                </Btn>
              </div>
            )}
            {!run.action && run.mode === 'travel' && (
              <>
                <div className={ui.row}>
                  <Btn small primary onClick={() => void act('travel', { to: edge.to })}>
                    {t('map.continueTo', { location: t(`loc.${edge.to}.name`) })}
                  </Btn>
                  <Btn small onClick={() => void act('travel', { to: edge.from })}>
                    {t('map.backTo', { location: t(`loc.${edge.from}.name`) })}
                  </Btn>
                </div>
                <CampBox />
              </>
            )}
          </Panel>
        )}

        <Panel title={t('map.worldNow')}>
          <dl className={ui.kv}>
            {KINDS.map((k) => (
              <div key={k} className={s.kvRow}>
                <dt>
                  <i className={cx(ui.swatch, swatchKindClass[k])} /> {t(`kindOne.${k}`)}
                </dt>
                <dd>
                  {t('map.worldCount', {
                    camps: run.world.camps.filter((c) => c.kind === k).length,
                    groups: run.world.units.filter((u) => u.kind === k).length,
                  })}
                </dd>
              </div>
            ))}
            <dt>{t('map.held')}</dt>
            <dd>{run.world.locations.filter((l) => l.controlledBy).length}</dd>
          </dl>
          <p className={cx(ui.dim, ui.small)}>{t('map.worldNote')}</p>
        </Panel>
      </div>
    </div>
  );
}
