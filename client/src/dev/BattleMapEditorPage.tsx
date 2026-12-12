import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  autoWallStyle,
  catalogIndex,
  CELL_PX,
  containerIndex,
  deriveGrid,
  NO_CONTAINERS,
  type BattleCatalog,
  type BattleMap,
  type ContainerCatalog,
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
  placeWall,
  removeObject,
  resizeMap,
  rotateObject,
  setMapInfo,
  toggleOpen,
  toggleZone,
} from '../../../server/src/battlemap/edit';
import {
  actionForCombo,
  bindingOverrides,
  comboFromEvent,
  fitZoom,
  GROUP_MAX,
  loadBindings,
  PANEL_SIDES,
  TABS,
  TOOLS,
  zoomStep,
  type ActionId,
  type AssetTab,
  type Bindings,
  type OverlayMode,
  type Tool,
} from '../../../server/src/battlemap/editor/actions';
import { buildMenus, isActionEnabled, type EditorStatus } from '../../../server/src/battlemap/editor/menu';
import { editorReducer, initialEditorState, isDirty, isOnDisk } from '../../../server/src/battlemap/editor/state';
import { objectLabel } from '../../../server/src/battlemap/folders';
import {
  containerProblem,
  containerRect,
  addRoof,
  duplicatePart,
  fillCells,
  groupSettings,
  issueTarget,
  moveContainer,
  moveEntry,
  partAt,
  partOf,
  placeContainer,
  placeEntry,
  placePortal,
  rectProblem,
  removeContainer,
  removeEntry,
  removePortal,
  resizeLosses,
  rotateContainer,
  setCell,
  setPortalRect,
  totalLosses,
  type CellPatch,
  type PartRef,
} from '../../../server/src/battlemap/parts';
import type { MapIssue } from '../../../server/src/battlemap/validate';
import { api, ApiError } from '../api';
import type { CellOverlay } from '../battle/BattleMapView';
import { LangSwitch } from '../components/Shell';
import { AssetPanel } from './editor/AssetPanel';
import { NewMapDialog, OpenMapDialog, SaveAsDialog, type MapSummary } from './editor/Dialogs';
import { GraphDialog } from './editor/GraphDialog';
import { Icon } from './editor/Icon';
import { KeysDialog } from './editor/KeysDialog';
import { actionTip } from './editor/labels';
import { MapCanvas } from './editor/MapCanvas';
import { MenuBar } from './editor/MenuBar';
import { PartsLayer, type Ghost } from './editor/PartsLayer';
import { PropsPanel, type CellMode } from './editor/PropsPanel';
import { StatusBar, type StatusMessage } from './editor/StatusBar';
import { loadPref, oneOf, savePref } from './editor/storage';
import { Toolbar } from './editor/Toolbar';
import { TooltipLayer } from './editor/TooltipLayer';
import { useTip } from './editor/tooltip';
import { usePref } from './editor/usePref';
import { groupFill, OVERLAY_FILL, ZONE_STYLE } from './editor/zones';
import s from './editor/Editor.module.css';

type DialogId = 'new' | 'open' | 'saveAs' | 'keys' | 'graph';

/** Letters of the enemy behaviours on the map marks (after the group number). */
const BEHAVIOR_MARK = { sleep: 'z', patrol: 'p', guard: 'g' } as const;
/** How long the map rests before the editor asks the server to check it again. */
const VALIDATE_DELAY_MS = 400;
const WALL: CellPatch = { passable: false, blocksLos: true, cover: 'full' };
const rectOf = (a: Point, b: Point) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x) + 1, h: Math.abs(a.y - b.y) + 1 });

const errorCode = (e: unknown) => (e instanceof ApiError ? e.code : 'internal_error');
const typing = (target: EventTarget | null) => {
  const el = target as HTMLElement | null;
  return !!el && (['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName) || el.isContentEditable);
};
const parseText = (raw: unknown) => (typeof raw === 'string' ? raw : '');

/**
 * /dev/editor: the local battle map editor, full screen and for a desktop only. App.tsx adds the route only in
 * `npm run dev` with VITE_ENABLE_DEV_TOOLS=true; the server answers /api/dev/battlemaps only with
 * ENABLE_DEV_TOOLS=true outside production, from loopback. Maps are JSON files in server/content/battlemaps.
 *
 * Layout: menu bar, toolbar, the asset panel (left or bottom) beside the scrollable map, status bar. Every
 * command goes through `run(action)`: the menus, the toolbar, the panels and the keys all call it.
 */
export function BattleMapEditorPage() {
  return (
    <TooltipLayer>
      <Editor />
    </TooltipLayer>
  );
}

function Editor() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const tip = useTip();
  const [catalog, setCatalog] = useState<BattleCatalog | null>(null);
  const [containers, setContainers] = useState<ContainerCatalog>(NO_CONTAINERS);
  const [containerType, setContainerType] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [maps, setMaps] = useState<MapSummary[]>([]);
  const [state, dispatch] = useReducer(editorReducer, initialEditorState);
  const map = state.history?.present ?? null;
  const dirty = isDirty(state);

  const [tool, setTool] = useState<Tool>('paint');
  const [texture, setTexture] = useState('');
  const [objectId, setObjectId] = useState('');
  /** Style of the wall brush; until one is picked, the first auto-tiled wall of the catalog. */
  const [pickedWallStyle, setWallStyle] = useState('');
  const [placeRot, setPlaceRot] = useState<Rot>(0);
  const [group, setGroup] = useState(1);
  const [selection, setSelection] = useState<PartRef | null>(null);
  const [portalSize, setPortalSize] = useState({ w: 1, h: 1 });
  const [cellPatch, setCellPatch] = useState<CellPatch>(WALL);
  const [cellMode, setCellMode] = useState<CellMode>('brush');
  /** The first corner of a cell rectangle being dragged. */
  const [cellStart, setCellStart] = useState<Point | null>(null);
  // The roof tool: the corner the rectangle starts from, and the texture it lays.
  const [roofStart, setRoofStart] = useState<Point | null>(null);
  const [pickedRoofTexture, setRoofTexture] = useState('');
  /** Entry ids of other map files, for the targets of portals (null while asking). */
  const [entryCache, setEntryCache] = useState<Record<string, string[] | null>>({});
  const asked = useRef(new Set<string>());
  const [hover, setHover] = useState<Point | null>(null);
  const [overlay, setOverlay] = useState<OverlayMode>('none');
  const [grid, setGrid] = useState(true);
  const [zoom, setZoom] = useState(100);
  const [panelSide, setPanelSide] = usePref('panelSide', oneOf(PANEL_SIDES, 'left'));
  const [tab, setTab] = usePref('tab', oneOf(TABS, 'objects'));
  const [newTexture, setNewTexture] = usePref('newTexture', parseText);
  const [bindings, setBindingsState] = useState<Bindings>(() => loadPref('keys', loadBindings));
  const [dialog, setDialog] = useState<DialogId | null>(null);
  const [issues, setIssues] = useState<MapIssue[]>([]);
  /** Zone warnings from the last open or save: they never block saving. */
  const [warnings, setWarnings] = useState<MapIssue[]>([]);
  const [message, setMessage] = useState<StatusMessage | null>(null);
  const drag = useRef<{ ref: PartRef; dx: number; dy: number } | null>(null);
  const painting = useRef(false);
  const viewport = useRef<HTMLDivElement>(null);
  const lastCell = useRef<Point | null>(null);
  const zoomAnchor = useRef<{ clientX: number; clientY: number } | null>(null);

  const setBindings = useCallback((next: Bindings) => {
    setBindingsState(next);
    savePref('keys', bindingOverrides(next));
  }, []);

  const refreshList = useCallback(() => {
    // Entries of other maps may have changed on disk: ask again when a portal needs them.
    asked.current.clear();
    setEntryCache({});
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
    api<{ catalog: ContainerCatalog }>('GET', '/dev/battlemaps/containers')
      .then((r) => {
        setContainers(r.catalog);
        setContainerType(r.catalog.containers[0]?.id ?? '');
      })
      .catch((e: unknown) => setLoadError(errorCode(e)));
    refreshList();
  }, [refreshList]);

  const edit = useCallback((fn: (m: BattleMap) => BattleMap, stroke = false) => dispatch({ type: 'edit', fn, stroke }), []);

  // Leaving the page (reload, closing the tab) with unsaved changes asks the browser's own question.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  useEffect(() => {
    document.title = `${dirty ? '* ' : ''}${map ? `${map.name} · ` : ''}${t('dev.editor.title')}`;
  }, [dirty, map, t]);

  // A brush stroke, a drag or a cell rectangle ends wherever the button is released.
  const onUp = useRef(() => {});
  useEffect(() => {
    const up = () => {
      onUp.current();
      painting.current = false;
      drag.current = null;
      dispatch({ type: 'endStroke' });
    };
    window.addEventListener('pointerup', up);
    return () => window.removeEventListener('pointerup', up);
  }, []);

  // Live check: a moment after the last change the server validates the map as it is (nothing is saved).
  useEffect(() => {
    if (!map) return;
    let live = true;
    const timer = window.setTimeout(() => {
      api<{ issues: MapIssue[]; warnings: MapIssue[] }>('POST', '/dev/battlemaps/validate', map)
        .then((r) => {
          if (!live) return;
          setIssues(r.issues);
          setWarnings(r.warnings);
        })
        .catch(() => undefined);
    }, VALIDATE_DELAY_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [map]);

  const entriesOf = useCallback(
    (id: string): string[] | null => {
      if (!asked.current.has(id)) {
        asked.current.add(id);
        api<{ map: BattleMap }>('GET', `/dev/battlemaps/${id}`)
          .then((r) => setEntryCache((c) => ({ ...c, [id]: (r.map.entries ?? []).map((e) => e.id) })))
          .catch(() => setEntryCache((c) => ({ ...c, [id]: [] })));
      }
      return entryCache[id] ?? null;
    },
    [entryCache],
  );

  const selectedPart = map && selection ? partOf(map, selection) : undefined;
  const selected = selection?.kind === 'object' && selectedPart ? selection.index : null;
  const selectedObject = map && selected !== null ? map.objects[selected] : undefined;
  const selectedDef = selectedObject && catalog ? catalogIndex(catalog).objects.get(selectedObject.id) : undefined;
  const textureOk = !!catalog?.textures.some((x) => x.id === newTexture);
  const freshTexture = textureOk ? newTexture : (catalog?.textures[0]?.id ?? '');

  const status = useMemo<EditorStatus>(
    () => ({
      hasMap: !!map,
      onDisk: isOnDisk(state),
      canUndo: !!state.history?.past.length,
      canRedo: !!state.history?.future.length,
      hasSelection: !!selectedPart,
      selectionOpenable: !!selectedDef?.openable,
      selectionKind: selectedPart ? selection?.kind : null,
      tool,
      overlay,
      grid,
      zoom,
      panelSide,
      tab,
      group,
    }),
    [map, state, selectedPart, selection, selectedDef, tool, overlay, grid, zoom, panelSide, tab, group],
  );
  const menus = useMemo(() => buildMenus(status, bindings), [status, bindings]);

  const confirmDiscard = () => !dirty || window.confirm(t('dev.editor.discard'));

  const resetView = () => {
    setSelection(null);
    setCellStart(null);
    setIssues([]);
    setWarnings([]);
    setMessage(null);
    setDialog(null);
  };

  const openMap = async (id: string) => {
    if (!confirmDiscard()) return;
    try {
      const r = await api<{ map: BattleMap; issues: MapIssue[]; warnings?: MapIssue[] }>('GET', `/dev/battlemaps/${id}`);
      dispatch({ type: 'open', map: r.map });
      resetView();
      setIssues(r.issues);
      setWarnings(r.warnings ?? []);
    } catch (e) {
      setMessage({ ok: false, text: t('errors.generic', { code: errorCode(e) }) });
    }
  };

  const saveMap = async (m: BattleMap) => {
    try {
      const r = await api<{ map: BattleMap; warnings?: MapIssue[] }>('PUT', `/dev/battlemaps/${m.id}`, m);
      dispatch({ type: 'saved', map: r.map });
      setIssues([]);
      setWarnings(r.warnings ?? []);
      const file = `server/content/battlemaps/${m.id}.json`;
      const n = r.warnings?.length ?? 0;
      setMessage({ ok: true, text: n ? t('dev.editor.savedWithWarnings', { file, n }) : t('dev.editor.savedOk', { file }) });
      refreshList();
    } catch (e) {
      const list = e instanceof ApiError && Array.isArray(e.params.issues) ? (e.params.issues as MapIssue[]) : [];
      setIssues(list);
      setWarnings(e instanceof ApiError && Array.isArray(e.params.warnings) ? (e.params.warnings as MapIssue[]) : []);
      setMessage({ ok: false, text: list.length ? t('dev.editor.invalid', { n: list.length }) : t('errors.generic', { code: errorCode(e) }) });
    }
  };

  /** File > Save and its key: the same action. A changed id that names another existing file asks first. */
  const save = () => {
    if (!map) return;
    const other = map.id !== state.saved?.id && maps.some((m) => m.id === map.id);
    if (other && !window.confirm(t('dev.editor.overwrite', { id: map.id }))) return;
    void saveMap(map);
  };

  const saveAs = (id: string) => {
    if (!map) return;
    const renamed = setMapInfo(map, { id });
    edit(() => renamed);
    setDialog(null);
    void saveMap(renamed);
  };

  const rotateSelected = () => {
    if (!catalog) return;
    const sel = selectedPart ? selection : null;
    if (sel?.kind === 'object') edit((m) => rotateObject(m, catalog, sel.index));
    else if (sel?.kind === 'container') edit((m) => rotateContainer(m, catalog, containers, sel.index));
    else if (tool === 'object' || tool === 'container') setPlaceRot((r) => ((r + 90) % 360) as Rot);
  };

  /** Moves any part so that its corner is on the cell (refused moves leave the map as it was). */
  const movePart = (m: BattleMap, ref: PartRef, x: number, y: number): BattleMap => {
    if (!catalog) return m;
    if (ref.kind === 'object') return moveObject(m, catalog, ref.index, x, y);
    if (ref.kind === 'container') return moveContainer(m, catalog, containers, ref.index, x, y);
    if (ref.kind === 'portal') return setPortalRect(m, catalog, containers, ref.index, { x, y });
    return moveEntry(m, ref.index, x, y);
  };
  const removePart = (m: BattleMap, ref: PartRef): BattleMap =>
    ref.kind === 'object' ? removeObject(m, ref.index) : ref.kind === 'container' ? removeContainer(m, ref.index) : ref.kind === 'portal' ? removePortal(m, ref.index) : removeEntry(m, ref.index);
  const countOf = (m: BattleMap, kind: PartRef['kind']) =>
    kind === 'object' ? m.objects.length : kind === 'container' ? (m.containers?.length ?? 0) : kind === 'portal' ? (m.portals?.length ?? 0) : (m.entries?.length ?? 0);
  /** Applies a change that adds one part of `kind` and selects the new part; nothing happens when it was refused. */
  const addAndSelect = (kind: PartRef['kind'], next: BattleMap) => {
    if (!map || next === map) return;
    edit(() => next);
    setSelection({ kind, index: countOf(map, kind) });
  };

  const duplicateSelected = () => {
    if (!map || !catalog || !selection || !selectedPart) return;
    addAndSelect(selection.kind, duplicatePart(map, catalog, containers, selection));
  };

  /** A click on a problem: the map scrolls to its cell and the part it names is selected. */
  const showIssue = (issue: MapIssue) => {
    if (!map) return;
    const target = issueTarget(map, issue);
    if (target.part) setSelection(target.part);
    const el = viewport.current;
    const svg = el?.querySelector('svg');
    if (!target.cell || !el || !svg) return;
    setHover(target.cell);
    const rect = svg.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    const scale = zoom / 100;
    el.scrollLeft += rect.left + (target.cell.x + 0.5) * CELL_PX * scale - (box.left + el.clientWidth / 2);
    el.scrollTop += rect.top + (target.cell.y + 0.5) * CELL_PX * scale - (box.top + el.clientHeight / 2);
  };

  const zoomFitNow = () => {
    const el = viewport.current;
    if (!el || !map) return;
    // The inner padding of the canvas (24 px on each side) stays visible around the map.
    setZoom(fitZoom(el.clientWidth - 48, el.clientHeight - 48, map.width * CELL_PX, map.height * CELL_PX));
  };

  const run = (action: ActionId) => {
    if (!isActionEnabled(action, status)) return;
    if (action.startsWith('tool.') && (TOOLS as readonly string[]).includes(action.slice(5))) return setTool(action.slice(5) as Tool);
    if (action.startsWith('view.overlay.')) return setOverlay(action.slice(13) as OverlayMode);
    if (action.startsWith('view.zoom.')) return setZoom(Number(action.slice(10)));
    if (action.startsWith('tab.')) return setTab(action.slice(4) as AssetTab);
    switch (action) {
      case 'file.new':
        return setDialog('new');
      case 'file.open':
        refreshList();
        return setDialog('open');
      case 'file.save':
        return save();
      case 'file.saveAs':
        return setDialog('saveAs');
      case 'file.reload':
        if (state.saved) void openMap(state.saved.id);
        return;
      case 'file.close':
        // A route change inside the app fires no beforeunload, so the question is asked here.
        if (confirmDiscard()) navigate('/');
        return;
      case 'edit.undo':
        return dispatch({ type: 'undo' });
      case 'edit.redo':
        return dispatch({ type: 'redo' });
      case 'edit.rotate':
        return rotateSelected();
      case 'edit.duplicate':
        return duplicateSelected();
      case 'edit.toggleOpen':
        if (catalog && selected !== null) edit((m) => toggleOpen(m, catalog, selected));
        return;
      case 'edit.delete':
        if (selection && selectedPart) {
          const ref = selection;
          edit((m) => removePart(m, ref));
        }
        return setSelection(null);
      case 'edit.deselect':
        return setSelection(null);
      case 'view.grid':
        return setGrid((g) => !g);
      case 'view.zoomIn':
        return setZoom((z) => zoomStep(z, 1));
      case 'view.zoomOut':
        return setZoom((z) => zoomStep(z, -1));
      case 'view.zoomFit':
        return zoomFitNow();
      case 'view.panelSide':
        return setPanelSide((p) => (p === 'left' ? 'bottom' : 'left'));
      case 'tool.groupDown':
        return setGroup((g) => Math.max(1, g - 1));
      case 'tool.groupUp':
        return setGroup((g) => Math.min(GROUP_MAX, g + 1));
      case 'view.graph':
        refreshList();
        return setDialog('graph');
      case 'help.keys':
        return setDialog('keys');
    }
  };

  // Memoised children get one stable function; it always calls the latest `run`.
  const runRef = useRef(run);
  useLayoutEffect(() => {
    runRef.current = run;
  });
  const onAction = useCallback((action: ActionId) => runRef.current(action), []);

  // Hot keys: physical keys from the one table (so the Ukrainian layout works); none while typing in a field or
  // while a window is open (the "Hot keys" window catches keys itself).
  const keyState = useRef({ bindings, dialog });
  useLayoutEffect(() => {
    keyState.current = { bindings, dialog };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (keyState.current.dialog || typing(e.target)) return;
      const combo = comboFromEvent(e);
      const action = combo && actionForCombo(keyState.current.bindings, combo);
      if (!action) return;
      e.preventDefault();
      onAction(action);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onAction]);

  const derived = useMemo(() => (map && catalog ? deriveGrid(map, catalog) : null), [map, catalog]);

  // Overlays and zone marks do not depend on the pointer: the cursor is drawn separately (see BattleMapView).
  const overlays = useMemo<CellOverlay[]>(() => {
    if (!map || !derived) return [];
    const out: CellOverlay[] = [];
    if (overlay !== 'none') {
      derived.forEach((row, y) =>
        row.forEach((c, x) => {
          let fill: string | undefined;
          if (overlay === 'passable') fill = !c.traversable ? OVERLAY_FILL.blocked : !c.passable ? OVERLAY_FILL.closed : c.difficult ? OVERLAY_FILL.difficult : OVERLAY_FILL.open;
          else if (overlay === 'cover') fill = c.cover === 'full' ? OVERLAY_FILL.fullCover : c.cover === 'half' ? OVERLAY_FILL.halfCover : undefined;
          else if (overlay === 'los') fill = c.blocksLos ? OVERLAY_FILL.noSight : undefined;
          if (fill) out.push({ x, y, fill });
        }),
      );
    }
    for (const p of map.zones.playerStart) out.push({ ...p, fill: ZONE_STYLE.start.fill, label: ZONE_STYLE.start.label });
    for (const p of map.zones.enemySpawn) {
      const behavior = p.group ? groupSettings(map, p.group).behavior : p.behavior;
      out.push({ ...p, fill: groupFill(p.group), label: `${ZONE_STYLE.enemy.label}${p.group ?? '?'}${behavior ? BEHAVIOR_MARK[behavior] : ''}` });
    }
    for (const p of map.zones.exit) out.push({ ...p, fill: ZONE_STYLE.exit.fill, label: ZONE_STYLE.exit.label });
    return out;
  }, [map, derived, overlay]);

  const onPickObject = useCallback((id: string) => {
    setObjectId(id);
    setTool('object');
  }, []);
  const onPickContainer = useCallback((type: string) => {
    setContainerType(type);
    setTool('container');
  }, []);
  const onPickTexture = useCallback((id: string) => {
    setTexture(id);
    setTool((tl) => (tl === 'paint' || tl === 'fill' ? tl : 'paint'));
  }, []);
  const onInfo = useCallback((info: { id: string; name: string }) => edit((m) => setMapInfo(m, info)), [edit]);
  // A smaller map asks first, with what would be lost (objects, containers, portals... outside the new size).
  const onResize = useCallback(
    (width: number, height: number) => {
      if (!catalog || !map) return;
      if (width < map.width || height < map.height) {
        const lost = resizeLosses(map, catalog, containers, width, height);
        const text = totalLosses(lost) ? t('dev.editor.shrinkLosses', { ...lost }) : t('dev.editor.shrink');
        if (!window.confirm(text)) return;
      }
      edit((m) => resizeMap(m, catalog, width, height, freshTexture, containers));
      setSelection(null);
    },
    [catalog, containers, map, edit, freshTexture, t],
  );
  const onZoom = useCallback((z: number) => setZoom(z), []);

  if (loadError) {
    return (
      <main className={s.fullMessage}>
        <p className={s.bad} role="alert">
          {loadError === 'not_found' ? t('dev.editor.unavailable') : t('errors.generic', { code: loadError })}
        </p>
      </main>
    );
  }
  if (!catalog) {
    return (
      <main className={s.fullMessage} role="status">
        {t('common.loading')}
      </main>
    );
  }
  const wallStyle = pickedWallStyle || (catalog.objects.map((o) => autoWallStyle(o.id)).find((style) => style !== null) ?? '');
  const roofTexture = pickedRoofTexture || (catalog.textures.find((tx) => tx.id.includes('roof')) ?? catalog.textures[0])?.id || '';

  /** Selects the part on the cell and starts dragging it (the offset keeps the grip point under the pointer). */
  const grab = (m: BattleMap, ref: PartRef, x: number, y: number) => {
    const part = partOf(m, ref);
    if (!part) return;
    setSelection(ref);
    drag.current = { ref, dx: x - part.x, dy: y - part.y };
  };

  const onCellDown = (cell: Point, e: { button: number }) => {
    if (!map || e.button !== 0) return;
    dispatch({ type: 'endStroke' });
    const { x, y } = cell;
    const at = partAt(map, catalog, containers, x, y);
    switch (tool) {
      case 'paint':
        painting.current = true;
        edit((m) => paintCell(m, x, y, texture), true);
        break;
      case 'wall':
        painting.current = true;
        edit((m) => placeWall(m, catalog, wallStyle, x, y, containers), true);
        break;
      case 'erase':
        painting.current = true;
        edit((m) => eraseCell(m, catalog, x, y, containers), true);
        setSelection(null);
        break;
      case 'fill':
        edit((m) => floodFill(m, x, y, texture));
        break;
      case 'object':
        edit((m) => placeObject(m, catalog, objectId, x, y, placeRot));
        break;
      case 'select':
        if (at) grab(map, at, x, y);
        else if (selection && selectedPart) {
          const ref = selection;
          edit((m) => movePart(m, ref, x, y));
        }
        break;
      case 'rotate':
        if (at?.kind === 'object') edit((m) => rotateObject(m, catalog, at.index));
        else if (at?.kind === 'container') edit((m) => rotateContainer(m, catalog, containers, at.index));
        if (at) setSelection(at);
        break;
      case 'delete':
        if (at) {
          edit((m) => removePart(m, at));
          setSelection(null);
        }
        break;
      case 'entry':
        if (at?.kind === 'entry') grab(map, at, x, y);
        else addAndSelect('entry', placeEntry(map, x, y));
        break;
      case 'portal':
        if (at?.kind === 'portal') grab(map, at, x, y);
        else addAndSelect('portal', placePortal(map, catalog, containers, x, y, portalSize.w, portalSize.h));
        break;
      case 'container':
        if (at?.kind === 'container') grab(map, at, x, y);
        else addAndSelect('container', placeContainer(map, catalog, containers, containerType, x, y, placeRot));
        break;
      case 'cells':
        if (cellMode === 'rect') setCellStart(cell);
        else {
          painting.current = true;
          edit((m) => setCell(m, x, y, cellPatch), true);
        }
        break;
      case 'roof':
        if (roofTexture) setRoofStart(cell);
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
    if (cell) lastCell.current = cell;
    if (!cell || !(e.buttons & 1)) return;
    if (painting.current && tool === 'paint') edit((m) => paintCell(m, cell.x, cell.y, texture), true);
    else if (painting.current && tool === 'wall') edit((m) => placeWall(m, catalog, wallStyle, cell.x, cell.y, containers), true);
    else if (painting.current && tool === 'erase') edit((m) => eraseCell(m, catalog, cell.x, cell.y, containers), true);
    else if (painting.current && tool === 'cells') edit((m) => setCell(m, cell.x, cell.y, cellPatch), true);
    else if (drag.current) {
      const d = drag.current;
      edit((m) => movePart(m, d.ref, cell.x - d.dx, cell.y - d.dy), true);
    }
  };

  // The cell rectangle is filled when the button is released (on the last cell the pointer was over).
  onUp.current = () => {
    if (roofStart) {
      const end = lastCell.current ?? roofStart;
      const start = roofStart;
      setRoofStart(null);
      edit((m) => addRoof(m, rectOf(start, end), roofTexture));
      return;
    }
    if (!cellStart) return;
    const end = lastCell.current ?? cellStart;
    const start = cellStart;
    setCellStart(null);
    edit((m) => fillCells(m, start, end, cellPatch));
  };

  /** What the active tool would put down under the pointer, red where it cannot. */
  const ghost = ((): Ghost | null => {
    if (!map) return null;
    if (cellStart) return { rect: rectOf(cellStart, hover ?? cellStart), ok: true };
    if (roofStart) return { rect: rectOf(roofStart, hover ?? roofStart), ok: true, label: roofTexture };
    if (!hover || drag.current) return null;
    if (tool === 'portal' && partAt(map, catalog, containers, hover.x, hover.y)?.kind !== 'portal') {
      const rect = { x: hover.x, y: hover.y, ...portalSize };
      return { rect, ok: !rectProblem(map, catalog, containers, rect) };
    }
    if (tool === 'container' && containerType && partAt(map, catalog, containers, hover.x, hover.y)?.kind !== 'container') {
      const box = { id: '', type: containerType, x: hover.x, y: hover.y, rot: placeRot };
      const rect = containerRect(box, containers);
      return rect && { rect, ok: !containerProblem(map, catalog, containers, box), label: containerIndex(containers).get(containerType)?.label };
    }
    return null;
  })();

  const index = catalogIndex(catalog);
  const pickedDef = index.objects.get(objectId);
  const pickedBox = containerIndex(containers).get(containerType);
  const wallDef = index.objects.get(`wall-${wallStyle}-auto`);
  const picked =
    tool === 'object' && pickedDef
      ? `${objectLabel(pickedDef)} · ${placeRot}°`
      : tool === 'container' && pickedBox
        ? `${pickedBox.label} · ${placeRot}°`
        : tool === 'paint' || tool === 'fill'
          ? texture
          : tool === 'wall' && wallDef
            ? objectLabel(wallDef)
          : tool === 'enemy'
            ? `${t('dev.editor.group')} ${group}`
            : tool === 'portal'
              ? `${portalSize.w}×${portalSize.h}`
              : tool === 'cells'
                ? t(`dev.editor.props.cellModeValue.${cellMode}`)
                : tool === 'roof'
                  ? roofTexture
                  : '';
  const selectionText =
    selectedObject && selectedDef
      ? `${objectLabel(selectedDef)} (${selectedObject.x}, ${selectedObject.y}, ${selectedObject.rot}°${selectedDef.openable ? `, ${selectedObject.open ? t('dev.editor.isOpen') : t('dev.editor.isClosed')}` : ''})`
      : selection && selectedPart && 'id' in selectedPart
        ? `${t(`dev.editor.props.kind.${selection.kind}`)} ${selectedPart.id} (${selectedPart.x}, ${selectedPart.y})`
        : null;
  const hoverInfo = map && hover ? (derived?.[hover.y]?.[hover.x] ?? null) : null;

  const title = (
    <>
      <b>{t('dev.editor.title')}</b>
      {map && (
        <span className={s.mapTitle}>
          {map.name} <span className={s.dim}>({map.id})</span>
          {dirty && (
            <span className={s.dirty} aria-label={t('dev.editor.unsaved')}>
              {' '}*
            </span>
          )}
        </span>
      )}
    </>
  );
  const keysLabel = actionTip(t, bindings, 'help.keys');
  const extra = (
    <>
      <button type="button" className={s.toolButton} aria-label={keysLabel} onClick={() => onAction('help.keys')} {...tip(() => keysLabel)}>
        <Icon name="keys" />
      </button>
      <LangSwitch />
    </>
  );

  return (
    <div className={s.editor}>
      <MenuBar menus={menus} onAction={onAction} title={title} extra={extra} />
      <Toolbar status={status} bindings={bindings} onAction={onAction} />
      <div className={panelSide === 'bottom' ? s.workBottom : s.workLeft}>
        <AssetPanel
          side={panelSide}
          tab={tab}
          catalog={catalog}
          map={map}
          bindings={bindings}
          tool={tool}
          objectId={objectId}
          texture={texture}
          group={group}
          newTexture={freshTexture}
          onAction={onAction}
          containers={containers}
          containerType={containerType}
          onPickContainer={onPickContainer}
          onPickObject={onPickObject}
          onPickTexture={onPickTexture}
          onGroup={setGroup}
          onNewTexture={setNewTexture}
          onInfo={onInfo}
          onResize={onResize}
        />
        {map ? (
          <MapCanvas
            map={map}
            catalog={catalog}
            overlays={overlays}
            grid={grid}
            zoom={zoom}
            onZoom={onZoom}
            anchor={zoomAnchor}
            viewport={viewport}
            highlightObject={selectedObject ? selected : null}
            ghost={tool === 'object' && hover && objectId ? { id: objectId, x: hover.x, y: hover.y, rot: placeRot } : null}
            showRoofs={tool === 'roof'}
            cursor={hover}
            onCellDown={onCellDown}
            onCellHover={onCellHover}
          >
            <PartsLayer map={map} containers={containers} showCells={tool === 'cells'} selection={selectedPart ? selection : null} ghost={ghost} />
          </MapCanvas>
        ) : (
          <div className={s.emptyCanvas}>
            <p>{t('dev.editor.empty')}</p>
            <div className={s.dialogButtons}>
              <button type="button" className={s.plainButton} onClick={() => onAction('file.new')}>
                {actionTip(t, bindings, 'file.new')}
              </button>
              <button type="button" className={s.plainButton} onClick={() => onAction('file.open')}>
                {actionTip(t, bindings, 'file.open')}
              </button>
            </div>
          </div>
        )}
        {map && (
          <PropsPanel
            map={map}
            catalog={catalog}
            containers={containers}
            selection={selectedPart ? selection : null}
            tool={tool}
            maps={maps}
            entriesOf={entriesOf}
            group={group}
            onGroup={setGroup}
            portalSize={portalSize}
            onPortalSize={setPortalSize}
            cellPatch={cellPatch}
            onCellPatch={setCellPatch}
            cellMode={cellMode}
            onCellMode={setCellMode}
            containerType={containerType}
            wallStyle={wallStyle}
            onWallStyle={setWallStyle}
            roofTexture={roofTexture}
            onRoofTexture={setRoofTexture}
            edit={edit}
          />
        )}
      </div>
      <StatusBar hover={hover} ground={map && hover ? (map.ground[hover.y]?.[hover.x] ?? null) : null} info={hoverInfo} tool={tool} picked={picked} selection={selectionText} message={message} issues={issues} warnings={warnings} onIssue={showIssue} />

      {dialog === 'new' && (
        <NewMapDialog
          catalog={catalog}
          maps={maps}
          texture={freshTexture}
          onClose={() => setDialog(null)}
          onCreate={(opts) => {
            if (!confirmDiscard()) return;
            dispatch({ type: 'open', map: createMap(opts), unsaved: true });
            resetView();
          }}
        />
      )}
      {dialog === 'open' && <OpenMapDialog maps={maps} current={map?.id ?? null} onClose={() => setDialog(null)} onOpen={(id) => void openMap(id)} />}
      {dialog === 'saveAs' && map && <SaveAsDialog maps={maps} id={map.id} onClose={() => setDialog(null)} onSave={saveAs} />}
      {dialog === 'graph' && (
        <GraphDialog
          title={t('dev.editor.action.view.graph')}
          maps={maps}
          current={map?.id ?? null}
          onClose={() => setDialog(null)}
          onOpen={(id) => {
            if (id === map?.id) return setDialog(null);
            void openMap(id);
          }}
        />
      )}
      {dialog === 'keys' && <KeysDialog bindings={bindings} status={status} onChange={setBindings} onClose={() => setDialog(null)} />}
    </div>
  );
}
