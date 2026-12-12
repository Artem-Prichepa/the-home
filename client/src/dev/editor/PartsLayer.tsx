import { memo } from 'react';
import { CELL_PX, containerIndex, ZONE_EXIT, type BattleMap, type CellOverride, type ContainerCatalog } from '../../../../server/src/battlemap/core';
import { containerRect, type PartRef, type Rect } from '../../../../server/src/battlemap/parts';

/** A rectangle the tool would put down under the pointer; red when it cannot be placed there. */
export interface Ghost {
  rect: Rect;
  ok: boolean;
  label?: string;
}

interface PartsLayerProps {
  map: BattleMap;
  containers: ContainerCatalog;
  /** Show every cell override (the cell tool); otherwise only walls and blocked cells are shaded. */
  showCells: boolean;
  selection: PartRef | null;
  ghost: Ghost | null;
}

const px = (n: number) => n * CELL_PX;
/** Short marks of a cell override: what it changes. */
function cellMarks(c: CellOverride): string {
  const out: string[] = [];
  if (c.passable === false) out.push(c.blocksLos ? 'W' : '#');
  else if (c.passable === true) out.push('○');
  if (c.blocksLos === false) out.push('👁');
  if (c.cover === 'half') out.push('◐');
  if (c.cover === 'full' && c.passable !== false) out.push('■');
  if (c.difficult) out.push('~');
  if (c.hazard) out.push('!');
  return out.join('');
}

function outline(r: Rect, color: string, key: string, dash?: string) {
  return <rect key={key} x={px(r.x) + 2} y={px(r.y) + 2} width={px(r.w) - 4} height={px(r.h) - 4} fill="none" stroke={color} strokeWidth={4} strokeDasharray={dash} />;
}

/**
 * The exploration parts of a map drawn over the battle map in the editor: cell overrides, portals (with their
 * target), containers (with their picture when it exists), entries, a lock mark on locked things, the selected part
 * and the ghost of the active tool. Neutral colours from base.css; the art comes later.
 */
export const PartsLayer = memo(function PartsLayer({ map, containers, showCells, selection, ghost }: PartsLayerProps) {
  const types = containerIndex(containers);
  const selected = (kind: PartRef['kind'], i: number) => selection?.kind === kind && selection.index === i;
  return (
    <g pointerEvents="none" fontFamily="var(--font)">
      {map.cells.map((c, i) =>
        c.passable === false || showCells ? (
          <g key={`cell${i}`}>
            <rect
              x={px(c.x)}
              y={px(c.y)}
              width={CELL_PX}
              height={CELL_PX}
              fill={c.passable === false ? '#00000070' : 'none'}
              stroke={showCells ? 'var(--warn)' : 'none'}
              strokeWidth={2}
              strokeDasharray="6 4"
            />
            {showCells && (
              <text x={px(c.x) + 4} y={px(c.y) + 16} fontSize={14} fill="var(--text-bright)">
                {cellMarks(c)}
              </text>
            )}
          </g>
        ) : null,
      )}
      {(map.roofs ?? []).map((r) => (
        <g key={`roof-${r.id}`}>
          {outline(r, 'var(--text)', `roof-${r.id}`, '2 6')}
          <text x={px(r.x) + 4} y={px(r.y + r.h) - 6} fontSize={11} fill="var(--text)">
            ⌂ {r.id}
          </text>
        </g>
      ))}
      {(map.portals ?? []).map((p, i) => (
        <g key={`portal${i}`}>
          <rect x={px(p.x) + 3} y={px(p.y) + 3} width={px(p.w) - 6} height={px(p.h) - 6} fill="#6aa2d830" stroke="var(--rare)" strokeWidth={3} />
          <text x={px(p.x) + 6} y={px(p.y) + 18} fontSize={13} fill="var(--text-bright)">
            {p.lock ? '🔒 ' : ''}
            {p.id}
          </text>
          <text x={px(p.x) + 6} y={px(p.y) + 34} fontSize={11} fill="var(--text)">
            → {p.to.map === ZONE_EXIT ? 'Zone' : `${p.to.map}/${p.to.entry}`}
          </text>
          {selected('portal', i) && outline(p, 'var(--accent)', 'sel', '8 4')}
        </g>
      ))}
      {(map.containers ?? []).map((box, i) => {
        const r = containerRect(box, containers) ?? { x: box.x, y: box.y, w: 1, h: 1 };
        const def = types.get(box.type);
        return (
          <g key={`box${i}`}>
            <rect x={px(r.x) + 6} y={px(r.y) + 6} width={px(r.w) - 12} height={px(r.h) - 12} fill="#d8a24a30" stroke={def ? 'var(--warn)' : 'var(--bad)'} strokeWidth={3} />
            {def && <image href={def.sprite} x={px(r.x)} y={px(r.y)} width={px(r.w)} height={px(r.h)} preserveAspectRatio="xMidYMid meet" />}
            <text x={px(r.x) + 10} y={px(r.y) + 22} fontSize={12} fill="var(--text-bright)">
              {box.lock ? '🔒 ' : ''}
              {box.id}
            </text>
            {selected('container', i) && outline(r, 'var(--accent)', 'sel')}
          </g>
        );
      })}
      {(map.entries ?? []).map((e, i) => (
        <g key={`entry${i}`}>
          <circle cx={px(e.x) + CELL_PX / 2} cy={px(e.y) + CELL_PX / 2} r={CELL_PX / 3} fill="#6fb59650" stroke="var(--good)" strokeWidth={3} />
          <text x={px(e.x) + CELL_PX / 2} y={px(e.y) + CELL_PX / 2 + 5} fontSize={14} fontWeight={700} textAnchor="middle" fill="var(--text-bright)">
            ↓
          </text>
          <text x={px(e.x) + 3} y={px(e.y) + CELL_PX - 5} fontSize={11} fill="var(--text-bright)">
            {e.id}
          </text>
          {selected('entry', i) && outline({ x: e.x, y: e.y, w: 1, h: 1 }, 'var(--accent)', 'sel')}
        </g>
      ))}
      {ghost && (
        <g opacity={0.8}>
          <rect
            x={px(ghost.rect.x) + 2}
            y={px(ghost.rect.y) + 2}
            width={px(ghost.rect.w) - 4}
            height={px(ghost.rect.h) - 4}
            fill={ghost.ok ? '#ffffff20' : '#e0675c40'}
            stroke={ghost.ok ? 'var(--accent)' : 'var(--bad)'}
            strokeWidth={3}
            strokeDasharray="6 4"
          />
          {ghost.label && (
            <text x={px(ghost.rect.x) + 6} y={px(ghost.rect.y) + 18} fontSize={12} fill="var(--text-bright)">
              {ghost.label}
            </text>
          )}
        </g>
      )}
    </g>
  );
});

