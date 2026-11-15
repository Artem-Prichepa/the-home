import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ItemView, RunView } from '../api';
import { ItemIcon } from '../components/ItemIcon';
import { Bar, Btn, Deltas, Panel } from '../components/ui';
import { clockText, dayOf, useDuration } from '../format';
import { useGame } from '../game';
import { ItemEffects } from './HeroBagTabs';

type Plan = NonNullable<RunView['plan']>;
type Spot = Plan['spots'][number];

const RISK = ['quiet', 'uneasy', 'dangerous'] as const;

/** Field camp controls: shown on a point and on a halted road. */
export function CampBox() {
  const { t } = useTranslation();
  const { run, act, busy } = useGame();
  if (!run) return null;
  const { camp } = run;
  if (camp.blocked === 'not_here' || camp.blocked === 'in_hub') return null;
  if (run.action?.type === 'camp') {
    return (
      <div className="campbox">
        <p className="label">{t('camp.title')}</p>
        <p>{t('camp.resting')}</p>
        {camp.attackRisk && <p className={`risk-text risk-level-${camp.attackRisk}`}>{t('camp.attackRisk', { risk: t(`risk.${camp.attackRisk}`) })}</p>}
        <Btn small onClick={() => void act('action/cancel', { how: 'cancel' })}>
          {t('camp.breakCamp')}
        </Btn>
      </div>
    );
  }
  return (
    <div className="campbox">
      <p className="label">{t('camp.title')}</p>
      <p className="dim small">{t('camp.cost', { food: camp.cost.food, kits: camp.cost.kits })}</p>
      {camp.blocked && <p className="warn-text small">{t(`camp.blocked.${camp.blocked}`)}</p>}
      <div className="row">
        {camp.hoursOptions.map((h) => (
          <Btn key={h} small disabled={busy || camp.blocked !== null} onClick={() => void act('camp', { hours: h })}>
            {t('camp.hours', { n: h })}
          </Btn>
        ))}
      </div>
    </div>
  );
}

/** Simple deterministic number from a string: keeps the generated plan stable. */
function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967295;
}

/** Top-down sketch of the place: a building outline around every spot, paths between them, a fence. */
function PlanSketch({ plan }: { plan: Plan }) {
  const entry = plan.spots.find((s) => s.npc === 'exit') ?? { x: 50, y: 96 };
  return (
    <svg className="plan-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <pattern id="plan-grid" width="5" height="5" patternUnits="userSpaceOnUse">
          <path d="M5 0H0V5" fill="none" stroke="#c9c8b0" strokeOpacity="0.06" strokeWidth="0.15" />
        </pattern>
      </defs>
      <rect width="100" height="100" fill="#13160e" />
      <rect width="100" height="100" fill="url(#plan-grid)" />
      <rect x="4" y="5" width="92" height="90" rx="1" className="plan-fence" />
      {plan.spots.map((s) => (
        <path key={`p-${s.id}`} className="plan-path" d={`M${entry.x} ${entry.y} Q ${(entry.x + s.x) / 2 + (hash(s.id) - 0.5) * 20} ${(entry.y + s.y) / 2} ${s.x} ${s.y}`} />
      ))}
      {plan.spots.map((s) => {
        const w = 14 + hash(`${plan.id}${s.id}w`) * 14;
        const h = 12 + hash(`${plan.id}${s.id}h`) * 12;
        const round = hash(`${s.id}r`) > 0.7;
        return (
          <g key={s.id} className="plan-building">
            {round ? <ellipse cx={s.x} cy={s.y} rx={w / 2} ry={h / 2} /> : <rect x={s.x - w / 2} y={s.y - h / 2} width={w} height={h} rx="0.6" />}
            <line x1={s.x - w / 2} y1={s.y - h / 2} x2={s.x - w / 2 + 3} y2={s.y - h / 2 + 3} />
            {hash(`${s.id}d`) > 0.4 && <line x1={s.x} y1={s.y - h / 2} x2={s.x} y2={s.y + h / 2} strokeDasharray="1 1.5" />}
          </g>
        );
      })}
    </svg>
  );
}

function TradeModal({ plan }: { plan: Plan }) {
  const { t } = useTranslation();
  const { run, act, items, busy } = useGame();
  const [pick, setPick] = useState<{ side: 'buy' | 'sell'; id: string } | null>(null);
  const [qty, setQty] = useState(1);
  useEffect(() => setQty(1), [pick?.id, pick?.side]);
  if (!run || !plan.hub) return null;
  const hub = plan.hub;
  const row = (side: 'buy' | 'sell', id: string, price: number, def: ItemView, have?: number) => (
    <button key={`${side}-${id}`} type="button" className={`trade-row${pick?.side === side && pick.id === id ? ' on' : ''}`} onClick={() => setPick({ side, id })}>
      <ItemIcon id={def.icon} rarity={def.rarity} size={30} malus={!!def.malus} />
      <span className="trade-name">
        {t(`items.${id}.name`)}
        {have !== undefined && <i> ×{have}</i>}
      </span>
      <b>{price}</b>
    </button>
  );
  const current = pick ? items.get(pick.id) : undefined;
  const price = pick ? (pick.side === 'buy' ? hub.stock.find((s) => s.id === pick.id)?.price : hub.sell.find((s) => s.id === pick.id)?.price) ?? 0 : 0;
  const have = pick ? (run.inventory.find((i) => i.id === pick.id)?.qty ?? 0) : 0;
  const maxQty = pick?.side === 'sell' ? have : price > 0 ? Math.floor(run.resources.coupons / price) : 0;
  const amount = Math.max(1, Math.min(qty, Math.max(1, maxQty)));
  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-label={t('trade.title')}>
      <div className="modal modal-wide">
        <div className="modal-head">
          <h1>
            {t('trade.title')} · {t(`loc.${plan.id}.spots.trader`)}
          </h1>
          <span className="dim">
            {t('res.coupons')}: <b>{run.resources.coupons}</b>
          </span>
          <Btn primary onClick={() => void act('npc', { npcId: 'trader', action: 'close' })}>
            {t('trade.done')}
          </Btn>
        </div>
        <div className="trade">
          <Panel title={t('trade.yours')}>
            {hub.sell.length === 0 && <p className="dim">{t('trade.nothing')}</p>}
            {hub.sell.map((s) => {
              const def = items.get(s.id);
              const inv = run.inventory.find((i) => i.id === s.id);
              return def && inv ? row('sell', s.id, s.price, def, inv.qty) : null;
            })}
          </Panel>
          <Panel title={t('trade.stock')}>
            {hub.stock.map((s) => {
              const def = items.get(s.id);
              return def ? row('buy', s.id, s.price, def) : null;
            })}
          </Panel>
          <Panel title={pick ? t(`trade.${pick.side}`) : t('trade.pick')}>
            {current && pick ? (
              <>
                <div className="item-head">
                  <ItemIcon id={current.icon} rarity={current.rarity} size={52} malus={!!current.malus} />
                  <div>
                    <h1>{t(`items.${current.id}.name`)}</h1>
                    <span className={`rarity-text rarity-${current.rarity}`}>{t(`rarity.${current.rarity}`)}</span>
                  </div>
                </div>
                <p className="dim small">{t(`items.${current.id}.desc`)}</p>
                <ItemEffects item={current} />
                <div className="stepper">
                  <button type="button" onClick={() => setQty(Math.max(1, amount - 1))} aria-label="−">
                    −
                  </button>
                  <b>{amount}</b>
                  <button type="button" onClick={() => setQty(amount + 1)} disabled={amount >= maxQty} aria-label="+">
                    +
                  </button>
                  <button type="button" onClick={() => setQty(Math.max(1, maxQty))} disabled={maxQty <= 1}>
                    {t('trade.max')}
                  </button>
                </div>
                <dl className="kv">
                  <dt>{t('trade.price')}</dt>
                  <dd>{price}</dd>
                  <dt>{t('trade.total')}</dt>
                  <dd>{price * amount}</dd>
                </dl>
                <Btn primary disabled={busy || maxQty < 1} onClick={() => void act('npc', { npcId: 'trader', action: pick.side, itemId: pick.id, qty: amount })}>
                  {t(`trade.${pick.side}`)}
                </Btn>
                {run.lastOutcome?.context === 'npc' && <Deltas deltas={run.lastOutcome.deltas} />}
              </>
            ) : (
              <p className="dim">{t('trade.hint')}</p>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}

function DoctorModal({ plan }: { plan: Plan }) {
  const { t } = useTranslation();
  const { run, act, busy } = useGame();
  const duration = useDuration();
  if (!run || !plan.hub) return null;
  const cost = plan.hub.doctorCost;
  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-label={t('doctor.title')}>
      <Panel className="modal" title={t(`loc.${plan.id}.spots.doctor`)}>
        <h1>{t('doctor.title')}</h1>
        <p>{cost > 0 ? t('doctor.offer', { cost, time: duration(30) }) : t('doctor.healthy')}</p>
        <p className="dim small">{t('doctor.note')}</p>
        <div className="row">
          <Btn primary disabled={busy || cost <= 0 || run.resources.coupons < cost} onClick={() => void act('npc', { npcId: 'doctor', action: 'heal' })}>
            {t('doctor.heal', { cost })}
          </Btn>
          <Btn onClick={() => void act('npc', { npcId: 'doctor', action: 'close' })}>{t('common.close')}</Btn>
        </div>
      </Panel>
    </div>
  );
}

function SpotPanel({ plan, spot }: { plan: Plan; spot: Spot }) {
  const { t } = useTranslation();
  const { run, act, busy, setTab } = useGame();
  const duration = useDuration();
  if (!run) return null;
  const name = t(`loc.${plan.id}.spots.${spot.id}`);
  const idle = !run.action && run.mode === 'plan';

  if (spot.npc) {
    const hub = plan.hub;
    return (
      <Panel title={t('plan.service')}>
        <h1>{name}</h1>
        <p className="dim">{t(`npc.${spot.npc}.desc`)}</p>
        {spot.npc === 'doctor' && (
          <Btn primary disabled={busy || !idle} onClick={() => void act('npc', { npcId: 'doctor', action: 'open' })}>
            {t('npc.doctor.open')}
          </Btn>
        )}
        {spot.npc === 'trader' && (
          <Btn primary disabled={busy || !idle} onClick={() => void act('npc', { npcId: 'trader', action: 'open' })}>
            {t('npc.trader.open')}
          </Btn>
        )}
        {spot.npc === 'rest' &&
          (run.action?.type === 'rest' ? (
            <Btn onClick={() => void act('action/cancel', {})}>{t('npc.rest.stop')}</Btn>
          ) : (
            <Btn primary disabled={busy || !idle || run.hero.hp >= run.hero.maxHp || run.resources.coupons < (hub?.restFee ?? 0)} onClick={() => void act('rest')}>
              {t('npc.rest.start', { fee: hub?.restFee ?? 0 })}
            </Btn>
          ))}
        {spot.npc === 'exit' && (
          <Btn
            primary
            disabled={busy || !idle}
            onClick={async () => {
              if (await act('plan', { open: false })) setTab('map');
            }}
          >
            {t('npc.exit.open')}
          </Btn>
        )}
      </Panel>
    );
  }

  const hint = RISK[spot.hint ?? 0];
  const searching = run.action?.type === 'search' && run.action.payload.spotId === spot.id;
  return (
    <Panel title={t('plan.spot')}>
      <h1>{name}</h1>
      <dl className="kv">
        <dt>{t('plan.risk')}</dt>
        <dd className={`hint hint-${hint}`}>{spot.searched ? t('plan.searched') : t(`hint.${hint}`)}</dd>
        <dt>{t('plan.searchTime')}</dt>
        <dd>{duration(spot.searchMinutes ?? 30)}</dd>
        <dt>{t('plan.cover')}</dt>
        <dd>{t(`cover.${spot.cover ?? 0}`)}</dd>
      </dl>
      <p className="dim small">{t('plan.riskNote')}</p>
      {searching ? (
        <p>{t('plan.searching')}</p>
      ) : (
        <Btn primary disabled={busy || !idle || spot.searched || plan.pointState === 'recovering'} onClick={() => void act('spot', { spotId: spot.id })}>
          {spot.searched ? t('plan.searched') : t('plan.search')}
        </Btn>
      )}
    </Panel>
  );
}

export function PlaceTab() {
  const { t } = useTranslation();
  const { run, act, setTab, busy } = useGame();
  const duration = useDuration();
  const [selected, setSelected] = useState<string | null>(null);
  const planId = run?.plan?.id;
  useEffect(() => setSelected(null), [planId]);
  if (!run) return null;

  if (!run.plan) {
    const edge = run.position.edge;
    return (
      <div className="grid-main">
        <Panel title={t('map.onRoad')}>
          {edge && (
            <>
              <h1>
                {t(`loc.${edge.from}.name`)} → {t(`loc.${edge.to}.name`)}
              </h1>
              <Bar value={edge.elapsed} max={edge.total} tone="plain" />
              <p className="dim">{t('plan.roadLeft', { time: duration(edge.total - edge.elapsed) })}</p>
            </>
          )}
          <p className="dim">{t('plan.roadNote')}</p>
          <Btn onClick={() => setTab('map')}>{t('journal.toMap')}</Btn>
          {!run.action && <CampBox />}
        </Panel>
      </div>
    );
  }

  const plan = run.plan;
  const spot = plan.spots.find((s) => s.id === selected) ?? plan.spots[0];
  const inPlan = run.mode === 'plan';
  const stateKey = plan.pointState ? `point.${plan.pointState}${plan.pointState === 'recovering' && plan.cleared ? '_cleared' : ''}` : null;

  return (
    <div className="grid-main">
      <div className="col">
        <div className="plan-head">
          <div>
            <h1>{t(`loc.${plan.id}.name`)}</h1>
            <span className="dim">
              {t(`locType.${plan.type}`)}
              {plan.kind === 'point' && ` · ${t('map.danger')} ${plan.danger}`}
              {stateKey && ` · ${t(stateKey)}`}
              {plan.refreshAt !== null && ` · ${t('plan.refresh', { day: dayOf(plan.refreshAt), time: clockText(plan.refreshAt) })}`}
            </span>
          </div>
          {run.mode === 'map' ? (
            <Btn onClick={() => void act('plan', { open: true })}>{t('map.openPlan')}</Btn>
          ) : (
            <Btn
              disabled={busy || !inPlan || !!run.action}
              onClick={async () => {
                if (await act('plan', { open: false })) setTab('map');
              }}
            >
              {t('plan.leave')}
            </Btn>
          )}
        </div>
        <div className={`plan${inPlan ? '' : ' plan-dim'}`}>
          <PlanSketch plan={plan} />
          {plan.spots.map((s, i) => {
            const hint = s.npc ? 'npc' : s.searched ? 'done' : RISK[s.hint ?? 0];
            return (
              <button
                key={s.id}
                type="button"
                className={`spot spot-${hint}${spot?.id === s.id ? ' on' : ''}`}
                style={{ left: `${s.x}%`, top: `${s.y}%` }}
                onClick={() => setSelected(s.id)}
                aria-pressed={spot?.id === s.id}
              >
                <span className="spot-n">{s.icon ? <ItemIcon id={s.icon} size={22} /> : i + 1}</span>
                <span className="spot-name">{t(`loc.${plan.id}.spots.${s.id}`)}</span>
              </button>
            );
          })}
        </div>
        {plan.kind === 'point' && (
          <div className="legend">
            {RISK.map((r) => (
              <span key={r}>
                <i className={`swatch swatch-${r}`} /> {t(`hint.${r}`)}
              </span>
            ))}
            <span>
              <i className="swatch swatch-done" /> {t('plan.searched')}
            </span>
          </div>
        )}
      </div>
      <div className="col col-side">
        {spot && <SpotPanel plan={plan} spot={spot} />}
        {plan.kind === 'point' && (
          <Panel title={t('camp.panel')}>
            <CampBox />
          </Panel>
        )}
        {run.lastOutcome && run.lastOutcome.context === 'npc' && !run.modal && (
          <Panel title={t('journal.outcome')}>
            {run.lastOutcome.textKey && <p>{t(run.lastOutcome.textKey)}</p>}
            <Deltas deltas={run.lastOutcome.deltas} />
          </Panel>
        )}
      </div>
      {run.modal === 'trade' && <TradeModal plan={plan} />}
      {run.modal === 'doctor' && <DoctorModal plan={plan} />}
    </div>
  );
}
