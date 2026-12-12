import { memo, useMemo, useRef, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  catalogIndex,
  CELL_PX,
  footprint,
  type BattleCatalog,
  type BattleMap,
  roofHidden,
  type MapObject,
  type MapRoof,
  type Point,
} from '../../../server/src/battlemap/core';
import { autoWallMasks, drawnSprite, MASK, tileName } from '../../../server/src/battlemap/autotile';
import ui from '../components/ui.module.css';
import { mapSpriteUrls, placeholderColor, useSpritePreload } from './sprites';
/** A tinted cell drawn above the map: passability, cover, zones, reach of a move, targets... */
export interface CellOverlay {
  x: number;
  y: number;
  fill?: string;
  stroke?: string;
  label?: string;
}

export interface BattleMapViewProps {
  map: BattleMap;
  catalog: BattleCatalog;
  overlays?: CellOverlay[];
  onCellClick?: (cell: Point, e: MouseEvent<SVGSVGElement>) => void;
  /** `null` when the pointer leaves the map. */
  onCellHover?: (cell: Point | null, e: PointerEvent<SVGSVGElement>) => void;
  onCellDown?: (cell: Point, e: PointerEvent<SVGSVGElement>) => void;
  showGrid?: boolean;
  /** Outline around this object (index in map.objects). */
  highlightObject?: number | null;
  /** A half-transparent object that is not on the map yet (placing in the editor). */
  ghost?: MapObject | null;
  /** The cell under the pointer, outlined (a separate prop so that moving it redraws nothing else). */
  cursor?: Point | null;
  /** 1 = 64 px per cell. */
  scale?: number;
  /** Extra SVG drawn above the overlays in map pixels (the editor's entries, portals and containers). */
  children?: ReactNode;
  /**
   * The roofs are drawn over the objects with the hero's cell deciding which one hides (absent: all shown). `false`:
   * not drawn here (the exploration draws RoofLayer itself, between its containers and its fog).
   */
  roofs?: { hero: Point | null } | false;
}

/** A picture URL, or `null` when it is missing or failed to load (the placeholder is drawn then). */
type PictureOf = (url: string | undefined) => string | null;

/**
 * Placeholder of an auto-tiled wall whose tile is not there yet: the cell, a dark edge on every side without a wall
 * neighbour (where the tile will have its outline and shadow) and the tile name, so the joins show before the art.
 */
function autoWallPlaceholder(obj: MapObject, key: string, mask: number, opacity: number) {
  const left = obj.x * CELL_PX;
  const top = obj.y * CELL_PX;
  const edge = 6;
  const open = (bit: number) => (mask & bit) === 0;
  return (
    <g key={key} opacity={opacity}>
      <rect x={left} y={top} width={CELL_PX} height={CELL_PX} fill={placeholderColor(obj.id, 40)} />
      {open(MASK.up) && <rect x={left} y={top} width={CELL_PX} height={edge} fill="#141416" />}
      {open(MASK.right) && <rect x={left + CELL_PX - edge} y={top} width={edge} height={CELL_PX} fill="#141416" />}
      {open(MASK.down) && <rect x={left} y={top + CELL_PX - edge} width={CELL_PX} height={edge} fill="#141416" />}
      {open(MASK.left) && <rect x={left} y={top} width={edge} height={CELL_PX} fill="#141416" />}
      <text x={left + CELL_PX / 2} y={top + CELL_PX / 2 + 4} fontSize={11} textAnchor="middle" fill="#f2f2f4">
        {tileName(mask)}
      </text>
    </g>
  );
}

/**
 * One placed object: its sprite, rotated around the centre of its footprint, or a coloured placeholder. An
 * auto-tiled wall gets the tile of its mask (`mask`, computed from its neighbours) and is never rotated.
 */
function drawObject(obj: MapObject, key: string, catalog: BattleCatalog, picture: PictureOf, opacity = 1, mask?: number) {
  const def = catalogIndex(catalog).objects.get(obj.id);
  if (!def) {
    return (
      <g key={key} opacity={opacity}>
        <rect x={obj.x * CELL_PX} y={obj.y * CELL_PX} width={CELL_PX} height={CELL_PX} fill="#7a2a2a" stroke="#e06060" />
        <text x={obj.x * CELL_PX + 4} y={obj.y * CELL_PX + 14} fontSize={11} fill="#fff">
          {obj.id}?
        </text>
      </g>
    );
  }
  const url = picture(drawnSprite(obj, def, mask));
  if (mask !== undefined) {
    return url ? (
      <image key={key} opacity={opacity} href={url} x={obj.x * CELL_PX} y={obj.y * CELL_PX} width={CELL_PX} height={CELL_PX} preserveAspectRatio="none" />
    ) : (
      autoWallPlaceholder(obj, key, mask, opacity)
    );
  }
  const { w, h } = footprint(def, obj.rot);
  const left = obj.x * CELL_PX;
  const top = obj.y * CELL_PX;
  const bw = def.footprint.w * CELL_PX;
  const bh = def.footprint.h * CELL_PX;
  return (
    <g key={key} opacity={opacity}>
      {url ? (
        <g transform={`translate(${left + (w * CELL_PX) / 2} ${top + (h * CELL_PX) / 2}) rotate(${obj.rot})`}>
          <image href={url} x={-bw / 2} y={-bh / 2} width={bw} height={bh} preserveAspectRatio="none" />
        </g>
      ) : (
        <>
          <rect x={left + 2} y={top + 2} width={w * CELL_PX - 4} height={h * CELL_PX - 4} rx={4} fill={placeholderColor(obj.id, 34)} stroke="#d8d8dc" strokeOpacity={0.5} />
          <text x={left + 6} y={top + 16} fontSize={11} fill="#f2f2f4">
            {obj.id}
          </text>
          <text x={left + 6} y={top + 30} fontSize={10} fill="#c8c8cc">
            {obj.rot}°{def.openable ? (obj.open ? ' · open' : ' · closed') : ''}
          </text>
        </>
      )}
    </g>
  );
}

// The layers below are memoised on the data they draw, so moving the pointer (cursor, ghost) or painting one cell
// does not redraw a whole 48x48 map: the brush replaces one ground row and keeps the others (see edit.ts).

const GroundRow = memo(function GroundRow({ row, y, catalog, picture }: { row: string[]; y: number; catalog: BattleCatalog; picture: PictureOf }) {
  const index = catalogIndex(catalog);
  return (
    <>
      {row.map((texture, x) => {
        const url = picture(index.textures.get(texture)?.sprite);
        return url ? (
          <image key={x} href={url} x={x * CELL_PX} y={y * CELL_PX} width={CELL_PX} height={CELL_PX} preserveAspectRatio="none" />
        ) : (
          <rect key={x} x={x * CELL_PX} y={y * CELL_PX} width={CELL_PX} height={CELL_PX} fill={placeholderColor(texture, 18)} />
        );
      })}
    </>
  );
});

const ObjectsLayer = memo(function ObjectsLayer({ objects, width, height, catalog, picture }: { objects: MapObject[]; width: number; height: number; catalog: BattleCatalog; picture: PictureOf }) {
  // The masks of auto-tiled walls follow the objects: placing or erasing a wall redraws its neighbours too.
  const masks = useMemo(() => autoWallMasks({ width, height, objects }, catalog), [objects, width, height, catalog]);
  return <g>{objects.map((obj, i) => drawObject(obj, `o${i}`, catalog, picture, 1, masks.get(i)))}</g>;
});

const GridLayer = memo(function GridLayer({ width, height }: { width: number; height: number }) {
  const W = width * CELL_PX;
  const H = height * CELL_PX;
  return (
    <path
      d={[...Array.from({ length: width + 1 }, (_, x) => `M${x * CELL_PX} 0V${H}`), ...Array.from({ length: height + 1 }, (_, y) => `M0 ${y * CELL_PX}H${W}`)].join('')}
      stroke="#ffffff"
      strokeOpacity={0.14}
      fill="none"
      pointerEvents="none"
    />
  );
});

const OverlayLayer = memo(function OverlayLayer({ overlays }: { overlays: CellOverlay[] }) {
  return (
    <g pointerEvents="none">
      {overlays.map((o, i) => (
        <g key={i}>
          <rect
            x={o.x * CELL_PX + 1}
            y={o.y * CELL_PX + 1}
            width={CELL_PX - 2}
            height={CELL_PX - 2}
            fill={o.fill ?? 'none'}
            stroke={o.stroke ?? 'none'}
            strokeWidth={o.stroke ? 3 : 0}
          />
          {o.label && (
            <text x={o.x * CELL_PX + CELL_PX / 2} y={o.y * CELL_PX + CELL_PX / 2 + 6} fontSize={18} fontWeight={700} textAnchor="middle" fill="#ffffff">
              {o.label}
            </text>
          )}
        </g>
      ))}
    </g>
  );
});

/**
 * The roofs of the map over the objects. A roof the hero stands under (edges included, see roofHidden) fades out in
 * about 250 ms, and comes back the same way when the hero leaves it; `hero` null: every roof is shown.
 */
export function RoofLayer({ roofs, hero, catalog, picture }: { roofs: MapRoof[] | undefined; hero: Point | null; catalog: BattleCatalog; picture?: PictureOf }) {
  if (!roofs?.length) return null;
  const index = catalogIndex(catalog);
  return (
    <g pointerEvents="none">
      {roofs.map((r) => {
        const url = picture ? picture(index.textures.get(r.texture)?.sprite) : (index.textures.get(r.texture)?.sprite ?? null);
        const hidden = roofHidden(r, hero);
        return (
          <g key={r.id} data-roof={r.id} data-hidden={hidden || undefined} style={{ opacity: hidden ? 0 : 1, transition: 'opacity 250ms ease' }}>
            {Array.from({ length: r.w * r.h }, (_, i) => {
              const x = (r.x + (i % r.w)) * CELL_PX;
              const y = (r.y + Math.floor(i / r.w)) * CELL_PX;
              return url ? (
                <image key={i} href={url} x={x} y={y} width={CELL_PX} height={CELL_PX} preserveAspectRatio="none" />
              ) : (
                <rect key={i} x={x} y={y} width={CELL_PX} height={CELL_PX} fill={placeholderColor(r.texture, 30)} />
              );
            })}
          </g>
        );
      })}
    </g>
  );
}

const NO_OVERLAYS: CellOverlay[] = [];

/**
 * The battle map seen from above, for display only: ground, objects, overlays. The editor (/dev/editor) and later
 * the battle itself use it. Pictures come from the catalog; a picture that does not exist yet is a coloured
 * rectangle with the object id, so maps can be built before the art is ready.
 */
export function BattleMapView({
  map,
  catalog,
  overlays = NO_OVERLAYS,
  onCellClick,
  onCellHover,
  onCellDown,
  showGrid = true,
  highlightObject = null,
  ghost = null,
  cursor = null,
  scale = 1,
  children,
  roofs,
}: BattleMapViewProps) {
  const { t } = useTranslation();
  const svgRef = useRef<SVGSVGElement>(null);
  const index = catalogIndex(catalog);
  const urls = useMemo(() => mapSpriteUrls(map, catalog), [map, catalog]);
  const sprites = useSpritePreload(ghost ? [...urls, ...ghostUrls(ghost, catalog)] : urls);
  // A new function only when the set of failed pictures changes, so the memoised layers stay put.
  const failedKey = [...sprites.failed].sort().join('|');
  const picture = useMemo<PictureOf>(() => {
    const failed = new Set(failedKey ? failedKey.split('|') : []);
    return (url) => (url && !failed.has(url) ? url : null);
  }, [failedKey]);
  const W = map.width * CELL_PX;
  const H = map.height * CELL_PX;

  const cellOf = (e: { clientX: number; clientY: number }): Point | null => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return null;
    const x = Math.floor(((e.clientX - rect.left) / rect.width) * map.width);
    const y = Math.floor(((e.clientY - rect.top) / rect.height) * map.height);
    return x >= 0 && y >= 0 && x < map.width && y < map.height ? { x, y } : null;
  };

  const highlighted = highlightObject !== null ? map.objects[highlightObject] : undefined;
  const highlightDef = highlighted && index.objects.get(highlighted.id);
  const highlightSize = highlightDef ? footprint(highlightDef, highlighted.rot) : { w: 1, h: 1 };

  return (
    <div style={{ position: 'relative' }}>
      <svg
        ref={svgRef}
        width={W * scale}
        height={H * scale}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={map.name}
        style={{ display: 'block', touchAction: 'none', userSelect: 'none' }}
        onClick={(e) => {
          const cell = cellOf(e);
          if (cell) onCellClick?.(cell, e);
        }}
        onPointerDown={(e) => {
          const cell = cellOf(e);
          if (cell) onCellDown?.(cell, e);
        }}
        onPointerMove={(e) => onCellHover?.(cellOf(e), e)}
        onPointerLeave={(e) => onCellHover?.(null, e)}
      >
        <g>
          {map.ground.map((row, y) => (
            <GroundRow key={y} row={row} y={y} catalog={catalog} picture={picture} />
          ))}
        </g>
        <ObjectsLayer objects={map.objects} width={map.width} height={map.height} catalog={catalog} picture={picture} />
        {roofs !== false && <RoofLayer roofs={map.roofs} hero={roofs?.hero ?? null} catalog={catalog} picture={picture} />}
        {showGrid && <GridLayer width={map.width} height={map.height} />}
        <OverlayLayer overlays={overlays} />
        {children}
        {ghost && <g pointerEvents="none">{drawObject(ghost, 'ghost', catalog, picture, 0.55)}</g>}
        {cursor && (
          <rect x={cursor.x * CELL_PX + 1} y={cursor.y * CELL_PX + 1} width={CELL_PX - 2} height={CELL_PX - 2} fill="none" stroke="#ffffff" strokeWidth={3} pointerEvents="none" />
        )}
        {highlighted && (
          <rect
            x={highlighted.x * CELL_PX}
            y={highlighted.y * CELL_PX}
            width={highlightSize.w * CELL_PX}
            height={highlightSize.h * CELL_PX}
            fill="none"
            stroke="var(--accent)"
            strokeWidth={4}
            pointerEvents="none"
          />
        )}
      </svg>
      {!sprites.ready && (
        <div className={ui.modalBack} role="status" style={{ position: 'absolute' }}>
          <p className={ui.panel}>
            {t('common.loading')} {sprites.done}/{sprites.total}
          </p>
        </div>
      )}
    </div>
  );
}

function ghostUrls(ghost: MapObject, catalog: BattleCatalog): string[] {
  const def = catalogIndex(catalog).objects.get(ghost.id);
  return def ? [def.sprite] : [];
}
