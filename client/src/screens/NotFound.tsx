import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { LangSwitch } from '../components/Shell';

/** Any address that is not a route of the game. */
export function NotFoundScreen() {
  const { t } = useTranslation();
  const location = useLocation();
  return (
    <div className="device device-center">
      <div className="corner-right">
        <LangSwitch />
      </div>
      <section className="panel death">
        <p className="label">404</p>
        <h1>{t('routes.notFound.title')}</h1>
        <p className="dim">{t('routes.notFound.text', { path: location.pathname })}</p>
        <Link className="btn btn-primary" to="/">
          {t('routes.notFound.back')}
        </Link>
      </section>
    </div>
  );
}
