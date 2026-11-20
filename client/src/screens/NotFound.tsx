import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { LangSwitch } from '../components/Shell';
import { cx } from '../cx';
import screens from './Screens.module.css';
import ui from '../components/ui.module.css';

/** Any address that is not a route of the game. */
export function NotFoundScreen() {
  const { t } = useTranslation();
  const location = useLocation();
  return (
    <main className={cx(ui.device, ui.deviceCenter)}>
      <div className={screens.cornerRight}>
        <LangSwitch />
      </div>
      <section className={cx(ui.panel, screens.death)}>
        <p className={ui.label}>404</p>
        <h1>{t('routes.notFound.title')}</h1>
        <p className={ui.dim}>{t('routes.notFound.text', { path: location.pathname })}</p>
        <Link className={cx(ui.btn, ui.btnPrimary)} to="/">
          {t('routes.notFound.back')}
        </Link>
      </section>
    </main>
  );
}
