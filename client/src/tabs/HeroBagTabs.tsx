import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { STATS, type ItemView } from '../api';
import { ItemIcon } from '../components/ItemIcon';
import { Bar, Btn, Panel } from '../components/ui';
import { classOf, rarityTextClass } from '../components/classMaps';
import { useGame } from '../gameContext';
import { cx } from '../cx';
import s from './HeroBagTabs.module.css';
import ui from '../components/ui.module.css';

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
    <ul className={s.effects}>
      {lines.map((l, i) => (
        <li key={i} className={l.bad ? cx(ui.bad, s.bad) : undefined}>
          {l.text}
        </li>
      ))}
    </ul>
  );
}

export function HeroTab() {
  const { t } = useTranslation();
  const { run, items, act, goTo } = useGame();
  if (!run) return null;
  const { hero } = run;
  const canChange = run.mode === 'plan' || run.mode === 'map';
  return (
    <div className={ui.gridMain}>
      <div className={ui.col}>
        <Panel title={t('hero.title')}>
          <div className={s.heroHead}>
            <div className={ui.tile}>
              <span className={cx(s.label, ui.label)}>{t('res.level')}</span>
              <b>{hero.level}</b>
            </div>
            <div className={ui.tile}>
              <span className={cx(s.label, ui.label)}>{t('res.hp')}</span>
              <b>
                {hero.hp}/{hero.maxHp}
              </b>
            </div>
            <div className={ui.tile}>
              <span className={cx(s.label, ui.label)}>{t('res.ac')}</span>
              <b>{hero.ac}</b>
            </div>
            <div className={cx(ui.tile, s.tileWide)}>
              <span className={cx(s.label, ui.label)}>
                {t('res.xp')} {hero.level >= hero.levelCap ? '' : `${hero.xp}/${hero.xpNext}`}
              </span>
              <Bar value={hero.level >= hero.levelCap ? 1 : hero.xp} max={hero.level >= hero.levelCap ? 1 : hero.xpNext} tone="xp" label={t('res.xp')} />
            </div>
          </div>
          <div className={ui.statRows}>
            {STATS.map((stat) => {
              const diff = hero.stats[stat] - hero.baseStats[stat];
              return (
                <div className={ui.statRow} key={stat}>
                  <ItemIcon id={`stat_${stat}`} size={34} className={ui.icon} />
                  <div className={ui.statName}>
                    <b>{t(`stat.${stat}.name`)}</b>
                    <span className={cx(ui.dim, ui.small)}>{t(`stat.${stat}.desc`)}</span>
                  </div>
                  <b className={s.statValue}>
                    {hero.stats[stat]}
                    {diff !== 0 && <i className={diff > 0 ? ui.good : ui.bad}> ({signed(diff)})</i>}
                  </b>
                  <span className={ui.statMod}>{signed(hero.mods[stat])}</span>
                </div>
              );
            })}
          </div>
          <p className={cx(ui.dim, ui.small)}>{t('hero.formula')}</p>
        </Panel>
        <Panel title={t('hero.layers')}>
          <table className={s.layers}>
            <tbody>
              {hero.layers.map((layer, i) => (
                <tr key={i}>
                  <td className={ui.dim}>{t(`hero.layer.${layer.source}`)}</td>
                  <td>{layer.source === 'base' ? t('hero.layer.baseName') : layer.source === 'temp' ? t(`hero.temp.${layer.id}`, { defaultValue: layer.id }) : t(`items.${layer.id}.name`)}</td>
                  <td>
                    {Object.entries(layer.mods)
                      .filter(([, v]) => v !== 0)
                      .map(([k, v]) => (
                        <span key={k} className={cx(s.chip, layer.source !== 'base' && ((v ?? 0) < 0 || k === 'hungerPct' || k === 'dexPenalty') && cx(ui.bad, s.bad))}>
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
      <div className={ui.col}>
        <Panel title={t('hero.gear')}>
          <div className={s.slots}>
            {SLOTS.map((slot) => {
              const id = run.equipment[slot];
              const def = id ? items.get(id) : undefined;
              const index = slot.startsWith('artifact') ? Number(slot.slice(8)) : 0;
              const locked = index > hero.artifactSlots;
              return (
                <div className={cx(s.slot, locked && s.locked)} key={slot}>
                  <ItemIcon id={def?.icon ?? 'default'} rarity={def?.rarity} size={44} malus={!!def?.malus} label={def ? t(`items.${def.id}.name`) : undefined} />
                  <div className={s.slotBody}>
                    <span className={cx(s.label, ui.label)}>{t(`slot.${slot.replace(/\d/, '')}`)}</span>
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
          <Btn onClick={() => goTo('bag')}>{t('hero.toBag')}</Btn>
        </Panel>
        <Panel title={t('hero.record')}>
          <dl className={ui.kv}>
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
    <div className={ui.gridMain}>
      <Panel title={t('bag.title')}>
        {rows.length === 0 && <p className={ui.dim}>{t('bag.empty')}</p>}
        <div className={s.itemGrid}>
          {rows.map((r) => (
            <button key={r.id} type="button" className={cx(s.itemCell, current?.id === r.id && s.on)} onClick={() => setSelected(r.id)}>
              <ItemIcon id={r.def.icon} rarity={r.def.rarity} size={46} malus={!!r.def.malus} label={t(`items.${r.id}.name`)} />
              <span className={s.itemName}>{t(`items.${r.id}.name`)}</span>
              <span className={s.itemQty}>×{r.qty}</span>
            </button>
          ))}
        </div>
      </Panel>
      <div className={ui.col}>
        {current && (
          <Panel title={t(`itemType.${current.def.type}`)}>
            <div className={ui.itemHead}>
              <ItemIcon id={current.def.icon} rarity={current.def.rarity} size={60} malus={!!current.def.malus} />
              <div>
                <h1>{t(`items.${current.id}.name`)}</h1>
                <span className={cx(ui.rarityText, classOf(rarityTextClass, current.def.rarity))}>{t(`rarity.${current.def.rarity}`)}</span>
              </div>
            </div>
            <p className={ui.dim}>{t(`items.${current.id}.desc`)}</p>
            <ItemEffects item={current.def} />
            <dl className={ui.kv}>
              <dt>{t('bag.qty')}</dt>
              <dd>{current.qty}</dd>
              <dt>{t('bag.value')}</dt>
              <dd>{current.def.price}</dd>
            </dl>
            <div className={ui.row}>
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
            {slotFor(current.def) && <p className={cx(ui.dim, ui.small)}>{t('bag.equipNote')}</p>}
          </Panel>
        )}
        <Panel title={t('bag.carried')}>
          <dl className={ui.kv}>
            <dt>{t('res.food')}</dt>
            <dd>{run.resources.food}</dd>
            <dt>{t('res.coupons')}</dt>
            <dd>{run.resources.coupons}</dd>
          </dl>
          <p className={cx(ui.dim, ui.small)}>{t('bag.foodNote')}</p>
        </Panel>
      </div>
    </div>
  );
}
