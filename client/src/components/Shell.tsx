import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { clockText, useDuration, useErrorText, useEventText } from '../format';
import { NavLink } from 'react-router-dom';
import { TAB_PATHS, useGame, type Tab } from '../gameContext';
import { LANGS, setLang } from '../i18n';
import { useNarrow } from '../useNarrow';
import { ItemIcon } from './ItemIcon';
import { Bar, Btn } from './ui';
import { cx } from '../cx';
import s from './Shell.module.css';
import ui from './ui.module.css';

const TABS: Tab[] = ['hero', 'map', 'place', 'bestiary', 'board'];
const TAB_ICONS: Record<Tab, string> = {
  map: 'map_player',
  place: 'map_ruins',
  hero: 'stat_con',
  bestiary: 'enemy_mutant',
  board: 'status_level',
};

export function LangSwitch() {
  const { i18n, t } = useTranslation();
  return (
    <span className={s.lang} role="group" aria-label={t('app.language')}>
      {LANGS.map((l) => (
        <button key={l} type="button" className={i18n.language === l ? s.on : undefined} onClick={() => setLang(l)} aria-pressed={i18n.language === l}>
          {l.toUpperCase()}
        </button>
      ))}
    </span>
  );
}

const SPEED_KEYS: Record<string, number> = { '1': 1, '2': 2, '3': 4, '4': 8 };
/** Used until the content (with the configured speeds) has loaded; a constant keeps hook dependencies stable. */
const DEFAULT_SPEEDS = [1, 2, 4, 8];

/** Pause and speed buttons with hotkeys: Space toggles pause, 1 / 2 / 3 / 4 pick ×1 / ×2 / ×4 / ×8. */
function TimeControls() {
  const { t } = useTranslation();
  const { run, act, content } = useGame();
  const speeds = content?.config.time.speeds ?? DEFAULT_SPEEDS;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(target.tagName) && e.code !== 'Space') return;
      if (target && ['INPUT', 'TEXTAREA'].includes(target.tagName)) return;
      if (!run || run.status !== 'active') return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (!run.clock.autoPause) void act('clock', { paused: !run.clock.paused });
      } else {
        const speed = SPEED_KEYS[e.key];
        if (speed !== undefined && speeds.includes(speed)) void act('clock', { speed });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [run, act, speeds]);

  if (!run) return null;
  const { clock } = run;
  const stopped = clock.paused || clock.autoPause !== null;
  return (
    <div className={s.timeControls} role="group" aria-label={t('clock.controls')}>
      <button
        type="button"
        className={cx(s.tc, clock.paused && s.on)}
        disabled={clock.autoPause !== null}
        onClick={() => void act('clock', { paused: !clock.paused })}
        title={`${clock.paused ? t('clock.resume') : t('clock.pause')} (Space)`}
        aria-pressed={clock.paused}
      >
        <ItemIcon id={clock.paused ? 'status_speed1' : 'status_pause'} size={18} label={clock.paused ? t('clock.resume') : t('clock.pause')} />
      </button>
      {speeds.map((speed) => (
        <button
          key={speed}
          type="button"
          className={cx(s.tc, clock.speed === speed && (stopped ? s.sel : s.on))}
          onClick={() => void act('clock', { speed })}
          title={`×${speed} (${Object.keys(SPEED_KEYS).find((k) => SPEED_KEYS[k] === speed) ?? speed})`}
          aria-pressed={clock.speed === speed}
        >
          ×{speed}
        </button>
      ))}
    </div>
  );
}

function ClockBlock({ narrow = false }: { narrow?: boolean }) {
  const { t } = useTranslation();
  const { run } = useGame();
  if (!run) return null;
  const { clock } = run;
  return (
    <div className={s.clock}>
      {narrow ? <SignOut /> : <TimeControls />}
      <div className={s.clockText}>
        <span className={s.clockDay}>
          {t('clock.day', { n: clock.day })} <b>{clockText(clock.elapsedMinutes)}</b>
        </span>
        <span className={cx(s.clockState, clock.autoPause && s.warn)}>
          {clock.autoPause
            ? t('clock.autoPause', { reason: t(`clock.reason.${clock.autoPause}`) })
            : clock.paused
              ? t('clock.paused')
              : `${clock.night ? t('clock.night') : t('clock.daytime')} · ×${clock.speed}`}
        </span>
      </div>
    </div>
  );
}

function ActionProgress() {
  const { t } = useTranslation();
  const { run, act } = useGame();
  const duration = useDuration();
  if (!run?.action) return null;
  const a = run.action;
  const left = Math.max(0, a.duration - a.elapsed);
  const target = a.type === 'travel' ? t(`loc.${String(a.payload.to)}.name`) : '';
  return (
    <div className={s.actionBar}>
      <span className={s.actionName}>
        {t(`action.${a.type}`)}
        {target && ` → ${target}`}
      </span>
      <Bar value={a.elapsed} max={a.duration} tone="plain" label={`${t(`action.${a.type}`)}${target ? ` → ${target}` : ''}`} className={s.bar} />
      <span className={s.actionLeft}>{duration(left)}</span>
      {a.type === 'travel' ? (
        <>
          <button type="button" className={ui.link} onClick={() => void act('action/cancel', { how: 'stop' })}>
            {t('action.halt')}
          </button>
          <button type="button" className={ui.link} onClick={() => void act('action/cancel', { how: 'return' })}>
            {t('action.turnBack')}
          </button>
        </>
      ) : (
        <button type="button" className={ui.link} onClick={() => void act('action/cancel', { how: 'cancel' })}>
          {t('action.cancel')}
        </button>
      )}
    </div>
  );
}

function Resources({ extra }: { extra?: ReactNode }) {
  const { t } = useTranslation();
  const { run, items } = useGame();
  if (!run) return null;
  const { hero, resources } = run;
  const ammoDef = resources.ammo ? items.get(resources.ammo.id) : undefined;
  return (
    <div className={s.resources}>
      <div className={s.res} title={t('res.hpFull')}>
        <span className={s.resLabel}>
          <ItemIcon id="status_hp" size={16} /> {t('res.hp')}
        </span>
        <b>
          {hero.hp}/{hero.maxHp}
        </b>
        <Bar value={hero.hp} max={hero.maxHp} tone={hero.hp / hero.maxHp < 0.35 ? 'danger' : 'hp'} label={t('res.hpFull')} className={s.bar} />
      </div>
      <div className={s.res} title={t('res.foodFull')}>
        <span className={s.resLabel}>
          <ItemIcon id="status_hunger" size={16} /> {t('res.food')}
        </span>
        <b className={resources.food <= 3 ? s.low : undefined}>{resources.food}</b>
        <Bar value={resources.food} max={16} tone="food" label={t('res.food')} className={s.bar} />
      </div>
      <div className={cx(s.res, s.resNarrow)} title={ammoDef ? t(`items.${ammoDef.id}.name`) : t('res.noAmmo')}>
        <span className={s.resLabel}>
          <ItemIcon id="item_ammo" size={16} /> {t('res.ammo')}
        </span>
        <b className={resources.ammo && resources.ammo.count <= 4 ? s.low : undefined}>{resources.ammo ? resources.ammo.count : '—'}</b>
      </div>
      <div className={cx(s.res, s.resNarrow)} title={t('res.couponsFull')}>
        <span className={s.resLabel}>
          <ItemIcon id="item_coupons" size={16} /> {t('res.coupons')}
        </span>
        <b>{resources.coupons}</b>
      </div>
      <div className={cx(s.res, s.resNarrow)} title={t('res.acFull')}>
        <span className={s.resLabel}>
          <ItemIcon id="status_ac" size={16} /> {t('res.ac')}
        </span>
        <b>{hero.ac}</b>
      </div>
      <div className={cx(s.res, s.resNarrow)} title={t('res.levelFull')}>
        <span className={s.resLabel}>
          <ItemIcon id="status_level" size={16} /> {t('res.level')}
        </span>
        <b>{hero.level}</b>
      </div>
      {extra && <div className={s.resExtra}>{extra}</div>}
    </div>
  );
}

type ToastTone = 'error' | 'warn' | 'info';
const toastToneClass: Record<ToastTone, string | undefined> = { error: s.toastError, warn: s.toastWarn, info: undefined };

function Toasts() {
  const { toasts, dismissToast } = useGame();
  const narrow = useNarrow();
  const eventText = useEventText();
  const errorText = useErrorText();
  return (
    <div className={s.toasts} aria-live="polite">
      {toasts.map((toast) => {
        const text = toast.error ? errorText(toast.error.code, toast.error.params) : toast.event ? eventText(toast.event) : '';
        if (!text) return null;
        const tone: ToastTone = toast.error ? 'error' : toast.event && ['ThreatNear', 'PlayerEncounter', 'RoadEncounter', 'HungerWarning'].includes(toast.event.type) ? 'warn' : 'info';
        // On a phone only errors pop up: the rest (arrived, nobody near, left the zone) is in the journal.
        if (narrow && tone !== 'error') return null;
        return (
          <button key={toast.id} type="button" className={cx(s.toast, toastToneClass[tone])} onClick={() => dismissToast(toast.id)}>
            {text}
          </button>
        );
      })}
    </div>
  );
}

/** Sign-out button with a confirmation dialog, so a stray tap does not drop the session. */
function SignOut() {
  const { t } = useTranslation();
  const { signOut } = useGame();
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!asking) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAsking(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [asking]);
  return (
    <>
      <Btn small className={s.signOut} onClick={() => setAsking(true)}>
        {t('auth.signOut')}
      </Btn>
      {asking && (
        <div className={ui.modalBack} onClick={() => setAsking(false)}>
          <div className={ui.modal} role="alertdialog" aria-modal="true" aria-labelledby="signout-title" onClick={(e) => e.stopPropagation()}>
            <div className={ui.modalHead}>
              <h1 id="signout-title">{t('auth.signOutAsk')}</h1>
            </div>
            <p>{t('auth.signOutHint')}</p>
            <div className={s.signOutActions}>
              <Btn autoFocus onClick={() => setAsking(false)}>
                {t('common.cancel')}
              </Btn>
              <Btn danger onClick={signOut}>
                {t('auth.signOutYes')}
              </Btn>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** The PDA frame: tabs on top with the clock on the right, the resource strip below, content inside. */
export function Shell({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { run, login } = useGame();
  const narrow = useNarrow();
  const attention: Partial<Record<Tab, boolean>> = {
    // The journal (scenes, fights, encounters) lives inside the hero tab, so a pending event lights it up.
    hero: !!(run?.scene || run?.combat || run?.encounter) || (run?.hero.pendingLevelUps ?? 0) > 0,
  };
  return (
    <div className={ui.device}>
      <header className={s.topbar}>
        <nav className={s.tabs} aria-label={t('tabs.label')}>
          {TABS.map((id) => (
            <NavLink
              key={id}
              to={TAB_PATHS[id]}
              end={id === 'hero'}
              className={({ isActive }) => cx(s.tab, isActive && s.on, attention[id] && s.alert)}
            >
              <ItemIcon id={TAB_ICONS[id]} size={18} className={s.tabIcon} />
              <span>{t(`tabs.${id}`)}</span>
            </NavLink>
          ))}
        </nav>
        <ClockBlock narrow={narrow} />
      </header>
      <div className={s.titlebar}>
        <div className={cx(ui.brand, s.brandRow)}>
          {narrow && (
            <span className={cx(s.brandUser, s.brandLogin)} title={login}>
              {login}
            </span>
          )}
          <span className={s.brandTitle}>
            <span className={ui.brandBar} />
            <span className={ui.brandName}>{t('app.title')}</span>
          </span>
          <span className={s.brandSub}>{t('app.device')}</span>
          <span className={s.brandUser}>
            {narrow ? (
              <LangSwitch />
            ) : (
              <>
                {login} · <LangSwitch /> · <SignOut />
              </>
            )}
          </span>
        </div>
        <Resources extra={narrow ? <TimeControls /> : undefined} />
      </div>
      <ActionProgress />
      <main className={s.content}>{children}</main>
      <Toasts />
    </div>
  );
}
