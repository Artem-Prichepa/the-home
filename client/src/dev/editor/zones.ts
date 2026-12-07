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

/** Muted colours of enemy groups 1..9 on the map (a group keeps its colour on every cell). */
export const GROUP_FILL = ['#c0303080', '#c0703080', '#a0a03080', '#30a07080', '#3090a080', '#5060c080', '#8050b080', '#b0409080', '#80808080'] as const;
export const groupFill = (group: number | undefined): string => (group ? GROUP_FILL[(group - 1) % GROUP_FILL.length] : '#60606080');
