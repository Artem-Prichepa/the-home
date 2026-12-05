/** Colours of the zone marks on the map; the zone tab and the toolbar show the same ones as swatches. */
export const ZONE_STYLE = {
  start: { fill: '#3070d080', label: 'S' },
  enemy: { fill: '#c0303080', label: 'E' },
  exit: { fill: '#30a05080', label: 'X' },
} as const;

/** Overlay tints of the "View" menu (passability, cover, line of sight). */
export const OVERLAY_FILL = {
  blocked: '#d0303070',
  closed: '#e0902070',
  difficult: '#d8c03070',
  open: '#40b06050',
  fullCover: '#d0303070',
  halfCover: '#d8c03070',
  noSight: '#000000a0',
} as const;
