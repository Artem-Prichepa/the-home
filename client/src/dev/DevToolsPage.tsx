import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, STATS } from '../api';
import { Bar, Btn, Panel } from '../components/ui';
import { cx } from '../cx';
import { useGame } from '../gameContext';
import ui from '../components/ui.module.css';

const FIELDS = ['coupons', 'ammo', 'food', 'hp', 'level'] as const;
type Field = (typeof FIELDS)[number];

/**
 * /dev/tools: developer tools of the local test user. App.tsx adds this route only in `npm run dev` with
 * VITE_ENABLE_DEV_TOOLS=true, so a production build does not even contain the file; the server checks the user too.
 */
export function DevToolsPage() {
  const { t } = useTranslation();
  const { run, content, act, busy } = useGame();
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [itemId, setItemId] = useState('');
  const [count, setCount] = useState('10');
  const [values, setValues] = useState<Record<Field, string>>({ coupons: '', ammo: '', food: '', hp: '', level: '' });
  const [minutes, setMinutes] = useState('60');

  useEffect(() => {
    let alive = true;
    api<{ tester: boolean }>('GET', '/dev/status')
      .then((r) => alive && setAllowed(r.tester))
      .catch(() => alive && setAllowed(false));
    return () => {
      alive = false;
    };
  }, []);

  if (!run || !content) return null;
  if (allowed === null) {
    return (
      <p className={ui.dim} role="status">
        {t('common.loading')}
      </p>
    );
  }
  if (!allowed) {
    return (
      <Panel title={t('dev.title')}>
        <p className={ui.error} role="alert">
          {t('dev.unavailable')}
        </p>
      </Panel>
    );
  }

  const dev = (path: string, body?: unknown) => void act(path, body, 'dev/runs');
  const items = [...content.items].sort((a, b) => a.type.localeCompare(b.type) || a.id.localeCompare(b.id));
  const give = (e: FormEvent) => {
    e.preventDefault();
    if (itemId) dev('give', { itemId, count: Number(count) });
  };
  const apply = (e: FormEvent) => {
    e.preventDefault();
    const body = Object.fromEntries(FIELDS.filter((f) => values[f].trim() !== '').map((f) => [f, Number(values[f])]));
    if (Object.keys(body).length) dev('set', body);
  };
  const current: Record<Field, number> = {
    coupons: run.resources.coupons,
    ammo: run.resources.ammo?.count ?? 0,
    food: run.resources.food,
    hp: run.hero.hp,
    level: run.hero.level,
  };

  return (
    <div className={ui.gridMain}>
      <div className={ui.col}>
        <Panel title={t('dev.title')}>
          <p className={cx(ui.dim, ui.small)}>{t('dev.note')}</p>
          <Btn primary disabled={busy} onClick={() => dev('kit')}>
            {t('dev.kit')}
          </Btn>
        </Panel>
        <Panel title={t('dev.stats')}>
          <dl className={ui.kv}>
            {STATS.map((stat) => (
              <div key={stat} className={ui.row}>
                <dt>
                  {t(`stat.${stat}.name`)}: <b>{run.hero.baseStats[stat]}</b>
                </dt>
                <dd className={ui.row}>
                  {[-1, 1, 5].map((delta) => (
                    <Btn key={delta} small disabled={busy} onClick={() => dev('stats', { stat, delta })} aria-label={`${t(`stat.${stat}.name`)} ${delta > 0 ? '+' : '−'}${Math.abs(delta)}`}>
                      {delta > 0 ? `+${delta}` : `−${Math.abs(delta)}`}
                    </Btn>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </Panel>
      </div>
      <div className={ui.col}>
        <Panel title={t('dev.items')}>
          <form className={ui.row} onSubmit={give}>
            <label>
              <span className={ui.label}>{t('dev.item')}</span>
              <select value={itemId} onChange={(e) => setItemId(e.target.value)} required>
                <option value="" />
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {t(`itemType.${i.type}`)} · {t(`items.${i.id}.name`)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className={ui.label}>{t('dev.count')}</span>
              <input type="number" min={1} max={9999} value={count} onChange={(e) => setCount(e.target.value)} required />
            </label>
            <Btn type="submit" disabled={busy || !itemId}>
              {t('dev.give')}
            </Btn>
          </form>
        </Panel>
        <Panel title={t('dev.resources')}>
          <Bar value={run.hero.hp} max={run.hero.maxHp} tone="hp" label={t('res.hpFull')} />
          <form className={ui.col} onSubmit={apply}>
            {FIELDS.map((f) => (
              <label key={f} className={ui.row}>
                <span className={ui.label}>{t(`dev.field.${f}`)}</span>
                <input
                  id={`dev-${f}`}
                  type="number"
                  min={f === 'hp' || f === 'level' ? 1 : 0}
                  placeholder={String(current[f])}
                  value={values[f]}
                  onChange={(e) => setValues({ ...values, [f]: e.target.value })}
                />
              </label>
            ))}
            <Btn type="submit" disabled={busy}>
              {t('dev.apply')}
            </Btn>
          </form>
        </Panel>
        <Panel title={t('dev.time')}>
          <form
            className={ui.row}
            onSubmit={(e) => {
              e.preventDefault();
              dev('time', { minutes: Number(minutes) });
            }}
          >
            <label>
              <span className={ui.label}>{t('dev.minutes')}</span>
              <input type="number" min={1} max={10080} value={minutes} onChange={(e) => setMinutes(e.target.value)} required />
            </label>
            <Btn type="submit" disabled={busy}>
              {t('dev.skip')}
            </Btn>
          </form>
        </Panel>
      </div>
    </div>
  );
}
