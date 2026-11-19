import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { STATS, type Stat } from '../api';
import { ItemIcon } from '../components/ItemIcon';
import { LangSwitch } from '../components/Shell';
import { Btn, Panel } from '../components/ui';
import { useErrorText } from '../format';
import { useGame } from '../gameContext';
import { BoardTab } from '../tabs/BoardTab';

export function AuthScreen() {
  const { t } = useTranslation();
  const { signIn } = useGame();
  const errorText = useErrorText();
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (mode: 'login' | 'register') => {
    setBusy(true);
    setError(await signIn(mode, login.trim(), password));
    setBusy(false);
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit('login');
  };

  return (
    <div className="device device-center">
      <div className="corner-left">{t('app.device')}</div>
      <div className="corner-right">
        <LangSwitch />
      </div>
      <form className="panel auth" onSubmit={onSubmit}>
        <h1 className="brand brand-big">
          <span className="brand-bar" />
          <span className="brand-name">{t('app.title')}</span>
        </h1>
        <p className="dim">{t('app.tagline')}</p>
        <label>
          <span>{t('auth.login')}</span>
          <input value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="username" maxLength={20} required />
        </label>
        <label>
          <span>{t('auth.password')}</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" maxLength={72} required />
        </label>
        {error && <p className="error">{errorText(error)}</p>}
        <Btn primary type="submit" disabled={busy}>
          {t('auth.enter')}
        </Btn>
        <Btn disabled={busy} onClick={() => void submit('register')}>
          {t('auth.register')}
        </Btn>
        <p className="dim small">{t('auth.hint')}</p>
      </form>
      <div className="corner-bottom">{t('app.footer')}</div>
    </div>
  );
}

/** Start of a run: every characteristic is 10, six free points to spend, 16 at most. */
export function NewRunScreen({ force = false, onCancel }: { force?: boolean; onCancel?: () => void }) {
  const { t } = useTranslation();
  const { content, startRun, login, signOut } = useGame();
  const errorText = useErrorText();
  const cfg = content?.config.hero ?? { baseStat: 10, freePoints: 6, maxStartStat: 16 };
  const [alloc, setAlloc] = useState<Record<Stat, number>>({ str: 0, dex: 0, con: 0, per: 0, cha: 0 });
  const [error, setError] = useState<string | null>(null);
  const spent = STATS.reduce((n, s) => n + alloc[s], 0);
  const left = cfg.freePoints - spent;
  const mod = (v: number) => Math.floor((v - 10) / 2);
  const change = (s: Stat, d: number) => {
    const next = alloc[s] + d;
    if (next < 0 || cfg.baseStat + next > cfg.maxStartStat || (d > 0 && left <= 0)) return;
    setAlloc({ ...alloc, [s]: next });
  };

  return (
    <div className="device device-center">
      <div className="corner-left">
        {login} ·{' '}
        <button type="button" className="link" onClick={signOut}>
          {t('auth.signOut')}
        </button>
      </div>
      <div className="corner-right">
        <LangSwitch />
      </div>
      <Panel className="newrun" title={t('newrun.title')}>
        <p>{t('newrun.intro')}</p>
        <p className="dim">{t('newrun.points', { n: left })}</p>
        <div className="stat-rows">
          {STATS.map((s) => {
            const value = cfg.baseStat + alloc[s];
            return (
              <div className="stat-row" key={s}>
                <ItemIcon id={`stat_${s}`} size={34} />
                <div className="stat-name">
                  <b>{t(`stat.${s}.name`)}</b>
                  <span className="dim small">{t(`stat.${s}.desc`)}</span>
                </div>
                <div className="stepper">
                  <button type="button" onClick={() => change(s, -1)} disabled={alloc[s] === 0} aria-label={`${t(`stat.${s}.name`)} −`}>
                    −
                  </button>
                  <b>{value}</b>
                  <button type="button" onClick={() => change(s, 1)} disabled={left <= 0 || value >= cfg.maxStartStat} aria-label={`${t(`stat.${s}.name`)} +`}>
                    +
                  </button>
                </div>
                <span className="stat-mod">{mod(value) >= 0 ? `+${mod(value)}` : mod(value)}</span>
              </div>
            );
          })}
        </div>
        {error && <p className="error">{errorText(error)}</p>}
        <div className="row">
          <Btn primary onClick={async () => setError(await startRun(alloc, force))}>
            {t('newrun.start')}
          </Btn>
          {onCancel && <Btn onClick={onCancel}>{t('common.back')}</Btn>}
        </div>
      </Panel>
    </div>
  );
}

export function DeathScreen() {
  const { t } = useTranslation();
  const { run } = useGame();
  const [view, setView] = useState<'death' | 'new' | 'board'>('death');
  useEffect(() => setView('death'), [run?.id]);
  if (!run) return null;
  if (view === 'new') return <NewRunScreen onCancel={() => setView('death')} />;
  const cause = (run.deathCause ?? 'unknown').split(':');
  const killer = cause[0] === 'killed' && cause[1] ? t(`enemies.${cause[1]}`) : '';
  return (
    <div className="device device-center">
      <div className="corner-right">
        <LangSwitch />
      </div>
      {view === 'board' ? (
        <div className="death-board">
          <BoardTab />
          <Btn onClick={() => setView('death')}>{t('common.back')}</Btn>
        </div>
      ) : (
        <Panel className="death" accent="danger">
          <p className="label danger">{t('death.label')}</p>
          <h1>{t('death.title', { n: run.counters.days })}</h1>
          <p className="dim">
            {t('death.cause')}: {t(`deathCause.${cause[0]}`, { enemy: killer, defaultValue: t('deathCause.unknown') })}
          </p>
          <div className="death-stats">
            {(
              [
                ['days', run.counters.days],
                ['coupons', run.counters.couponsEarned],
                ['kills', run.counters.kills],
                ['clears', run.counters.clears],
              ] as const
            ).map(([key, value]) => (
              <div className="tile" key={key}>
                <span className="label">{t(`board.col.${key}`)}</span>
                <b>{value}</b>
              </div>
            ))}
          </div>
          <p className="dim small">{t('death.note')}</p>
          <div className="row">
            <Btn primary onClick={() => setView('new')}>
              {t('death.newRun')}
            </Btn>
            <Btn onClick={() => setView('board')}>{t('tabs.board')}</Btn>
          </div>
        </Panel>
      )}
    </div>
  );
}

/** Level-up dialog: the clock stays stopped until the player confirms (and picks a characteristic on even levels). */
export function LevelUpModal() {
  const { t } = useTranslation();
  const { run, act, content } = useGame();
  const [stat, setStat] = useState<Stat | null>(null);
  if (!run || run.hero.pendingLevelUps <= 0 || run.status !== 'active' || run.combat) return null;
  const { hero } = run;
  const needs = hero.nextLevelNeedsStat;
  const max = content?.config.hero.maxStat ?? 20;
  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-label={t('level.title', { n: hero.nextLevel })}>
      <Panel className="modal" title={t('level.label')}>
        <h1>{t('level.title', { n: hero.nextLevel })}</h1>
        <p>{t('level.gains')}</p>
        {needs && (
          <>
            <p className="dim">{t('level.pick')}</p>
            <div className="stat-pick">
              {STATS.map((s) => (
                <button key={s} type="button" className={`pick${stat === s ? ' on' : ''}`} disabled={hero.baseStats[s] >= max} onClick={() => setStat(s)} aria-pressed={stat === s}>
                  <ItemIcon id={`stat_${s}`} size={30} />
                  <b>{t(`stat.${s}.name`)}</b>
                  <span>
                    {hero.baseStats[s]} → {hero.baseStats[s] + 1}
                  </span>
                </button>
              ))}
            </div>
          </>
        )}
        <Btn
          primary
          disabled={needs && !stat}
          onClick={async () => {
            if (await act('levelup', needs && stat ? { stat } : {})) setStat(null);
          }}
        >
          {t('level.confirm')}
        </Btn>
      </Panel>
    </div>
  );
}
