// Pure parts of the battle map editor UI (/dev/editor): the object tree and search, the key table and
// rebinding, the menu as data, the unsaved-changes mark, and the map tab's editing functions.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { BattleCatalog } from '../src/battlemap/core';
import { createMap, paintCell, placeObject, setMapInfo, resizeMap, toggleZone } from '../src/battlemap/edit';
import {
  ACTIONS,
  actionForCombo,
  bindingOverrides,
  comboFromEvent,
  comboLabel,
  DEFAULT_BINDINGS,
  duplicateCombos,
  findConflict,
  fitZoom,
  isReservedCombo,
  keyLabel,
  loadBindings,
  rebind,
  unbind,
  withKey,
  zoomStep,
} from '../src/battlemap/editor/actions';
import { buildMenus, isActionEnabled, MENU_ACTIONS, type EditorStatus } from '../src/battlemap/editor/menu';
import { editorReducer, initialEditorState, isDirty, isOnDisk } from '../src/battlemap/editor/state';
import { BATTLEMAPS_DIR, CATALOG_FILE } from '../src/battlemap/store';
import { validateCatalog } from '../src/battlemap/validate';
import { buildFolderTree, folderAncestors, NO_FOLDER, objectLabel, objectsInFolder, searchObjects } from '../src/battlemap/folders';

const OBJECTS = [
  { id: 'rock-large-1', folder: 'nature/rocks', label: 'Великий камінь' },
  { id: 'rock-small', folder: 'nature/rocks', label: 'Малий камінь' },
  { id: 'bush', folder: 'nature', label: 'Кущ' },
  { id: 'fence-wood', folder: 'barriers/fences', label: 'Дерев’яний паркан' },
  { id: 'crate-wood', folder: 'props/containers' },
  { id: 'barrel' },
];

describe('battle map editor: object folders', () => {
  it('builds a sorted tree with counts; parents exist for subfolders; objects without a folder stay in the root', () => {
    const tree = buildFolderTree(OBJECTS);
    expect(tree).toMatchObject({ path: '', own: 1, total: 6 });
    expect(tree.children.map((c) => c.path)).toEqual(['barriers', 'nature', 'props']);
    const nature = tree.children[1];
    expect(nature).toMatchObject({ name: 'nature', own: 1, total: 3 });
    expect(nature.children).toEqual([{ name: 'rocks', path: 'nature/rocks', children: [], own: 2, total: 2 }]);
    expect(tree.children[0]).toMatchObject({ own: 0, total: 1, children: [{ path: 'barriers/fences', own: 1 }] });
    expect(buildFolderTree([])).toEqual({ name: '', path: '', children: [], own: 0, total: 0 });
  });

  it('a folder shows its own objects, with the switch also those of its subfolders; null is all, NO_FOLDER the rest', () => {
    const ids = (list: { id: string }[]) => list.map((o) => o.id);
    expect(ids(objectsInFolder(OBJECTS, 'nature', false))).toEqual(['bush']);
    expect(ids(objectsInFolder(OBJECTS, 'nature', true))).toEqual(['rock-large-1', 'rock-small', 'bush']);
    expect(ids(objectsInFolder(OBJECTS, 'nature/rocks', true))).toEqual(['rock-large-1', 'rock-small']);
    // A prefix that is not a whole segment is another folder.
    expect(objectsInFolder([{ id: 'x', folder: 'naturex' }], 'nature', true)).toEqual([]);
    expect(ids(objectsInFolder(OBJECTS, NO_FOLDER, true))).toEqual(['barrel']);
    expect(objectsInFolder(OBJECTS, null, false)).toHaveLength(6);
    expect(folderAncestors('nature/rocks/big')).toEqual(['nature', 'nature/rocks', 'nature/rocks/big']);
    expect(folderAncestors('')).toEqual([]);
  });

  it('search looks at id and label in the whole catalog, ignoring case; every word must match', () => {
    const ids = (q: string) => searchObjects(OBJECTS, q).map((o) => o.id);
    expect(ids('камінь')).toEqual(['rock-large-1', 'rock-small']);
    expect(ids('МАЛИЙ камінь')).toEqual(['rock-small']);
    expect(ids('wood')).toEqual(['fence-wood', 'crate-wood']);
    expect(ids('barrel')).toEqual(['barrel']);
    expect(ids('rock кущ')).toEqual([]);
    expect(ids('   ')).toEqual([]);
    expect(objectLabel(OBJECTS[4])).toBe('crate-wood');
    expect(objectLabel(OBJECTS[0])).toBe('Великий камінь');
  });
});

const key = (code: string, mods: { ctrl?: boolean; alt?: boolean; shift?: boolean; meta?: boolean } = {}) => ({
  code,
  ctrlKey: !!mods.ctrl,
  metaKey: !!mods.meta,
  altKey: !!mods.alt,
  shiftKey: !!mods.shift,
});

describe('battle map editor: actions and hot keys', () => {
  it('the standard table has a list for every action and no key used twice; every action is in a menu', () => {
    expect(Object.keys(DEFAULT_BINDINGS).sort()).toEqual([...ACTIONS].sort());
    expect(duplicateCombos(DEFAULT_BINDINGS)).toEqual([]);
    expect([...MENU_ACTIONS].sort()).toEqual([...ACTIONS].sort());
    expect(actionForCombo(DEFAULT_BINDINGS, 'KeyB')).toBe('tool.paint');
    expect(actionForCombo(DEFAULT_BINDINGS, 'KeyG')).toBe('tool.fill');
    expect(actionForCombo(DEFAULT_BINDINGS, 'Shift+KeyG')).toBe('view.grid');
    expect(actionForCombo(DEFAULT_BINDINGS, 'Digit3')).toBe('tab.zones');
  });

  it('a key press becomes a combination of the physical key (any layout); a modifier alone is nothing', () => {
    expect(comboFromEvent(key('KeyS', { ctrl: true }))).toBe('Ctrl+KeyS');
    expect(comboFromEvent(key('KeyS', { meta: true, shift: true }))).toBe('Ctrl+Shift+KeyS');
    expect(comboFromEvent(key('KeyZ', { shift: true, alt: true, ctrl: true }))).toBe('Ctrl+Alt+Shift+KeyZ');
    expect(comboFromEvent(key('ShiftLeft', { shift: true }))).toBeNull();
    expect(comboFromEvent(key(''))).toBeNull();
    expect(comboLabel('Ctrl+Shift+KeyS')).toBe('Ctrl+Shift+S');
    expect(comboLabel('Shift+Slash')).toBe('?');
    expect(comboLabel('Delete')).toBe('Del');
    expect(comboLabel('Digit1')).toBe('1');
    expect(comboLabel('BracketLeft')).toBe('[');
    expect(keyLabel(DEFAULT_BINDINGS, 'file.save')).toBe('Ctrl+S');
    expect(keyLabel(DEFAULT_BINDINGS, 'view.zoom.25')).toBe('');
    expect(withKey('Пензель', DEFAULT_BINDINGS, 'tool.paint')).toBe('Пензель [B]');
    expect(withKey('25 %', DEFAULT_BINDINGS, 'view.zoom.25')).toBe('25 %');
  });

  it('rebinding takes a free key and drops the old ones; a busy key is refused until it is freed', () => {
    const r = rebind(DEFAULT_BINDINGS, 'tool.paint', 'KeyP');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.bindings['tool.paint']).toEqual(['KeyP']);
    expect(actionForCombo(r.bindings, 'KeyB')).toBeNull();
    expect(DEFAULT_BINDINGS['tool.paint']).toEqual(['KeyB']);

    const clash = rebind(r.bindings, 'tool.paint', 'KeyG');
    expect(clash).toEqual({ ok: false, reason: 'conflict', conflict: 'tool.fill' });
    expect(findConflict(r.bindings, 'tool.paint', 'KeyG')).toBe('tool.fill');
    // The same key again for the same action is fine.
    expect(rebind(r.bindings, 'tool.paint', 'KeyP').ok).toBe(true);
    const freed = unbind(r.bindings, 'tool.fill');
    const after = rebind(freed, 'tool.paint', 'KeyG');
    expect(after.ok && after.bindings['tool.paint']).toEqual(['KeyG']);

    expect(rebind(DEFAULT_BINDINGS, 'tool.paint', 'Escape')).toEqual({ ok: false, reason: 'reserved' });
    expect(rebind(DEFAULT_BINDINGS, 'tool.paint', 'Ctrl+KeyW')).toEqual({ ok: false, reason: 'reserved' });
    expect(rebind(DEFAULT_BINDINGS, 'tool.paint', 'Shift+ShiftLeft')).toEqual({ ok: false, reason: 'invalid' });
    expect(isReservedCombo('Ctrl+Digit4')).toBe(true);
    expect(isReservedCombo('Ctrl+KeyS')).toBe(false);
  });

  it('only changed keys are stored; loading survives junk, unknown actions and clashes with new standard keys', () => {
    const r = rebind(unbind(DEFAULT_BINDINGS, 'tool.fill'), 'tool.paint', 'KeyG');
    if (!r.ok) throw new Error('rebind');
    const stored = JSON.parse(JSON.stringify(bindingOverrides(r.bindings)));
    expect(stored).toEqual({ 'tool.paint': ['KeyG'], 'tool.fill': [] });
    expect(loadBindings(stored)).toEqual(r.bindings);
    expect(bindingOverrides(DEFAULT_BINDINGS)).toEqual({});

    for (const junk of [null, 'x', 42, [], { 'tool.paint': 'KeyP' }, { nope: ['KeyP'] }]) expect(loadBindings(junk)).toEqual(DEFAULT_BINDINGS);
    expect(loadBindings({ 'tool.paint': ['KeyP', 'Ctrl+', 7] })['tool.paint']).toEqual(['KeyP']);
    // The user took G for the brush but the fill was never changed (as if G were a new standard key): the user wins.
    const won = loadBindings({ 'tool.paint': ['KeyG'] });
    expect(won['tool.paint']).toEqual(['KeyG']);
    expect(won['tool.fill']).toEqual([]);
    // Two saved actions on one key: back to the standard set.
    expect(loadBindings({ 'tool.paint': ['KeyQ'], 'tool.fill': ['KeyQ'] })).toEqual(DEFAULT_BINDINGS);
  });

  it('zoom steps through the menu levels from any value; "fit" stays inside 25..200 %', () => {
    expect(zoomStep(100, 1)).toBe(150);
    expect(zoomStep(100, -1)).toBe(75);
    expect(zoomStep(63, 1)).toBe(75);
    expect(zoomStep(63, -1)).toBe(50);
    expect(zoomStep(200, 1)).toBe(200);
    expect(zoomStep(25, -1)).toBe(25);
    expect(fitZoom(1000, 600, 48 * 64, 48 * 64)).toBe(25);
    expect(fitZoom(1000, 600, 8 * 64, 6 * 64)).toBe(156);
    expect(fitZoom(4000, 4000, 4 * 64, 4 * 64)).toBe(200);
    expect(fitZoom(0, 600, 512, 384)).toBe(100);
  });
});

const STATUS: EditorStatus = {
  hasMap: true,
  onDisk: true,
  canUndo: false,
  canRedo: false,
  hasSelection: false,
  selectionOpenable: false,
  tool: 'paint',
  overlay: 'none',
  grid: true,
  zoom: 100,
  panelSide: 'left',
  tab: 'objects',
  group: 1,
};

describe('battle map editor: the menu as data', () => {
  const item = (menus: ReturnType<typeof buildMenus>, action: string) => menus.flatMap((m) => m.items).find((i) => i?.action === action);

  it('menus come in order with their keys; separators are null', () => {
    const menus = buildMenus(STATUS, DEFAULT_BINDINGS);
    expect(menus.map((m) => m.id)).toEqual(['file', 'edit', 'view', 'tools', 'help']);
    expect(menus[0].items[0]).toEqual({ action: 'file.new', enabled: true, keys: 'Alt+N' });
    expect(menus[0].items).toContain(null);
    expect(item(menus, 'file.save')).toEqual({ action: 'file.save', enabled: true, keys: 'Ctrl+S' });
    expect(item(menus, 'help.keys')?.keys).toBe('?');
  });

  it('unavailable items are greyed out: nothing to undo or redo, no selection, no map', () => {
    let menus = buildMenus(STATUS, DEFAULT_BINDINGS);
    expect(item(menus, 'edit.undo')?.enabled).toBe(false);
    expect(item(menus, 'edit.redo')?.enabled).toBe(false);
    expect(item(menus, 'edit.delete')?.enabled).toBe(false);
    expect(item(menus, 'edit.rotate')?.enabled).toBe(false);
    expect(item(menus, 'tool.groupDown')?.enabled).toBe(false);
    menus = buildMenus({ ...STATUS, canUndo: true, hasSelection: true, selectionOpenable: true, group: 9 }, DEFAULT_BINDINGS);
    expect(item(menus, 'edit.undo')?.enabled).toBe(true);
    expect(item(menus, 'edit.delete')?.enabled).toBe(true);
    expect(item(menus, 'edit.toggleOpen')?.enabled).toBe(true);
    expect(item(menus, 'tool.groupUp')?.enabled).toBe(false);
    expect(isActionEnabled('edit.rotate', { ...STATUS, tool: 'object' })).toBe(true);
    const none = { ...STATUS, hasMap: false, onDisk: false };
    for (const a of ['file.save', 'file.saveAs', 'file.reload', 'tool.paint', 'view.grid', 'view.zoomIn'] as const) expect(isActionEnabled(a, none), a).toBe(false);
    for (const a of ['file.new', 'file.open', 'file.close', 'help.keys', 'tab.map'] as const) expect(isActionEnabled(a, none), a).toBe(true);
    // A new map has no file to reload yet.
    expect(isActionEnabled('file.reload', { ...STATUS, onDisk: false })).toBe(false);
  });

  it('tools, overlays, zoom, tabs, the grid and the panel side are checked items', () => {
    const menus = buildMenus({ ...STATUS, tool: 'fill', overlay: 'cover', zoom: 150, tab: 'map', grid: false, panelSide: 'bottom' }, DEFAULT_BINDINGS);
    expect(item(menus, 'tool.fill')?.checked).toBe(true);
    expect(item(menus, 'tool.paint')?.checked).toBe(false);
    expect(item(menus, 'view.overlay.cover')?.checked).toBe(true);
    expect(item(menus, 'view.zoom.150')?.checked).toBe(true);
    expect(item(menus, 'view.zoom.100')?.checked).toBe(false);
    expect(item(menus, 'tab.map')?.checked).toBe(true);
    expect(item(menus, 'view.grid')?.checked).toBe(false);
    expect(item(menus, 'view.panelSide')?.checked).toBe(true);
    expect(item(menus, 'file.save')).not.toHaveProperty('checked');
    expect(item(menus, 'tool.groupUp')).not.toHaveProperty('checked');
  });

  it('a changed key shows in the menu at once; "Save" in the menu and Ctrl+S are the same action', () => {
    const r = rebind(DEFAULT_BINDINGS, 'tool.paint', 'KeyP');
    if (!r.ok) throw new Error('rebind');
    expect(item(buildMenus(STATUS, r.bindings), 'tool.paint')?.keys).toBe('P');
    const save = item(buildMenus(STATUS, DEFAULT_BINDINGS), 'file.save');
    expect(actionForCombo(DEFAULT_BINDINGS, comboFromEvent(key('KeyS', { ctrl: true }))!)).toBe(save?.action);
  });
});

describe('battle map editor: unsaved changes and the map tab', () => {
  const catalogResult = validateCatalog(JSON.parse(fs.readFileSync(path.join(BATTLEMAPS_DIR, CATALOG_FILE), 'utf8')));
  if (!catalogResult.ok) throw new Error('objects.json');
  const catalog: BattleCatalog = catalogResult.catalog;
  const map = createMap({ id: 'm', name: 'M', width: 6, height: 4, texture: 'asphalt' });

  it('the mark appears after an edit and goes after a successful save; undo back to the saved state clears it', () => {
    let s = editorReducer(initialEditorState, { type: 'open', map });
    expect(isDirty(s)).toBe(false);
    expect(isOnDisk(s)).toBe(true);
    s = editorReducer(s, { type: 'edit', fn: (m) => paintCell(m, 0, 0, 'grass') });
    expect(isDirty(s)).toBe(true);
    const undone = editorReducer(s, { type: 'undo' });
    expect(isDirty(undone)).toBe(false);
    // An edit that changes nothing is no edit.
    expect(editorReducer(undone, { type: 'edit', fn: (m) => m })).toBe(undone);
    const stored = { ...s.history!.present, sprites: [], textures: ['asphalt', 'grass'] };
    s = editorReducer(s, { type: 'saved', map: stored });
    expect(isDirty(s)).toBe(false);
    expect(s.history!.present).toBe(stored);
    expect(s.history!.past).toHaveLength(1);

    const fresh = editorReducer(s, { type: 'open', map, unsaved: true });
    expect(isDirty(fresh)).toBe(true);
    expect(isOnDisk(fresh)).toBe(false);
    expect(isDirty(initialEditorState)).toBe(false);
  });

  it('id and name change only when they differ', () => {
    expect(setMapInfo(map, { id: 'm', name: 'M' })).toBe(map);
    expect(setMapInfo(map, { name: 'Склад' })).toMatchObject({ id: 'm', name: 'Склад' });
    expect(setMapInfo(map, { id: 'm-2' })).toMatchObject({ id: 'm-2', name: 'M' });
  });

  it('resizing cuts or extends the ground and drops what no longer fits', () => {
    let m = placeObject(map, catalog, 'car-wreck', 3, 2); // 3x2: columns 3..5, rows 2..3
    m = placeObject(m, catalog, 'crate-wood', 0, 0);
    m = toggleZone(toggleZone(m, 'playerStart', 0, 1), 'exit', 5, 0);
    m = paintCell(m, 5, 3, 'grass');
    expect(resizeMap(m, catalog, 6, 4, 'mud')).toBe(m);

    const small = resizeMap(m, catalog, 5, 4, 'mud');
    expect(small.ground.every((row) => row.length === 5)).toBe(true);
    expect(small.objects.map((o) => o.id)).toEqual(['crate-wood']);
    expect(small.zones.exit).toEqual([]);
    expect(small.zones.playerStart).toEqual([{ x: 0, y: 1 }]);

    const big = resizeMap(m, catalog, 8, 5, 'mud');
    expect([big.width, big.height]).toEqual([8, 5]);
    expect(big.ground[3][5]).toBe('grass');
    expect(big.ground[3][7]).toBe('mud');
    expect(big.ground[4]).toEqual(Array(8).fill('mud'));
    expect(big.objects).toEqual(m.objects);
    expect(m.width).toBe(6);
  });
});
