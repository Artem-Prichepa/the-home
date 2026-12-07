import { useTranslation } from 'react-i18next';
import type { ContainerCatalog, ContainerDef } from '../../../../server/src/battlemap/core';
import { CatalogBrowser } from './ObjectsTab';
import s from './Editor.module.css';

/** Everything about a container type that matters for a map, for its tooltip. */
export function ContainerTip({ def }: { def: ContainerDef }) {
  const { t } = useTranslation();
  const yesNo = (v: boolean) => (v ? t('dev.editor.yes') : t('dev.editor.no'));
  return (
    <>
      <b>{def.label}</b>
      <div className={s.tipDim}>{def.id}</div>
      <div>
        {t('dev.editor.size')}: {def.footprint.w}×{def.footprint.h} · {t('dev.editor.rarity')}: {t(`dev.editor.rarityValue.${def.rarity}`)}
      </div>
      <div>
        {t('dev.editor.capacity')}: {def.capacity} · {t('dev.editor.lootTable')}: {def.lootTable}
      </div>
      <div>
        {t('dev.editor.overlay.passable')}: {yesNo(def.passable)} · {t('dev.editor.blocksLos')}: {yesNo(def.blocksLos)}
      </div>
      {def.lockDefault && (
        <div>
          {t('dev.editor.lock.title')}: dc {def.lockDefault.dc} ({def.lockDefault.methods.map((m) => t(`dev.editor.lock.method.${m}`)).join(', ')})
        </div>
      )}
    </>
  );
}

interface ContainersTabProps {
  containers: ContainerCatalog;
  type: string;
  onPick: (type: string) => void;
}

/** The container catalog like the objects: folders, search, thumbnails; a click picks the type for the container tool. */
export function ContainersTab({ containers, type, onPick }: ContainersTabProps) {
  return <CatalogBrowser items={containers.containers} picked={type} onPick={onPick} prefKey="containers" tip={(def) => <ContainerTip def={def} />} />;
}
