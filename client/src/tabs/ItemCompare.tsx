import { useEffect, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { ItemView } from '../api';
import { ItemIcon } from '../components/ItemIcon';
import { classOf, rarityTextClass } from '../components/classMaps';
import { Btn } from '../components/ui';
import { cx } from '../cx';
import s from './HeroBagTabs.module.css';
import ui from '../components/ui.module.css';

/** For these modifiers a smaller number is better (hunger and the penalty to Dexterity). */
const LOWER_IS_BETTER = new Set(['hungerPct', 'dexPenalty', 'strReq']);

export interface CompareRow {
  key: string;
  label: string;
  current: string;
  next: string;
  /** Next minus current; null for rows that are only text (damage dice). */
  diff: number | null;
  /** true: the new item is better here, false: worse, null: the same. */
  better: boolean | null;
}

/** What an item adds to the hero, summed per modifier (the same way the server layers them). */
function effective(item?: ItemView): Record<string, number> {
  const out: Record<string, number> = {};
  if (!item) return out;
  const add = (k: string, v: number) => {
    out[k] = (out[k] ?? 0) + v;
  };
  for (const [k, v] of Object.entries(item.mods ?? {})) add(k, v ?? 0);
  for (const [k, v] of Object.entries(item.malus ?? {})) add(k, v ?? 0);
  if (item.armor) add('ac', item.armor.acBonus);
  if (item.weapon?.potency) add('attack', item.weapon.potency);
  return out;
}

const signed = (n: number): string => (n > 0 ? `+${n}` : String(n));

/** Pure comparison of two items: one row per modifier, so the dialog only has to draw it. */
export function compareItems(current: ItemView | undefined, next: ItemView, label: (key: string) => string): CompareRow[] {
  const a = effective(current);
  const b = effective(next);
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  const rows: CompareRow[] = keys.map((key) => {
    const cur = a[key] ?? 0;
    const nxt = b[key] ?? 0;
    const diff = nxt - cur;
    const unit = key === 'hungerPct' ? '%' : '';
    return {
      key,
      label: label(`mod.${key}`),
      current: `${signed(cur)}${unit}`,
      next: `${signed(nxt)}${unit}`,
      diff,
      better: diff === 0 ? null : LOWER_IS_BETTER.has(key) ? diff < 0 : diff > 0,
    };
  });
  if (current?.armor || next.armor) {
    const cur = current?.armor?.dexCap ?? 0;
    const nxt = next.armor?.dexCap ?? 0;
    rows.push({ key: 'dexCap', label: label('item.dexCap'), current: current?.armor ? String(cur) : '—', next: next.armor ? String(nxt) : '—', diff: nxt - cur, better: nxt === cur ? null : nxt > cur });
    const req = current?.armor?.strReq ?? 0;
    const reqNext = next.armor?.strReq ?? 0;
    if (req || reqNext) rows.push({ key: 'strReq', label: label('gear.strReq'), current: String(req), next: String(reqNext), diff: reqNext - req, better: req === reqNext ? null : reqNext < req });
  }
  if (current?.weapon || next.weapon) {
    rows.unshift({
      key: 'damage',
      label: label('item.damage'),
      current: current?.weapon?.damageDice ?? '—',
      next: next.weapon?.damageDice ?? '—',
      diff: null,
      better: null,
    });
  }
  return rows;
}

interface Props {
  slotName: string;
  current?: ItemView;
  next: ItemView;
  disabled: boolean;
  onClose(): void;
  onReplace(): void;
}

/** Compare dialog: a centered window on a PC, a bottom sheet on a phone (CSS decides). */
export function CompareDialog({ slotName, current, next, disabled, onClose, onReplace }: Props) {
  const { t } = useTranslation();
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const rows = compareItems(current, next, (k) => t(k));

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      before?.focus?.();
    };
  }, [onClose]);

  const card = (label: string, item?: ItemView) => (
    <div className={s.cmpCard}>
      <span className={cx(ui.label, s.cmpLabel)}>{label}</span>
      <ItemIcon id={item?.icon ?? 'default'} rarity={item?.rarity} size={56} malus={!!item?.malus} />
      <b>{item ? t(`items.${item.id}.name`) : t('gear.empty')}</b>
      {item && <span className={cx(ui.rarityText, classOf(rarityTextClass, item.rarity))}>{t(`rarity.${item.rarity}`)}</span>}
    </div>
  );

  return (
    <div className={s.dialogBack} onClick={onClose}>
      <div ref={box} tabIndex={-1} className={s.dialog} role="dialog" aria-modal="true" aria-labelledby={titleId} onClick={(e) => e.stopPropagation()}>
        <div className={ui.modalHead}>
          <h1 id={titleId}>{t('gear.compareTitle', { slot: slotName })}</h1>
          <button type="button" className={s.dialogClose} onClick={onClose} aria-label={t('common.close')}>
            ×
          </button>
        </div>
        <div className={s.cmpCols}>
          {card(t('gear.current'), current)}
          {card(t('gear.next'), next)}
        </div>
        <table className={s.cmpTable}>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <th scope="row">{r.label}</th>
                <td>{r.current}</td>
                <td>{r.next}</td>
                <td className={r.better === null ? ui.dim : r.better ? ui.good : ui.bad}>{r.diff === null ? '' : r.diff === 0 ? '=' : signed(r.diff)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className={ui.dim}>{t('gear.noDiff')}</p>}
        <div className={s.dialogActions}>
          <Btn onClick={onClose}>{t('common.cancel')}</Btn>
          <Btn primary disabled={disabled} onClick={onReplace}>
            {t('gear.replace')}
          </Btn>
        </div>
        {disabled && <p className={cx(ui.dim, ui.small)}>{t('gear.cannot')}</p>}
      </div>
    </div>
  );
}
