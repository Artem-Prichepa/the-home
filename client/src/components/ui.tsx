import { cloneElement, useEffect, useId, useState, type ButtonHTMLAttributes, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { RollRecord, RunView } from '../api';
import { useGame } from '../gameContext';
import { ItemIcon } from './ItemIcon';

export function Panel({ title, children, className, accent }: { title?: ReactNode; children: ReactNode; className?: string; accent?: 'danger' }) {
  return (
    <section className={`panel${accent ? ` panel-${accent}` : ''}${className ? ` ${className}` : ''}`}>
      {title !== undefined && <h2 className="panel-title">{title}</h2>}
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
  const cls = ['btn', primary && 'btn-primary', small && 'btn-small', danger && 'btn-danger', className].filter(Boolean).join(' ');
  return (
    <button type="button" className={cls} {...rest}>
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
    <span className="tip">
      {cloneElement(children, { 'aria-describedby': id })}
      <span role="tooltip" id={id} className="tip-box">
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

export function Bar({ value, max, tone }: { value: number; max: number; tone: 'hp' | 'food' | 'xp' | 'plain' | 'danger' }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <span className={`bar bar-${tone}`} role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={Math.round(max)}>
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
      <span key={key} className={value > 0 ? 'delta delta-plus' : 'delta delta-minus'}>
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
      <span key={`i-${it.id}`} className={it.qty > 0 ? 'delta delta-plus' : 'delta delta-minus'}>
        {def && <ItemIcon id={def.icon} rarity={def.rarity} size={18} />}
        {signed(it.qty)} {t(`items.${it.id}.name`)}
      </span>,
    );
  }
  if (!parts.length) return null;
  return <div className="deltas">{parts}</div>;
}

/** Full breakdown of a d20 roll: die, modifiers, total against the target and the degree of success. */
export function RollView({ roll, animate }: { roll: RollRecord; animate?: boolean }) {
  const { t } = useTranslation();
  const who = roll.who === 'enemy' ? t('roll.enemy') : t('roll.you');
  // With surprise the turn order is decided by the ambush, so the degree of the initiative roll does not matter.
  const surprise = roll.type === 'initiative' && roll.note?.startsWith('surprise_');
  const { rolling, face } = useDiceRoll(animate, roll.d20);
  const extreme = rolling ? '' : roll.d20 === 20 ? ' die-max' : roll.d20 === 1 ? ' die-min' : '';
  const base = surprise ? `roll roll-surprise roll-${roll.who}` : `roll roll-${roll.degree} roll-${roll.who}`;
  return (
    <div className={`${base}${rolling ? ' roll-pending' : animate ? ' roll-revealed' : ''}`}>
      <span className={`die${rolling ? ' die-rolling' : ''}${extreme}`} aria-label={`d20: ${roll.d20}`}>
        {face}
      </span>
      <span className="roll-body">
        <span className="roll-head">
          {who} · {t(`roll.type.${roll.type}`)}
          {roll.stat ? ` (${t(`stat.${roll.stat}.short`)})` : ''}
        </span>
        <span className="roll-math">
          d20 {roll.d20}
          {roll.parts.map((p) => (
            <span key={p.key}>
              {' '}
              {p.value >= 0 ? '+' : '−'} {Math.abs(p.value)} <i>{t(`roll.part.${p.key}`)}</i>
            </span>
          ))}{' '}
          = <b>{roll.total}</b> {t('roll.vs')} <b>{roll.target}</b>
        </span>
        <span className="roll-result">
          {surprise ? '' : t(`degree.${roll.degree}`)}
          {roll.damage !== undefined && ` · ${t('roll.damage', { n: roll.damage, dice: roll.damageDice })}`}
          {roll.note && `${surprise ? '' : ' · '}${t(`roll.note.${roll.note}`)}`}
        </span>
      </span>
    </div>
  );
}
