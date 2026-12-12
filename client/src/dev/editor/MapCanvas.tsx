import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { BattleCatalog, BattleMap, MapObject, Point } from '../../../../server/src/battlemap/core';
import { clampZoom } from '../../../../server/src/battlemap/editor/actions';
import { BattleMapView, type CellOverlay } from '../../battle/BattleMapView';
import { cx } from '../../cx';
import s from './Editor.module.css';

/** One wheel notch with Ctrl zooms by this factor. */
const WHEEL_FACTOR = 1.1;

interface MapCanvasProps {
  map: BattleMap;
  catalog: BattleCatalog;
  overlays: CellOverlay[];
  grid: boolean;
  /** Percent. */
  zoom: number;
  /** A new zoom from the wheel, kept under the pointer. */
  onZoom: (zoom: number) => void;
  /** Where the map should keep its place on the next zoom change (set by the wheel; keys use the middle). */
  anchor: MutableRefObject<{ clientX: number; clientY: number } | null>;
  viewport: RefObject<HTMLDivElement>;
  highlightObject: number | null;
  ghost: MapObject | null;
  /** Roofs drawn over the objects (the roof tool); otherwise only their outlines in the parts layer. */
  showRoofs: boolean;
  cursor: Point | null;
  onCellDown: (cell: Point, e: { button: number }) => void;
  onCellHover: (cell: Point | null, e: { buttons: number }) => void;
  /** SVG drawn over the map (the editor's parts layer). */
  children?: ReactNode;
}

const typing = (target: EventTarget | null) => {
  const el = target as HTMLElement | null;
  return !!el && (['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName) || el.isContentEditable);
};

/**
 * The map in a viewport that scrolls both ways. Panning: drag with the middle button, or hold Space and drag.
 * Ctrl + wheel zooms (25..200 %) around the pointer.
 */
export function MapCanvas({ map, catalog, overlays, grid, zoom, onZoom, anchor, viewport, highlightObject, ghost, showRoofs, cursor, onCellDown, onCellHover, children }: MapCanvasProps) {
  const { t } = useTranslation();
  const [space, setSpace] = useState(false);
  const spaceRef = useRef(false);
  const pan = useRef<{ x: number; y: number; left: number; top: number; id: number } | null>(null);
  const [panning, setPanning] = useState(false);
  /** The map point under the anchor before a zoom, in map pixels at 100 %. */
  const before = useRef<{ u: number; v: number; clientX: number; clientY: number } | null>(null);
  const zoomRef = useRef(zoom);

  // Space held = pan mode (not while typing in a field).
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || typing(e.target)) return;
      e.preventDefault();
      if (!spaceRef.current) {
        spaceRef.current = true;
        setSpace(true);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      spaceRef.current = false;
      setSpace(false);
    };
    const blur = () => {
      spaceRef.current = false;
      setSpace(false);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, []);

  /** Remembers which map point is under (clientX, clientY), so the next zoom keeps it there. */
  const remember = useCallback(
    (clientX: number, clientY: number) => {
      const svg = viewport.current?.querySelector('svg');
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      const scale = zoomRef.current / 100;
      before.current = { u: (clientX - rect.left) / scale, v: (clientY - rect.top) / scale, clientX, clientY };
    },
    [viewport],
  );

  // Ctrl + wheel: a listener that is not passive, so the browser's own page zoom can be stopped.
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const next = clampZoom(zoomRef.current * (e.deltaY < 0 ? WHEEL_FACTOR : 1 / WHEEL_FACTOR));
      if (next === zoomRef.current) return;
      anchor.current = { clientX: e.clientX, clientY: e.clientY };
      onZoom(next);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [viewport, anchor, onZoom]);

  // Before the new zoom is drawn, note the map point under the anchor (the pointer, or the middle of the view)...
  if (zoomRef.current !== zoom && !before.current) {
    const el = viewport.current;
    const a = anchor.current;
    if (el) {
      const r = el.getBoundingClientRect();
      remember(a?.clientX ?? r.left + r.width / 2, a?.clientY ?? r.top + r.height / 2);
    }
    anchor.current = null;
  }
  // ...and after it is drawn, scroll so that the same point is there again.
  useLayoutEffect(() => {
    zoomRef.current = zoom;
    const b = before.current;
    before.current = null;
    const el = viewport.current;
    const svg = el?.querySelector('svg');
    if (!b || !el || !svg) return;
    const rect = svg.getBoundingClientRect();
    const scale = zoom / 100;
    el.scrollLeft += rect.left + b.u * scale - b.clientX;
    el.scrollTop += rect.top + b.v * scale - b.clientY;
  }, [zoom, viewport]);

  const startPan = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!(e.button === 1 || (e.button === 0 && spaceRef.current)) || !viewport.current) return;
    e.preventDefault();
    const el = viewport.current;
    pan.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop, id: e.pointerId };
    el.setPointerCapture(e.pointerId);
    setPanning(true);
  };
  const movePan = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = pan.current;
    const el = viewport.current;
    if (!p || !el) return;
    el.scrollLeft = p.left - (e.clientX - p.x);
    el.scrollTop = p.top - (e.clientY - p.y);
  };
  const endPan = () => {
    if (!pan.current) return;
    viewport.current?.releasePointerCapture(pan.current.id);
    pan.current = null;
    setPanning(false);
  };

  return (
    <div
      ref={viewport}
      className={cx(s.viewport, (space || panning) && s.viewportPan, panning && s.viewportPanning)}
      onPointerDown={startPan}
      onPointerMove={movePan}
      onPointerUp={endPan}
      onPointerCancel={endPan}
      // The middle button would start the browser's own auto-scroll.
      onMouseDown={(e) => e.button === 1 && e.preventDefault()}
      aria-label={t('dev.editor.canvas')}
    >
      <div className={s.canvasInner}>
        <BattleMapView
          map={map}
          catalog={catalog}
          overlays={overlays}
          showGrid={grid}
          scale={zoom / 100}
          highlightObject={highlightObject}
          ghost={space || panning ? null : ghost}
          roofs={showRoofs ? undefined : false}
          cursor={space || panning ? null : cursor}
          onCellDown={(cell, e) => {
            if (e.button === 0 && !spaceRef.current) onCellDown(cell, e);
          }}
          onCellHover={(cell, e) => onCellHover(pan.current ? null : cell, pan.current ? { buttons: 0 } : e)}
        >
          {children}
        </BattleMapView>
      </div>
    </div>
  );
}
