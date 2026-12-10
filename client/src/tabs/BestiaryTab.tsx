import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, type BestiaryResponse, type CreatureKind } from '../api';
import { ItemIcon } from '../components/ItemIcon';
import { Panel } from '../components/ui';
import { useErrorText, useLocalText } from '../format';
import s from './BestiaryTab.module.css';
import ui from '../components/ui.module.css';

const KINDS: CreatureKind[] = ['monster', 'neutral', 'friendly'];

/** Who lives in the Zone, grouped by kind (monsters, neutrals, friendlies), with what each kind means. Data comes from GET /api/bestiary. */
export function BestiaryTab() {
  const { t } = useTranslation();
  const local = useLocalText();
  const errorText = useErrorText();
  const [data, setData] = useState<BestiaryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    api<BestiaryResponse>('GET', '/bestiary', undefined, { signal: controller.signal })
      .then(setData)
      .catch((e: unknown) => {
        if (e instanceof ApiError && e.code === 'aborted') return;
        setError(e instanceof ApiError ? e.code : 'internal_error');
      });
    return () => controller.abort();
  }, []);

  if (error) return <p className={ui.error} role="alert">{t('bestiary.loadFailed')} {errorText(error)}</p>;
  if (!data) return <p className={ui.dim} role="status">{t('bestiary.loading')}</p>;
  if (data.creatures.length === 0) return <p className={ui.dim}>{t('bestiary.empty')}</p>;

  return (
    <div className={s.page}>
      <p className={ui.dim}>{t('bestiary.intro')}</p>
      {KINDS.map((kind) => {
        const creatures = data.creatures.filter((c) => c.kind === kind);
        if (creatures.length === 0) return null;
        const info = data.kinds?.[kind];
        return (
          <Panel key={kind} title={info ? local(info.label) : kind}>
            {info && <p className={ui.dim}>{local(info.description)}</p>}
            <ul className={s.list}>
              {creatures.map((c) => (
                <li key={c.id} className={s.creature}>
                  <ItemIcon id={c.icon} size={40} tone={kind === 'monster' ? 'danger' : undefined} className={s.icon} />
                  <div>
                    <b className={s.name}>{local(c.label)}</b>
                    <p className={s.text}>{local(c.description)}</p>
                    <p className={s.text}>
                      <span className={ui.label}>{t('bestiary.behavior')}</span> {local(c.behavior)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </Panel>
        );
      })}
    </div>
  );
}
