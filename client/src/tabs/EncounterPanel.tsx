import { useTranslation } from 'react-i18next';
import { Panel, RollView } from '../components/ui';
import { useGame } from '../gameContext';

/**
 * Turn-based standoff with a group on the player's location: what is going on, the actions with the
 * roll they need and why some are blocked, and the rolls so far. Plain markup in the style of scenes;
 * the visual design is left to the graphics pass.
 */
export function EncounterPanel() {
  const { t } = useTranslation();
  const { run, act, busy } = useGame();
  const enc = run?.encounter;
  if (!run || !enc) return null;
  const location = t(`loc.${enc.locationId}.name`);
  return (
    <Panel className="scene encounter" accent={enc.noticed ? 'danger' : undefined}>
      <div className="tags">
        <span className="tag">{location}</span>
        <span className={`tag tag-${enc.kind}`}>
          {t(`kindOne.${enc.kind}`)} {t('map.pop', { n: enc.size })}
        </span>
        <span className="tag tag-dim">{t('encounter.cover', { cover: t(`cover.${enc.cover}`) })}</span>
        <span className="tag tag-dim">{t('encounter.round', { n: enc.round + 1 })}</span>
      </div>
      <p className="label">{t('encounter.label')}</p>
      <p className="scene-text">{t(`encounter.arrived.${enc.arrivedBy}`, { location, kind: t(`kind.${enc.kind}`), size: enc.size })}</p>
      <p className={enc.noticed ? 'warn-text' : 'good'}>{t(`encounter.phase.${enc.phase}`)}</p>
      <div className="choices">
        {enc.actions.map((a, i) => (
          <button key={a.id} type="button" className="choice" disabled={busy || a.disabled !== null} onClick={() => void act('encounter', { action: a.id })}>
            <span className="choice-n">[{i + 1}]</span>
            <span className="choice-text">{t(`encounter.action.${a.id}`)}</span>
            <span className="choice-meta">
              {a.check &&
                (a.check.passive
                  ? t('encounter.passive', { dc: a.check.dc })
                  : t('encounter.check', { stat: t(`stat.${a.check.stat}.short`), dc: a.check.dc }))}
              {a.disabled && ` · ${t(`encounter.reason.${a.disabled}`)}`}
            </span>
          </button>
        ))}
      </div>
      {enc.log.length > 0 && (
        <>
          <p className="label">{t('encounter.log')}</p>
          <div className="rolls small-rolls">
            {enc.log.slice(-3).map((r, i) => (
              <RollView key={`${enc.round}-${i}`} roll={r} />
            ))}
          </div>
        </>
      )}
      <p className="dim small">{t('encounter.pausedNote')}</p>
    </Panel>
  );
}
