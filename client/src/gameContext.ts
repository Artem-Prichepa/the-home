import { createContext, useContext } from 'react';
import type { FoeNames } from './battle/foeNames';
import type { ContentView, DomainEvent, ExploreResponse, ItemView, RunView } from './api';

/** Shared game state of the client: the context object, its shape and the hook to read it. */
export type Tab = 'map' | 'place' | 'hero' | 'bestiary' | 'board';

/** Each tab is a route; the active tab is read from the URL, not kept in state. The hero tab (with the journal, stats, gear and bag inside) is the start page. */
export const TAB_PATHS: Record<Tab, string> = {
  map: '/map',
  place: '/place',
  hero: '/',
  bestiary: '/bestiary',
  board: '/board',
};

export interface Toast {
  id: number;
  event?: DomainEvent;
  error?: { code: string; params: Record<string, unknown> };
}

export interface GameContextValue {
  login: string;
  content: ContentView | null;
  run: RunView | null;
  /** The enemies of the current fight seen so far, for the battle log; null outside a fight. */
  foes: FoeNames | null;
  loading: boolean;
  /** Error code of the last failed initial load (null when it succeeded). */
  loadError: string | null;
  /** Loads the content and the current run again (after a failed load). */
  reload(): void;
  /** Opens a tab (navigates to its route). */
  goTo(tab: Tab): void;
  toasts: Toast[];
  dismissToast(id: number): void;
  items: Map<string, ItemView>;
  /** Calls a run endpoint, stores the new state and shows the events. Returns false on error. */
  /** POST /<scope>/<run id>/<path>; scope 'dev/runs' is for the developer tools. */
  act(path: string, body?: unknown, scope?: 'runs' | 'dev/runs'): Promise<boolean>;
  /** POST /runs/<id>/exploration/<path>: like `act`, but gives the answer back (the map's state); null on error. */
  explore(path: string, body?: unknown): Promise<ExploreResponse | null>;
  signIn(mode: 'login' | 'register', login: string, password: string): Promise<string | null>;
  signOut(): void;
  /** Starts a run: with a `classId` the class decides the characteristics (stats = null), otherwise the own allocation. */
  startRun(stats: Record<string, number> | null, force?: boolean, classId?: string): Promise<string | null>;
  busy: boolean;
}

export const GameContext = createContext<GameContextValue | null>(null);

export function useGame(): GameContextValue {
  const ctx = useContext(GameContext);
  if (!ctx) throw new Error('useGame outside of GameProvider');
  return ctx;
}
