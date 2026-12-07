import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DIAGRAM, graphDiagram, ZONE_NODE, type DiagramNode, type GraphMap, type LocationGraphReport } from '../../../../server/src/battlemap/graph';
import { api, ApiError } from '../../api';
import { cx } from '../../cx';
import { Dialog, type MapSummary } from './Dialogs';
import s from './Editor.module.css';

/** A location as GET /dev/battlemaps/locations gives it. */
interface LocationLine {
  id: string;
  mode: 'plan' | 'map';
  maps: string[];
  startMap: string;
  startEntry: string;
}

/** GET /graph/:id and POST /graph: the report and the maps it was made from. */
interface GraphResponse {
  mode: 'plan' | 'map';
  graph: LocationGraphReport | null;
  maps?: Record<string, GraphMap | null>;
  startMap?: string;
  startEntry?: string;
}

const CUSTOM = '';

const STATUS_STROKE: Record<DiagramNode['status'], string> = {
  start: 'var(--good)',
  ok: 'var(--line)',
  unreachable: 'var(--warn)',
  missing: 'var(--bad)',
  zone: 'var(--rare)',
};

interface GraphDialogProps {
  title: string;
  maps: MapSummary[];
  /** The open map: checked first in the custom set. */
  current: string | null;
  onClose: () => void;
  /** A click on a map node: open that map (the page asks about unsaved changes). */
  onOpen: (id: string) => void;
}

/**
 * The location graph, read only: maps as boxes in columns by their distance from the start map, portals as arrows.
 * Either a location of locations.json (only `map` locations have a graph), or any set of map files checked as if
 * they were one location. Editing locations.json is not part of the editor.
 */
export function GraphDialog({ title, maps, current, onClose, onOpen }: GraphDialogProps) {
  const { t } = useTranslation();
  const [locations, setLocations] = useState<LocationLine[]>([]);
  const [source, setSource] = useState(CUSTOM);
  const [picked, setPicked] = useState<string[]>(() => (current ? [current] : maps.slice(0, 1).map((m) => m.id)));
  const [startMap, setStartMap] = useState(current ?? maps[0]?.id ?? '');
  const [startEntry, setStartEntry] = useState('');
  const [result, setResult] = useState<GraphResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ locations: LocationLine[] }>('GET', '/dev/battlemaps/locations')
      .then((r) => setLocations(r.locations))
      .catch(() => setLocations([]));
  }, []);

  const set = useMemo(() => (picked.includes(startMap) ? picked : [startMap, ...picked].filter(Boolean)), [picked, startMap]);
  const key = source === CUSTOM ? `c|${set.join(',')}|${startMap}|${startEntry}` : `l|${source}`;

  useEffect(() => {
    let live = true;
    setError(null);
    const req =
      source === CUSTOM
        ? set.length && startMap
          ? api<GraphResponse>('POST', '/dev/battlemaps/graph', { maps: set, startMap, startEntry })
          : null
        : api<GraphResponse>('GET', `/dev/battlemaps/graph/${source}`);
    if (!req) {
      setResult(null);
      return;
    }
    req
      .then((r) => {
        if (!live) return;
        setResult(r);
        // The first entry of the start map is the natural start.
        if (source === CUSTOM && !startEntry && r.maps?.[startMap]?.entries[0]) setStartEntry(r.maps[startMap]!.entries[0]);
      })
      .catch((e: unknown) => live && setError(e instanceof ApiError ? e.code : 'internal_error'));
    return () => {
      live = false;
    };
    // `key` sums up everything the request depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const diagram = useMemo(() => {
    if (!result?.graph || !result.maps) return null;
    const list = Object.keys(result.maps);
    const byId = new Map(Object.entries(result.maps));
    return graphDiagram({ id: result.graph.locationId, maps: list, startMap: result.startMap ?? '', startEntry: result.startEntry ?? '' }, byId, result.graph);
  }, [result]);

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const startEntries = result?.maps?.[startMap]?.entries ?? [];

  return (
    <Dialog title={title} onClose={onClose} wide>
      <div className={s.fieldRow}>
        <label className={s.field}>
          <span>{t('dev.editor.graph.source')}</span>
          <select value={source} onChange={(e) => setSource(e.target.value)}>
            <option value={CUSTOM}>{t('dev.editor.graph.custom')}</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.id} ({l.mode})
              </option>
            ))}
          </select>
        </label>
        {source === CUSTOM && (
          <>
            <label className={s.field}>
              <span>{t('dev.editor.graph.startMap')}</span>
              <select value={startMap} onChange={(e) => { setStartMap(e.target.value); setStartEntry(''); }}>
                {maps.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id}
                  </option>
                ))}
              </select>
            </label>
            <label className={s.field}>
              <span>{t('dev.editor.graph.startEntry')}</span>
              <select value={startEntry} onChange={(e) => setStartEntry(e.target.value)}>
                {!startEntries.includes(startEntry) && <option value={startEntry}>{startEntry || '—'}</option>}
                {startEntries.map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
      </div>
      {source === CUSTOM && (
        <fieldset className={s.graphMaps}>
          <legend>{t('dev.editor.graph.maps')}</legend>
          {maps.map((m) => (
            <label key={m.id} className={s.checkRow}>
              <input type="checkbox" checked={set.includes(m.id)} disabled={m.id === startMap} onChange={() => toggle(m.id)} />
              {m.id}
            </label>
          ))}
        </fieldset>
      )}
      {error && <p className={s.bad}>{t('errors.generic', { code: error })}</p>}
      {result && !result.graph && <p className={s.dim}>{t('dev.editor.graph.plan')}</p>}
      {diagram && result?.graph && (
        <>
          <GraphReportLine report={result.graph} />
          <div className={s.graphView}>
            <svg width={diagram.width} height={diagram.height} viewBox={`0 0 ${diagram.width} ${diagram.height}`} role="img" aria-label={title}>
              <defs>
                {(['dim', 'bad'] as const).map((c) => (
                  <marker key={c} id={`graph-arrow-${c}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
                    <path d="M0 0 10 5 0 10z" fill={`var(--${c})`} />
                  </marker>
                ))}
              </defs>
              {diagram.edges.map((e, i) => {
                const a = diagram.nodes.find((n) => n.id === e.from);
                const b = diagram.nodes.find((n) => n.id === e.to);
                if (!a || !b) return null;
                // Arrows between the same two maps fan out a little; a back arrow bends below the boxes.
                const twin = diagram.edges.slice(0, i).filter((o) => o.from === e.from && o.to === e.to).length;
                const x1 = a.x + DIAGRAM.nodeW;
                const y1 = a.y + DIAGRAM.nodeH / 2 + twin * 8 - 8;
                const back = b.x <= a.x;
                const x2 = back ? b.x + DIAGRAM.nodeW / 2 : b.x;
                const y2 = back ? b.y + DIAGRAM.nodeH : b.y + DIAGRAM.nodeH / 2 + twin * 8 - 8;
                const d = back
                  ? `M${x1} ${y1} C${x1 + 40} ${y1 + 60}, ${x2} ${y2 + 50 + twin * 10}, ${x2} ${y2}`
                  : `M${x1} ${y1} C${x1 + DIAGRAM.gapX / 2} ${y1}, ${x2 - DIAGRAM.gapX / 2} ${y2}, ${x2} ${y2}`;
                const color = e.problem ? 'var(--bad)' : 'var(--dim)';
                return (
                  <g key={`${e.from}/${e.portal}`}>
                    <path d={d} fill="none" stroke={color} strokeWidth={1.5} markerEnd={`url(#graph-arrow-${e.problem ? 'bad' : 'dim'})`} strokeDasharray={e.problem ? '5 3' : undefined}>
                      <title>
                        {e.from}:{e.portal} → {e.to}
                        {e.entry ? `/${e.entry}` : ''}
                        {e.problem ? ` (${t(`dev.editor.graph.problem.${e.problem}`)})` : ''}
                      </title>
                    </path>
                    <text x={x1 + 4} y={y1 - 3} fontSize={10} fill={color}>
                      {e.portal}
                      {e.entry ? `→${e.entry}` : ''}
                    </text>
                  </g>
                );
              })}
              {diagram.nodes.map((n) => {
                const clickable = n.status !== 'missing' && n.status !== 'zone';
                return (
                  <g
                    key={n.id}
                    className={cx(clickable && s.graphNode)}
                    onClick={clickable ? () => onOpen(n.id) : undefined}
                    role={clickable ? 'button' : undefined}
                    tabIndex={clickable ? 0 : undefined}
                    onKeyDown={clickable ? (e) => e.key === 'Enter' && onOpen(n.id) : undefined}
                  >
                    <rect x={n.x} y={n.y} width={DIAGRAM.nodeW} height={DIAGRAM.nodeH} rx={4} fill="var(--panel-2)" stroke={STATUS_STROKE[n.status]} strokeWidth={n.id === current ? 3 : 1.5} />
                    <text x={n.x + 10} y={n.y + 22} fontSize={13} fill="var(--text-bright)">
                      {n.id === ZONE_NODE ? t('dev.editor.graph.zone') : n.id}
                    </text>
                    <text x={n.x + 10} y={n.y + 40} fontSize={10} fill="var(--dim)">
                      {t(`dev.editor.graph.status.${n.status}`)}
                    </text>
                    {n.entries.length > 0 && (
                      <text x={n.x + 10} y={n.y + 55} fontSize={10} fill="var(--dim)">
                        ↓ {n.entries.join(', ')}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
          <ul className={s.graphLegend}>
            {(Object.keys(STATUS_STROKE) as DiagramNode['status'][]).map((st) => (
              <li key={st}>
                <span className={s.graphSwatch} style={{ borderColor: STATUS_STROKE[st] }} /> {t(`dev.editor.graph.status.${st}`)}
              </li>
            ))}
            <li>
              <span className={s.graphSwatchLine} /> {t('dev.editor.graph.brokenArrow')}
            </li>
            <li className={s.dim}>{t('dev.editor.graph.clickHint')}</li>
          </ul>
        </>
      )}
    </Dialog>
  );
}

/** One line under the selectors: all is well, or what is wrong with the location. */
function GraphReportLine({ report }: { report: LocationGraphReport }) {
  const { t } = useTranslation();
  if (report.ok) return <p className={s.good}>{t('dev.editor.graph.ok')}</p>;
  return (
    <ul className={s.graphProblems}>
      {report.missingMaps.length > 0 && <li>{t('dev.editor.graph.missingMaps', { list: report.missingMaps.join(', ') })}</li>}
      {report.startEntryMissing && <li>{t('dev.editor.graph.startEntryMissing')}</li>}
      {report.unreachableMaps.length > 0 && <li>{t('dev.editor.graph.unreachable', { list: report.unreachableMaps.join(', ') })}</li>}
      {report.missingTargets.map((m) => (
        <li key={`${m.map}/${m.portal}`}>
          {t('dev.editor.graph.missingTarget', { map: m.map, portal: m.portal, to: `${m.to.map}/${m.to.entry}`, reason: t(`dev.editor.graph.problem.${m.reason}`) })}
        </li>
      ))}
    </ul>
  );
}
