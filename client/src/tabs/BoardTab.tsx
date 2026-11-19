import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type BoardEntry } from '../api';
import { Panel } from '../components/ui';
import { useGame } from '../gameContext';
import s from './BoardTab.module.css';
import ui from '../components/ui.module.css';

const TYPES = ['days', 'coupons', 'kills', 'clears'] as const;
type BoardType = (typeof TYPES)[number];

/** Four leaderboards; every row shows only the login and the numbers. */
export function BoardTab() {
  const { t } = useTranslation();
  const { login, run } = useGame();
  const [type, setType] = useState<BoardType>('days');
  const [entries, setEntries] = useState<BoardEntry[] | null>(null);

  useEffect(() => {
    let alive = true;
    setEntries(null);
    api<{ entries: BoardEntry[] }>('GET', `/leaderboard?type=${type}`)
      .then((res) => alive && setEntries(res.entries))
      .catch(() => alive && setEntries([]));
    return () => {
      alive = false;
    };
  }, [type, run?.status]);

  const value = (e: BoardEntry): number => (type === 'days' ? e.days : type === 'coupons' ? e.coupons : type === 'kills' ? e.kills : e.clearScore);

  return (
    <div className={ui.gridMain}>
      <Panel className={s.board}>
        <div className={ui.segmented} role="tablist">
          {TYPES.map((id) => (
            <button key={id} type="button" role="tab" aria-selected={type === id} className={type === id ? ui.on : undefined} onClick={() => setType(id)}>
              {t(`board.type.${id}`)}
            </button>
          ))}
        </div>
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>{t('board.login')}</th>
              <th>{t(`board.col.${type}`)}</th>
              <th className={s.hideNarrow}>{t('board.col.days')}</th>
              <th className={s.hideNarrow}>{t('board.col.kills')}</th>
            </tr>
          </thead>
          <tbody>
            {entries?.map((e) => (
              <tr key={`${e.rank}-${e.login}`} className={e.login === login ? s.me : undefined}>
                <td>{e.rank}</td>
                <td>{e.login}</td>
                <td>
                  <b>{value(e)}</b>
                </td>
                <td className={s.hideNarrow}>{e.days}</td>
                <td className={s.hideNarrow}>{e.kills}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {entries === null && <p className={ui.dim}>{t('common.loading')}</p>}
        {entries?.length === 0 && <p className={ui.dim}>{t('board.empty')}</p>}
      </Panel>
      <div className={ui.col}>
        {run && (
          <Panel title={t('board.current')}>
            <dl className={ui.kv}>
              <dt>{t('board.col.days')}</dt>
              <dd>{run.counters.days}</dd>
              <dt>{t('board.col.coupons')}</dt>
              <dd>{run.counters.couponsEarned}</dd>
              <dt>{t('board.col.kills')}</dt>
              <dd>{run.counters.kills}</dd>
              <dt>{t('board.col.clears')}</dt>
              <dd>
                {run.counters.clearScore} ({run.counters.clears})
              </dd>
            </dl>
          </Panel>
        )}
        <Panel title={t('board.aboutTitle')}>
          <p className={ui.dim}>{t('board.about')}</p>
        </Panel>
      </div>
    </div>
  );
}
