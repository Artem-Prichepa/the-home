/**
 * The object tree of the battle map editor (/dev/editor) as pure functions: folders from the flat catalog, the
 * objects of a folder, search. No UI here, so `npm test` of the server checks them.
 */
import type { ObjectDef } from './core';

/** Selection of the tree that means "objects without a folder" (a real folder path is never empty). */
export const NO_FOLDER = '';

export interface FolderNode {
  /** Last segment of the path (`rocks` for `nature/rocks`); empty for the root. */
  name: string;
  /** Full path; empty for the root. */
  path: string;
  children: FolderNode[];
  /** Objects right in this folder. */
  own: number;
  /** Objects in this folder and in all its subfolders. */
  total: number;
}

type Item = Pick<ObjectDef, 'id' | 'folder' | 'label'>;

/**
 * Folders of the catalog as a tree, sorted by name. Parent folders exist even when only a subfolder has objects
 * (`nature` for `nature/rocks`). Objects without `folder` are counted in the root's `own`.
 */
export function buildFolderTree(objects: readonly Item[]): FolderNode {
  const root: FolderNode = { name: '', path: '', children: [], own: 0, total: 0 };
  const byPath = new Map<string, FolderNode>([['', root]]);
  for (const obj of objects) {
    root.total++;
    if (!obj.folder) {
      root.own++;
      continue;
    }
    let node = root;
    const segments = obj.folder.split('/');
    segments.forEach((name, i) => {
      const path = segments.slice(0, i + 1).join('/');
      let child = byPath.get(path);
      if (!child) {
        child = { name, path, children: [], own: 0, total: 0 };
        byPath.set(path, child);
        node.children.push(child);
      }
      child.total++;
      node = child;
    });
    node.own++;
  }
  const sort = (node: FolderNode) => {
    node.children.sort((a, b) => a.name.localeCompare(b.name));
    node.children.forEach(sort);
  };
  sort(root);
  return root;
}

/** Every folder path of the tree with its ancestors, e.g. `nature`, `nature/rocks` (for expanding a branch). */
export function folderAncestors(path: string): string[] {
  if (!path) return [];
  const segments = path.split('/');
  return segments.map((_, i) => segments.slice(0, i + 1).join('/'));
}

/**
 * Objects of one folder: `null` is the whole catalog, {@link NO_FOLDER} the objects without a folder; with
 * `withSubfolders` the objects of every subfolder come too. Catalog order is kept.
 */
export function objectsInFolder<T extends Item>(objects: readonly T[], folder: string | null, withSubfolders: boolean): T[] {
  if (folder === null) return [...objects];
  if (folder === NO_FOLDER) return objects.filter((o) => !o.folder);
  return objects.filter((o) => o.folder === folder || (withSubfolders && !!o.folder && o.folder.startsWith(`${folder}/`)));
}

/**
 * Search over the whole catalog by id and label, ignoring case: every word of the query must occur in one of
 * them. An empty query finds nothing (the editor then shows the selected folder).
 */
export function searchObjects<T extends Item>(objects: readonly T[], query: string): T[] {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return objects.filter((o) => {
    const text = `${o.id} ${o.label ?? ''}`.toLocaleLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** What the editor shows for an object: its label or, without one, its id. */
export const objectLabel = (obj: Item): string => obj.label ?? obj.id;
