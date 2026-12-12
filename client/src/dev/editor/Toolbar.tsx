import { memo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { TOOLS, type ActionId, type Bindings, type Tool } from '../../../../server/src/battlemap/editor/actions';
import { isActionEnabled, type EditorStatus } from '../../../../server/src/battlemap/editor/menu';
import { cx } from '../../cx';
import { Icon, type IconName } from './Icon';
import { actionTip } from './labels';
import { useTip } from './tooltip';
import { ZONE_STYLE } from './zones';
import s from './Editor.module.css';

const TOOL_ICON: Partial<Record<Tool, IconName>> = {
  paint: 'paint',
  fill: 'fill',
  erase: 'erase',
  wall: 'wall',
  object: 'object',
  select: 'select',
  rotate: 'rotate',
  delete: 'delete',
  entry: 'entry',
  portal: 'portal',
  container: 'container',
  cells: 'cells',
  roof: 'roof',
};
const ZONE_OF: Partial<Record<Tool, keyof typeof ZONE_STYLE>> = { start: 'start', enemy: 'enemy', exit: 'exit' };

interface ToolbarProps {
  status: EditorStatus;
  bindings: Bindings;
  onAction: (action: ActionId) => void;
}

/** Quick buttons for the most used actions; everything here is in the menus too. */
export const Toolbar = memo(function Toolbar({ status, bindings, onAction }: ToolbarProps) {
  const { t } = useTranslation();
  const tip = useTip();

  const button = (action: ActionId, content: ReactNode, active = false) => {
    const label = actionTip(t, bindings, action);
    return (
      <button
        key={action}
        type="button"
        className={cx(s.toolButton, active && s.toolButtonOn)}
        disabled={!isActionEnabled(action, status)}
        aria-label={label}
        aria-pressed={active || undefined}
        onClick={() => onAction(action)}
        {...tip(() => label)}
      >
        {content}
      </button>
    );
  };

  return (
    <div className={s.toolbar} role="toolbar" aria-label={t('dev.editor.toolbar')}>
      {button('edit.undo', <Icon name="undo" />)}
      {button('edit.redo', <Icon name="redo" />)}
      <span className={s.toolSep} />
      {TOOLS.map((tool) => {
        const icon = TOOL_ICON[tool];
        const zone = ZONE_OF[tool];
        return button(
          `tool.${tool}`,
          icon ? (
            <Icon name={icon} />
          ) : (
            <span className={s.zoneSwatch} style={{ background: zone && ZONE_STYLE[zone].fill }}>
              {zone && ZONE_STYLE[zone].label}
            </span>
          ),
          status.tool === tool,
        );
      })}
      <span className={s.toolSep} />
      {button('view.zoomOut', <Icon name="zoomOut" />)}
      <span className={s.zoomValue}>{status.zoom} %</span>
      {button('view.zoomIn', <Icon name="zoomIn" />)}
      {button('view.zoomFit', <Icon name="fit" />)}
      <span className={s.toolSep} />
      {button('view.grid', <Icon name="grid" />, status.grid)}
      {button('view.graph', <Icon name="graph" />)}
      {status.hasSelection && (
        <>
          <span className={s.toolSep} />
          <span className={s.zoomValue}>{t('dev.editor.status.selected')}:</span>
          {isActionEnabled('edit.rotate', status) && button('edit.rotate', <Icon name="rotate" />)}
          {isActionEnabled('edit.duplicate', status) && button('edit.duplicate', <Icon name="duplicate" />)}
          {status.selectionOpenable && button('edit.toggleOpen', <Icon name="door" />)}
          {button('edit.delete', <Icon name="delete" />)}
        </>
      )}
    </div>
  );
});
