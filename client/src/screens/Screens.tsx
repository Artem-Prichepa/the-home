import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { STATS, type Stat } from '../api';
import { ItemIcon } from '../components/ItemIcon';
import { LangSwitch } from '../components/Shell';
import { Btn, Panel } from '../components/ui';
import { useErrorText } from '../format';
import { useGame } from '../gameContext';
import { BoardTab } from '../tabs/BoardTab';
import { ClassPicker } from './ClassPicker';
import { cx } from '../cx';
import s from './Screens.module.css';
import ui from '../components/ui.module.css';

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
    <main className={cx(ui.device, ui.deviceCenter)}>
      <div className={s.cornerLeft}>{t('app.device')}</div>
      <div className={s.cornerRight}>
        <LangSwitch />
      </div>
      <form className={cx(ui.panel, s.auth)} onSubmit={onSubmit}>
        <h1 className={cx(ui.brand, s.brandBig)}>
          <span className={ui.brandBar} />
          <span className={cx(s.brandName, ui.brandName)}>{t('app.title')}</span>
        </h1>
        <p className={ui.dim}>{t('app.tagline')}</p>
        <label>
          <span>{t('auth.login')}</span>
          <input value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="username" maxLength={20} required />
        </label>
        <label>
          <span>{t('auth.password')}</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" maxLength={72} required />
        </label>
        {error && <p className={ui.error}>{errorText(error)}</p>}
        <Btn primary type="submit" disabled={busy}>
          {t('auth.enter')}
        </Btn>
        <Btn disabled={busy} onClick={() => void submit('register')}>
          {t('auth.register')}
        </Btn>
        <p className={cx(ui.dim, ui.small)}>{t('auth.hint')}</p>
      </form>
      <div className={s.cornerBottom}>{t('app.footer')}</div>
    </main>
  );
}

/**
 * Start of a run. First the class choice (ready-made presets, a card each, the last one is the own character); the
 * manual allocation (every characteristic is 10, the free points to spend, 13 at most at the start) follows from that
 * last card, or at once when the classes cannot be loaded.
 */
export function NewRunScreen({ force = false, onCancel }: { force?: boolean; onCancel?: () => void }) {
  const { t } = useTranslation();
  const { content, startRun, login, signOut } = useGame();
  const errorText = useErrorText();
  const cfg = content?.config.hero ?? { baseStat: 10, minStartStat: 8, freePoints: 6, maxStartStat: 13 };
  const [step, setStep] = useState<'classes' | 'custom'>('classes');
  const [classesFailed, setClassesFailed] = useState(false);
  const [alloc, setAlloc] = useState<Record<Stat, number>>({ str: 0, dex: 0, con: 0, per: 0, cha: 0 });
  const [error, setError] = useState<string | null>(null);
  const spent = STATS.reduce((n, s) => n + alloc[s], 0);
  const left = cfg.freePoints - spent;
  // The same formula as the server's modOf: +1 for every point above 10.
  const mod = (v: number) => v - 10;
  const change = (s: Stat, d: number) => {
    const next = alloc[s] + d;
    // One point = +1; lowering a characteristic (down to minStartStat) gives the point back.
    if (cfg.baseStat + next < cfg.minStartStat || cfg.baseStat + next > cfg.maxStartStat || (d > 0 && left <= 0)) return;
    setAlloc({ ...alloc, [s]: next });
  };

  return (
    <main className={cx(ui.device, ui.deviceCenter)}>
      <div className={s.cornerLeft}>
        {login} ·{' '}
        <button type="button" className={ui.link} onClick={signOut}>
          {t('auth.signOut')}
        </button>
      </div>
      <div className={s.cornerRight}>
        <LangSwitch />
      </div>
      {step === 'classes' && !classesFailed ? (
        <Panel className={s.newrunWide} title={t('classes.title')}>
          <p>{t('newrun.intro')}</p>
          <ClassPicker force={force} onCustom={() => setStep('custom')} onFailed={() => setClassesFailed(true)} />
          {onCancel && (
            <div className={ui.row}>
              <Btn onClick={onCancel}>{t('common.back')}</Btn>
            </div>
          )}
        </Panel>
      ) : (
      <Panel className={s.newrun} title={t('newrun.title')}>
        <p>{t('newrun.intro')}</p>
        {classesFailed && <p className={ui.dim}>{t('classes.loadFailed')}</p>}
        <p className={ui.dim}>{t('newrun.points', { n: left })}</p>
        <div className={ui.statRows}>
          {STATS.map((statKey) => {
            const value = cfg.baseStat + alloc[statKey];
            return (
              <div className={ui.statRow} key={statKey}>
                <ItemIcon id={`stat_${statKey}`} size={34} className={ui.icon} />
                <div className={ui.statName}>
                  <b>{t(`stat.${statKey}.name`)}</b>
                  <span className={cx(ui.dim, ui.small)}>{t(`stat.${statKey}.desc`)}</span>
                </div>
                <div className={ui.stepper}>
                  <button type="button" onClick={() => change(statKey, -1)} disabled={value <= cfg.minStartStat} aria-label={`${t(`stat.${statKey}.name`)} −`}>
                    −
                  </button>
                  <b>{value}</b>
                  <button type="button" onClick={() => change(statKey, 1)} disabled={left <= 0 || value >= cfg.maxStartStat} aria-label={`${t(`stat.${statKey}.name`)} +`}>
                    +
                  </button>
                </div>
                <span className={ui.statMod}>{mod(value) >= 0 ? `+${mod(value)}` : mod(value)}</span>
              </div>
            );
          })}
        </div>
        {error && <p className={ui.error}>{errorText(error)}</p>}
        <div className={ui.row}>
          <Btn primary onClick={async () => setError(await startRun(alloc, force))}>
            {t('newrun.start')}
          </Btn>
          {!classesFailed && <Btn onClick={() => setStep('classes')}>{t('classes.back')}</Btn>}
          {onCancel && <Btn onClick={onCancel}>{t('common.back')}</Btn>}
        </div>
      </Panel>
      )}
    </main>
  );
}

export function DeathScreen() {
  const { t } = useTranslation();
  const { run } = useGame();
  const navigate = useNavigate();
  const [view, setView] = useState<'death' | 'board'>('death');
  useEffect(() => setView('death'), [run?.id]);
  if (!run) return null;
  const cause = (run.deathCause ?? 'unknown').split(':');
  const killer = cause[0] === 'killed' && cause[1] ? t(`enemies.${cause[1]}`) : '';
  return (
    <main className={cx(ui.device, ui.deviceCenter)}>
      <div className={s.cornerRight}>
        <LangSwitch />
      </div>
      {view === 'board' ? (
        <div className={s.deathBoard}>
          <BoardTab />
          <Btn onClick={() => setView('death')}>{t('common.back')}</Btn>
        </div>
      ) : (
        <Panel className={s.death} accent="danger">
          <p className={cx(ui.label, ui.danger)}>{t('death.label')}</p>
          <h1>{t('death.title', { n: run.counters.days })}</h1>
          <p className={ui.dim}>
            {t('death.cause')}: {t(`deathCause.${cause[0]}`, { enemy: killer, defaultValue: t('deathCause.unknown') })}
          </p>
          <div className={s.deathStats}>
            {(
              [
                ['days', run.counters.days],
                ['coupons', run.counters.couponsEarned],
                ['kills', run.counters.kills],
                ['clears', run.counters.clears],
              ] as const
            ).map(([key, value]) => (
              <div className={ui.tile} key={key}>
                <span className={ui.label}>{t(`board.col.${key}`)}</span>
                <b>{value}</b>
              </div>
            ))}
          </div>
          <p className={cx(ui.dim, ui.small)}>{t('death.note')}</p>
          <div className={ui.row}>
            <Btn primary onClick={() => navigate('/new-run')}>
              {t('death.newRun')}
            </Btn>
            <Btn onClick={() => setView('board')}>{t('tabs.board')}</Btn>
          </div>
        </Panel>
      )}
    </main>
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
    <div className={ui.modalBack} role="dialog" aria-modal="true" aria-label={t('level.title', { n: hero.nextLevel })}>
      <Panel className={ui.modal} title={t('level.label')}>
        <h1>{t('level.title', { n: hero.nextLevel })}</h1>
        <p>{t('level.gains')}</p>
        {needs && (
          <>
            <p className={ui.dim}>{t('level.pick')}</p>
            <div className={s.statPick}>
              {STATS.map((statKey) => (
                <button key={statKey} type="button" className={cx(s.pick, stat === statKey && s.on)} disabled={hero.baseStats[statKey] >= max} onClick={() => setStat(statKey)} aria-pressed={stat === statKey}>
                  <ItemIcon id={`stat_${statKey}`} size={30} className={s.icon} />
                  <b>{t(`stat.${statKey}.name`)}</b>
                  <span>
                    {hero.baseStats[statKey]} → {hero.baseStats[statKey] + 1}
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
