import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError, hasToken, setToken, type ContentView, type DomainEvent, type RunResponse, type RunView } from './api';
import { GameContext, TAB_PATHS, type GameContextValue, type Tab, type Toast } from './gameContext';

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

/**
 * Session state: these fields change together (signing in loads content and the run, signing out clears
 * all of them), so they live in one reducer instead of five independent useState calls.
 */
interface Session {
  login: string;
  content: ContentView | null;
  run: RunView | null;
  loading: boolean;
  loadError: string | null;
}

type SessionAction =
  | { type: 'loading' }
  | { type: 'loaded'; content: ContentView; run: RunView | null }
  | { type: 'loadFailed'; code: string }
  | { type: 'signedIn'; login: string }
  | { type: 'signedOut' }
  | { type: 'run'; run: RunView | null };

function sessionReducer(state: Session, action: SessionAction): Session {
  switch (action.type) {
    case 'loading':
      return { ...state, loading: true, loadError: null };
    case 'loaded':
      return { ...state, loading: false, loadError: null, content: action.content, run: action.run };
    case 'loadFailed':
      return { ...state, loading: false, loadError: action.code };
    case 'signedIn':
      return { ...state, login: action.login };
    case 'signedOut':
      return { login: '', content: null, run: null, loading: false, loadError: null };
    case 'run':
      return { ...state, run: action.run };
  }
}

const initialSession = (): Session => ({
  login: localStorage.getItem('login') ?? '',
  content: null,
  run: null,
  loading: hasToken(),
  loadError: null,
});

export function GameProvider({ children }: { children: ReactNode }) {
  const [session, dispatch] = useReducer(sessionReducer, undefined, initialSession);
  const { login, content, run, loading, loadError } = session;
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const inFlight = useRef(false);
  const runRef = useRef<RunView | null>(null);
  runRef.current = run;

  const goTo = useCallback((tab: Tab) => navigate(TAB_PATHS[tab]), [navigate]);

  const pushToasts = useCallback((list: Toast[]) => {
    if (!list.length) return;
    setToasts((cur) => [...cur, ...list].slice(-5));
    for (const t of list) window.setTimeout(() => setToasts((cur) => cur.filter((x) => x.id !== t.id)), 6000);
  }, []);

  const dismissToast = useCallback((id: number) => setToasts((cur) => cur.filter((t) => t.id !== id)), []);

  const signOut = useCallback(() => {
    setToken('');
    localStorage.removeItem('login');
    dispatch({ type: 'signedOut' });
  }, []);

  const applyResponse = useCallback(
    (res: RunResponse) => {
      const prev = runRef.current;
      dispatch({ type: 'run', run: res.run });
      pushToasts(res.events.filter(worthToast).map((event) => ({ id: toastSeq++, event })));
      // Bring the player to the screen where something now demands attention: the hero tab opens on its Info sub-tab
      // (the journal with the scene, the fight or the standoff).
      if (res.run && (res.run.scene || res.run.combat || res.run.encounter) && !(prev?.scene || prev?.combat || prev?.encounter)) goTo('hero');
      if (res.run && res.run.mode === 'plan' && prev?.mode === 'travel') goTo('place');
    },
    [pushToasts, goTo],
  );

  const load = useCallback(async () => {
    dispatch({ type: 'loading' });
    try {
      const [c, r] = await Promise.all([api<ContentView>('GET', '/content'), api<RunResponse>('GET', '/runs/current')]);
      dispatch({ type: 'loaded', content: c, run: r.run });
      if (r.run?.scene || r.run?.combat || r.run?.encounter) goTo('hero');
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) signOut();
      else dispatch({ type: 'loadFailed', code: e instanceof ApiError ? e.code : 'internal_error' });
    }
  }, [signOut, goTo]);

  // Load once on start when a token is stored; later loads happen after signing in or on "retry".
  const loadOnStart = useRef(load);
  useEffect(() => {
    if (hasToken()) void loadOnStart.current();
  }, []);

  const act = useCallback(
    async (path: string, body?: unknown, scope: 'runs' | 'dev/runs' = 'runs'): Promise<boolean> => {
      const current = runRef.current;
      if (!current) return false;
      // Wait for a running request (usually the clock tick) so actions are applied in order.
      for (let i = 0; i < 40 && inFlight.current; i++) await new Promise((r) => setTimeout(r, 25));
      inFlight.current = true;
      setBusy(true);
      try {
        applyResponse(await api<RunResponse>('POST', `/${scope}/${current.id}/${path}`, body));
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
          if (e instanceof ApiError && e.status === 401) signOut();
          // A paused or blocked clock is not an error for the player: just resync.
          else if (e instanceof ApiError && e.status === 409) {
            api<RunResponse>('GET', '/runs/current')
              .then((res) => dispatch({ type: 'run', run: res.run }))
              // If even the resync fails, the next tick of the clock tries again.
              .catch(() => undefined);
          }
          // Lost connection or a server error: tell the player (the next tick retries).
          else if (e instanceof ApiError) pushToasts([{ id: toastSeq++, error: { code: e.code, params: e.params } }]);
        })
        .finally(() => {
          inFlight.current = false;
        });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [applyResponse, secondsPerMinute, signOut, pushToasts]);

  const signIn = useCallback(
    async (mode: 'login' | 'register', name: string, password: string): Promise<string | null> => {
      try {
        const res = await api<{ token: string; login: string }>('POST', `/auth/${mode}`, { login: name, password });
        setToken(res.token);
        localStorage.setItem('login', res.login);
        dispatch({ type: 'signedIn', login: res.login });
        await load();
        return null;
      } catch (e) {
        return e instanceof ApiError ? e.code : 'internal_error';
      }
    },
    [load],
  );

  const startRun = useCallback(
    async (stats: Record<string, number>, force = false): Promise<string | null> => {
      try {
        const res = await api<RunResponse>('POST', '/runs', { stats, force });
        dispatch({ type: 'run', run: res.run });
        goTo('place');
        return null;
      } catch (e) {
        return e instanceof ApiError ? e.code : 'internal_error';
      }
    },
    [goTo],
  );

  const reload = useCallback(() => void load(), [load]);
  const items = useMemo(() => new Map((content?.items ?? []).map((i) => [i.id, i])), [content]);

  const value: GameContextValue = {
    login, content, run, loading, loadError, reload, goTo, toasts, dismissToast, items, act, signIn, signOut, startRun, busy,
  };
  return <GameContext.Provider value={value}>{children}</GameContext.Provider>;
}
