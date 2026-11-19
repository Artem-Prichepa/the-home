import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, ApiError, hasToken, setToken, type ContentView, type DomainEvent, type ItemView, type RunResponse, type RunView } from './api';

export type Tab = 'journal' | 'map' | 'place' | 'hero' | 'bag' | 'board';

export interface Toast {
  id: number;
  event?: DomainEvent;
  error?: { code: string; params: Record<string, unknown> };
}

interface GameContextValue {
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

const GameContext = createContext<GameContextValue | null>(null);

export function useGame(): GameContextValue {
  const ctx = useContext(GameContext);
  if (!ctx) throw new Error('useGame outside of GameProvider');
  return ctx;
}

/** Events that deserve a toast (the rest only go to the journal or drive the UI silently). */
const TOAST_EVENTS = new Set([
  'ThreatNear', 'PlayerEncounter', 'GroupArrivedAtPlayer', 'EncounterResolved', 'RoadZoneEntered', 'RoadZoneLeft', 'RoadEncounter', 'CampCollapsed', 'CampFounded',
  'LocationControlChanged', 'SkirmishResolved', 'HungerWarning', 'DayNightChanged', 'ActionCompleted',
  'ActionInterrupted', 'PointCleared', 'LevelUpReady', 'CampMade', 'CampBroken', 'ScenarioRefreshed', 'PlayerFled',
  'UnitArrived',
]);

function worthToast(e: DomainEvent): boolean {
  if (!TOAST_EVENTS.has(e.type)) return false;
  if (e.type === 'UnitArrived') return e.data.near === true && e.data.here !== true && e.data.kind !== 'allies';
  if (e.type === 'ActionCompleted') return e.data.action !== 'trade' && e.data.action !== 'equip';
  if (e.type === 'ActionInterrupted') return e.data.reason !== 'cancel' && e.data.reason !== 'stop' && e.data.reason !== 'return';
  return true;
}

let toastSeq = 1;

export function GameProvider({ children }: { children: ReactNode }) {
  const [login, setLogin] = useState(localStorage.getItem('login') ?? '');
  const [content, setContent] = useState<ContentView | null>(null);
  const [run, setRun] = useState<RunView | null>(null);
  const [loading, setLoading] = useState(hasToken());
  const [tab, setTab] = useState<Tab>('place');
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const runRef = useRef<RunView | null>(null);
  runRef.current = run;

  const pushToasts = useCallback((list: Toast[]) => {
    if (!list.length) return;
    setToasts((cur) => [...cur, ...list].slice(-5));
    for (const t of list) window.setTimeout(() => setToasts((cur) => cur.filter((x) => x.id !== t.id)), 6000);
  }, []);

  const dismissToast = useCallback((id: number) => setToasts((cur) => cur.filter((t) => t.id !== id)), []);

  const signOut = useCallback(() => {
    setToken('');
    localStorage.removeItem('login');
    setLogin('');
    setRun(null);
    setContent(null);
  }, []);

  const applyResponse = useCallback(
    (res: RunResponse) => {
      const prev = runRef.current;
      setRun(res.run);
      pushToasts(res.events.filter(worthToast).map((event) => ({ id: toastSeq++, event })));
      // Bring the player to the screen where something now demands attention.
      if (res.run && (res.run.scene || res.run.combat || res.run.encounter) && !(prev?.scene || prev?.combat || prev?.encounter)) setTab('journal');
      if (res.run && res.run.mode === 'plan' && prev?.mode === 'travel') setTab('place');
    },
    [pushToasts],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [c, r] = await Promise.all([api<ContentView>('GET', '/content'), api<RunResponse>('GET', '/runs/current')]);
      setContent(c);
      setRun(r.run);
      if (r.run?.scene || r.run?.combat) setTab('journal');
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) signOut();
    } finally {
      setLoading(false);
    }
  }, [signOut]);

  useEffect(() => {
    if (hasToken()) void load();
  }, [load]);

  const act = useCallback(
    async (path: string, body?: unknown): Promise<boolean> => {
      const current = runRef.current;
      if (!current) return false;
      // Wait for a running request (usually the clock tick) so actions are applied in order.
      for (let i = 0; i < 40 && inFlight.current; i++) await new Promise((r) => setTimeout(r, 25));
      inFlight.current = true;
      setBusy(true);
      try {
        applyResponse(await api<RunResponse>('POST', `/runs/${current.id}/${path}`, body));
        return true;
      } catch (e) {
        if (e instanceof ApiError) {
          if (e.status === 401) signOut();
          else pushToasts([{ id: toastSeq++, error: { code: e.code, params: e.params } }]);
        }
        return false;
      } finally {
        inFlight.current = false;
        setBusy(false);
      }
    },
    [applyResponse, pushToasts, signOut],
  );

  // The game clock: while the tab is open and the run is not paused, send small batches of minutes.
  const secondsPerMinute = content?.config.time.realSecondsPerMinute ?? 1;
  useEffect(() => {
    const timer = window.setInterval(() => {
      const r = runRef.current;
      if (!r || r.status !== 'active' || r.clock.paused || r.clock.autoPause || inFlight.current || document.hidden) return;
      inFlight.current = true;
      const minutes = Math.max(1, Math.round(r.clock.speed / secondsPerMinute));
      api<RunResponse>('POST', `/runs/${r.id}/advance`, { minutes })
        .then(applyResponse)
        .catch((e: unknown) => {
          // A paused or blocked clock is not an error for the player: just resync.
          if (e instanceof ApiError && e.status === 401) signOut();
          else if (e instanceof ApiError && e.status === 409) void api<RunResponse>('GET', '/runs/current').then((res) => setRun(res.run));
        })
        .finally(() => {
          inFlight.current = false;
        });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [applyResponse, secondsPerMinute, signOut]);

  const signIn = useCallback(
    async (mode: 'login' | 'register', name: string, password: string): Promise<string | null> => {
      try {
        const res = await api<{ token: string; login: string }>('POST', `/auth/${mode}`, { login: name, password });
        setToken(res.token);
        localStorage.setItem('login', res.login);
        setLogin(res.login);
        await load();
        return null;
      } catch (e) {
        return e instanceof ApiError ? e.code : 'internal_error';
      }
    },
    [load],
  );

  const startRun = useCallback(async (stats: Record<string, number>, force = false): Promise<string | null> => {
    try {
      const res = await api<RunResponse>('POST', '/runs', { stats, force });
      setRun(res.run);
      setTab('place');
      return null;
    } catch (e) {
      return e instanceof ApiError ? e.code : 'internal_error';
    }
  }, []);

  const items = useMemo(() => new Map((content?.items ?? []).map((i) => [i.id, i])), [content]);

  const value: GameContextValue = {
    login, content, run, loading, tab, setTab, toasts, dismissToast, items, act, signIn, signOut, startRun, busy,
  };
  return <GameContext.Provider value={value}>{children}</GameContext.Provider>;
}
