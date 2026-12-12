import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  autoWallStyle,
  catalogIndex,
  containerIndex,
  COVERS,
  LOCK_DC,
  LOCK_METHODS,
  lockProblem,
  SPAWN_BEHAVIORS,
  ZONE_EXIT,
  type BattleCatalog,
  type BattleMap,
  type ContainerCatalog,
  type Cover,
  type Lock,
  type LockMethod,
  type SpawnBehavior,
} from '../../../../server/src/battlemap/core';
import { toggleOpen } from '../../../../server/src/battlemap/edit';
import { GROUP_MAX, type Tool } from '../../../../server/src/battlemap/editor/actions';
import { objectLabel } from '../../../../server/src/battlemap/folders';
import {
  ALERT_RADIUS,
  duplicateIds,
  enemyGroups,
  groupSettings,
  normalizeLock,
  PORTAL_MAX,
  removeRoof,
  setContainerId,
  setEntryId,
  setGroupSettings,
  setLock,
  setPortalInfo,
  setPortalRect,
  validPartId,
  type CellPatch,
  type PartRef,
} from '../../../../server/src/battlemap/parts';
import { cx } from '../../cx';
import type { MapSummary } from './Dialogs';
import s from './Editor.module.css';

type Edit = (fn: (m: BattleMap) => BattleMap, stroke?: boolean) => void;

/** Cell tool: paint cell by cell, or drag a rectangle. */
export type CellMode = 'brush' | 'rect';

/** A whole number field: the text is kept as typed, only a valid number in range reaches the map. */
function NumField({ label, value, min, max, onChange, placeholder }: { label: string; value: number | undefined; min: number; max: number; onChange: (n: number | undefined) => void; placeholder?: string }) {
  const [text, setText] = useState(value === undefined ? '' : String(value));
  const [seen, setSeen] = useState(value);
  // A change from outside (undo, another selection) restarts the field.
  if (seen !== value) {
    setSeen(value);
    setText(value === undefined ? '' : String(value));
  }
  const n = Number(text);
  const ok = text === '' ? !!placeholder : Number.isInteger(n) && n >= min && n <= max;
  return (
    <label className={s.field}>
      <span>{label}</span>
      <input
        type="number"
        min={min}
        max={max}
        value={text}
        placeholder={placeholder}
        aria-invalid={!ok}
        className={cx(!ok && s.inputBad)}
        onChange={(e) => {
          const raw = e.target.value;
          setText(raw);
          const v = Number(raw);
          if (raw === '' && placeholder) onChange(undefined);
          else if (raw !== '' && Number.isInteger(v) && v >= min && v <= max) onChange(v);
        }}
      />
    </label>
  );
}

/** An id field of an entry, a portal or a container: marked when it is not a valid id or repeats another one. */
function IdField({ value, taken, onChange }: { value: string; taken: boolean; onChange: (id: string) => void }) {
  const { t } = useTranslation();
  const problem = !validPartId(value) ? t('dev.editor.props.badId') : taken ? t('dev.editor.props.duplicateId') : null;
  return (
    <label className={s.field}>
      <span>id</span>
      <input value={value} spellCheck={false} aria-invalid={!!problem} className={cx(problem && s.inputBad)} onChange={(e) => onChange(e.target.value)} />
      {problem && <span className={s.bad}>{problem}</span>}
    </label>
  );
}

/** The lock of a door, a portal or a container: dc, methods, key; "remove" drops it. */
export function LockEditor({ lock, onChange }: { lock: Lock | undefined; onChange: (lock: Lock | null) => void }) {
  const { t } = useTranslation();
  if (!lock) {
    return (
      <div className={s.propsGroup}>
        <span className={s.dim}>{t('dev.editor.lock.none')}</span>
        <button type="button" className={s.plainButton} onClick={() => onChange({ dc: 15, methods: ['lockpick', 'force'] })}>
          {t('dev.editor.lock.add')}
        </button>
      </div>
    );
  }
  const problem = lockProblem(normalizeLock(lock));
  const toggle = (m: LockMethod, on: boolean) => onChange({ ...lock, methods: on ? [...lock.methods, m] : lock.methods.filter((x) => x !== m) });
  return (
    <fieldset className={s.propsGroup}>
      <legend>{t('dev.editor.lock.title')}</legend>
      <NumField label="dc" value={lock.dc} min={LOCK_DC.min} max={LOCK_DC.max} onChange={(dc) => dc !== undefined && onChange({ ...lock, dc })} />
      <div className={s.checkRow}>
        {LOCK_METHODS.map((m) => (
          <label key={m} className={s.check}>
            <input type="checkbox" checked={lock.methods.includes(m)} onChange={(e) => toggle(m, e.target.checked)} /> {t(`dev.editor.lock.method.${m}`)}
          </label>
        ))}
      </div>
      {lock.methods.includes('key') && (
        <label className={s.field}>
          <span>{t('dev.editor.lock.keyId')}</span>
          <input value={lock.keyId ?? ''} spellCheck={false} placeholder="key_tag" onChange={(e) => onChange({ ...lock, keyId: e.target.value })} />
        </label>
      )}
      {problem && (
        <p className={s.bad} role="alert">
          {t(`dev.editor.lock.problem.${problem}`, { min: LOCK_DC.min, max: LOCK_DC.max })}
        </p>
      )}
      <button type="button" className={s.plainButton} onClick={() => onChange(null)}>
        {t('dev.editor.lock.remove')}
      </button>
    </fieldset>
  );
}

const triState = (v: boolean | undefined) => (v === undefined ? '' : v ? 'yes' : 'no');
const fromTri = (v: string): boolean | undefined => (v === '' ? undefined : v === 'yes');

interface PropsPanelProps {
  map: BattleMap;
  catalog: BattleCatalog;
  containers: ContainerCatalog;
  selection: PartRef | null;
  tool: Tool;
  maps: MapSummary[];
  /** Entry ids of a map file (null while loading or for a missing file); asks the server the first time. */
  entriesOf: (mapId: string) => string[] | null;
  group: number;
  onGroup: (group: number) => void;
  portalSize: { w: number; h: number };
  onPortalSize: (size: { w: number; h: number }) => void;
  cellPatch: CellPatch;
  onCellPatch: (patch: CellPatch) => void;
  cellMode: CellMode;
  onCellMode: (mode: CellMode) => void;
  containerType: string;
  /** Style of the wall brush (`brick` of `wall-brick-auto`). */
  wallStyle: string;
  onWallStyle: (style: string) => void;
  /** The texture of the next roof the roof tool lays. */
  roofTexture: string;
  onRoofTexture: (texture: string) => void;
  edit: Edit;
}

/**
 * The properties of what is selected (an object, a container, a portal, an entry), or else the settings of the
 * active tool (portal size, enemy group, cell override). Every change is an undo step like any other edit.
 */
export function PropsPanel(props: PropsPanelProps) {
  const { t } = useTranslation();
  const { map, selection } = props;
  const body = selection ? <SelectionProps {...props} selection={selection} /> : <ToolProps {...props} />;
  return (
    <aside className={s.props} aria-label={t('dev.editor.props.title')}>
      <h3 className={s.propsHead}>{selection ? t(`dev.editor.props.kind.${selection.kind}`) : t(`dev.editor.tool.${props.tool}`)}</h3>
      {body}
      <p className={s.dim}>
        {t('dev.editor.props.counts', { entries: map.entries?.length ?? 0, portals: map.portals?.length ?? 0, containers: map.containers?.length ?? 0 })}
      </p>
    </aside>
  );
}

function SelectionProps({ map, catalog, containers, selection, maps, entriesOf, edit }: PropsPanelProps & { selection: PartRef }) {
  const { t } = useTranslation();
  const i = selection.index;
  const lockOf = (lock: Lock | null) => edit((m) => setLock(m, catalog, selection, lock), true);

  if (selection.kind === 'object') {
    const obj = map.objects[i];
    const def = obj && catalogIndex(catalog).objects.get(obj.id);
    if (!obj) return null;
    return (
      <div className={s.form}>
        <div>
          <b>{def ? objectLabel(def) : obj.id}</b> <span className={s.dim}>({obj.id})</span>
        </div>
        <div>
          uid: {obj.uid ?? <span className={s.dim}>{t('dev.editor.props.uidOnSave')}</span>}
        </div>
        <div className={s.dim}>
          ({obj.x}, {obj.y}) · {obj.rot}°
        </div>
        {def?.openable && (
          <>
            <label className={s.check}>
              <input type="checkbox" checked={!!obj.open} onChange={() => edit((m) => toggleOpen(m, catalog, i))} /> {t('dev.editor.props.startsOpen')}
            </label>
            <LockEditor lock={obj.lock} onChange={lockOf} />
          </>
        )}
      </div>
    );
  }

  if (selection.kind === 'container') {
    const list = map.containers ?? [];
    const box = list[i];
    if (!box) return null;
    const def = containerIndex(containers).get(box.type);
    return (
      <div className={s.form}>
        <IdField value={box.id} taken={duplicateIds(list).has(box.id)} onChange={(id) => edit((m) => setContainerId(m, i, id), true)} />
        <div>
          <b>{def?.label ?? box.type}</b> <span className={s.dim}>({box.type})</span>
        </div>
        {def && (
          <div className={s.dim}>
            {def.footprint.w}×{def.footprint.h} · {t(`dev.editor.rarityValue.${def.rarity}`)} · {t('dev.editor.capacity')} {def.capacity} · {def.lootTable}
          </div>
        )}
        <div className={s.dim}>
          ({box.x}, {box.y}) · {box.rot}°
        </div>
        <LockEditor lock={box.lock} onChange={lockOf} />
      </div>
    );
  }

  if (selection.kind === 'portal') {
    const list = map.portals ?? [];
    const p = list[i];
    if (!p) return null;
    const target = p.to.map;
    const targetEntries = target === ZONE_EXIT ? [] : target === map.id ? (map.entries ?? []).map((e) => e.id) : entriesOf(target);
    const others = maps.filter((m) => m.id !== map.id && !m.broken);
    const setTarget = (mapId: string) => {
      const entries = mapId === map.id ? (map.entries ?? []).map((e) => e.id) : mapId === ZONE_EXIT ? [] : (entriesOf(mapId) ?? []);
      edit((m) => setPortalInfo(m, i, { to: { map: mapId, entry: entries[0] ?? '' } }));
    };
    const rect = (r: Partial<{ x: number; y: number; w: number; h: number }>) => edit((m) => setPortalRect(m, catalog, containers, i, r));
    return (
      <div className={s.form}>
        <IdField value={p.id} taken={duplicateIds(list).has(p.id)} onChange={(id) => edit((m) => setPortalInfo(m, i, { id }), true)} />
        <label className={s.field}>
          <span>{t('dev.editor.props.label')}</span>
          <input value={p.label ?? ''} onChange={(e) => edit((m) => setPortalInfo(m, i, { label: e.target.value }), true)} />
        </label>
        <div className={s.fieldRow}>
          <NumField label="x" value={p.x} min={0} max={map.width - 1} onChange={(x) => x !== undefined && rect({ x })} />
          <NumField label="y" value={p.y} min={0} max={map.height - 1} onChange={(y) => y !== undefined && rect({ y })} />
          <NumField label="w" value={p.w} min={1} max={PORTAL_MAX} onChange={(w) => w !== undefined && rect({ w })} />
          <NumField label="h" value={p.h} min={1} max={PORTAL_MAX} onChange={(h) => h !== undefined && rect({ h })} />
        </div>
        <label className={s.field}>
          <span>{t('dev.editor.props.targetMap')}</span>
          <select value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value={ZONE_EXIT}>{t('dev.editor.props.zoneExit')}</option>
            <option value={map.id}>
              {map.id} ({t('dev.editor.props.thisMap')})
            </option>
            {others.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id} · {m.name}
              </option>
            ))}
            {target !== ZONE_EXIT && target !== map.id && !others.some((m) => m.id === target) && <option value={target}>{target} ({t('dev.editor.props.noFile')})</option>}
          </select>
        </label>
        {target !== ZONE_EXIT && (
          <label className={s.field}>
            <span>{t('dev.editor.props.targetEntry')}</span>
            {targetEntries === null ? (
              <span className={s.dim}>{t('common.loading')}</span>
            ) : (
              <select
                value={p.to.entry}
                aria-invalid={!targetEntries.includes(p.to.entry)}
                className={cx(!targetEntries.includes(p.to.entry) && s.inputBad)}
                onChange={(e) => edit((m) => setPortalInfo(m, i, { to: { map: target, entry: e.target.value } }))}
              >
                {!targetEntries.includes(p.to.entry) && <option value={p.to.entry}>{p.to.entry || '—'} ({t('dev.editor.props.noEntry')})</option>}
                {targetEntries.map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </select>
            )}
          </label>
        )}
        <LockEditor lock={p.lock} onChange={lockOf} />
      </div>
    );
  }

  const list = map.entries ?? [];
  const e = list[i];
  if (!e) return null;
  return (
    <div className={s.form}>
      <IdField value={e.id} taken={duplicateIds(list).has(e.id)} onChange={(id) => edit((m) => setEntryId(m, i, id), true)} />
      <div className={s.dim}>
        ({e.x}, {e.y})
      </div>
      <p className={s.dim}>{t('dev.editor.props.entryHelp')}</p>
    </div>
  );
}

function ToolProps({
  map,
  catalog,
  containers,
  tool,
  group,
  onGroup,
  portalSize,
  onPortalSize,
  cellPatch,
  onCellPatch,
  cellMode,
  onCellMode,
  containerType,
  wallStyle,
  onWallStyle,
  roofTexture,
  onRoofTexture,
  edit,
}: PropsPanelProps) {
  const { t } = useTranslation();
  if (tool === 'wall') {
    const styles = catalog.objects.flatMap((def) => {
      const style = autoWallStyle(def.id);
      return style ? [{ style, label: def.label ?? def.id }] : [];
    });
    return (
      <div className={s.form}>
        <span className={s.segmented} role="group" aria-label={t('dev.editor.props.wallStyle')}>
          {styles.map((w) => (
            <button key={w.style} type="button" aria-pressed={wallStyle === w.style} className={cx(wallStyle === w.style && s.segOn)} onClick={() => onWallStyle(w.style)}>
              {w.label}
            </button>
          ))}
        </span>
        <p className={s.dim}>{t('dev.editor.props.wallHelp')}</p>
      </div>
    );
  }
  if (tool === 'portal') {
    return (
      <div className={s.form}>
        <div className={s.fieldRow}>
          <NumField label="w" value={portalSize.w} min={1} max={PORTAL_MAX} onChange={(w) => w !== undefined && onPortalSize({ ...portalSize, w })} />
          <NumField label="h" value={portalSize.h} min={1} max={PORTAL_MAX} onChange={(h) => h !== undefined && onPortalSize({ ...portalSize, h })} />
        </div>
        <p className={s.dim}>{t('dev.editor.props.portalHelp')}</p>
      </div>
    );
  }
  if (tool === 'container') {
    const def = containerIndex(containers).get(containerType);
    return (
      <div className={s.form}>
        <div>{def ? `${def.label} (${def.id})` : '—'}</div>
        <p className={s.dim}>{t('dev.editor.props.containerHelp')}</p>
      </div>
    );
  }
  if (tool === 'entry') return <p className={s.dim}>{t('dev.editor.props.entryHelp')}</p>;
  if (tool === 'roof') {
    // Roof textures first (`*roof*`), then every other texture of the catalog.
    const textures = [...catalog.textures].sort((a, b) => Number(!a.id.includes('roof')) - Number(!b.id.includes('roof')) || a.id.localeCompare(b.id));
    const roofs = map.roofs ?? [];
    return (
      <div className={s.form}>
        <label className={s.field}>
          <span>{t('dev.editor.props.roofTexture')}</span>
          <select value={roofTexture} onChange={(e) => onRoofTexture(e.target.value)}>
            {textures.map((tx) => (
              <option key={tx.id} value={tx.id}>
                {tx.id}
              </option>
            ))}
          </select>
        </label>
        <p className={s.dim}>{t('dev.editor.props.roofHelp')}</p>
        <h4>{t('dev.editor.props.roofs')}</h4>
        {roofs.length ? (
          <ul className={s.propsList}>
            {roofs.map((r) => (
              <li key={r.id}>
                {r.id} · {r.texture} · ({r.x}, {r.y}) {r.w}×{r.h}{' '}
                <button type="button" className={s.linkButton} onClick={() => edit((m) => removeRoof(m, r.id))}>
                  {t('dev.editor.props.roofRemove')}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className={s.dim}>{t('dev.editor.props.noRoofs')}</p>
        )}
      </div>
    );
  }
  if (tool === 'enemy') {
    const settings = groupSettings(map, group);
    const set = (next: { behavior?: SpawnBehavior; alertRadius?: number }) => edit((m) => setGroupSettings(m, group, next));
    return (
      <div className={s.form}>
        <NumField label={t('dev.editor.group')} value={group} min={1} max={GROUP_MAX} onChange={(g) => g !== undefined && onGroup(g)} />
        <label className={s.field}>
          <span>{t('dev.editor.props.behavior')}</span>
          <select value={settings.behavior ?? ''} onChange={(e) => set({ ...settings, behavior: (e.target.value || undefined) as SpawnBehavior | undefined })}>
            <option value="">{t('dev.editor.props.byDefault')}</option>
            {SPAWN_BEHAVIORS.map((b) => (
              <option key={b} value={b}>
                {t(`dev.editor.props.behaviorValue.${b}`)}
              </option>
            ))}
          </select>
        </label>
        <NumField
          label={t('dev.editor.props.alertRadius')}
          value={settings.alertRadius}
          min={ALERT_RADIUS.min}
          max={ALERT_RADIUS.max}
          placeholder={t('dev.editor.props.byDefault')}
          onChange={(r) => set({ ...settings, alertRadius: r })}
        />
        <p className={s.dim}>{t('dev.editor.props.groupHelp')}</p>
        <ul className={s.propsList}>
          {enemyGroups(map).map((g) => {
            const gs = groupSettings(map, g.group);
            return (
              <li key={g.group}>
                <button type="button" className={cx(s.linkButton, g.group === group && s.linkButtonOn)} onClick={() => onGroup(g.group)}>
                  {t('dev.editor.group')} {g.group}
                </button>{' '}
                · {t('dev.editor.marks', { n: g.spawns })} · {gs.behavior ? t(`dev.editor.props.behaviorValue.${gs.behavior}`) : t('dev.editor.props.byDefault')}
                {gs.alertRadius !== undefined ? ` · r ${gs.alertRadius}` : ''}
              </li>
            );
          })}
        </ul>
      </div>
    );
  }
  if (tool === 'cells') {
    const setField = <K extends keyof CellPatch>(key: K, value: CellPatch[K] | undefined) => {
      const next = { ...cellPatch };
      if (value === undefined) delete next[key];
      else next[key] = value;
      onCellPatch(next);
    };
    const tri = (key: 'passable' | 'blocksLos' | 'difficult', label: string) => (
      <label className={s.field}>
        <span>{label}</span>
        <select value={triState(cellPatch[key])} onChange={(e) => setField(key, fromTri(e.target.value))}>
          <option value="">{t('dev.editor.props.keep')}</option>
          <option value="yes">{t('dev.editor.yes')}</option>
          <option value="no">{t('dev.editor.no')}</option>
        </select>
      </label>
    );
    return (
      <div className={s.form}>
        <span className={s.segmented} role="group" aria-label={t('dev.editor.props.cellMode')}>
          {(['brush', 'rect'] as const).map((mode) => (
            <button key={mode} type="button" aria-pressed={cellMode === mode} className={cx(cellMode === mode && s.segOn)} onClick={() => onCellMode(mode)}>
              {t(`dev.editor.props.cellModeValue.${mode}`)}
            </button>
          ))}
        </span>
        {tri('passable', t('dev.editor.overlay.passable'))}
        {tri('blocksLos', t('dev.editor.blocksLos'))}
        <label className={s.field}>
          <span>{t('dev.editor.overlay.cover')}</span>
          <select value={cellPatch.cover ?? ''} onChange={(e) => setField('cover', (e.target.value || undefined) as Cover | undefined)}>
            <option value="">{t('dev.editor.props.keep')}</option>
            {COVERS.map((c) => (
              <option key={c} value={c}>
                {t(`dev.editor.coverValue.${c}`)}
              </option>
            ))}
          </select>
        </label>
        {tri('difficult', t('dev.editor.difficult'))}
        <label className={s.field}>
          <span>{t('dev.editor.props.hazard')}</span>
          <input value={cellPatch.hazard ?? ''} spellCheck={false} onChange={(e) => setField('hazard', e.target.value || undefined)} />
        </label>
        <div className={s.dialogButtons}>
          <button type="button" className={s.plainButton} onClick={() => onCellPatch({ passable: false, blocksLos: true, cover: 'full' })}>
            {t('dev.editor.props.presetWall')}
          </button>
          <button type="button" className={s.plainButton} onClick={() => onCellPatch({})}>
            {t('dev.editor.props.presetClear')}
          </button>
        </div>
        <p className={s.dim}>{t('dev.editor.props.cellsHelp')}</p>
      </div>
    );
  }
  return <p className={s.dim}>{t('dev.editor.props.nothing')}</p>;
}
