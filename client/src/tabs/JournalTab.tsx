import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { RunView } from '../api';
import { ItemIcon } from '../components/ItemIcon';
import { Bar, Btn, Deltas, Panel, RollView, Tip } from '../components/ui';
import { clockText, dayOf, useEventText } from '../format';
import { useGame } from '../gameContext';
import { EncounterPanel } from './EncounterPanel';

function Outcome({ outcome }: { outcome: NonNullable<RunView['lastOutcome']> }) {
  const { t } = useTranslation();
  const text = outcome.textKey ? t(outcome.textKey, { defaultValue: '' }) : '';
  const hasDeltas = Object.keys(outcome.deltas).length > 0;
  if (!text && !outcome.roll && !hasDeltas && !outcome.cleared) return null;
  return (
    <Panel className="outcome" title={t('journal.outcome')}>
      {outcome.roll && <RollView roll={outcome.roll} animate />}
      {outcome.log && outcome.log.length > 0 && (
        <div className="rolls small-rolls">
          {outcome.log.slice(-3).map((r, i) => (
            <RollView key={i} roll={r} />
          ))}
        </div>
      )}
      {text && <p>{text}</p>}
      {outcome.cleared && <p className="good">{t('journal.cleared')}</p>}
      <Deltas deltas={outcome.deltas} />
    </Panel>
  );
}

function Scene() {
  const { t } = useTranslation();
  const { run, act, busy } = useGame();
  const scene = run?.scene;
  if (!run || !scene) return null;
  const where = scene.locationId ? t(`loc.${scene.locationId}.name`) : t('map.road');
  return (
    <Panel className="scene">
      <div className="tags">
        <span className="tag">{where}</span>
        {scene.spotId && scene.locationId && <span className="tag">{t(`loc.${scene.locationId}.spots.${scene.spotId}`)}</span>}
        {scene.context === 'road' && scene.sourceKind && <span className={`tag tag-${scene.sourceKind}`}>{t(`kindOne.${scene.sourceKind}`)}</span>}
        {scene.context === 'scenario' && <span className="tag tag-dim">{t('journal.stage', { n: scene.step + 1 })}</span>}
      </div>
      {scene.scenarioId && <h1>{t(`sc.${scene.scenarioId}.title`)}</h1>}
      <p className="scene-text">{t(`ev.${scene.eventId}.text`)}</p>
      <div className="choices">
        {scene.choices.map((c, i) => (
          <button key={c.id} type="button" className="choice" disabled={busy || c.disabled !== null} onClick={() => void act('choice', { choiceId: c.id })}>
            <span className="choice-n">[{i + 1}]</span>
            <span className="choice-text">{t(`ev.${scene.eventId}.c.${c.id}`)}</span>
            <span className="choice-meta">
              {c.check && (
                <>
                  {c.check.save ? t('scene.save') : t('scene.check')}: {t(`stat.${c.check.stat}.short`)} · {t('scene.dc', { n: c.check.dc })}
                </>
              )}
              {c.requires?.coupons !== undefined && ` ${t('scene.needCoupons', { n: c.requires.coupons })}`}
              {c.requires?.ammo !== undefined && ` ${t('scene.needAmmo', { n: c.requires.ammo })}`}
              {c.disabled && ` · ${t(`scene.blocked.${c.disabled}`)}`}
            </span>
          </button>
        ))}
        {scene.canLeave && (
          <button type="button" className="choice choice-leave" disabled={busy} onClick={() => void act('choice', { choiceId: '__leave' })}>
            <span className="choice-n">[0]</span>
            <span className="choice-text">{t('scene.leave')}</span>
            <span className="choice-meta">{scene.context === 'scenario' ? t('scene.leaveNote') : ''}</span>
          </button>
        )}
      </div>
    </Panel>
  );
}

function Combat() {
  const { t } = useTranslation();
  const { run, act, busy, items } = useGame();
  const logRef = useRef<HTMLDivElement>(null);
  const combat = run?.combat;
  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: 'smooth' });
  }, [combat?.log.length]);
  if (!run || !combat) return null;
  const { enemy } = combat;
  const heals = run.inventory.filter((i) => items.get(i.id)?.heal);
  const disabled = (id: string) => combat.actions.find((a) => a.id === id)?.disabled ?? null;
  const label = (id: string) => {
    const reason = disabled(id);
    return reason ? `${t(`combat.action.${id}`)} (${t(`combat.reason.${reason}`)})` : t(`combat.action.${id}`);
  };
  return (
    <div className="combat">
      <Panel accent="danger" className="enemy">
        <p className="label danger">
          {t('combat.label')} · {t(`kindOne.${enemy.kind}`)}
        </p>
        <div className="enemy-head">
          <ItemIcon id={enemy.icon} size={54} className="tone-danger" />
          <div>
            <h1>{t(`enemies.${enemy.id}`)}</h1>
            <span className="dim">
              {t('combat.level', { n: enemy.level })} · {t('res.ac')} {enemy.ac} · {t('combat.round', { n: combat.round })}
            </span>
          </div>
        </div>
        <div className="enemy-hp">
          <span>
            {t('res.hp')} {enemy.hp}/{enemy.maxHp}
          </span>
          <Bar value={enemy.hp} max={enemy.maxHp} tone="danger" />
        </div>
        <div className="tags">
          {combat.aim && <span className="tag">{t('combat.aiming')}</span>}
          {combat.defend && <span className="tag">{t('combat.defending')}</span>}
        </div>
      </Panel>
      <Panel title={t('combat.actions')} className="combat-actions">
        <div className="action-row">
          <Tip text={t('combat.tip.attack')}>
            <Btn primary disabled={busy || disabled('attack') !== null} onClick={() => void act('combat', { action: 'attack' })}>
              {label('attack')}
            </Btn>
          </Tip>
          <Tip text={t('combat.tip.melee')}>
            <Btn disabled={busy} onClick={() => void act('combat', { action: 'melee' })}>
              {label('melee')}
            </Btn>
          </Tip>
          <Tip text={t('combat.tip.aim')}>
            <Btn disabled={busy || disabled('aim') !== null} onClick={() => void act('combat', { action: 'aim' })}>
              {label('aim')}
            </Btn>
          </Tip>
          <Tip text={t('combat.tip.defend')}>
            <Btn disabled={busy} onClick={() => void act('combat', { action: 'defend' })}>
              {label('defend')}
            </Btn>
          </Tip>
          {heals.map((h) => (
            <Tip key={h.id} text={t('combat.tip.item', { item: t(`items.${h.id}.name`), heal: items.get(h.id)?.heal ?? 0 })}>
              <Btn disabled={busy} onClick={() => void act('combat', { action: 'item', itemId: h.id })}>
                {t('combat.useItem', { item: t(`items.${h.id}.name`), n: h.qty })}
              </Btn>
            </Tip>
          ))}
          <Tip text={t('combat.tip.flee', { n: combat.fleeDc })}>
            <Btn danger disabled={busy} onClick={() => void act('combat', { action: 'flee' })}>
              {t('combat.flee', { n: combat.fleeDc })}
            </Btn>
          </Tip>
        </div>
      </Panel>
      <Panel title={t('combat.log')} className="combat-log">
        <div className="rolls" ref={logRef}>
          {combat.log.map((r, i) => (
            <RollView key={i} roll={r} animate={i >= combat.log.length - 2} />
          ))}
        </div>
      </Panel>
    </div>
  );
}

function Situation() {
  const { t } = useTranslation();
  const { run, setTab } = useGame();
  if (!run) return null;
  const where = run.position.edge
    ? t('journal.onRoad', { from: t(`loc.${run.position.edge.from}.name`), to: t(`loc.${run.position.edge.to}.name`) })
    : t('journal.at', { location: t(`loc.${run.position.locationId}.name`) });
  return (
    <Panel title={t('journal.now')}>
      <h1>{where}</h1>
      {!run.position.edge && <p className="dim">{t(`loc.${run.position.locationId}.desc`)}</p>}
      {run.clock.paused && !run.clock.autoPause && <p className="warn-text">{t('journal.pausedHint')}</p>}
      <div className="row">
        {!run.position.edge && <Btn onClick={() => setTab('place')}>{t('journal.toPlace')}</Btn>}
        <Btn onClick={() => setTab('map')}>{t('journal.toMap')}</Btn>
      </div>
    </Panel>
  );
}

function Log() {
  const { t } = useTranslation();
  const { run } = useGame();
  const eventText = useEventText();
  if (!run) return null;
  const rows = [...run.journal]
    .reverse()
    .map((e, i) => ({ key: `${e.minute}-${i}`, e, text: eventText(e) }))
    .filter((r) => r.text);
  return (
    <Panel title={t('journal.log')} className="log">
      {rows.length === 0 && <p className="dim">{t('journal.empty')}</p>}
      <ul>
        {rows.slice(0, 40).map(({ key, e, text }) => (
          <li key={key}>
            <span className="log-time">
              {t('clock.dayShort', { n: dayOf(e.minute) })} {clockText(e.minute)}
            </span>
            <span>{text}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export function JournalTab() {
  const { run } = useGame();
  if (!run) return null;
  return (
    <div className="grid-main">
      <div className="col">
        {run.combat ? <Combat /> : run.encounter ? <EncounterPanel /> : run.scene ? <Scene /> : <Situation />}
        {run.lastOutcome && <Outcome outcome={run.lastOutcome} />}
      </div>
      <div className="col col-side">
        <Log />
      </div>
    </div>
  );
}
