import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { comboFromEvent, comboLabel, DEFAULT_BINDINGS, rebind, unbind, type ActionId, type Bindings } from '../../../../server/src/battlemap/editor/actions';
import { buildMenus, MENUS, type EditorStatus } from '../../../../server/src/battlemap/editor/menu';
import { cx } from '../../cx';
import { Dialog } from './Dialogs';
import { actionLabel } from './labels';
import s from './Editor.module.css';

interface KeysDialogProps {
  bindings: Bindings;
  status: EditorStatus;
  onChange: (bindings: Bindings) => void;
  onClose: () => void;
}

/**
 * Every action with its keys, grouped like the menus. Click a row, then press the new key: it replaces the
 * action's keys. A key that another action has is refused (that action is named) until it is changed or cleared.
 */
export function KeysDialog({ bindings, status, onChange, onClose }: KeysDialogProps) {
  const { t } = useTranslation();
  const [capturing, setCapturing] = useState<ActionId | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const menus = buildMenus(status, bindings);

  // While waiting for a key, take every key press before the editor (and the dialog's own Esc) sees it.
  useEffect(() => {
    if (!capturing) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') {
        setCapturing(null);
        setNote(null);
        return;
      }
      const combo = comboFromEvent(e);
      if (!combo) return;
      const r = rebind(bindings, capturing, combo);
      if (r.ok) {
        onChange(r.bindings);
        setNote({ ok: true, text: t('dev.editor.keys.assigned', { key: comboLabel(combo), action: actionLabel(t, capturing) }) });
      } else if (r.reason === 'conflict') {
        setNote({ ok: false, text: t('dev.editor.keys.conflict', { key: comboLabel(combo), action: actionLabel(t, r.conflict) }) });
      } else {
        setNote({ ok: false, text: t('dev.editor.keys.reserved', { key: comboLabel(combo) }) });
      }
      setCapturing(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [capturing, bindings, onChange, t]);

  return (
    <Dialog title={t('dev.editor.action.help.keys')} onClose={() => (capturing ? setCapturing(null) : onClose())} wide>
      <p className={s.dim}>{t('dev.editor.keys.help')}</p>
      <p className={cx(s.keysNote, note && (note.ok ? s.good : s.bad))} role="status" aria-live="polite">
        {capturing ? t('dev.editor.keys.press', { action: actionLabel(t, capturing) }) : (note?.text ?? '')}
      </p>
      <div className={s.keysTable}>
        {MENUS.map((menu) => (
          <section key={menu}>
            <h3>{t(`dev.editor.menu.${menu}`)}</h3>
            <table>
              <tbody>
                {menus
                  .find((m) => m.id === menu)!
                  .items.filter((i) => i !== null)
                  .map((item) => {
                    const keys = bindings[item.action];
                    const changed = keys.join() !== DEFAULT_BINDINGS[item.action].join();
                    return (
                      <tr key={item.action} className={cx(capturing === item.action && s.keysRowOn)}>
                        <td>
                          <button type="button" className={s.keysAction} onClick={() => setCapturing(item.action)} aria-label={t('dev.editor.keys.change', { action: actionLabel(t, item.action) })}>
                            {actionLabel(t, item.action)}
                          </button>
                        </td>
                        <td className={cx(s.keysKeys, changed && s.keysChanged)}>
                          {capturing === item.action ? '…' : keys.length ? keys.map(comboLabel).join(' / ') : '—'}
                        </td>
                        <td>
                          <button
                            type="button"
                            className={s.plainButton}
                            disabled={!keys.length}
                            onClick={() => onChange(unbind(bindings, item.action))}
                            aria-label={t('dev.editor.keys.clear', { action: actionLabel(t, item.action) })}
                          >
                            ×
                          </button>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </section>
        ))}
      </div>
      <div className={s.dialogButtons}>
        <button
          type="button"
          className={s.plainButton}
          onClick={() => {
            if (!window.confirm(t('dev.editor.keys.resetConfirm'))) return;
            onChange({ ...DEFAULT_BINDINGS });
            setNote({ ok: true, text: t('dev.editor.keys.resetDone') });
          }}
        >
          {t('dev.editor.keys.reset')}
        </button>
        <button type="button" className={cx(s.plainButton, s.primaryButton)} onClick={onClose}>
          {t('dev.editor.done')}
        </button>
      </div>
    </Dialog>
  );
}
