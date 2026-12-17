import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DomainEvent, RunView } from '../api';
import { loadFoes, rememberFoes, saveFoes } from './foeNames';

type Battle = NonNullable<RunView['battle']>;

const hero = { id: 'hero', side: 'hero', templateId: 'hero' };
const foe = (id: string, templateId: string) => ({ id, side: 'enemy', templateId });
const kill = (target: string, kind: 'attack' | 'sneak' = 'attack') => ({ kind, who: 'hero', target, killed: true });

/** Only the fields the memory reads. */
const fight = (foes: ReturnType<typeof foe>[], log: object[] = [], more: { id?: number; mapId?: string; round?: number } = {}) => ({
  id: more.id ?? 1,
  battle: { mapId: more.mapId ?? 'yard', round: more.round ?? 1, combatants: [hero, ...foes], log } as unknown as Battle,
});
const event = (type: string, data: Record<string, unknown> = {}): DomainEvent => ({ type, minute: 0, data });
const started = event('ExplorationCombatStarted');
const killed = (enemy: string) => event('EnemyKilled', { enemy });

describe('rememberFoes', () => {
  it('keeps the name of an enemy that is no longer among the combatants', () => {
    const first = rememberFoes(null, fight([foe('e1', 'rat'), foe('e2', 'bandit')]), [started]);
    const after = rememberFoes(first, fight([foe('e2', 'bandit')], [kill('e1')], { round: 2 }), [killed('rat')]);
    expect(after?.templates).toEqual({ e1: 'rat', e2: 'bandit' });
  });

  it('names an enemy killed from ambush before it was ever listed', () => {
    const foes = rememberFoes(null, fight([foe('e1', 'bandit')], [kill('e2', 'sneak')]), [started, killed('sniper')]);
    expect(foes?.templates).toEqual({ e1: 'bandit', e2: 'sniper' });
  });

  it('matches only the latest kills with the events of the answer', () => {
    const prev = rememberFoes(null, fight([foe('e1', 'rat'), foe('e3', 'bandit')]), [started]);
    const after = rememberFoes(prev, fight([foe('e3', 'bandit')], [kill('e1'), kill('e2')]), [killed('sniper')]);
    expect(after?.templates).toEqual({ e1: 'rat', e2: 'sniper', e3: 'bandit' });
  });

  it('starts anew in another fight and ends with the fight', () => {
    const prev = rememberFoes(null, fight([foe('e1', 'rat'), foe('e2', 'rat')], [], { round: 3 }), [started]);
    const next = fight([foe('e1', 'bandit')], [], { round: 3 });
    expect(rememberFoes(prev, next, [started])?.templates).toEqual({ e1: 'bandit' });
    expect(rememberFoes(prev, { ...next, id: 2 }, [])?.templates).toEqual({ e1: 'bandit' });
    expect(rememberFoes(prev, fight([foe('e1', 'bandit')], [], { mapId: 'hall', round: 3 }), [])?.templates).toEqual({ e1: 'bandit' });
    expect(rememberFoes(prev, fight([foe('e1', 'bandit')], [], { round: 1 }), [])?.templates).toEqual({ e1: 'bandit' });
    expect(rememberFoes(prev, { id: 1 }, [])).toBeNull();
    expect(rememberFoes(prev, null, [])).toBeNull();
  });
});

describe('the memory over a page reload', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('gives back what was saved, and nothing after the fight', () => {
    const foes = rememberFoes(null, fight([foe('e1', 'rat')]), [started]);
    saveFoes(foes);
    expect(loadFoes()).toEqual(foes);
    saveFoes(null);
    expect(loadFoes()).toBeNull();
    store.set('battleFoes', '{broken');
    expect(loadFoes()).toBeNull();
  });
});
