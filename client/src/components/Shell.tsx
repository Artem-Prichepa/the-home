import { useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { clockText, useDuration, useErrorText, useEventText } from '../format';
import { NavLink } from 'react-router-dom';
import { TAB_PATHS, useGame, type Tab } from '../gameContext';
import { LANGS, setLang } from '../i18n';
import { ItemIcon } from './ItemIcon';
import { Bar } from './ui';

const TABS: Tab[] = ['journal', 'map', 'place', 'hero', 'bag', 'board'];
const TAB_ICONS: Record<Tab, string> = {
  journal: 'item_docs',
  map: 'map_player',
  place: 'map_ruins',
  hero: 'stat_con',
  bag: 'item_food',
  board: 'status_level',
};

export function LangSwitch() {
  const { i18n, t } = useTranslation();
  return (
    <span className="lang" role="group" aria-label={t('app.language')}>
      {LANGS.map((l) => (
        <button key={l} type="button" className={i18n.language === l ? 'on' : ''} onClick={() => setLang(l)} aria-pressed={i18n.language === l}>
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
    <div className="time-controls" role="group" aria-label={t('clock.controls')}>
      <button
        type="button"
        className={`tc${clock.paused ? ' on' : ''}`}
        disabled={clock.autoPause !== null}
        onClick={() => void act('clock', { paused: !clock.paused })}
        title={`${clock.paused ? t('clock.resume') : t('clock.pause')} (Space)`}
        aria-pressed={clock.paused}
      >
        <ItemIcon id={clock.paused ? 'status_speed1' : 'status_pause'} size={18} label={clock.paused ? t('clock.resume') : t('clock.pause')} />
      </button>
      {speeds.map((s) => (
        <button
          key={s}
          type="button"
          className={`tc${clock.speed === s && !stopped ? ' on' : clock.speed === s ? ' sel' : ''}`}
          onClick={() => void act('clock', { speed: s })}
          title={`×${s} (${Object.keys(SPEED_KEYS).find((k) => SPEED_KEYS[k] === s) ?? s})`}
          aria-pressed={clock.speed === s}
        >
          ×{s}
        </button>
      ))}
    </div>
  );
}

function ClockBlock() {
  const { t } = useTranslation();
  const { run } = useGame();
  if (!run) return null;
  const { clock } = run;
  return (
    <div className="clock">
      <TimeControls />
      <div className="clock-text">
        <span className="clock-day">
          {t('clock.day', { n: clock.day })} <b>{clockText(clock.elapsedMinutes)}</b>
        </span>
        <span className={`clock-state${clock.autoPause ? ' warn' : ''}`}>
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
    <div className="action-bar">
      <span className="action-name">
        {t(`action.${a.type}`)}
        {target && ` → ${target}`}
      </span>
      <Bar value={a.elapsed} max={a.duration} tone="plain" />
      <span className="action-left">{duration(left)}</span>
      {a.type === 'travel' ? (
        <>
          <button type="button" className="link" onClick={() => void act('action/cancel', { how: 'stop' })}>
            {t('action.halt')}
          </button>
          <button type="button" className="link" onClick={() => void act('action/cancel', { how: 'return' })}>
            {t('action.turnBack')}
          </button>
        </>
      ) : (
        <button type="button" className="link" onClick={() => void act('action/cancel', { how: 'cancel' })}>
          {t('action.cancel')}
        </button>
      )}
    </div>
  );
}

function Resources() {
  const { t } = useTranslation();
  const { run, items } = useGame();
  if (!run) return null;
  const { hero, resources } = run;
  const ammoDef = resources.ammo ? items.get(resources.ammo.id) : undefined;
  return (
    <div className="resources">
      <div className="res" title={t('res.hpFull')}>
        <span className="res-label">
          <ItemIcon id="status_hp" size={16} /> {t('res.hp')}
        </span>
        <b>
          {hero.hp}/{hero.maxHp}
        </b>
        <Bar value={hero.hp} max={hero.maxHp} tone={hero.hp / hero.maxHp < 0.35 ? 'danger' : 'hp'} />
      </div>
      <div className="res" title={t('res.foodFull')}>
        <span className="res-label">
          <ItemIcon id="status_hunger" size={16} /> {t('res.food')}
        </span>
        <b className={resources.food <= 3 ? 'low' : ''}>{resources.food}</b>
        <Bar value={resources.food} max={16} tone="food" />
      </div>
      <div className="res res-narrow" title={ammoDef ? t(`items.${ammoDef.id}.name`) : t('res.noAmmo')}>
        <span className="res-label">
          <ItemIcon id="item_ammo" size={16} /> {t('res.ammo')}
        </span>
        <b className={resources.ammo && resources.ammo.count <= 4 ? 'low' : ''}>{resources.ammo ? resources.ammo.count : '—'}</b>
      </div>
      <div className="res res-narrow" title={t('res.couponsFull')}>
        <span className="res-label">
          <ItemIcon id="item_coupons" size={16} /> {t('res.coupons')}
        </span>
        <b>{resources.coupons}</b>
      </div>
      <div className="res res-narrow" title={t('res.acFull')}>
        <span className="res-label">
          <ItemIcon id="status_ac" size={16} /> {t('res.ac')}
        </span>
        <b>{hero.ac}</b>
      </div>
      <div className="res res-narrow" title={t('res.levelFull')}>
        <span className="res-label">
          <ItemIcon id="status_level" size={16} /> {t('res.level')}
        </span>
        <b>{hero.level}</b>
      </div>
    </div>
  );
}

function Toasts() {
  const { toasts, dismissToast } = useGame();
  const eventText = useEventText();
  const errorText = useErrorText();
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((toast) => {
        const text = toast.error ? errorText(toast.error.code, toast.error.params) : toast.event ? eventText(toast.event) : '';
        if (!text) return null;
        const tone = toast.error ? 'error' : toast.event && ['ThreatNear', 'PlayerEncounter', 'RoadEncounter', 'HungerWarning'].includes(toast.event.type) ? 'warn' : 'info';
        return (
          <button key={toast.id} type="button" className={`toast toast-${tone}`} onClick={() => dismissToast(toast.id)}>
            {text}
          </button>
        );
      })}
    </div>
  );
}

/** The PDA frame: tabs on top with the clock on the right, the resource strip below, content inside. */
export function Shell({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { run, login, signOut } = useGame();
  const attention: Partial<Record<Tab, boolean>> = {
    journal: !!(run?.scene || run?.combat || run?.encounter),
    hero: (run?.hero.pendingLevelUps ?? 0) > 0,
  };
  return (
    <div className="device">
      <header className="topbar">
        <nav className="tabs" aria-label={t('tabs.label')}>
          {TABS.map((id) => (
            <NavLink
              key={id}
              to={TAB_PATHS[id]}
              end={id === 'journal'}
              className={({ isActive }) => `tab${isActive ? ' on' : ''}${attention[id] ? ' alert' : ''}`}
            >
              <ItemIcon id={TAB_ICONS[id]} size={18} className="tab-icon" />
              <span>{t(`tabs.${id}`)}</span>
            </NavLink>
          ))}
        </nav>
        <ClockBlock />
      </header>
      <div className="titlebar">
        <div className="brand">
          <span className="brand-bar" />
          <span className="brand-name">{t('app.title')}</span>
          <span className="brand-sub">{t('app.device')}</span>
          <span className="brand-user">
            {login} · <LangSwitch /> ·{' '}
            <button type="button" className="link" onClick={signOut}>
              {t('auth.signOut')}
            </button>
          </span>
        </div>
        <Resources />
      </div>
      <ActionProgress />
      <main className="content">{children}</main>
      <Toasts />
    </div>
  );
}
