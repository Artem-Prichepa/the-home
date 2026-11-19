import { lazy, Suspense, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Shell } from './components/Shell';
import { GameProvider } from './game';
import { useGame } from './gameContext';
import { AuthScreen, DeathScreen, LevelUpModal, NewRunScreen } from './screens/Screens';

// Each tab is its own chunk: the first screen no longer downloads the map, the plan or the inventory code.
const JournalTab = lazy(() => import('./tabs/JournalTab').then((m) => ({ default: m.JournalTab })));
const MapTab = lazy(() => import('./tabs/MapTab').then((m) => ({ default: m.MapTab })));
const PlaceTab = lazy(() => import('./tabs/PlaceTab').then((m) => ({ default: m.PlaceTab })));
const HeroTab = lazy(() => import('./tabs/HeroBagTabs').then((m) => ({ default: m.HeroTab })));
const BagTab = lazy(() => import('./tabs/HeroBagTabs').then((m) => ({ default: m.BagTab })));
const BoardTab = lazy(() => import('./tabs/BoardTab').then((m) => ({ default: m.BoardTab })));

function Screen() {
  const { t } = useTranslation();
  const { login, run, loading, tab } = useGame();

  useEffect(() => {
    document.title = t('app.title');
  }, [t]);

  if (!login) return <AuthScreen />;
  if (loading) return <div className="device device-center dim">{t('common.loading')}</div>;
  if (!run) return <NewRunScreen />;
  if (run.status === 'dead') return <DeathScreen />;

  return (
    <Shell>
      <Suspense fallback={<div className="dim" role="status">{t('common.loading')}</div>}>
        {tab === 'journal' && <JournalTab />}
        {tab === 'map' && <MapTab />}
        {tab === 'place' && <PlaceTab />}
        {tab === 'hero' && <HeroTab />}
        {tab === 'bag' && <BagTab />}
        {tab === 'board' && <BoardTab />}
      </Suspense>
      <LevelUpModal />
    </Shell>
  );
}

export default function App() {
  return (
    <GameProvider>
      <Screen />
    </GameProvider>
  );
}
