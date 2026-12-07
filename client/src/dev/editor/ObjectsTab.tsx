import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { BattleCatalog, ObjectDef } from '../../../../server/src/battlemap/core';
import { buildFolderTree, folderAncestors, NO_FOLDER, objectLabel, objectsInFolder, searchObjects, type FolderNode } from '../../../../server/src/battlemap/folders';
import { cx } from '../../cx';
import { oneOf } from './storage';
import { Thumb } from './Thumb';
import { useTip } from './tooltip';
import { usePref } from './usePref';
import s from './Editor.module.css';

const parseFolder = (raw: unknown): string | null => (typeof raw === 'string' ? raw : null);
const parseList = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []);

/** Everything about an object that matters on the map, for its tooltip. */
function ObjectTip({ def }: { def: ObjectDef }) {
  const { t } = useTranslation();
  const yesNo = (v: boolean) => (v ? t('dev.editor.yes') : t('dev.editor.no'));
  return (
    <>
      <b>{objectLabel(def)}</b>
      <div className={s.tipDim}>{def.id}</div>
      <div>
        {t('dev.editor.size')}: {def.footprint.w}×{def.footprint.h}
      </div>
      <div>
        {t('dev.editor.overlay.passable')}: {yesNo(def.passable)} · {t('dev.editor.overlay.cover')}: {t(`dev.editor.coverValue.${def.cover}`)} · {t('dev.editor.blocksLos')}:{' '}
        {yesNo(def.blocksLos)}
      </div>
      <div>
        {t('dev.editor.openable')}: {yesNo(!!def.openable)}
        {def.openable &&
          ` (${t('dev.editor.whenOpen')}: ${t('dev.editor.overlay.passable').toLowerCase()} ${yesNo(!!def.openPassable)}, ${t('dev.editor.overlay.cover').toLowerCase()} ${t(`dev.editor.coverValue.${def.openCover ?? 'none'}`)})`}
      </div>
    </>
  );
}

interface ObjectsTabProps {
  catalog: BattleCatalog;
  objectId: string;
  onPick: (id: string) => void;
}

/** Folder tree, search and thumbnails of the catalog objects; a click picks the object for placing. */
export function ObjectsTab({ catalog, objectId, onPick }: ObjectsTabProps) {
  return <CatalogBrowser items={catalog.objects} picked={objectId} onPick={onPick} prefKey="objects" tip={(def) => <ObjectTip def={def} />} />;
}

/** What a catalog browser shows of one entry (objects.json and containers.json entries both fit). */
export interface BrowsableItem {
  id: string;
  folder?: string;
  label?: string;
  footprint: { w: number; h: number };
  sprite: string;
}

interface CatalogBrowserProps<T extends BrowsableItem> {
  items: readonly T[];
  picked: string;
  onPick: (id: string) => void;
  /** Where the folder, the open folders and the thumbnail size are remembered (`objects`, `containers`). */
  prefKey: string;
  tip: (item: T) => ReactNode;
}

/** Folder tree, search and thumbnails of a catalog; a click picks the item for placing. */
export function CatalogBrowser<T extends BrowsableItem>({ items, picked, onPick, prefKey, tip: tipOf }: CatalogBrowserProps<T>) {
  const { t } = useTranslation();
  const tip = useTip();
  const objectId = picked;
  const [query, setQuery] = useState('');
  const [folder, setFolder] = usePref(`${prefKey}.folder`, parseFolder);
  const [expanded, setExpanded] = usePref(`${prefKey}.expanded`, parseList);
  const [withSub, setWithSub] = usePref(`${prefKey}.withSubfolders`, oneOf([true, false], true));
  const [size, setSize] = usePref(`${prefKey}.thumbSize`, oneOf(['small', 'large'] as const, 'large'));

  const tree = useMemo(() => buildFolderTree(items), [items]);
  const searching = query.trim().length > 0;
  const shown = useMemo(
    () => (searching ? searchObjects(items, query) : objectsInFolder(items, folder, withSub)),
    [items, query, searching, folder, withSub],
  );

  const toggle = (path: string) => setExpanded((list) => (list.includes(path) ? list.filter((p) => p !== path) : [...list, path]));
  const choose = (path: string | null) => {
    setFolder(path);
    setQuery('');
    if (path) setExpanded((list) => [...new Set([...list, ...folderAncestors(path).slice(0, -1)])]);
  };

  const row = (label: string, path: string | null, count: number, depth: number, node?: FolderNode) => {
    const open = node ? expanded.includes(node.path) : false;
    return (
      <li key={path ?? '*'}>
        <div className={cx(s.treeRow, !searching && folder === path && s.treeRowOn)} style={{ paddingLeft: 6 + depth * 14 }}>
          {node && node.children.length > 0 ? (
            <button type="button" className={s.treeToggle} aria-expanded={open} aria-label={open ? t('dev.editor.collapse') : t('dev.editor.expand')} onClick={() => toggle(node.path)}>
              {open ? '▾' : '▸'}
            </button>
          ) : (
            <span className={s.treeToggle} />
          )}
          <button type="button" className={s.treeName} onClick={() => choose(path)}>
            {label}
          </button>
          <span className={s.treeCount}>{count}</span>
        </div>
        {node && open && node.children.length > 0 && <ul className={s.tree}>{node.children.map((c) => row(c.name, c.path, c.total, depth + 1, c))}</ul>}
      </li>
    );
  };

  return (
    <div className={s.objectsTab}>
      <div className={s.objectsSide}>
        <input type="search" className={s.search} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('dev.editor.search')} aria-label={t('dev.editor.search')} />
        <ul className={cx(s.tree, s.treeRoot)} aria-label={t('dev.editor.folders')}>
          {row(t('dev.editor.allObjects'), null, tree.total, 0)}
          {tree.children.map((c) => row(c.name, c.path, c.total, 0, c))}
          {tree.own > 0 && row(t('dev.editor.noFolder'), NO_FOLDER, tree.own, 0)}
        </ul>
      </div>
      <div className={s.objectsMain}>
        <div className={s.objectsBar}>
          <span className={s.dim}>{searching ? t('dev.editor.found', { n: shown.length }) : t('dev.editor.inFolder', { n: shown.length })}</span>
          <label className={s.check}>
            <input type="checkbox" checked={withSub} onChange={(e) => setWithSub(e.target.checked)} disabled={searching} /> {t('dev.editor.withSubfolders')}
          </label>
          <span className={s.segmented} role="group" aria-label={t('dev.editor.thumbSize')}>
            {(['small', 'large'] as const).map((v) => (
              <button key={v} type="button" aria-pressed={size === v} className={cx(size === v && s.segOn)} onClick={() => setSize(v)}>
                {t(`dev.editor.thumb.${v}`)}
              </button>
            ))}
          </span>
        </div>
        {shown.length === 0 ? (
          <p className={s.dim}>{t('dev.editor.nothing')}</p>
        ) : (
          <div className={cx(s.thumbGrid, size === 'small' && s.thumbGridSmall)}>
            {shown.map((def) => (
              <button
                key={def.id}
                type="button"
                className={cx(s.thumb, objectId === def.id && s.thumbOn)}
                aria-pressed={objectId === def.id}
                aria-label={`${objectLabel(def)} (${def.id})`}
                onClick={() => onPick(def.id)}
                {...tip(() => tipOf(def))}
              >
                <Thumb src={def.sprite} id={def.id} aspect={def.footprint.w / def.footprint.h} />
                <span className={s.thumbLabel}>{objectLabel(def)}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
