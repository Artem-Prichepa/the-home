// Pure parts of the battle map editor UI (/dev/editor): the object tree and search.
import { describe, expect, it } from 'vitest';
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
