import { memo, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ActionId } from '../../../../server/src/battlemap/editor/actions';
import type { MenuDef, MenuId } from '../../../../server/src/battlemap/editor/menu';
import { cx } from '../../cx';
import { actionLabel } from './labels';
import s from './Editor.module.css';

interface MenuBarProps {
  menus: MenuDef[];
  onAction: (action: ActionId) => void;
  /** The editor title (map name, id, `*`), left of the menus. */
  title: ReactNode;
  /** Right end of the bar (language, hot keys button). */
  extra?: ReactNode;
}

/**
 * The menu bar, as in desktop editors: a click opens a menu; while one is open, pointing at another menu opens
 * that one; a click outside or Esc closes it. Keyboard: Enter / Space / ↓ open a menu, ↑ ↓ move between items,
 * ← → go to the next menu, Esc closes. Each item shows its key from the same table the key handler uses.
 */
export const MenuBar = memo(function MenuBar({ menus, onAction, title, extra }: MenuBarProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<MenuId | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<MenuId, HTMLButtonElement>());
  const items = useRef<HTMLButtonElement[]>([]);
  /** After opening from the keyboard: focus the first (or last) item once the popup is drawn. */
  const focusOnOpen = useRef<'first' | 'last' | null>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (bar.current && !bar.current.contains(e.target as Node)) setOpen(null);
    };
    window.addEventListener('pointerdown', outside);
    return () => window.removeEventListener('pointerdown', outside);
  }, [open]);

  useEffect(() => {
    if (!open || !focusOnOpen.current) return;
    const enabled = items.current.filter((b) => b && !b.disabled);
    (focusOnOpen.current === 'first' ? enabled[0] : enabled[enabled.length - 1])?.focus();
    focusOnOpen.current = null;
  }, [open]);

  const ids = menus.map((m) => m.id);
  const neighbour = (id: MenuId, dir: 1 | -1) => ids[(ids.indexOf(id) + dir + ids.length) % ids.length];

  const openMenu = (id: MenuId, focus: 'first' | 'last' | null) => {
    focusOnOpen.current = focus;
    setOpen(id);
    if (!focus) buttons.current.get(id)?.focus();
  };
  const close = (refocus: boolean) => {
    const was = open;
    setOpen(null);
    if (refocus && was) buttons.current.get(was)?.focus();
  };

  const onButtonKey = (id: MenuId, e: KeyboardEvent) => {
    let handled = true;
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') openMenu(id, 'first');
    else if (e.key === 'ArrowUp') openMenu(id, 'last');
    else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const next = neighbour(id, e.key === 'ArrowRight' ? 1 : -1);
      if (open) openMenu(next, 'first');
      else buttons.current.get(next)?.focus();
    } else if (e.key === 'Escape' && open) close(true);
    else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const onPopupKey = (id: MenuId, e: KeyboardEvent) => {
    const enabled = items.current.filter((b) => b && !b.disabled);
    const at = enabled.indexOf(document.activeElement as HTMLButtonElement);
    let handled = true;
    if (e.key === 'ArrowDown') enabled[(at + 1) % enabled.length]?.focus();
    else if (e.key === 'ArrowUp') enabled[(at - 1 + enabled.length) % enabled.length]?.focus();
    else if (e.key === 'Home') enabled[0]?.focus();
    else if (e.key === 'End') enabled[enabled.length - 1]?.focus();
    else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') openMenu(neighbour(id, e.key === 'ArrowRight' ? 1 : -1), 'first');
    else if (e.key === 'Escape') close(true);
    else if (e.key === 'Tab') {
      close(false);
      handled = false;
    } else handled = e.key === 'Enter' || e.key === ' ';
    if (handled && e.key !== 'Enter' && e.key !== ' ') e.preventDefault();
    // Navigation keys stay in the menu; anything else reaches the editor's key handler.
    if (handled) e.stopPropagation();
  };

  const current = menus.find((m) => m.id === open);
  items.current = [];

  return (
    <div className={s.menubar} ref={bar}>
      <div className={s.appTitle}>{title}</div>
      <div role="menubar" className={s.menus} aria-label={t('dev.editor.title')}>
        {menus.map((m) => (
          <div key={m.id} className={s.menuSlot}>
            <button
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={open === m.id}
              className={cx(s.menuButton, open === m.id && s.menuButtonOpen)}
              ref={(el) => {
                if (el) buttons.current.set(m.id, el);
              }}
              onClick={() => (open === m.id ? close(false) : openMenu(m.id, null))}
              onPointerEnter={() => {
                if (open && open !== m.id) openMenu(m.id, null);
              }}
              onKeyDown={(e) => onButtonKey(m.id, e)}
            >
              {t(`dev.editor.menu.${m.id}`)}
            </button>
            {current?.id === m.id && (
              <div role="menu" className={s.menuPopup} aria-label={t(`dev.editor.menu.${m.id}`)} onKeyDown={(e) => onPopupKey(m.id, e)}>
                {m.items.map((item, i) =>
                  item ? (
                    <button
                      key={item.action}
                      type="button"
                      role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
                      aria-checked={item.checked}
                      disabled={!item.enabled}
                      className={s.menuItem}
                      ref={(el) => {
                        if (el) items.current.push(el);
                      }}
                      onClick={() => {
                        close(false);
                        onAction(item.action);
                      }}
                    >
                      <span className={s.menuCheck}>{item.checked ? '✓' : ''}</span>
                      <span>{actionLabel(t, item.action)}</span>
                      <kbd className={s.menuKey}>{item.keys}</kbd>
                    </button>
                  ) : (
                    <hr key={`sep${i}`} className={s.menuSep} />
                  ),
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      {extra && <div className={s.menuExtra}>{extra}</div>}
    </div>
  );
});
