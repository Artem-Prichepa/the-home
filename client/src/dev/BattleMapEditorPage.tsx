import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  deriveGrid,
  MAP_ID_RE,
  MAP_SIZE,
  objectAt,
  RESERVED_MAP_IDS,
  type BattleCatalog,
  type BattleMap,
  type Point,
  type Rot,
} from '../../../server/src/battlemap/core';
import {
  createMap,
  eraseCell,
  floodFill,
  moveObject,
  paintCell,
  placeObject,
  removeObject,
  rotateObject,
  toggleOpen,
  toggleZone,
} from '../../../server/src/battlemap/edit';
import { record, redo, startHistory, undo, type History } from '../../../server/src/battlemap/history';
import type { MapIssue } from '../../../server/src/battlemap/validate';
import { api, ApiError } from '../api';
import { BattleMapView, type CellOverlay } from '../battle/BattleMapView';
import { LangSwitch } from '../components/Shell';
import { Btn, Panel } from '../components/ui';
import { cx } from '../cx';
import ui from '../components/ui.module.css';

const TOOLS = ['paint', 'fill', 'erase', 'object', 'select', 'rotate', 'delete', 'start', 'enemy', 'exit'] as const;
type Tool = (typeof TOOLS)[number];
const OVERLAYS = ['none', 'passable', 'cover', 'los'] as const;
type OverlayMode = (typeof OVERLAYS)[number];
const SCALES = [0.5, 0.75, 1] as const;

interface MapSummary {
  id: string;
  name: string;
  tags: string[];
  broken?: boolean;
}

interface EditorState {
  history: History<BattleMap> | null;
  /** The state last saved or opened (to warn about unsaved changes). */
  saved: BattleMap | null;
  /** Inside a brush stroke or a drag that already made a change: further changes join the same undo step. */
  strokeDirty: boolean;
}

type EditorAction =
  /** `unsaved`: a new map that has no file yet. */
  | { type: 'open'; map: BattleMap; unsaved?: boolean }
  | { type: 'edit'; fn: (map: BattleMap) => BattleMap; stroke?: boolean }
  | { type: 'endStroke' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'saved'; map: BattleMap };

function reducer(state: EditorState, action: EditorAction): EditorState {
  const h = state.history;
  switch (action.type) {
    case 'open':
      return { history: startHistory(action.map), saved: action.unsaved ? null : action.map, strokeDirty: false };
    case 'edit': {
      if (!h) return state;
      const next = action.fn(h.present);
      if (next === h.present) return state;
      return { ...state, history: record(h, next, !!action.stroke && state.strokeDirty), strokeDirty: !!action.stroke };
    }
    case 'endStroke':
      return state.strokeDirty ? { ...state, strokeDirty: false } : state;
    case 'undo':
      return h ? { ...state, history: undo(h), strokeDirty: false } : state;
    case 'redo':
      return h ? { ...state, history: redo(h), strokeDirty: false } : state;
    case 'saved':
      // The server adds `sprites` and `textures`: the saved form replaces the present state without an undo step.
      return h ? { ...state, history: { ...h, present: action.map }, saved: action.map } : state;
  }
}

const errorCode = (e: unknown) => (e instanceof ApiError ? e.code : 'internal_error');

/**
 * /dev/editor: the local battle map editor. App.tsx adds the route only in `npm run dev` with
 * VITE_ENABLE_DEV_TOOLS=true; the server answers /api/dev/battlemaps only with ENABLE_DEV_TOOLS=true outside
 * production. Maps are JSON files in server/content/battlemaps.
 */
export function BattleMapEditorPage() {
  const { t } = useTranslation();
  const [catalog, setCatalog] = useState<BattleCatalog | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [maps, setMaps] = useState<MapSummary[]>([]);
  const [state, dispatch] = useReducer(reducer, { history: null, saved: null, strokeDirty: false });
  const map = state.history?.present ?? null;
  const dirty = !!map && map !== state.saved;

  const [tool, setTool] = useState<Tool>('paint');
  const [texture, setTexture] = useState('asphalt');
  const [objectId, setObjectId] = useState('');
  const [placeRot, setPlaceRot] = useState<Rot>(0);
  const [group, setGroup] = useState(1);
  const [selected, setSelected] = useState<number | null>(null);
  const [hover, setHover] = useState<Point | null>(null);
  const [overlay, setOverlay] = useState<OverlayMode>('none');
  const [grid, setGrid] = useState(true);
  const [scale, setScale] = useState<number>(0.75);
  const [issues, setIssues] = useState<MapIssue[]>([]);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [openId, setOpenId] = useState('');
  const [form, setForm] = useState({ id: '', name: '', width: '24', height: '16', texture: 'asphalt' });
  const drag = useRef<{ index: number; dx: number; dy: number } | null>(null);
  const painting = useRef(false);

  const refreshList = useCallback(() => {
    api<{ maps: MapSummary[] }>('GET', '/dev/battlemaps')
      .then((r) => setMaps(r.maps))
      .catch((e: unknown) => setLoadError(errorCode(e)));
  }, []);

  useEffect(() => {
    api<{ catalog: BattleCatalog }>('GET', '/dev/battlemaps/objects')
      .then((r) => {
        setCatalog(r.catalog);
        setTexture(r.catalog.textures[0]?.id ?? '');
        setObjectId(r.catalog.objects[0]?.id ?? '');
      })
      .catch((e: unknown) => setLoadError(errorCode(e)));
    refreshList();
  }, [refreshList]);

  const selectedObject = map && selected !== null ? map.objects[selected] : undefined;
  const edit = useCallback((fn: (m: BattleMap) => BattleMap, stroke = false) => dispatch({ type: 'edit', fn, stroke }), []);

  const rotateSelected = useCallback(() => {
    if (catalog && selected !== null) edit((m) => rotateObject(m, catalog, selected));
  }, [catalog, selected, edit]);
  const deleteSelected = useCallback(() => {
    if (selected === null) return;
    edit((m) => removeObject(m, selected));
    setSelected(null);
  }, [selected, edit]);

  // Keys: R rotate, Delete remove, Ctrl+Z / Ctrl+Y (or Ctrl+Shift+Z) undo and redo, G grid. Physical keys, so they
  // work in any keyboard layout; ignored while typing in a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) return;
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && e.code === 'KeyZ') {
        e.preventDefault();
        dispatch({ type: e.shiftKey ? 'redo' : 'undo' });
      } else if (ctrl && e.code === 'KeyY') {
        e.preventDefault();
        dispatch({ type: 'redo' });
      } else if (ctrl || e.altKey) {
        return;
      } else if (e.code === 'KeyR') {
        if (tool === 'object') setPlaceRot((r) => ((r + 90) % 360) as Rot);
        else rotateSelected();
      } else if (e.code === 'Delete' || e.code === 'Backspace') {
        deleteSelected();
      } else if (e.code === 'KeyG') {
        setGrid((g) => !g);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tool, rotateSelected, deleteSelected]);

  // A brush stroke or a drag ends wherever the button is released.
  useEffect(() => {
    const up = () => {
      painting.current = false;
      drag.current = null;
      dispatch({ type: 'endStroke' });
    };
    window.addEventListener('pointerup', up);
    return () => window.removeEventListener('pointerup', up);
  }, []);

  const derived = useMemo(() => (map && catalog ? deriveGrid(map, catalog) : null), [map, catalog]);

  const overlays = useMemo<CellOverlay[]>(() => {
    if (!map || !derived) return [];
    const out: CellOverlay[] = [];
    derived.forEach((row, y) =>
      row.forEach((c, x) => {
        let fill: string | undefined;
        if (overlay === 'passable') {
          fill = !c.traversable ? '#d0303070' : !c.passable ? '#e0902070' : c.difficult ? '#d8c03070' : '#40b06050';
        } else if (overlay === 'cover') {
          fill = c.cover === 'full' ? '#d0303070' : c.cover === 'half' ? '#d8c03070' : undefined;
        } else if (overlay === 'los') {
          fill = c.blocksLos ? '#000000a0' : undefined;
        }
        if (fill) out.push({ x, y, fill });
      }),
    );
    for (const p of map.zones.playerStart) out.push({ ...p, fill: '#3070d080', label: 'S' });
    for (const p of map.zones.enemySpawn) out.push({ ...p, fill: '#c0303080', label: `E${p.group}` });
    for (const p of map.zones.exit) out.push({ ...p, fill: '#30a05080', label: 'X' });
    if (hover) out.push({ ...hover, stroke: '#ffffff' });
    return out;
  }, [map, derived, overlay, hover]);

  if (loadError) {
    return (
      <main className={ui.device}>
        <Panel title={t('dev.editor.title')}>
          <p className={ui.error} role="alert">
            {loadError === 'not_found' ? t('dev.editor.unavailable') : t('errors.generic', { code: loadError })}
          </p>
        </Panel>
      </main>
    );
  }
  if (!catalog) {
    return (
      <main className={cx(ui.device, ui.deviceCenter, ui.dim)} role="status">
        {t('common.loading')}
      </main>
    );
  }

  const confirmDiscard = () => !dirty || window.confirm(t('dev.editor.discard'));

  const openMap = async (id: string) => {
    if (!id || !confirmDiscard()) return;
    try {
      const r = await api<{ map: BattleMap; issues: MapIssue[] }>('GET', `/dev/battlemaps/${id}`);
      dispatch({ type: 'open', map: r.map });
      setSelected(null);
      setIssues(r.issues);
      setMessage(null);
    } catch (e) {
      setMessage({ ok: false, text: t('errors.generic', { code: errorCode(e) }) });
    }
  };

  const newMap = (e: FormEvent) => {
    e.preventDefault();
    const id = form.id.trim();
    const width = Number(form.width);
    const height = Number(form.height);
    const sizeOk = (n: number) => Number.isInteger(n) && n >= MAP_SIZE.min && n <= MAP_SIZE.max;
    if (!MAP_ID_RE.test(id) || RESERVED_MAP_IDS.includes(id)) return setMessage({ ok: false, text: t('dev.editor.badId') });
    if (maps.some((m) => m.id === id)) return setMessage({ ok: false, text: t('dev.editor.exists') });
    if (!sizeOk(width) || !sizeOk(height)) return setMessage({ ok: false, text: t('dev.editor.badSize', { min: MAP_SIZE.min, max: MAP_SIZE.max }) });
    if (!confirmDiscard()) return;
    dispatch({ type: 'open', map: createMap({ id, name: form.name.trim() || id, width, height, texture: form.texture }), unsaved: true });
    setSelected(null);
    setIssues([]);
    setMessage(null);
  };

  const save = async () => {
    if (!map) return;
    try {
      const r = await api<{ map: BattleMap }>('PUT', `/dev/battlemaps/${map.id}`, map);
      dispatch({ type: 'saved', map: r.map });
      setIssues([]);
      setMessage({ ok: true, text: t('dev.editor.savedOk', { file: `server/content/battlemaps/${map.id}.json` }) });
      refreshList();
    } catch (e) {
      const list = e instanceof ApiError && Array.isArray(e.params.issues) ? (e.params.issues as MapIssue[]) : [];
      setIssues(list);
      setMessage({ ok: false, text: list.length ? t('dev.editor.invalid', { n: list.length }) : t('errors.generic', { code: errorCode(e) }) });
    }
  };

  const onCellDown = (cell: Point, e: { button: number }) => {
    if (!map || e.button !== 0) return;
    dispatch({ type: 'endStroke' });
    const { x, y } = cell;
    const at = objectAt(map, catalog, x, y);
    switch (tool) {
      case 'paint':
        painting.current = true;
        edit((m) => paintCell(m, x, y, texture), true);
        break;
      case 'erase':
        painting.current = true;
        edit((m) => eraseCell(m, catalog, x, y), true);
        setSelected(null);
        break;
      case 'fill':
        edit((m) => floodFill(m, x, y, texture));
        break;
      case 'object':
        edit((m) => placeObject(m, catalog, objectId, x, y, placeRot));
        break;
      case 'select':
        if (at >= 0) {
          setSelected(at);
          drag.current = { index: at, dx: x - map.objects[at].x, dy: y - map.objects[at].y };
        } else if (selected !== null) {
          edit((m) => moveObject(m, catalog, selected, x, y));
        }
        break;
      case 'rotate':
        if (at >= 0) {
          setSelected(at);
          edit((m) => rotateObject(m, catalog, at));
        }
        break;
      case 'delete':
        if (at >= 0) {
          edit((m) => removeObject(m, at));
          setSelected(null);
        }
        break;
      case 'start':
        edit((m) => toggleZone(m, 'playerStart', x, y));
        break;
      case 'enemy':
        edit((m) => toggleZone(m, 'enemySpawn', x, y, group));
        break;
      case 'exit':
        edit((m) => toggleZone(m, 'exit', x, y));
        break;
    }
  };

  const onCellHover = (cell: Point | null, e: { buttons: number }) => {
    setHover((prev) => (prev && cell && prev.x === cell.x && prev.y === cell.y ? prev : cell));
    if (!cell || !(e.buttons & 1)) return;
    if (painting.current && tool === 'paint') edit((m) => paintCell(m, cell.x, cell.y, texture), true);
    else if (painting.current && tool === 'erase') edit((m) => eraseCell(m, catalog, cell.x, cell.y), true);
    else if (drag.current) {
      const d = drag.current;
      edit((m) => moveObject(m, catalog, d.index, cell.x - d.dx, cell.y - d.dy), true);
    }
  };

  const hoverInfo = map && hover && derived?.[hover.y]?.[hover.x];
  const yesNo = (v: boolean) => (v ? t('dev.editor.yes') : t('dev.editor.no'));

  return (
    <main className={ui.device} style={{ padding: 14 }}>
      <header className={ui.modalHead}>
        <h1>
          {t('dev.editor.title')}
          {map && ` · ${map.name} (${map.id})${dirty ? ' *' : ''}`}
        </h1>
        <LangSwitch />
        <a className={ui.link} href="/">
          {t('common.back')}
        </a>
      </header>
      <div className={ui.gridMain}>
        <div className={ui.col}>
          <Panel>
            <div className={ui.row}>
              <Btn small onClick={() => dispatch({ type: 'undo' })} disabled={!state.history?.past.length} title="Ctrl+Z">
                {t('dev.editor.undo')}
              </Btn>
              <Btn small onClick={() => dispatch({ type: 'redo' })} disabled={!state.history?.future.length} title="Ctrl+Y">
                {t('dev.editor.redo')}
              </Btn>
              <Btn small primary={grid} onClick={() => setGrid(!grid)} title="G">
                {t('dev.editor.grid')}
              </Btn>
              {OVERLAYS.map((o) => (
                <Btn key={o} small primary={overlay === o} onClick={() => setOverlay(o)}>
                  {t(`dev.editor.overlay.${o}`)}
                </Btn>
              ))}
              {SCALES.map((s) => (
                <Btn key={s} small primary={scale === s} onClick={() => setScale(s)}>
                  {Math.round(s * 100)}%
                </Btn>
              ))}
              <Btn small primary disabled={!map} onClick={() => void save()}>
                {t('dev.editor.save')}
              </Btn>
            </div>
            <p className={cx(ui.small, ui.dim)} aria-live="polite">
              {hoverInfo && hover
                ? `${hover.x},${hover.y} · ${map.ground[hover.y][hover.x]} · ${t('dev.editor.overlay.passable')}: ${yesNo(hoverInfo.passable)} · ${t('dev.editor.overlay.cover')}: ${t(`dev.editor.coverValue.${hoverInfo.cover}`)} · ${t('dev.editor.overlay.los')}: ${yesNo(!hoverInfo.blocksLos)}${hoverInfo.difficult ? ` · ${t('dev.editor.difficult')}` : ''}${hoverInfo.hazard ? ` · ${hoverInfo.hazard}` : ''}`
                : t('dev.editor.keys')}
            </p>
            {message && (
              <p className={message.ok ? ui.good : ui.error} role={message.ok ? 'status' : 'alert'}>
                {message.text}
              </p>
            )}
            {issues.length > 0 && (
              <ul className={cx(ui.small, ui.error)}>
                {issues.map((issue, i) => (
                  <li key={i}>
                    <code>{issue.path || '—'}</code>: {t(`dev.editor.issue.${issue.code}`, { ...issue.params, defaultValue: issue.code })}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          {map ? (
            <div style={{ overflow: 'auto', maxHeight: '78vh' }}>
              <BattleMapView
                map={map}
                catalog={catalog}
                overlays={overlays}
                showGrid={grid}
                scale={scale}
                highlightObject={selectedObject ? selected : null}
                ghost={tool === 'object' && hover && objectId ? { id: objectId, x: hover.x, y: hover.y, rot: placeRot } : null}
                onCellDown={onCellDown}
                onCellHover={onCellHover}
              />
            </div>
          ) : (
            <Panel>
              <p className={ui.dim}>{t('dev.editor.empty')}</p>
            </Panel>
          )}
        </div>
        <div className={ui.col}>
          <Panel title={t('dev.editor.file')}>
            <div className={ui.row}>
              <select value={openId} onChange={(e) => setOpenId(e.target.value)} aria-label={t('dev.editor.open')}>
                <option value="" />
                {maps.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id} · {m.name}
                    {m.broken ? ' (!)' : ''}
                  </option>
                ))}
              </select>
              <Btn small disabled={!openId} onClick={() => void openMap(openId)}>
                {t('dev.editor.open')}
              </Btn>
            </div>
            <form className={ui.col} onSubmit={newMap} style={{ marginTop: 10, gap: 6 }}>
              <label>
                <span className={ui.label}>id</span> <input value={form.id} onChange={(e) => setForm({ ...form, id: e.target.value })} placeholder="depot-2" required />
              </label>
              <label>
                <span className={ui.label}>{t('dev.editor.name')}</span> <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </label>
              <div className={ui.row}>
                <label>
                  <span className={ui.label}>{t('dev.editor.width')}</span>{' '}
                  <input type="number" min={MAP_SIZE.min} max={MAP_SIZE.max} value={form.width} onChange={(e) => setForm({ ...form, width: e.target.value })} style={{ width: 70 }} />
                </label>
                <label>
                  <span className={ui.label}>{t('dev.editor.height')}</span>{' '}
                  <input type="number" min={MAP_SIZE.min} max={MAP_SIZE.max} value={form.height} onChange={(e) => setForm({ ...form, height: e.target.value })} style={{ width: 70 }} />
                </label>
              </div>
              <select value={form.texture} onChange={(e) => setForm({ ...form, texture: e.target.value })} aria-label={t('dev.editor.textures')}>
                {catalog.textures.map((tx) => (
                  <option key={tx.id} value={tx.id}>
                    {tx.id}
                  </option>
                ))}
              </select>
              <Btn type="submit" small>
                {t('dev.editor.new')}
              </Btn>
            </form>
          </Panel>
          <Panel title={t('dev.editor.tools')}>
            <div className={ui.row}>
              {TOOLS.map((tl) => (
                <Btn key={tl} small primary={tool === tl} onClick={() => setTool(tl)}>
                  {t(`dev.editor.tool.${tl}`)}
                </Btn>
              ))}
            </div>
            {tool === 'enemy' && (
              <label className={ui.row}>
                <span className={ui.label}>{t('dev.editor.group')}</span>
                <input type="number" min={1} max={9} value={group} onChange={(e) => setGroup(Math.min(9, Math.max(1, Number(e.target.value) || 1)))} style={{ width: 60 }} />
              </label>
            )}
            {tool === 'object' && (
              <p className={cx(ui.small, ui.dim)}>
                {t('dev.editor.rotation')}: {placeRot}° (R)
              </p>
            )}
          </Panel>
          <Panel title={t('dev.editor.textures')}>
            <div className={ui.row}>
              {catalog.textures.map((tx) => (
                <Btn
                  key={tx.id}
                  small
                  primary={texture === tx.id}
                  onClick={() => {
                    setTexture(tx.id);
                    if (tool !== 'paint' && tool !== 'fill') setTool('paint');
                  }}
                >
                  {tx.id}
                  {tx.difficult ? ' ~' : ''}
                </Btn>
              ))}
            </div>
          </Panel>
          <Panel title={t('dev.editor.objects')}>
            <div className={ui.row}>
              {catalog.objects.map((o) => (
                <Btn
                  key={o.id}
                  small
                  primary={objectId === o.id}
                  onClick={() => {
                    setObjectId(o.id);
                    setTool('object');
                  }}
                  title={`${o.footprint.w}×${o.footprint.h}`}
                >
                  {o.id}
                </Btn>
              ))}
            </div>
          </Panel>
          {selectedObject && selected !== null && (
            <Panel title={t('dev.editor.selected')}>
              <p className={ui.small}>
                {selectedObject.id} · {selectedObject.x},{selectedObject.y} · {selectedObject.rot}°
              </p>
              <div className={ui.row}>
                <Btn small onClick={rotateSelected} title="R">
                  {t('dev.editor.tool.rotate')}
                </Btn>
                {selectedObject.open !== undefined && (
                  <Btn small onClick={() => edit((m) => toggleOpen(m, catalog, selected))}>
                    {selectedObject.open ? t('dev.editor.close') : t('dev.editor.openObject')}
                  </Btn>
                )}
                <Btn small danger onClick={deleteSelected} title="Del">
                  {t('dev.editor.tool.delete')}
                </Btn>
              </div>
            </Panel>
          )}
        </div>
      </div>
    </main>
  );
}
