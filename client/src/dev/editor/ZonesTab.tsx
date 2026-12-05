import { useTranslation } from 'react-i18next';
import type { MapZones } from '../../../../server/src/battlemap/core';
import { GROUP_MAX, keyLabel, type ActionId, type Bindings, type Tool } from '../../../../server/src/battlemap/editor/actions';
import { cx } from '../../cx';
import { actionTip } from './labels';
import { useTip } from './tooltip';
import { ZONE_STYLE } from './zones';
import s from './Editor.module.css';

const ZONE_TOOLS = [
  { tool: 'start', zone: 'playerStart', style: ZONE_STYLE.start },
  { tool: 'enemy', zone: 'enemySpawn', style: ZONE_STYLE.enemy },
  { tool: 'exit', zone: 'exit', style: ZONE_STYLE.exit },
] as const;

interface ZonesTabProps {
  zones: MapZones | null;
  tool: Tool;
  group: number;
  bindings: Bindings;
  onAction: (action: ActionId) => void;
  onGroup: (group: number) => void;
}

/** Tools for the player start, enemy spawns (with a group number) and the exit; a click on a mark removes it. */
export function ZonesTab({ zones, tool, group, bindings, onAction, onGroup }: ZonesTabProps) {
  const { t } = useTranslation();
  const tip = useTip();
  return (
    <div className={s.zonesTab}>
      {ZONE_TOOLS.map((z) => {
        const label = actionTip(t, bindings, `tool.${z.tool}`);
        return (
          <div key={z.tool} className={s.zoneRow}>
            <button
              type="button"
              className={cx(s.zoneButton, tool === z.tool && s.zoneButtonOn)}
              aria-pressed={tool === z.tool}
              disabled={!zones}
              onClick={() => onAction(`tool.${z.tool}`)}
              {...tip(() => label)}
            >
              <span className={s.zoneSwatch} style={{ background: z.style.fill }}>
                {z.style.label}
              </span>
              {label}
            </button>
            <span className={s.dim}>{t('dev.editor.marks', { n: zones?.[z.zone].length ?? 0 })}</span>
          </div>
        );
      })}
      <label className={s.field}>
        <span>{t('dev.editor.group')}</span>
        <input type="number" min={1} max={GROUP_MAX} value={group} onChange={(e) => onGroup(Math.min(GROUP_MAX, Math.max(1, Number(e.target.value) || 1)))} />
        <span className={s.dim}>
          {[keyLabel(bindings, 'tool.groupDown'), keyLabel(bindings, 'tool.groupUp')].filter(Boolean).join(' / ')}
        </span>
      </label>
      <p className={s.dim}>{t('dev.editor.zonesHelp')}</p>
    </div>
  );
}
