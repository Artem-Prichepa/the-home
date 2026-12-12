/**
 * The one table of actions and hot keys of the battle map editor (/dev/editor). The menu bar, the toolbar, the
 * tooltips of the panels and the key handler all read it, so a key changed in the "Hot keys" window shows up
 * everywhere at once. Pure code without DOM types: `npm test` of the server checks it.
 *
 * A key combination is a string of modifiers in a fixed order and the physical key (`KeyboardEvent.code`), e.g.
 * `Ctrl+Shift+KeyS`, so keys work the same in the Ukrainian and the English layout. Meta (Cmd) counts as Ctrl.
 */

export const TOOLS = ['paint', 'fill', 'erase', 'wall', 'object', 'select', 'rotate', 'delete', 'start', 'enemy', 'exit', 'entry', 'portal', 'container', 'cells', 'roof'] as const;
export type Tool = (typeof TOOLS)[number];
export const OVERLAYS = ['none', 'passable', 'cover', 'los'] as const;
export type OverlayMode = (typeof OVERLAYS)[number];
export const TABS = ['objects', 'containers', 'textures', 'zones', 'map'] as const;
export type AssetTab = (typeof TABS)[number];
/** Zoom of the map, in percent (the menu offers each of them). */
export const ZOOM_LEVELS = [25, 50, 75, 100, 150, 200] as const;
export const ZOOM_MIN = ZOOM_LEVELS[0];
export const ZOOM_MAX = ZOOM_LEVELS[ZOOM_LEVELS.length - 1];
export const PANEL_SIDES = ['left', 'bottom'] as const;
export type PanelSide = (typeof PANEL_SIDES)[number];
/** Enemy spawn groups are numbered 1..9. */
export const GROUP_MAX = 9;

export const ACTIONS = [
  'file.new',
  'file.open',
  'file.save',
  'file.saveAs',
  'file.reload',
  'file.close',
  'edit.undo',
  'edit.redo',
  'edit.rotate',
  'edit.toggleOpen',
  'edit.duplicate',
  'edit.delete',
  'edit.deselect',
  'view.grid',
  'view.graph',
  ...OVERLAYS.map((o) => `view.overlay.${o}` as const),
  'view.zoomIn',
  'view.zoomOut',
  ...ZOOM_LEVELS.map((z) => `view.zoom.${z}` as const),
  'view.zoomFit',
  'view.panelSide',
  ...TABS.map((t) => `tab.${t}` as const),
  ...TOOLS.map((t) => `tool.${t}` as const),
  'tool.groupDown',
  'tool.groupUp',
  'help.keys',
] as const;
export type ActionId = (typeof ACTIONS)[number];

export type Bindings = Record<ActionId, string[]>;

/**
 * Standard keys. Photoshop-like where it fits: B brush, G fill (so the grid moved from G to Shift+G), E eraser,
 * V select. Browsers keep Ctrl+N, Ctrl+T, Ctrl+W and Ctrl+1..9 for themselves, so new map is Alt+N and the tabs
 * are plain digits (1..4 as before; the containers tab, added later, is 5). The exploration tools: I entry,
 * P portal, C container, W cells (walls), H roof. Shift+W is the brush of auto-tiled walls.
 */
export const DEFAULT_BINDINGS: Bindings = {
  'file.new': ['Alt+KeyN'],
  'file.open': ['Ctrl+KeyO'],
  'file.save': ['Ctrl+KeyS'],
  'file.saveAs': ['Ctrl+Shift+KeyS'],
  'file.reload': ['Alt+KeyR'],
  'file.close': ['Alt+KeyQ'],
  'edit.undo': ['Ctrl+KeyZ'],
  'edit.redo': ['Ctrl+KeyY', 'Ctrl+Shift+KeyZ'],
  'edit.rotate': ['KeyR'],
  'edit.toggleOpen': ['Shift+KeyO'],
  'edit.duplicate': ['Shift+KeyD'],
  'edit.delete': ['Delete', 'Backspace'],
  'edit.deselect': ['Escape'],
  'view.grid': ['Shift+KeyG'],
  'view.graph': ['Alt+KeyG'],
  'view.overlay.none': ['Shift+Digit1'],
  'view.overlay.passable': ['Shift+Digit2'],
  'view.overlay.cover': ['Shift+Digit3'],
  'view.overlay.los': ['Shift+Digit4'],
  'view.zoomIn': ['Equal', 'NumpadAdd'],
  'view.zoomOut': ['Minus', 'NumpadSubtract'],
  'view.zoom.25': [],
  'view.zoom.50': [],
  'view.zoom.75': [],
  'view.zoom.100': ['Digit0'],
  'view.zoom.150': [],
  'view.zoom.200': [],
  'view.zoomFit': ['KeyF'],
  'view.panelSide': ['KeyL'],
  'tab.objects': ['Digit1'],
  'tab.containers': ['Digit5'],
  'tab.textures': ['Digit2'],
  'tab.zones': ['Digit3'],
  'tab.map': ['Digit4'],
  'tool.paint': ['KeyB'],
  'tool.fill': ['KeyG'],
  'tool.erase': ['KeyE'],
  'tool.wall': ['Shift+KeyW'],
  'tool.object': ['KeyO'],
  'tool.select': ['KeyV'],
  'tool.rotate': ['KeyT'],
  'tool.delete': ['KeyD'],
  'tool.start': ['KeyS'],
  'tool.enemy': ['KeyN'],
  'tool.exit': ['KeyX'],
  'tool.entry': ['KeyI'],
  'tool.portal': ['KeyP'],
  'tool.container': ['KeyC'],
  'tool.cells': ['KeyW'],
  'tool.roof': ['KeyH'],
  'tool.groupDown': ['BracketLeft'],
  'tool.groupUp': ['BracketRight'],
  'help.keys': ['Shift+Slash'],
};

/** The fields of a keyboard event the editor needs (a DOM KeyboardEvent fits). */
export interface KeyLike {
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

const MODIFIER_CODES = new Set(['ControlLeft', 'ControlRight', 'ShiftLeft', 'ShiftRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight', 'OSLeft', 'OSRight', 'CapsLock', 'Fn']);
const COMBO_RE = /^(Ctrl\+)?(Alt\+)?(Shift\+)?([A-Za-z][A-Za-z0-9]*)$/;

/** The combination of a key press, or `null` for a modifier pressed alone (or a key without a code). */
export function comboFromEvent(e: KeyLike): string | null {
  if (!e.code || MODIFIER_CODES.has(e.code)) return null;
  return `${e.ctrlKey || e.metaKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey ? 'Shift+' : ''}${e.code}`;
}

export function isValidCombo(combo: unknown): combo is string {
  if (typeof combo !== 'string') return false;
  const m = COMBO_RE.exec(combo);
  return !!m && !MODIFIER_CODES.has(m[4]);
}

/**
 * Keys a user may not take in the "Hot keys" window: Escape cancels the capture itself, Space and Tab are
 * panning and focus, and the browser never lets a page have Ctrl+N/T/W, Ctrl+Tab or Ctrl+1..9.
 */
export function isReservedCombo(combo: string): boolean {
  if (['Escape', 'Space', 'Tab', 'Shift+Tab', 'Ctrl+Tab', 'Ctrl+Shift+Tab', 'Alt+F4', 'F11', 'F12'].includes(combo)) return true;
  if (/^Ctrl\+(Shift\+)?Key[NTW]$/.test(combo)) return true;
  return /^Ctrl\+Digit[1-9]$/.test(combo);
}

const KEY_NAMES: Record<string, string> = {
  Equal: '=',
  Minus: '-',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Slash: '/',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Backquote: '`',
  Delete: 'Del',
  Escape: 'Esc',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  NumpadAdd: 'Num +',
  NumpadSubtract: 'Num -',
  NumpadMultiply: 'Num *',
  NumpadDivide: 'Num /',
  NumpadDecimal: 'Num .',
  NumpadEnter: 'Num Enter',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
};

/** How a combination is written for people: `Ctrl+Shift+S`, `Del`, `?` (that is Shift+/). */
export function comboLabel(combo: string): string {
  if (combo === 'Shift+Slash') return '?';
  const parts = combo.split('+');
  const code = parts.pop() ?? '';
  let key = KEY_NAMES[code];
  if (!key) {
    if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
    else if (/^Digit\d$/.test(code)) key = code.slice(5);
    else if (/^Numpad\d$/.test(code)) key = `Num ${code.slice(6)}`;
    else key = code;
  }
  return [...parts, key].join('+');
}

/** The first key of an action for menus and tooltips (`Ctrl+S`), or an empty string when it has none. */
export function keyLabel(bindings: Bindings, action: ActionId): string {
  const first = bindings[action][0];
  return first ? comboLabel(first) : '';
}

/** "Brush [B]": a tooltip with the key, or the bare text when the action has no key. */
export function withKey(text: string, bindings: Bindings, action: ActionId): string {
  const key = keyLabel(bindings, action);
  return key ? `${text} [${key}]` : text;
}

export function actionForCombo(bindings: Bindings, combo: string): ActionId | null {
  for (const action of ACTIONS) if (bindings[action].includes(combo)) return action;
  return null;
}

/** Another action that already has this key, if any. */
export function findConflict(bindings: Bindings, action: ActionId, combo: string): ActionId | null {
  for (const other of ACTIONS) if (other !== action && bindings[other].includes(combo)) return other;
  return null;
}

export type RebindResult = { ok: true; bindings: Bindings } | { ok: false; reason: 'conflict'; conflict: ActionId } | { ok: false; reason: 'reserved' | 'invalid' };

/**
 * Gives the action this one key (its other keys go). A key taken by another action is not accepted: the user
 * first changes or clears that action. The input is never changed.
 */
export function rebind(bindings: Bindings, action: ActionId, combo: string): RebindResult {
  if (!isValidCombo(combo)) return { ok: false, reason: 'invalid' };
  if (isReservedCombo(combo)) return { ok: false, reason: 'reserved' };
  const conflict = findConflict(bindings, action, combo);
  if (conflict) return { ok: false, reason: 'conflict', conflict };
  return { ok: true, bindings: { ...bindings, [action]: [combo] } };
}

/** The action loses all its keys (to free one for another action). */
export function unbind(bindings: Bindings, action: ActionId): Bindings {
  return { ...bindings, [action]: [] };
}

const sameKeys = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((k, i) => k === b[i]);

/** Only the actions whose keys differ from the standard ones: what localStorage keeps. */
export function bindingOverrides(bindings: Bindings): Partial<Bindings> {
  const out: Partial<Bindings> = {};
  for (const action of ACTIONS) if (!sameKeys(bindings[action], DEFAULT_BINDINGS[action])) out[action] = [...bindings[action]];
  return out;
}

/** Every key bound to more than one action. */
export function duplicateCombos(bindings: Bindings): string[] {
  const seen = new Map<string, number>();
  for (const action of ACTIONS) for (const combo of bindings[action]) seen.set(combo, (seen.get(combo) ?? 0) + 1);
  return [...seen].filter(([, n]) => n > 1).map(([combo]) => combo);
}

/**
 * The keys from what localStorage held (any JSON, possibly old or broken): the standard keys with the saved
 * overrides on top. Unknown actions and bad keys are skipped. If a standard key of an action the user never
 * changed clashes with a saved one, the user's choice wins; anything still clashing falls back to the standard set.
 */
export function loadBindings(saved: unknown): Bindings {
  const out: Bindings = { ...DEFAULT_BINDINGS };
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return out;
  const overridden = new Set<ActionId>();
  for (const [key, value] of Object.entries(saved as Record<string, unknown>)) {
    if (!(ACTIONS as readonly string[]).includes(key) || !Array.isArray(value)) continue;
    const action = key as ActionId;
    out[action] = [...new Set(value.filter(isValidCombo))];
    overridden.add(action);
  }
  for (const combo of duplicateCombos(out)) {
    for (const action of ACTIONS) if (!overridden.has(action)) out[action] = out[action].filter((c) => c !== combo);
  }
  return duplicateCombos(out).length ? { ...DEFAULT_BINDINGS } : out;
}

/** Next zoom level up or down from any zoom (the wheel and "fit" give values between the levels). */
export function zoomStep(zoom: number, dir: 1 | -1): number {
  if (dir > 0) return ZOOM_LEVELS.find((z) => z > zoom + 0.5) ?? ZOOM_MAX;
  return [...ZOOM_LEVELS].reverse().find((z) => z < zoom - 0.5) ?? ZOOM_MIN;
}

export const clampZoom = (zoom: number): number => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(zoom)));

/** The zoom (percent) at which a map of `mapW` x `mapH` pixels (at 100 %) fits in the viewport. */
export function fitZoom(viewW: number, viewH: number, mapW: number, mapH: number): number {
  if (viewW <= 0 || viewH <= 0 || mapW <= 0 || mapH <= 0) return 100;
  return clampZoom(Math.floor(Math.min(viewW / mapW, viewH / mapH) * 100));
}
