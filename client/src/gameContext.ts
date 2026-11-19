import { createContext, useContext } from 'react';
import type { ContentView, DomainEvent, ItemView, RunView } from './api';

/** Shared game state of the client: the context object, its shape and the hook to read it. */
export type Tab = 'journal' | 'map' | 'place' | 'hero' | 'bag' | 'board';

export interface Toast {
  id: number;
  event?: DomainEvent;
  error?: { code: string; params: Record<string, unknown> };
}

export interface GameContextValue {
  login: string;
  content: ContentView | null;
  run: RunView | null;
  loading: boolean;
  tab: Tab;
  setTab(tab: Tab): void;
  toasts: Toast[];
  dismissToast(id: number): void;
  items: Map<string, ItemView>;
  /** Calls a run endpoint, stores the new state and shows the events. Returns false on error. */
  act(path: string, body?: unknown): Promise<boolean>;
  signIn(mode: 'login' | 'register', login: string, password: string): Promise<string | null>;
  signOut(): void;
  startRun(stats: Record<string, number>, force?: boolean): Promise<string | null>;
  busy: boolean;
}

export const GameContext = createContext<GameContextValue | null>(null);

export function useGame(): GameContextValue {
  const ctx = useContext(GameContext);
  if (!ctx) throw new Error('useGame outside of GameProvider');
  return ctx;
}
