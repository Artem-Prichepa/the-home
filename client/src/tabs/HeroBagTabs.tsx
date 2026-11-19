import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { STATS, type ItemView } from '../api';
import { ItemIcon } from '../components/ItemIcon';
import { Bar, Btn, Panel } from '../components/ui';
import { useGame } from '../gameContext';

const SLOTS = ['weapon', 'armor', 'artifact1', 'artifact2', 'artifact3'] as const;
type Slot = (typeof SLOTS)[number];
const signed = (n: number): string => (n > 0 ? `+${n}` : String(n));

/** Short lines describing what an item does: bonuses in green, downsides in red. */
export function ItemEffects({ item }: { item: ItemView }) {
  const { t } = useTranslation();
  const lines: { text: string; bad?: boolean }[] = [];
  if (item.weapon) {
    lines.push({ text: `${t(`weaponClass.${item.weapon.cls}`)} · ${t('item.damage')} ${item.weapon.damageDice}` });
    if (item.weapon.potency) lines.push({ text: `${t('item.potency')} ${signed(item.weapon.potency)}`, bad: item.weapon.potency < 0 });
    if (item.weapon.ammo) lines.push({ text: `${t('item.ammo')}: ${t(`items.${item.weapon.ammo}.name`)}` });
  }
  if (item.armor) {
    lines.push({ text: `${t('res.ac')} ${signed(item.armor.acBonus)} · ${t('item.dexCap')} +${item.armor.dexCap}` });
    if (item.armor.strReq) lines.push({ text: t('item.strReq', { n: item.armor.strReq }) });
  }
  if (item.heal) lines.push({ text: `${t('res.hp')} +${item.heal}` });
  if (item.food) lines.push({ text: `${t('res.food')} +${item.food}` });
  for (const [k, v] of Object.entries(item.mods ?? {})) lines.push({ text: `${t(`mod.${k}`)} ${signed(v ?? 0)}${k === 'hungerPct' ? '%' : ''}` });
  for (const [k, v] of Object.entries(item.malus ?? {})) lines.push({ text: `${t(`mod.${k}`)} ${signed(v ?? 0)}${k === 'hungerPct' ? '%' : ''}`, bad: true });
  return (
    <ul className="effects">
      {lines.map((l, i) => (
        <li key={i} className={l.bad ? 'bad' : ''}>
          {l.text}
        </li>
      ))}
    </ul>
  );
}

export function HeroTab() {
  const { t } = useTranslation();
  const { run, items, act, setTab } = useGame();
  if (!run) return null;
  const { hero } = run;
  const canChange = run.mode === 'plan' || run.mode === 'map';
  return (
    <div className="grid-main">
      <div className="col">
        <Panel title={t('hero.title')}>
          <div className="hero-head">
            <div className="tile">
              <span className="label">{t('res.level')}</span>
              <b>{hero.level}</b>
            </div>
            <div className="tile">
              <span className="label">{t('res.hp')}</span>
              <b>
                {hero.hp}/{hero.maxHp}
              </b>
            </div>
            <div className="tile">
              <span className="label">{t('res.ac')}</span>
              <b>{hero.ac}</b>
            </div>
            <div className="tile tile-wide">
              <span className="label">
                {t('res.xp')} {hero.level >= hero.levelCap ? '' : `${hero.xp}/${hero.xpNext}`}
              </span>
              <Bar value={hero.level >= hero.levelCap ? 1 : hero.xp} max={hero.level >= hero.levelCap ? 1 : hero.xpNext} tone="xp" />
            </div>
          </div>
          <div className="stat-rows">
            {STATS.map((s) => {
              const diff = hero.stats[s] - hero.baseStats[s];
              return (
                <div className="stat-row" key={s}>
                  <ItemIcon id={`stat_${s}`} size={34} />
                  <div className="stat-name">
                    <b>{t(`stat.${s}.name`)}</b>
                    <span className="dim small">{t(`stat.${s}.desc`)}</span>
                  </div>
                  <b className="stat-value">
                    {hero.stats[s]}
                    {diff !== 0 && <i className={diff > 0 ? 'good' : 'bad'}> ({signed(diff)})</i>}
                  </b>
                  <span className="stat-mod">{signed(hero.mods[s])}</span>
                </div>
              );
            })}
          </div>
          <p className="dim small">{t('hero.formula')}</p>
        </Panel>
        <Panel title={t('hero.layers')}>
          <table className="layers">
            <tbody>
              {hero.layers.map((layer, i) => (
                <tr key={i}>
                  <td className="dim">{t(`hero.layer.${layer.source}`)}</td>
                  <td>{layer.source === 'base' ? t('hero.layer.baseName') : layer.source === 'temp' ? t(`hero.temp.${layer.id}`, { defaultValue: layer.id }) : t(`items.${layer.id}.name`)}</td>
                  <td>
                    {Object.entries(layer.mods)
                      .filter(([, v]) => v !== 0)
                      .map(([k, v]) => (
                        <span key={k} className={`chip${layer.source !== 'base' && ((v ?? 0) < 0 || k === 'hungerPct' || k === 'dexPenalty') ? ' bad' : ''}`}>
                          {t(`mod.${k}`)} {layer.source === 'base' ? v : signed(v ?? 0)}
                        </span>
                      ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      </div>
      <div className="col col-side">
        <Panel title={t('hero.gear')}>
          <div className="slots">
            {SLOTS.map((slot) => {
              const id = run.equipment[slot];
              const def = id ? items.get(id) : undefined;
              const index = slot.startsWith('artifact') ? Number(slot.slice(8)) : 0;
              const locked = index > hero.artifactSlots;
              return (
                <div className={`slot${locked ? ' locked' : ''}`} key={slot}>
                  <ItemIcon id={def?.icon ?? 'default'} rarity={def?.rarity} size={44} malus={!!def?.malus} label={def ? t(`items.${def.id}.name`) : undefined} />
                  <div className="slot-body">
                    <span className="label">{t(`slot.${slot.replace(/\d/, '')}`)}</span>
                    <b>{locked ? t('hero.slotLocked', { n: index === 2 ? 4 : 8 }) : def ? t(`items.${def.id}.name`) : t('hero.slotEmpty')}</b>
                    {def && <ItemEffects item={def} />}
                  </div>
                  {def && canChange && !run.action && (
                    <Btn small onClick={() => void act('equip', { slot, itemId: null })}>
                      {t('bag.unequip')}
                    </Btn>
                  )}
                </div>
              );
            })}
          </div>
          <Btn onClick={() => setTab('bag')}>{t('hero.toBag')}</Btn>
        </Panel>
        <Panel title={t('hero.record')}>
          <dl className="kv">
            <dt>{t('board.col.days')}</dt>
            <dd>{run.counters.days}</dd>
            <dt>{t('board.col.kills')}</dt>
            <dd>{run.counters.kills}</dd>
            <dt>{t('board.col.clears')}</dt>
            <dd>{run.counters.clears}</dd>
            <dt>{t('board.col.coupons')}</dt>
            <dd>{run.counters.couponsEarned}</dd>
          </dl>
        </Panel>
      </div>
    </div>
  );
}

const TYPE_ORDER = ['weapon', 'armor', 'artifact', 'consumable', 'kit', 'ammo', 'loot', 'food'];

export function BagTab() {
  const { t } = useTranslation();
  const { run, items, act } = useGame();
  const [selected, setSelected] = useState<string | null>(null);
  if (!run) return null;
  const rows = run.inventory
    .map((i) => ({ ...i, def: items.get(i.id) }))
    .filter((r): r is { id: string; qty: number; def: ItemView } => !!r.def)
    .sort((a, b) => TYPE_ORDER.indexOf(a.def.type) - TYPE_ORDER.indexOf(b.def.type) || a.id.localeCompare(b.id));
  const current = rows.find((r) => r.id === selected) ?? rows[0];
  const canChange = (run.mode === 'plan' || run.mode === 'map') && !run.action;
  const freeArtifactSlot = (['artifact1', 'artifact2', 'artifact3'] as const).find((s, i) => i < run.hero.artifactSlots && !run.equipment[s]);
  const slotFor = (def: ItemView): Slot | null =>
    def.type === 'weapon' ? 'weapon' : def.type === 'armor' ? 'armor' : def.type === 'artifact' ? (freeArtifactSlot ?? 'artifact1') : null;

  return (
    <div className="grid-main">
      <Panel title={t('bag.title')} className="bag">
        {rows.length === 0 && <p className="dim">{t('bag.empty')}</p>}
        <div className="item-grid">
          {rows.map((r) => (
            <button key={r.id} type="button" className={`item-cell${current?.id === r.id ? ' on' : ''}`} onClick={() => setSelected(r.id)}>
              <ItemIcon id={r.def.icon} rarity={r.def.rarity} size={46} malus={!!r.def.malus} label={t(`items.${r.id}.name`)} />
              <span className="item-name">{t(`items.${r.id}.name`)}</span>
              <span className="item-qty">×{r.qty}</span>
            </button>
          ))}
        </div>
      </Panel>
      <div className="col col-side">
        {current && (
          <Panel title={t(`itemType.${current.def.type}`)}>
            <div className="item-head">
              <ItemIcon id={current.def.icon} rarity={current.def.rarity} size={60} malus={!!current.def.malus} />
              <div>
                <h1>{t(`items.${current.id}.name`)}</h1>
                <span className={`rarity-text rarity-${current.def.rarity}`}>{t(`rarity.${current.def.rarity}`)}</span>
              </div>
            </div>
            <p className="dim">{t(`items.${current.id}.desc`)}</p>
            <ItemEffects item={current.def} />
            <dl className="kv">
              <dt>{t('bag.qty')}</dt>
              <dd>{current.qty}</dd>
              <dt>{t('bag.value')}</dt>
              <dd>{current.def.price}</dd>
            </dl>
            <div className="row">
              {slotFor(current.def) && (
                <Btn primary disabled={!canChange} onClick={() => void act('equip', { slot: slotFor(current.def), itemId: current.id })}>
                  {t('bag.equip')}
                </Btn>
              )}
              {current.def.heal && (
                <Btn primary disabled={run.hero.hp >= run.hero.maxHp || run.mode === 'combat'} onClick={() => void act('use', { itemId: current.id })}>
                  {t('bag.use')}
                </Btn>
              )}
            </div>
            {slotFor(current.def) && <p className="dim small">{t('bag.equipNote')}</p>}
          </Panel>
        )}
        <Panel title={t('bag.carried')}>
          <dl className="kv">
            <dt>{t('res.food')}</dt>
            <dd>{run.resources.food}</dd>
            <dt>{t('res.coupons')}</dt>
            <dd>{run.resources.coupons}</dd>
          </dl>
          <p className="dim small">{t('bag.foodNote')}</p>
        </Panel>
      </div>
    </div>
  );
}
