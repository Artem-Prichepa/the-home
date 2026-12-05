import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { MAP_SIZE, type BattleCatalog } from '../../../../server/src/battlemap/core';
import { cx } from '../../cx';
import { validMapId, validMapSize } from './mapRules';
import s from './Editor.module.css';

export interface MapSummary {
  id: string;
  name: string;
  tags: string[];
  broken?: boolean;
}

/** A modal window: Esc or a click outside closes it; the first field (or button) gets the focus. */
export function Dialog({ title: menuTitle, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  // Titles reuse the menu item texts, minus the "…" that means "opens a window".
  const title = menuTitle.replace(/…$/, '');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>('input, select, button:not([data-close])')?.focus();
  }, []);
  return (
    <div className={s.backdrop} onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cx(s.dialog, wide && s.dialogWide)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
          }
        }}
      >
        <header className={s.dialogHead}>
          <h2>{title}</h2>
          <button type="button" data-close className={s.plainButton} onClick={onClose} aria-label="×">
            ×
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}

export function NewMapDialog({ catalog, maps, texture, onCreate, onClose }: {
  catalog: BattleCatalog;
  maps: MapSummary[];
  texture: string;
  onCreate: (opts: { id: string; name: string; width: number; height: number; texture: string }) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [form, setForm] = useState({ id: '', name: '', width: '24', height: '16', texture });
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const id = form.id.trim();
    const width = Number(form.width);
    const height = Number(form.height);
    if (!validMapId(id)) return setError(t('dev.editor.badId'));
    if (maps.some((m) => m.id === id)) return setError(t('dev.editor.exists'));
    if (!validMapSize(width) || !validMapSize(height)) return setError(t('dev.editor.badSize', { min: MAP_SIZE.min, max: MAP_SIZE.max }));
    onCreate({ id, name: form.name.trim() || id, width, height, texture: form.texture });
  };
  return (
    <Dialog title={t('dev.editor.action.file.new')} onClose={onClose}>
      <form className={s.form} onSubmit={submit}>
        <label className={s.field}>
          <span>id</span>
          <input value={form.id} onChange={(e) => setForm({ ...form, id: e.target.value })} placeholder="depot-2" spellCheck={false} required />
        </label>
        <label className={s.field}>
          <span>{t('dev.editor.name')}</span>
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </label>
        <div className={s.fieldRow}>
          <label className={s.field}>
            <span>{t('dev.editor.width')}</span>
            <input type="number" min={MAP_SIZE.min} max={MAP_SIZE.max} value={form.width} onChange={(e) => setForm({ ...form, width: e.target.value })} />
          </label>
          <span>×</span>
          <label className={s.field}>
            <span>{t('dev.editor.height')}</span>
            <input type="number" min={MAP_SIZE.min} max={MAP_SIZE.max} value={form.height} onChange={(e) => setForm({ ...form, height: e.target.value })} />
          </label>
        </div>
        <label className={s.field}>
          <span>{t('dev.editor.newTexture')}</span>
          <select value={form.texture} onChange={(e) => setForm({ ...form, texture: e.target.value })}>
            {catalog.textures.map((tx) => (
              <option key={tx.id} value={tx.id}>
                {tx.id}
              </option>
            ))}
          </select>
        </label>
        {error && (
          <p className={s.bad} role="alert">
            {error}
          </p>
        )}
        <div className={s.dialogButtons}>
          <button type="button" className={s.plainButton} onClick={onClose}>
            {t('dev.editor.cancel')}
          </button>
          <button type="submit" className={cx(s.plainButton, s.primaryButton)}>
            {t('dev.editor.create')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function OpenMapDialog({ maps, current, onOpen, onClose }: { maps: MapSummary[]; current: string | null; onOpen: (id: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Dialog title={t('dev.editor.action.file.open')} onClose={onClose}>
      {maps.length === 0 ? (
        <p className={s.dim}>{t('dev.editor.noMaps')}</p>
      ) : (
        <ul className={s.mapList}>
          {maps.map((m) => (
            <li key={m.id}>
              <button type="button" className={cx(s.mapListItem, m.id === current && s.mapListItemOn)} onClick={() => onOpen(m.id)}>
                <b>{m.name}</b>
                <span className={s.dim}>{m.id}</span>
                {m.tags.length > 0 && <span className={s.dim}>{m.tags.join(', ')}</span>}
                {m.broken && <span className={s.bad}>{t('dev.editor.broken')}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

export function SaveAsDialog({ maps, id, onSave, onClose }: { maps: MapSummary[]; id: string; onSave: (id: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [value, setValue] = useState(id);
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next = value.trim();
    if (!validMapId(next)) return setError(t('dev.editor.badId'));
    if (maps.some((m) => m.id === next) && !window.confirm(t('dev.editor.overwrite', { id: next }))) return;
    onSave(next);
  };
  return (
    <Dialog title={t('dev.editor.action.file.saveAs')} onClose={onClose}>
      <form className={s.form} onSubmit={submit}>
        <label className={s.field}>
          <span>{t('dev.editor.newId')}</span>
          <input value={value} onChange={(e) => setValue(e.target.value)} spellCheck={false} required />
        </label>
        <p className={s.dim}>{t('dev.editor.saveAsHelp')}</p>
        {error && (
          <p className={s.bad} role="alert">
            {error}
          </p>
        )}
        <div className={s.dialogButtons}>
          <button type="button" className={s.plainButton} onClick={onClose}>
            {t('dev.editor.cancel')}
          </button>
          <button type="submit" className={cx(s.plainButton, s.primaryButton)}>
            {t('dev.editor.action.file.save')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
