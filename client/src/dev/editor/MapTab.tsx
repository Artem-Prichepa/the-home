import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { MAP_SIZE, type BattleCatalog, type BattleMap } from '../../../../server/src/battlemap/core';
import { validMapId, validMapSize } from './mapRules';
import s from './Editor.module.css';

interface MapTabProps {
  map: BattleMap | null;
  catalog: BattleCatalog;
  /** Texture of a new map and of the cells a larger size adds. */
  newTexture: string;
  onNewTexture: (id: string) => void;
  onInfo: (info: { id: string; name: string }) => void;
  onResize: (width: number, height: number) => void;
}

/**
 * The open map's id, name and size (each change is one undo step) and the texture for new maps. File actions
 * (new, open, save) are in the File menu only. A new id is saved as a new file; the old file stays.
 */
export function MapTab({ map, catalog, newTexture, onNewTexture, onInfo, onResize }: MapTabProps) {
  const { t } = useTranslation();
  return (
    <div className={s.mapTab}>
      {map ? (
        // A new key when the map changes outside the form (undo, another map), so the fields start from it again.
        <MapForm key={`${map.id}|${map.name}|${map.width}x${map.height}`} map={map} onInfo={onInfo} onResize={onResize} />
      ) : (
        <p className={s.dim}>{t('dev.editor.empty')}</p>
      )}
      <label className={s.field}>
        <span>{t('dev.editor.newTexture')}</span>
        <select value={newTexture} onChange={(e) => onNewTexture(e.target.value)}>
          {catalog.textures.map((tx) => (
            <option key={tx.id} value={tx.id}>
              {tx.id}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function MapForm({ map, onInfo, onResize }: { map: BattleMap; onInfo: MapTabProps['onInfo']; onResize: MapTabProps['onResize'] }) {
  const { t } = useTranslation();
  const [id, setId] = useState(map.id);
  const [name, setName] = useState(map.name);
  const [width, setWidth] = useState(String(map.width));
  const [height, setHeight] = useState(String(map.height));
  const [error, setError] = useState<string | null>(null);

  const applyInfo = (e?: FormEvent) => {
    e?.preventDefault();
    const nextId = id.trim();
    const nextName = name.trim() || nextId;
    if (!validMapId(nextId)) return setError(t('dev.editor.badId'));
    setError(null);
    if (nextId !== map.id || nextName !== map.name) onInfo({ id: nextId, name: nextName });
  };
  const applySize = (e: FormEvent) => {
    e.preventDefault();
    const w = Number(width);
    const h = Number(height);
    if (!validMapSize(w) || !validMapSize(h)) return setError(t('dev.editor.badSize', { min: MAP_SIZE.min, max: MAP_SIZE.max }));
    setError(null);
    if ((w < map.width || h < map.height) && !window.confirm(t('dev.editor.shrink'))) return;
    onResize(w, h);
  };

  return (
    <>
      <form className={s.form} onSubmit={applyInfo}>
        <label className={s.field}>
          <span>id</span>
          <input value={id} onChange={(e) => setId(e.target.value)} onBlur={() => applyInfo()} spellCheck={false} />
        </label>
        <label className={s.field}>
          <span>{t('dev.editor.name')}</span>
          <input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => applyInfo()} />
        </label>
        <p className={s.dim}>{t('dev.editor.idHelp')}</p>
        <button type="submit" hidden />
      </form>
      <form className={s.form} onSubmit={applySize}>
        <div className={s.fieldRow}>
          <label className={s.field}>
            <span>{t('dev.editor.width')}</span>
            <input type="number" min={MAP_SIZE.min} max={MAP_SIZE.max} value={width} onChange={(e) => setWidth(e.target.value)} />
          </label>
          <span>×</span>
          <label className={s.field}>
            <span>{t('dev.editor.height')}</span>
            <input type="number" min={MAP_SIZE.min} max={MAP_SIZE.max} value={height} onChange={(e) => setHeight(e.target.value)} />
          </label>
          <button type="submit" className={s.plainButton} disabled={Number(width) === map.width && Number(height) === map.height}>
            {t('dev.editor.resize')}
          </button>
        </div>
      </form>
      {error && (
        <p className={s.bad} role="alert">
          {error}
        </p>
      )}
    </>
  );
}
