import { useTranslation } from 'react-i18next';
import { tagKindClass } from '../components/classMaps';
import { Panel, RollView } from '../components/ui';
import { useGame } from '../gameContext';
import { cx } from '../cx';
import ui from '../components/ui.module.css';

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
    <Panel accent={enc.noticed ? 'danger' : undefined}>
      <div className={ui.tags}>
        <span className={ui.tag}>{location}</span>
        <span className={cx(ui.tag, tagKindClass[enc.kind])}>
          {t(`kindOne.${enc.kind}`)} {t('map.pop', { n: enc.size })}
        </span>
        <span className={cx(ui.tag, ui.tagDim)}>{t('encounter.cover', { cover: t(`cover.${enc.cover}`) })}</span>
        <span className={cx(ui.tag, ui.tagDim)}>{t('encounter.round', { n: enc.round + 1 })}</span>
      </div>
      <p className={ui.label}>{t('encounter.label')}</p>
      <p className={ui.sceneText}>{t(`encounter.arrived.${enc.arrivedBy}`, { location, kind: t(`kind.${enc.kind}`), size: enc.size })}</p>
      <p className={enc.noticed ? ui.warnText : ui.good}>{t(`encounter.phase.${enc.phase}`)}</p>
      <div className={ui.choices}>
        {enc.actions.map((a, i) => (
          <button key={a.id} type="button" className={ui.choice} disabled={busy || a.disabled !== null} onClick={() => void act('encounter', { action: a.id })}>
            <span className={ui.choiceN}>[{i + 1}]</span>
            <span className={ui.choiceText}>{t(`encounter.action.${a.id}`)}</span>
            <span className={ui.choiceMeta}>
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
          <p className={ui.label}>{t('encounter.log')}</p>
          <div className={ui.rolls}>
            {enc.log.slice(-3).map((r, i) => (
              <RollView key={`${enc.round}-${i}`} roll={r} />
            ))}
          </div>
        </>
      )}
      <p className={cx(ui.dim, ui.small)}>{t('encounter.pausedNote')}</p>
    </Panel>
  );
}
