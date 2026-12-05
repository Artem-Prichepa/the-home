import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { TooltipContext, type TooltipControl } from './tooltip';
import s from './Editor.module.css';

/** Delay before a tooltip opens. */
const DELAY_MS = 300;
/** Gap between the pointer and the tooltip, so it never covers the pointer. */
const GAP = 16;

/**
 * The editor's tooltip: one box for the whole page, placed below and to the right of the pointer, or on the other
 * side when it would leave the window. Only this component re-renders while the pointer moves.
 */
export function TooltipLayer({ children }: { children: ReactNode }) {
  const [tip, setTip] = useState<{ content: ReactNode; x: number; y: number } | null>(null);
  const pending = useRef<{ content: ReactNode; x: number; y: number; timer: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  const control = useMemo<TooltipControl>(
    () => ({
      show(content, x, y) {
        if (pending.current) window.clearTimeout(pending.current.timer);
        const timer = window.setTimeout(() => {
          const p = pending.current;
          pending.current = null;
          if (p) setTip({ content: p.content, x: p.x, y: p.y });
        }, DELAY_MS);
        pending.current = { content, x, y, timer };
        setTip(null);
      },
      move(x, y) {
        if (pending.current) Object.assign(pending.current, { x, y });
        else setTip((t) => (t ? { ...t, x, y } : t));
      },
      hide() {
        if (pending.current) window.clearTimeout(pending.current.timer);
        pending.current = null;
        setTip(null);
      },
    }),
    [],
  );

  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !tip) return;
    const { width, height } = el.getBoundingClientRect();
    const left = tip.x + GAP + width > window.innerWidth ? tip.x - GAP - width : tip.x + GAP;
    const top = tip.y + GAP + height > window.innerHeight ? tip.y - GAP - height : tip.y + GAP;
    el.style.left = `${Math.max(4, left)}px`;
    el.style.top = `${Math.max(4, top)}px`;
  }, [tip]);

  return (
    <TooltipContext.Provider value={control}>
      {children}
      {tip && (
        <div ref={box} className={s.tooltip} role="tooltip">
          {tip.content}
        </div>
      )}
    </TooltipContext.Provider>
  );
}
