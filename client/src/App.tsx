import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Shell } from './components/Shell';
import { GameProvider, useGame } from './game';
import { AuthScreen, DeathScreen, LevelUpModal, NewRunScreen } from './screens/Screens';
import { BoardTab } from './tabs/BoardTab';
import { BagTab, HeroTab } from './tabs/HeroBagTabs';
import { JournalTab } from './tabs/JournalTab';
import { MapTab } from './tabs/MapTab';
import { PlaceTab } from './tabs/PlaceTab';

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
      {tab === 'journal' && <JournalTab />}
      {tab === 'map' && <MapTab />}
      {tab === 'place' && <PlaceTab />}
      {tab === 'hero' && <HeroTab />}
      {tab === 'bag' && <BagTab />}
      {tab === 'board' && <BoardTab />}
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
