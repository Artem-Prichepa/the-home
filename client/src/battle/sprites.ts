import { useEffect, useReducer } from 'react';
import { autotileSprites, catalogIndex, collectSprites, isAutoWall, spriteId, type BattleCatalog, type BattleMap } from '../../../server/src/battlemap/core';

/**
 * Pictures of a battle map: the map lists the sprite ids it needs (`sprites`, `textures`, computed on save); the
 * catalog says where each picture lives (an auto-tiled wall: its 16 tiles, ids `wall-<style>-auto-mNN`). A map not
 * saved yet (in the editor) gets the lists computed here.
 */
export function mapSpriteUrls(map: BattleMap, catalog: BattleCatalog): string[] {
  const index = catalogIndex(catalog);
  const fresh = map.sprites && map.textures ? null : collectSprites(map, catalog);
  const paths = new Map<string, string>();
  for (const def of catalog.objects) {
    if (isAutoWall(def.id)) {
      for (const tile of autotileSprites(def)) paths.set(tile.id, tile.path);
      continue;
    }
    paths.set(spriteId(def.sprite), def.sprite);
    if (def.openSprite) paths.set(spriteId(def.openSprite), def.openSprite);
  }
  const urls = new Set<string>();
  for (const id of map.textures ?? fresh?.textures ?? []) {
    const url = index.textures.get(id)?.sprite;
    if (url) urls.add(url);
  }
  for (const id of map.sprites ?? fresh?.sprites ?? []) {
    const url = paths.get(id);
    if (url) urls.add(url);
  }
  return [...urls].sort();
}

/** One request per picture for the whole session; `results` holds the answers that came (true: loaded). */
const requests = new Map<string, Promise<boolean>>();
const results = new Map<string, boolean>();

export function preloadSprite(url: string): Promise<boolean> {
  let promise = requests.get(url);
  if (!promise) {
    promise = new Promise<boolean>((resolve) => {
      const img = new Image();
      const finish = (ok: boolean) => {
        results.set(url, ok);
        resolve(ok);
      };
      img.onload = () => finish(true);
      img.onerror = () => finish(false);
      img.src = url;
    });
    requests.set(url, promise);
  }
  return promise;
}

export interface SpriteStatus {
  /** Every picture has either loaded or failed: the map can be shown. */
  ready: boolean;
  done: number;
  total: number;
  /** Pictures that do not exist (yet): they are drawn as coloured placeholders with the id. */
  failed: ReadonlySet<string>;
}

/**
 * Preloads the pictures (a battle waits for `ready` behind a loading window). Pictures known from before count at
 * once, so adding an object in the editor does not bring the loading window back.
 */
export function useSpritePreload(urls: string[]): SpriteStatus {
  const key = urls.join('|');
  const [, bump] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    let alive = true;
    for (const url of key ? key.split('|') : []) {
      if (!results.has(url)) void preloadSprite(url).then(() => alive && bump());
    }
    return () => {
      alive = false;
    };
  }, [key]);

  const done = urls.filter((u) => results.has(u)).length;
  return { ready: done >= urls.length, done, total: urls.length, failed: new Set(urls.filter((u) => results.get(u) === false)) };
}

/** Stable muted colour for an id: placeholders until the pictures exist (map and editor thumbnails alike). */
export function placeholderColor(id: string, lightness: number): string {
  let hash = 0;
  for (const ch of id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return `hsl(${hash % 360} 30% ${lightness}%)`;
}
