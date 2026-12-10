import { lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { STATS, type ItemView } from '../api';
import { ItemIcon } from '../components/ItemIcon';
import { Bar, Btn, Panel } from '../components/ui';
import { classOf, rarityTextClass } from '../components/classMaps';
import { useSearchParams } from 'react-router-dom';
import { useGame } from '../gameContext';
import { CompareDialog } from './ItemCompare';
import { cx } from '../cx';
import s from './HeroBagTabs.module.css';
import ui from '../components/ui.module.css';

// Journal code is its own chunk: it loads only when the Info sub-tab is open.
const JournalTab = lazy(() => import('./JournalTab').then((m) => ({ default: m.JournalTab })));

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

const SUBS = ['info', 'stats', 'gear', 'bag'] as const;
type Sub = (typeof SUBS)[number];
const SLOT_TYPE: Record<Slot, string> = { weapon: 'weapon', armor: 'armor', artifact1: 'artifact', artifact2: 'artifact', artifact3: 'artifact' };
const slotLabel = (slot: Slot): string => `slot.${slot.replace(/\d/, '')}`;

/** One "Hero" tab with four sub-tabs; the chosen one lives in the address (?s=...), so reload and Back keep it. */
export function HeroTab() {
  const { t } = useTranslation();
  const { run } = useGame();
  const [params, setParams] = useSearchParams();
  if (!run) return null;
  const raw = params.get('s');
  const sub: Sub = SUBS.find((x) => x === raw) ?? 'info';
  const open = (next: Sub) => setParams(next === 'info' ? {} : { s: next });
  const needsAttention = !!(run.scene || run.combat || run.encounter);
  return (
    <div className={s.heroRoot}>
      <div className={s.subTabs} role="tablist" aria-label={t('hero.sub.label')}>
        {SUBS.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`hero-tab-${id}`}
            aria-selected={sub === id}
            aria-controls="hero-panel"
            className={cx(s.subTab, sub === id && s.subOn, id === 'info' && needsAttention && s.subAlert)}
            onClick={() => open(id)}
          >
            {t(`hero.sub.${id}`)}
          </button>
        ))}
      </div>
      <div id="hero-panel" role="tabpanel" aria-labelledby={`hero-tab-${sub}`}>
        {sub === 'info' && (
          <Suspense fallback={<div className={ui.dim} role="status">{t('common.loading')}</div>}>
            <JournalTab />
          </Suspense>
        )}
        {sub === 'stats' && <StatsPane />}
        {sub === 'gear' && <GearPane />}
        {sub === 'bag' && <BagPane />}
      </div>
    </div>
  );
}

function StatsPane() {
  const { t } = useTranslation();
  const { run } = useGame();
  if (!run) return null;
  const { hero } = run;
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

/** Equipment: pick a slot, see the bag items that fit it, open the comparison, replace. */
function GearPane() {
  const { t } = useTranslation();
  const { run, items, act, busy } = useGame();
  const [slot, setSlot] = useState<Slot | null>(null);
  const [candidate, setCandidate] = useState<ItemView | null>(null);
  if (!run) return null;
  const { hero } = run;
  const canChange = (run.mode === 'plan' || run.mode === 'map') && !run.action;
  const fits = slot
    ? run.inventory
        .map((i) => ({ qty: i.qty, def: items.get(i.id) }))
        .filter((r): r is { qty: number; def: ItemView } => !!r.def && r.def.type === SLOT_TYPE[slot])
        .sort((a, b) => a.def.id.localeCompare(b.def.id))
    : [];
  const currentDef = slot && run.equipment[slot] ? items.get(run.equipment[slot] as string) : undefined;

  return (
    <div className={ui.gridMain}>
      <Panel title={t('hero.gear')}>
        <div className={s.slots}>
          {SLOTS.map((id) => {
            const eq = run.equipment[id];
            const def = eq ? items.get(eq) : undefined;
            const index = id.startsWith('artifact') ? Number(id.slice(8)) : 0;
            const locked = index > hero.artifactSlots;
            return (
              <div className={cx(s.slot, locked && s.locked, slot === id && s.slotOn)} key={id}>
                <div className={s.slotCol}>
                  <button type="button" className={s.slotMain} disabled={locked} aria-pressed={slot === id} onClick={() => setSlot(slot === id ? null : id)}>
                    <ItemIcon id={def?.icon ?? 'default'} rarity={def?.rarity} size={44} malus={!!def?.malus} label={def ? t(`items.${def.id}.name`) : undefined} />
                    <span className={s.slotBody}>
                      <span className={cx(s.label, ui.label)}>{t(slotLabel(id))}</span>
                      <b>{locked ? t('hero.slotLocked', { n: index === 2 ? 4 : 8 }) : def ? t(`items.${def.id}.name`) : t('hero.slotEmpty')}</b>
                    </span>
                  </button>
                  {def && <ItemEffects item={def} />}
                </div>
                {def && canChange && (
                  <Btn small className={s.touch} onClick={() => void act('equip', { slot: id, itemId: null })} disabled={busy}>
                    {t('bag.unequip')}
                  </Btn>
                )}
              </div>
            );
          })}
        </div>
        <p className={cx(ui.dim, ui.small)}>{t('bag.equipNote')}</p>
      </Panel>
      <div className={ui.col}>
        <Panel title={slot ? t('gear.pick', { slot: t(slotLabel(slot)) }) : t('gear.title')}>
          {!slot && <p className={ui.dim}>{t('gear.pickHint')}</p>}
          {slot && fits.length === 0 && <p className={ui.dim}>{t('gear.none')}</p>}
          {slot && fits.length > 0 && (
            <ul className={s.fitList}>
              {fits.map((r) => (
                <li key={r.def.id}>
                  <button type="button" className={s.fitRow} onClick={() => setCandidate(r.def)}>
                    <ItemIcon id={r.def.icon} rarity={r.def.rarity} size={40} malus={!!r.def.malus} />
                    <span className={s.fitText}>
                      <b>{t(`items.${r.def.id}.name`)}</b>
                      <span className={cx(ui.rarityText, classOf(rarityTextClass, r.def.rarity))}>{t(`rarity.${r.def.rarity}`)}</span>
                    </span>
                    <span className={s.itemQtyInline}>×{r.qty}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
      {slot && candidate && (
        <CompareDialog
          slotName={t(slotLabel(slot))}
          current={currentDef}
          next={candidate}
          disabled={!canChange || busy}
          onClose={() => setCandidate(null)}
          onReplace={() => {
            void act('equip', { slot, itemId: candidate.id }).then((ok) => {
              if (ok) setCandidate(null);
            });
          }}
        />
      )}
    </div>
  );
}

const TYPE_ORDER = ['weapon', 'armor', 'artifact', 'consumable', 'kit', 'ammo', 'loot', 'food'];
const RARITY_ORDER = ['common', 'uncommon', 'rare', 'epic', 'legendary'];

function Chips({ label, value, options, onChange }: { label: string; value: string; options: { id: string; text: string }[]; onChange(id: string): void }) {
  return (
    <div className={s.chips} role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" className={cx(s.filterChip, value === o.id && s.filterOn)} aria-pressed={value === o.id} onClick={() => onChange(o.id)}>
          {o.text}
        </button>
      ))}
    </div>
  );
}

/** The bag: filters by category and rarity, search by name, details of the chosen item. */
function BagPane() {
  const { t } = useTranslation();
  const { run, items, act } = useGame();
  const [selected, setSelected] = useState<string | null>(null);
  const [type, setType] = useState('all');
  const [rarity, setRarity] = useState('all');
  const [query, setQuery] = useState('');
  if (!run) return null;
  const all = run.inventory
    .map((i) => ({ ...i, def: items.get(i.id) }))
    .filter((r): r is { id: string; qty: number; def: ItemView } => !!r.def)
    .sort((a, b) => TYPE_ORDER.indexOf(a.def.type) - TYPE_ORDER.indexOf(b.def.type) || a.id.localeCompare(b.id));
  const q = query.trim().toLowerCase();
  const rows = all.filter((r) => (type === 'all' || r.def.type === type) && (rarity === 'all' || r.def.rarity === rarity) && (!q || t(`items.${r.id}.name`).toLowerCase().includes(q)));
  const current = rows.find((r) => r.id === selected) ?? rows[0];
  const canChange = (run.mode === 'plan' || run.mode === 'map') && !run.action;
  const freeArtifactSlot = (['artifact1', 'artifact2', 'artifact3'] as const).find((sl, i) => i < run.hero.artifactSlots && !run.equipment[sl]);
  const slotFor = (def: ItemView): Slot | null =>
    def.type === 'weapon' ? 'weapon' : def.type === 'armor' ? 'armor' : def.type === 'artifact' ? (freeArtifactSlot ?? 'artifact1') : null;
  const typeOptions = [{ id: 'all', text: t('bag.all') }, ...TYPE_ORDER.filter((x) => all.some((r) => r.def.type === x)).map((x) => ({ id: x, text: t(`itemType.${x}`) }))];
  const rarityOptions = [{ id: 'all', text: t('bag.all') }, ...RARITY_ORDER.filter((x) => all.some((r) => r.def.rarity === x)).map((x) => ({ id: x, text: t(`rarity.${x}`) }))];

  return (
    <div className={ui.gridMain}>
      <Panel title={t('bag.title')}>
        {all.length > 0 && (
          <div className={s.filters}>
            <input type="search" className={s.search} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('bag.search')} aria-label={t('bag.search')} />
            <Chips label={t('bag.filterType')} value={type} options={typeOptions} onChange={setType} />
            <Chips label={t('bag.filterRarity')} value={rarity} options={rarityOptions} onChange={setRarity} />
          </div>
        )}
        {all.length === 0 && <p className={ui.dim}>{t('bag.empty')}</p>}
        {all.length > 0 && rows.length === 0 && <p className={ui.dim}>{t('bag.noMatch')}</p>}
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
