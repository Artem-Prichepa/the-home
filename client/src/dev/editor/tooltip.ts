import { createContext, useContext, type ReactNode } from 'react';

/** Shows the editor's own tooltip (see TooltipLayer): after a short delay, next to the pointer, never under it. */
export interface TooltipControl {
  show(content: ReactNode, x: number, y: number): void;
  move(x: number, y: number): void;
  hide(): void;
}

export const TooltipContext = createContext<TooltipControl | null>(null);

/** Pointer handlers that show `content` (built only when the tooltip opens) over an element. */
export function useTip() {
  const control = useContext(TooltipContext);
  return (content: () => ReactNode) =>
    control
      ? {
          onPointerEnter: (e: { clientX: number; clientY: number }) => control.show(content(), e.clientX, e.clientY),
          onPointerMove: (e: { clientX: number; clientY: number }) => control.move(e.clientX, e.clientY),
          onPointerLeave: () => control.hide(),
          onPointerDown: () => control.hide(),
        }
      : {};
}
