import type { TFunction } from 'i18next';
import { OVERLAYS, TABS, TOOLS, withKey, type ActionId, type Bindings } from '../../../../server/src/battlemap/editor/actions';

const tail = (action: string, prefix: string) => (action.startsWith(prefix) ? action.slice(prefix.length) : null);

/**
 * The name of an action for menus, tooltips and the "Hot keys" window. Tools, overlays and tabs reuse the names
 * the panels show, so each text exists once.
 */
export function actionLabel(t: TFunction, action: ActionId): string {
  const tool = tail(action, 'tool.');
  if (tool && (TOOLS as readonly string[]).includes(tool)) return t(`dev.editor.tool.${tool}`);
  const overlay = tail(action, 'view.overlay.');
  if (overlay && (OVERLAYS as readonly string[]).includes(overlay)) return t(`dev.editor.overlay.${overlay}`);
  const zoom = tail(action, 'view.zoom.');
  if (zoom) return `${zoom} %`;
  const tab = tail(action, 'tab.');
  if (tab && (TABS as readonly string[]).includes(tab)) return t(`dev.editor.tabs.${tab}`);
  return t(`dev.editor.action.${action}`);
}

/** "Brush [B]". */
export const actionTip = (t: TFunction, bindings: Bindings, action: ActionId): string => withKey(actionLabel(t, action), bindings, action);
