import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LANGS, setLang } from './i18n';

/** Stage 1 placeholder: proves the client talks to the server and switches languages. */
export default function App() {
  const { t, i18n } = useTranslation();
  const [online, setOnline] = useState<boolean | null>(null);

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((d: { ok: boolean }) => setOnline(d.ok))
      .catch(() => setOnline(false));
  }, []);

  return (
    <main style={{ fontFamily: 'monospace', padding: 24, background: '#14170f', color: '#b9c08a', minHeight: '100vh' }}>
      <h1>{t('app.title')}</h1>
      <p>{t('app.tagline')}</p>
      <p>
        {t('stub.server')}: {online === null ? '...' : online ? t('stub.online') : t('stub.offline')}
      </p>
      <p>
        {t('stub.lang')}:{' '}
        {LANGS.map((l) => (
          <button key={l} disabled={i18n.language === l} onClick={() => setLang(l)}>
            {l.toUpperCase()}
          </button>
        ))}
      </p>
    </main>
  );
}
