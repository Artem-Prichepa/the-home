/** Small line icons of the editor toolbar, drawn in the current text colour (no colours of their own). */
const PATHS = {
  undo: 'M6 4 2 8l4 4M2 8h8a4 4 0 0 1 0 8H8',
  redo: 'M14 4l4 4-4 4M18 8h-8a4 4 0 0 0 0 8h2',
  paint: 'M13 3l4 4-7 7-4-4zM6 10l-2 2c-1 1-1 3-2 4 2 0 4-.5 5-1.5l1-1.5',
  fill: 'M4 10l6-6 6 6-6 6zM4 10h12M17 13s-1.5 2-1.5 3a1.5 1.5 0 0 0 3 0c0-1-1.5-3-1.5-3',
  erase: 'M8 17h9M3 12l7-7 6 6-6 6H8z',
  wall: 'M2 4h16v12H2zM2 8h16M2 12h16M7 4v4M13 4v4M10 8v4M5 12v4M15 12v4',
  object: 'M10 2l7 4v8l-7 4-7-4V6zM3 6l7 4 7-4M10 10v8',
  select: 'M4 3l11 6-5 1.5L8 16z',
  rotate: 'M16 10a6 6 0 1 1-2-4.5M16 3v3h-3',
  delete: 'M4 5h12M8 5V3h4v2M6 5l1 12h6l1-12',
  zoomIn: 'M9 4a5 5 0 1 0 0 10A5 5 0 0 0 9 4zM13 13l4 4M7 9h4M9 7v4',
  zoomOut: 'M9 4a5 5 0 1 0 0 10A5 5 0 0 0 9 4zM13 13l4 4M7 9h4',
  fit: 'M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4',
  grid: 'M3 3h14v14H3zM3 8h14M3 12h14M8 3v14M12 3v14',
  door: 'M5 17V3h8v14M3 17h14M10 10h1',
  keys: 'M2 6h16v9H2zM5 9h1M8 9h1M11 9h1M14 9h1M6 12h8',
  entry: 'M10 3v10M6 9l4 4 4-4M4 17h12',
  portal: 'M5 17V5a5 5 0 0 1 10 0v12M3 17h14M8 11l2 2 2-2',
  container: 'M3 7h14v9H3zM3 7l2-3h10l2 3M8 10h4',
  roof: 'M2 10l8-6 8 6M4 9v8h12V9M8 17v-4h4v4',
  cells: 'M3 3h6v6H3zM11 3h6v6h-6zM3 11h6v6H3zM11 11l6 6M17 11l-6 6',
  graph: 'M3 5h5v4H3zM12 3h5v4h-5zM12 13h5v4h-5zM8 7h4M8 7l4 8',
  duplicate: 'M7 7h10v10H7zM3 13V3h10',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg width={18} height={18} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={PATHS[name]} />
    </svg>
  );
}
