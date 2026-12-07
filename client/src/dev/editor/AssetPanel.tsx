import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import type { BattleCatalog, BattleMap, ContainerCatalog } from '../../../../server/src/battlemap/core';
import { TABS, type ActionId, type AssetTab, type Bindings, type PanelSide, type Tool } from '../../../../server/src/battlemap/editor/actions';
import { cx } from '../../cx';
import { ContainersTab } from './ContainersTab';
import { actionTip } from './labels';
import { MapTab } from './MapTab';
import { ObjectsTab } from './ObjectsTab';
import { TexturesTab } from './TexturesTab';
import { useTip } from './tooltip';
import { ZonesTab } from './ZonesTab';
import s from './Editor.module.css';

interface AssetPanelProps {
  side: PanelSide;
  tab: AssetTab;
  catalog: BattleCatalog;
  containers: ContainerCatalog;
  containerType: string;
  onPickContainer: (type: string) => void;
  map: BattleMap | null;
  bindings: Bindings;
  tool: Tool;
  objectId: string;
  texture: string;
  group: number;
  newTexture: string;
  onAction: (action: ActionId) => void;
  onPickObject: (id: string) => void;
  onPickTexture: (id: string) => void;
  onGroup: (group: number) => void;
  onNewTexture: (id: string) => void;
  onInfo: (info: { id: string; name: string }) => void;
  onResize: (width: number, height: number) => void;
}

/**
 * The asset panel: named tabs (objects, containers, textures, zones, map), each with its key. Every tab stays mounted and
 * only the active one is shown, so a search or a scroll position survives switching tabs.
 */
export const AssetPanel = memo(function AssetPanel(props: AssetPanelProps) {
  const { side, tab, catalog, map, bindings, tool, objectId, texture, group, newTexture, onAction } = props;
  const { t } = useTranslation();
  const tip = useTip();
  return (
    <aside className={cx(s.assets, side === 'bottom' ? s.assetsBottom : s.assetsLeft)} aria-label={t('dev.editor.assets')}>
      <div className={s.tabs} role="tablist">
        {TABS.map((id) => {
          const label = actionTip(t, bindings, `tab.${id}`);
          return (
            <button
              key={id}
              type="button"
              role="tab"
              id={`asset-tab-${id}`}
              aria-selected={tab === id}
              aria-controls={`asset-panel-${id}`}
              className={cx(s.tab, tab === id && s.tabOn)}
              onClick={() => onAction(`tab.${id}`)}
              {...tip(() => label)}
            >
              {t(`dev.editor.tabs.${id}`)}
            </button>
          );
        })}
      </div>
      {TABS.map((id) => (
        <div key={id} role="tabpanel" id={`asset-panel-${id}`} aria-labelledby={`asset-tab-${id}`} hidden={tab !== id} className={s.tabBody}>
          {id === 'objects' && <ObjectsTab catalog={catalog} objectId={objectId} onPick={props.onPickObject} />}
          {id === 'containers' && <ContainersTab containers={props.containers} type={props.containerType} onPick={props.onPickContainer} />}
          {id === 'textures' && <TexturesTab catalog={catalog} texture={texture} onPick={props.onPickTexture} />}
          {id === 'zones' && <ZonesTab zones={map?.zones ?? null} tool={tool} group={group} bindings={bindings} onAction={onAction} onGroup={props.onGroup} />}
          {id === 'map' && (
            <MapTab map={map} catalog={catalog} newTexture={newTexture} onNewTexture={props.onNewTexture} onInfo={props.onInfo} onResize={props.onResize} />
          )}
        </div>
      ))}
    </aside>
  );
});
