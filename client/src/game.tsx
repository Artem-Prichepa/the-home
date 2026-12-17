import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { RequestQueue, STALE } from './net/requestQueue';
import { api, ApiError, hasToken, setToken, type ContentView, type DomainEvent, type ExploreResponse, type RunResponse, type RunView } from './api';
import { loadFoes, rememberFoes, saveFoes, type FoeNames } from './battle/foeNames';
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
  /** The enemies of the current fight seen so far (the battle log names the fallen too). */
  foes: FoeNames | null;
  loading: boolean;
  loadError: string | null;
}

type SessionAction =
  | { type: 'loading' }
  | { type: 'loaded'; content: ContentView; run: RunView | null }
  | { type: 'loadFailed'; code: string }
  | { type: 'signedIn'; login: string }
  | { type: 'signedOut' }
  | { type: 'run'; run: RunView | null; events: DomainEvent[] };

function sessionReducer(state: Session, action: SessionAction): Session {
  switch (action.type) {
    case 'loading':
      return { ...state, loading: true, loadError: null };
    case 'loaded':
      return { ...state, loading: false, loadError: null, content: action.content, run: action.run, foes: rememberFoes(state.foes, action.run, []) };
    case 'loadFailed':
      return { ...state, loading: false, loadError: action.code };
    case 'signedIn':
      return { ...state, login: action.login };
    case 'signedOut':
      return { login: '', content: null, run: null, foes: null, loading: false, loadError: null };
    case 'run':
      return { ...state, run: action.run, foes: rememberFoes(state.foes, action.run, action.events) };
  }
}

const initialSession = (): Session => ({
  login: localStorage.getItem('login') ?? '',
  content: null,
  run: null,
  foes: loadFoes(),
  loading: hasToken(),
  loadError: null,
});

export function GameProvider({ children }: { children: ReactNode }) {
  const [session, dispatch] = useReducer(sessionReducer, undefined, initialSession);
  const { login, content, run, foes, loading, loadError } = session;
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  // Every request about the run goes through one queue: in order, never overlapping, dropped on sign-out.
  const [queue] = useState(() => new RequestQueue());
  const runRef = useRef<RunView | null>(null);
  runRef.current = run;

  // Not before the first load: until then the stored names are still needed.
  useEffect(() => {
    if (!loading) saveFoes(foes);
  }, [foes, loading]);

  const goTo = useCallback((tab: Tab) => navigate(TAB_PATHS[tab]), [navigate]);

  const pushToasts = useCallback((list: Toast[]) => {
    if (!list.length) return;
    setToasts((cur) => [...cur, ...list].slice(-5));
    for (const t of list) window.setTimeout(() => setToasts((cur) => cur.filter((x) => x.id !== t.id)), 6000);
  }, []);

  const dismissToast = useCallback((id: number) => setToasts((cur) => cur.filter((t) => t.id !== id)), []);

  const signOut = useCallback(() => {
    // Cancel what is in flight; answers that still arrive belong to the old session and are ignored.
    queue.reset();
    setBusy(false);
    setToken('');
    localStorage.removeItem('login');
    dispatch({ type: 'signedOut' });
  }, [queue]);

  const applyResponse = useCallback(
    (res: RunResponse) => {
      const prev = runRef.current;
      dispatch({ type: 'run', run: res.run, events: res.events });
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
      const loaded = await queue.run((signal) =>
        Promise.all([api<ContentView>('GET', '/content', undefined, { signal }), api<RunResponse>('GET', '/runs/current', undefined, { signal })]),
      );
      if (loaded === STALE) return;
      const [c, r] = loaded;
      dispatch({ type: 'loaded', content: c, run: r.run });
      if (r.run?.scene || r.run?.combat || r.run?.encounter) goTo('hero');
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) signOut();
      else dispatch({ type: 'loadFailed', code: e instanceof ApiError ? e.code : 'internal_error' });
    }
  }, [signOut, goTo, queue]);

  // Load once on start when a token is stored; later loads happen after signing in or on "retry".
  const loadOnStart = useRef(load);
  useEffect(() => {
    if (hasToken()) void loadOnStart.current();
  }, []);

  /** One POST about the run, queued in order; the run it answers with is stored. The whole answer, or null on error. */
  const post = useCallback(
    async <T extends RunResponse>(path: string, body: unknown, scope: 'runs' | 'dev/runs'): Promise<T | null> => {
      if (!runRef.current) return null;
      setBusy(true);
      try {
        // Queued behind the clock tick (or another action) already sent: actions are applied in order.
        const res = await queue.run((signal) => {
          const current = runRef.current;
          return current ? api<T>('POST', `/${scope}/${current.id}/${path}`, body, { signal }) : Promise.resolve(null);
        });
        if (res === STALE || res === null) return null;
        applyResponse(res);
        return res;
      } catch (e) {
        if (e instanceof ApiError) {
          if (e.status === 401) signOut();
          else if (e.code !== 'aborted') pushToasts([{ id: toastSeq++, error: { code: e.code, params: e.params } }]);
        }
        return null;
      } finally {
        setBusy(queue.pending > 0);
      }
    },
    [applyResponse, pushToasts, signOut, queue],
  );

  const act = useCallback(
    async (path: string, body?: unknown, scope: 'runs' | 'dev/runs' = 'runs'): Promise<boolean> => (await post<RunResponse>(path, body, scope)) !== null,
    [post],
  );

  const explore = useCallback((path: string, body?: unknown) => post<ExploreResponse>(`exploration/${path}`, body, 'runs'), [post]);

  // The game clock: while the tab is open and the run is not paused, send small batches of minutes. A tick is skipped
  // while any request is pending, so ticks never pile up behind a slow answer.
  const secondsPerMinute = content?.config.time.realSecondsPerMinute ?? 1;
  useEffect(() => {
    const timer = window.setInterval(() => {
      const r = runRef.current;
      if (!r || r.status !== 'active' || r.clock.paused || r.clock.autoPause || queue.pending > 0 || document.hidden) return;
      const minutes = Math.max(1, Math.round(r.clock.speed / secondsPerMinute));
      queue
        .run((signal) => api<RunResponse>('POST', `/runs/${r.id}/advance`, { minutes }, { signal }))
        .then((res) => {
          if (res !== STALE) applyResponse(res);
        })
        .catch((e: unknown) => {
          if (!(e instanceof ApiError) || e.code === 'aborted') return;
          if (e.status === 401) signOut();
          // A paused or blocked clock is not an error for the player: just resync.
          else if (e.status === 409) {
            queue
              .run((signal) => api<RunResponse>('GET', '/runs/current', undefined, { signal }))
              .then((res) => {
                if (res !== STALE) dispatch({ type: 'run', run: res.run, events: res.events });
              })
              // If even the resync fails, the next tick of the clock tries again.
              .catch(() => undefined);
          }
          // No connection, a timeout or a server error: tell the player (the next tick retries).
          else pushToasts([{ id: toastSeq++, error: { code: e.code, params: e.params } }]);
        });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [applyResponse, secondsPerMinute, signOut, pushToasts, queue]);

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
    async (stats: Record<string, number> | null, force = false, classId?: string): Promise<string | null> => {
      try {
        // A class and a manual allocation exclude each other (the server answers stats_with_class).
        const body = classId ? { classId, force } : { stats, force };
        const res = await queue.run((signal) => api<RunResponse>('POST', '/runs', body, { signal }));
        if (res === STALE) return null;
        dispatch({ type: 'run', run: res.run, events: res.events });
        goTo('place');
        return null;
      } catch (e) {
        return e instanceof ApiError ? e.code : 'internal_error';
      }
    },
    [goTo, queue],
  );

  const reload = useCallback(() => void load(), [load]);
  const items = useMemo(() => new Map((content?.items ?? []).map((i) => [i.id, i])), [content]);

  const value: GameContextValue = {
    login, content, run, foes, loading, loadError, reload, goTo, toasts, dismissToast, items, act, explore, signIn, signOut, startRun, busy,
  };
  return <GameContext.Provider value={value}>{children}</GameContext.Provider>;
}
