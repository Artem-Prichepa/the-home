import { cloneElement, useEffect, useId, useState, type ButtonHTMLAttributes, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { RollRecord, RunView } from '../api';
import { useGame } from '../gameContext';
import { cx } from '../cx';
import { ItemIcon } from './ItemIcon';
import s from './ui.module.css';

export function Panel({ title, children, className, accent }: { title?: ReactNode; children: ReactNode; className?: string; accent?: 'danger' }) {
  return (
    <section className={cx(s.panel, accent === 'danger' && s.panelDanger, className)}>
      {title !== undefined && <h2 className={s.panelTitle}>{title}</h2>}
      {children}
    </section>
  );
}

interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  primary?: boolean;
  small?: boolean;
  danger?: boolean;
}

export function Btn({ primary, small, danger, className, children, ...rest }: BtnProps) {
  return (
    <button type="button" className={cx(s.btn, primary && s.btnPrimary, small && s.btnSmall, danger && s.btnDanger, className)} {...rest}>
      {children}
    </button>
  );
}

/**
 * Hover / focus hint: explains what a control means. The text is linked with aria-describedby, so screen readers
 * read it too, and it also opens when the control gets keyboard focus (or a tap on touch screens).
 */
export function Tip({ text, children }: { text: string; children: ReactElement<{ 'aria-describedby'?: string }> }) {
  const id = useId();
  return (
    <span className={s.tip}>
      {cloneElement(children, { 'aria-describedby': id })}
      <span role="tooltip" id={id} className={s.tipBox}>
        {text}
      </span>
    </span>
  );
}

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
const ROLL_TICKS = 9;
const ROLL_TICK_MS = 70;

/** Faces flicker for a moment, then settle on the real value; `rolling` is true meanwhile. */
function useDiceRoll(animate: boolean | undefined, final: number): { rolling: boolean; face: number } {
  const reduce = typeof window !== 'undefined' && !!window.matchMedia?.(REDUCED_MOTION).matches;
  const enabled = !!animate && !reduce;
  const [done, setDone] = useState(!enabled);
  const [face, setFace] = useState(() => 1 + Math.floor(Math.random() * 20));
  useEffect(() => {
    if (!enabled) return;
    setDone(false);
    let n = 0;
    const timer = window.setInterval(() => {
      n += 1;
      if (n >= ROLL_TICKS) {
        window.clearInterval(timer);
        setDone(true);
      } else {
        setFace(1 + Math.floor(Math.random() * 20));
      }
    }, ROLL_TICK_MS);
    return () => window.clearInterval(timer);
  }, [enabled, final]);
  const rolling = enabled && !done;
  return { rolling, face: rolling ? face : final };
}

type BarTone = 'hp' | 'food' | 'xp' | 'plain' | 'danger';

const barToneClass: Record<BarTone, string | undefined> = {
  hp: s.barHp,
  food: s.barFood,
  xp: s.barXp,
  plain: undefined,
  danger: s.barDanger,
};

/**
 * `label` names the bar for screen readers (what is measured); `className` lets the parent size the bar
 * for its own layout (the bar keeps its look).
 */
export function Bar({ value, max, tone, label, className }: { value: number; max: number; tone: BarTone; label: string; className?: string }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <span
      className={cx(s.bar, barToneClass[tone], className)}
      role="progressbar"
      aria-label={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={0}
      aria-valuemax={Math.round(max)}
    >
      <span style={{ width: `${pct}%` }} />
    </span>
  );
}

const signed = (n: number): string => (n > 0 ? `+${n}` : String(n));

/** "+3 food, -5 HP" line that shows what an action changed. */
export function Deltas({ deltas }: { deltas: NonNullable<RunView['lastOutcome']>['deltas'] }) {
  const { t } = useTranslation();
  const { items } = useGame();
  const parts: ReactNode[] = [];
  const add = (key: string, value: number | undefined, label: string) => {
    if (!value) return;
    parts.push(
      <span key={key} className={cx(s.delta, value > 0 ? s.deltaPlus : s.deltaMinus)}>
        {signed(value)} {label}
      </span>,
    );
  };
  add('hp', deltas.hp, t('res.hp'));
  add('food', deltas.food, t('res.food'));
  add('coupons', deltas.coupons, t('res.coupons'));
  add('xp', deltas.xp, t('res.xp'));
  for (const it of deltas.items ?? []) {
    if (!it.qty) continue;
    const def = items.get(it.id);
    parts.push(
      <span key={`i-${it.id}`} className={cx(s.delta, it.qty > 0 ? s.deltaPlus : s.deltaMinus)}>
        {def && <ItemIcon id={def.icon} rarity={def.rarity} size={18} />}
        {signed(it.qty)} {t(`items.${it.id}.name`)}
      </span>,
    );
  }
  if (!parts.length) return null;
  return <div className={s.deltas}>{parts}</div>;
}

const degreeClass: Record<RollRecord['degree'], string> = {
  crit_success: s.rollCritSuccess,
  success: s.rollSuccess,
  failure: s.rollFailure,
  crit_failure: s.rollCritFailure,
};

const whoClass: Record<RollRecord['who'], string> = {
  player: s.rollPlayer,
  enemy: s.rollEnemy,
};

/** Full breakdown of a d20 roll: die, modifiers, total against the target and the degree of success. */
export function RollView({ roll, animate }: { roll: RollRecord; animate?: boolean }) {
  const { t } = useTranslation();
  const who = roll.who === 'enemy' ? t('roll.enemy') : t('roll.you');
  // With surprise the turn order is decided by the ambush, so the degree of the initiative roll does not matter.
  const surprise = roll.type === 'initiative' && roll.note?.startsWith('surprise_');
  const { rolling, face } = useDiceRoll(animate, roll.d20);
  const extreme = rolling ? undefined : roll.d20 === 20 ? s.dieMax : roll.d20 === 1 ? s.dieMin : undefined;
  const rollCls = cx(
    s.roll,
    surprise ? s.rollSurprise : degreeClass[roll.degree],
    whoClass[roll.who],
    rolling ? s.rollPending : animate && s.rollRevealed,
  );
  return (
    <div className={rollCls}>
      <span className={cx(s.die, rolling && s.dieRolling, extreme)} aria-label={`d20: ${roll.d20}`}>
        {face}
      </span>
      <span className={s.rollBody}>
        <span className={s.rollHead}>
          {who} · {t(`roll.type.${roll.type}`)}
          {roll.stat ? ` (${t(`stat.${roll.stat}.short`)})` : ''}
        </span>
        <span className={s.rollMath}>
          d20 {roll.d20}
          {roll.parts.map((p) => (
            <span key={p.key}>
              {' '}
              {p.value >= 0 ? '+' : '−'} {Math.abs(p.value)} <i>{t(`roll.part.${p.key}`)}</i>
            </span>
          ))}{' '}
          = <b>{roll.total}</b> {t('roll.vs')} <b>{roll.target}</b>
        </span>
        <span className={s.rollResult}>
          {surprise ? '' : t(`degree.${roll.degree}`)}
          {roll.damage !== undefined && ` · ${t('roll.damage', { n: roll.damage, dice: roll.damageDice })}`}
          {roll.note && `${surprise ? '' : ' · '}${t(`roll.note.${roll.note}`)}`}
        </span>
      </span>
    </div>
  );
}
