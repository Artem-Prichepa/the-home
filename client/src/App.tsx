import { lazy, Suspense, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Shell } from './components/Shell';
import { GameProvider } from './game';
import { useGame } from './gameContext';
import { NotFoundScreen } from './screens/NotFound';
import { AuthScreen, DeathScreen, LevelUpModal, NewRunScreen } from './screens/Screens';
import { cx } from './cx';
import ui from './components/ui.module.css';

// Each tab is its own chunk: the first screen does not download the map, the plan or the inventory code.
const MapTab = lazy(() => import('./tabs/MapTab').then((m) => ({ default: m.MapTab })));
const PlaceTab = lazy(() => import('./tabs/PlaceTab').then((m) => ({ default: m.PlaceTab })));
const HeroTab = lazy(() => import('./tabs/HeroBagTabs').then((m) => ({ default: m.HeroTab })));
const BoardTab = lazy(() => import('./tabs/BoardTab').then((m) => ({ default: m.BoardTab })));
const BestiaryTab = lazy(() => import('./tabs/BestiaryTab').then((m) => ({ default: m.BestiaryTab })));
// A gallery of every icon for visual checks: only in `npm run dev` (a production build leaves it out, like the editor).
const IconsPage = import.meta.env.DEV ? lazy(() => import('./dev/IconsPage').then((m) => ({ default: m.IconsPage }))) : null;
// Developer tools of the local test user: only in `npm run dev` with VITE_ENABLE_DEV_TOOLS=true. In a production
// build `import.meta.env.DEV` is the constant false, so this import and the page are left out of the bundle.
const DevToolsPage =
  import.meta.env.DEV && import.meta.env.VITE_ENABLE_DEV_TOOLS === 'true'
    ? lazy(() => import('./dev/DevToolsPage').then((m) => ({ default: m.DevToolsPage })))
    : null;
// The local battle map editor, under the same switch (and likewise absent from production builds). It needs no
// login: the server keeps its API for local runs with ENABLE_DEV_TOOLS=true.
const BattleMapEditorPage =
  import.meta.env.DEV && import.meta.env.VITE_ENABLE_DEV_TOOLS === 'true'
    ? lazy(() => import('./dev/BattleMapEditorPage').then((m) => ({ default: m.BattleMapEditorPage })))
    : null;

function Loading() {
  const { t } = useTranslation();
  return (
    <div className={cx(ui.device, ui.deviceCenter, ui.dim)} role="status">
      {t('common.loading')}
    </div>
  );
}

/** Routes that need a signed-in player: without a login the player is sent to /login (and back afterwards). */
function RequireAuth() {
  const { t } = useTranslation();
  const { login, loading, loadError, reload } = useGame();
  const location = useLocation();
  if (!login) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (loading) return <Loading />;
  if (loadError) {
    return (
      <div className={cx(ui.device, ui.deviceCenter)} role="alert">
        <p className={ui.error}>{t(`errors.${loadError}`, { defaultValue: t('errors.generic', { code: loadError }) })}</p>
        <button type="button" className={cx(ui.btn, ui.btnPrimary)} onClick={reload}>
          {t('routes.retry')}
        </button>
      </div>
    );
  }
  return <Outlet />;
}

/** The PDA with its tabs: only for an active run (otherwise to the start of a new one or to the death screen). */
function GameLayout() {
  const { t } = useTranslation();
  const { run } = useGame();
  if (!run) return <Navigate to="/new-run" replace />;
  if (run.status === 'dead') return <Navigate to="/dead" replace />;
  return (
    <Shell>
      <Suspense
        fallback={
          <div className={ui.dim} role="status">
            {t('common.loading')}
          </div>
        }
      >
        <Outlet />
      </Suspense>
      <LevelUpModal />
    </Shell>
  );
}

function LoginRoute() {
  const { login } = useGame();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from;
  if (login) return <Navigate to={from && from !== '/login' ? from : '/'} replace />;
  return <AuthScreen />;
}

function NewRunRoute() {
  const { run } = useGame();
  const navigate = useNavigate();
  if (run?.status === 'active') return <Navigate to="/" replace />;
  return <NewRunScreen onCancel={run?.status === 'dead' ? () => navigate('/dead') : undefined} />;
}

function DeadRoute() {
  const { run } = useGame();
  if (run?.status !== 'dead') return <Navigate to="/" replace />;
  return <DeathScreen />;
}

function TitleSync() {
  const { t } = useTranslation();
  useEffect(() => {
    document.title = t('app.title');
  }, [t]);
  return null;
}

export default function App() {
  return (
    <GameProvider>
      <TitleSync />
      <Routes>
        <Route path="/login" element={<LoginRoute />} />
        {IconsPage && (
          <Route
            path="/dev/icons"
            element={
              <Suspense fallback={<Loading />}>
                <IconsPage />
              </Suspense>
            }
          />
        )}
        {BattleMapEditorPage && (
          <Route
            path="/dev/editor"
            element={
              <Suspense fallback={<Loading />}>
                <BattleMapEditorPage />
              </Suspense>
            }
          />
        )}
        <Route element={<RequireAuth />}>
          <Route path="/new-run" element={<NewRunRoute />} />
          <Route path="/dead" element={<DeadRoute />} />
          <Route element={<GameLayout />}>
            <Route index element={<HeroTab />} />
            <Route path="map" element={<MapTab />} />
            <Route path="place" element={<PlaceTab />} />
            {/* Old addresses of the tabs that moved into the hero tab. */}
            <Route path="hero" element={<Navigate to="/?s=stats" replace />} />
            <Route path="bag" element={<Navigate to="/?s=bag" replace />} />
            <Route path="bestiary" element={<BestiaryTab />} />
            <Route path="board" element={<BoardTab />} />
            {DevToolsPage && <Route path="dev/tools" element={<DevToolsPage />} />}
          </Route>
        </Route>
        <Route path="*" element={<NotFoundScreen />} />
      </Routes>
    </GameProvider>
  );
}
