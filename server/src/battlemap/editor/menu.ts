/**
 * The menu bar of the battle map editor as data: which items each menu has, whether each is available or
 * checked, and its key from the bindings. The client only draws it; tests check it without a browser. The key
 * handler asks {@link isActionEnabled} too, so a key never does what its greyed-out menu item would not.
 */
import type { PartKind } from '../parts';
import { keyLabel, OVERLAYS, TABS, TOOLS, ZOOM_LEVELS, GROUP_MAX, type ActionId, type AssetTab, type Bindings, type OverlayMode, type PanelSide, type Tool } from './actions';

/** What the menu needs to know about the editor right now. */
export interface EditorStatus {
  hasMap: boolean;
  /** The open map has a file (a new map does not until its first save). */
  onDisk: boolean;
  canUndo: boolean;
  canRedo: boolean;
  hasSelection: boolean;
  /** The selected object is a door, a gate or a window. */
  selectionOpenable: boolean;
  /** What is selected (absent: an object, as before the exploration parts). */
  selectionKind?: PartKind | null;
  tool: Tool;
  overlay: OverlayMode;
  grid: boolean;
  /** Percent. */
  zoom: number;
  panelSide: PanelSide;
  tab: AssetTab;
  group: number;
}

export const MENUS = ['file', 'edit', 'view', 'tools', 'help'] as const;
export type MenuId = (typeof MENUS)[number];

export interface MenuItem {
  action: ActionId;
  enabled: boolean;
  /** Set for items that are on or off (a tool, an overlay, the grid); undefined for plain commands. */
  checked?: boolean;
  /** The first key of the action as people write it, empty when it has none. */
  keys: string;
}

export interface MenuDef {
  id: MenuId;
  /** `null` is a separator line. */
  items: (MenuItem | null)[];
}

const LAYOUT: Record<MenuId, (ActionId | null)[]> = {
  file: ['file.new', 'file.open', null, 'file.save', 'file.saveAs', null, 'file.reload', null, 'file.close'],
  edit: ['edit.undo', 'edit.redo', null, 'edit.rotate', 'edit.toggleOpen', 'edit.duplicate', 'edit.delete', 'edit.deselect'],
  view: [
    'view.grid',
    null,
    ...OVERLAYS.map((o) => `view.overlay.${o}` as const),
    null,
    'view.zoomIn',
    'view.zoomOut',
    ...ZOOM_LEVELS.map((z) => `view.zoom.${z}` as const),
    'view.zoomFit',
    null,
    ...TABS.map((t) => `tab.${t}` as const),
    'view.panelSide',
    null,
    'view.graph',
  ],
  tools: [...TOOLS.map((t) => `tool.${t}` as const), null, 'tool.groupDown', 'tool.groupUp'],
  help: ['help.keys'],
};

/** Objects and containers turn and can be copied; portals and entries cannot. */
const turnable = (s: EditorStatus) => !s.selectionKind || s.selectionKind === 'object' || s.selectionKind === 'container';

/** Whether the action can run now (a disabled one is greyed out in the menu and ignored by its key). */
export function isActionEnabled(action: ActionId, s: EditorStatus): boolean {
  switch (action) {
    case 'file.new':
    case 'file.open':
    case 'file.close':
    case 'help.keys':
    case 'view.panelSide':
    case 'view.graph':
    case 'tab.objects':
    case 'tab.containers':
    case 'tab.textures':
    case 'tab.zones':
    case 'tab.map':
      return true;
    case 'file.save':
    case 'file.saveAs':
      return s.hasMap;
    case 'file.reload':
      return s.hasMap && s.onDisk;
    case 'edit.undo':
      return s.canUndo;
    case 'edit.redo':
      return s.canRedo;
    case 'edit.rotate':
      return s.hasMap && ((s.hasSelection && turnable(s)) || s.tool === 'object' || s.tool === 'container');
    case 'edit.duplicate':
      return s.hasSelection && turnable(s);
    case 'edit.toggleOpen':
      return s.hasSelection && s.selectionOpenable;
    case 'edit.delete':
    case 'edit.deselect':
      return s.hasSelection;
    case 'tool.groupDown':
      return s.hasMap && s.group > 1;
    case 'tool.groupUp':
      return s.hasMap && s.group < GROUP_MAX;
    default:
      // The rest of the view and the tools need a map to work on.
      return s.hasMap;
  }
}

/** On or off for toggles and choices; undefined for plain commands. */
export function isActionChecked(action: ActionId, s: EditorStatus): boolean | undefined {
  const [group, name] = [action.slice(0, action.indexOf('.')), action.slice(action.indexOf('.') + 1)];
  if (action === 'view.grid') return s.grid;
  if (action === 'view.panelSide') return s.panelSide === 'bottom';
  if (action.startsWith('view.overlay.')) return s.overlay === action.slice('view.overlay.'.length);
  if (action.startsWith('view.zoom.')) return s.zoom === Number(action.slice('view.zoom.'.length));
  if (group === 'tab') return s.tab === name;
  if (group === 'tool' && (TOOLS as readonly string[]).includes(name)) return s.tool === name;
  return undefined;
}

export function buildMenus(status: EditorStatus, bindings: Bindings): MenuDef[] {
  return MENUS.map((id) => ({
    id,
    items: LAYOUT[id].map((action) => {
      if (!action) return null;
      const item: MenuItem = { action, enabled: isActionEnabled(action, status), keys: keyLabel(bindings, action) };
      const checked = isActionChecked(action, status);
      if (checked !== undefined) item.checked = checked;
      return item;
    }),
  }));
}

/** Every action the menus offer (the "Hot keys" window lists these). */
export const MENU_ACTIONS: readonly ActionId[] = MENUS.flatMap((id) => LAYOUT[id].filter((a): a is ActionId => a !== null));
