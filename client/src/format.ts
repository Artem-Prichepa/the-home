import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { ContentView, DomainEvent } from './api';

const pad = (n: number): string => String(n).padStart(2, '0');

export const clockText = (minutes: number): string => `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`;
export const dayOf = (minutes: number): number => Math.floor(minutes / 1440) + 1;

/** "2 h 30 min" style duration, localised. */
export function useDuration(): (minutes: number) => string {
  const { t } = useTranslation();
  return useCallback(
    (minutes: number) => {
      const m = Math.max(0, Math.round(minutes));
      const h = Math.floor(m / 60);
      const rest = m % 60;
      if (h === 0) return t('time.min', { n: rest });
      return rest === 0 ? t('time.h', { n: h }) : `${t('time.h', { n: h })} ${t('time.min', { n: rest })}`;
    },
    [t],
  );
}

/** Turns a domain event into a localised sentence (the server only sends ids and keys). */
export function useEventText(): (e: DomainEvent) => string {
  const { t } = useTranslation();
  return useCallback(
    (e: DomainEvent) => {
      const d = e.data as Record<string, string | number | boolean | null | undefined>;
      const loc = (id: unknown): string => (typeof id === 'string' ? t(`loc.${id}.name`) : t('map.road'));
      const kind = (k: unknown): string => (typeof k === 'string' ? t(`kindOne.${k}`) : '');
      const params = {
        location: loc(d.locationId),
        from: loc(d.from),
        kind: kind(d.kind),
        winner: kind(d.winner),
        loser: kind(d.loser),
        previous: kind(d.previous),
        action: typeof d.action === 'string' ? t(`action.${d.action}`) : '',
        enemy: typeof d.enemy === 'string' ? t(`enemies.${d.enemy}`) : '',
        cause: typeof d.cause === 'string' ? t(`deathCause.${d.cause.split(':')[0]}`) : '',
        level: d.level,
        food: d.food,
        hours: d.hours,
        // Developer tools (DevAdjusted).
        stat: typeof d.stat === 'string' ? t(`stat.${d.stat}.name`) : '',
        item: typeof d.itemId === 'string' ? t(`items.${d.itemId}.name`) : '',
        before: d.before,
        after: d.after,
        qty: d.qty,
        minutes: d.minutes,
        value: d.value,
      };
      let key = e.type;
      if (e.type === 'DayNightChanged') key += d.night ? '_night' : '_day';
      else if (e.type === 'LocationControlChanged') key += d.by ? '_taken' : '_free';
      else if (e.type === 'SkirmishResolved') key += d.destroyed ? '_destroyed' : '_retreat';
      else if (e.type === 'CampBroken') key += d.reason === 'done' ? '_done' : '_broken';
      else if (e.type === 'PlayerEncounter') key += d.kind === 'allies' ? '_friendly' : d.camp ? '_camp' : '';
      else if (e.type === 'GroupArrivedAtPlayer') key += d.friendly ? '_allies' : d.standoff ? '_standoff' : d.onMap ? '_map' : d.arrivedBy === 'player' ? '_player' : '_unit';
      else if (e.type === 'StandoffTalk') key += `_${String(d.degree)}`;
      else if (e.type === 'EncounterResolved') key += `_${String(d.result)}`;
      else if (e.type === 'DevAdjusted') key += `_${String(d.what)}`;
      else if (e.type === 'TimeSkipped') key += `_${String(d.reason)}`;
      else if (e.type === 'ActionInterrupted') key += d.reason === 'encounter' || d.reason === 'attack' ? '_danger' : '';
      return t(`events.${key}`, { ...params, defaultValue: '' });
    },
    [t],
  );
}

export function useErrorText(): (code: string, params?: Record<string, unknown>) => string {
  const { t } = useTranslation();
  return useCallback((code: string, params: Record<string, unknown> = {}) => t(`errors.${code}`, { ...params, defaultValue: t('errors.generic', { code }) }), [t]);
}

export interface RouteInfo {
  nodes: string[];
  hours: number;
}

/** Fastest route by road hours between two locations (same rule as the server uses). */
export function findRoute(content: ContentView, from: string, to: string): RouteInfo | null {
  if (from === to) return { nodes: [from], hours: 0 };
  const dist = new Map<string, number>([[from, 0]]);
  const prev = new Map<string, string>();
  const open = new Set<string>([from]);
  while (open.size) {
    let cur = '';
    let best = Infinity;
    for (const id of open) {
      const d = dist.get(id) ?? Infinity;
      if (d < best || (d === best && id < cur)) {
        best = d;
        cur = id;
      }
    }
    open.delete(cur);
    if (cur === to) break;
    for (const l of content.links) {
      const next = l.a === cur ? l.b : l.b === cur ? l.a : null;
      if (!next) continue;
      const nd = best + l.hours;
      if (nd < (dist.get(next) ?? Infinity)) {
        dist.set(next, nd);
        prev.set(next, cur);
        open.add(next);
      }
    }
  }
  if (!prev.has(to)) return null;
  const nodes = [to];
  while (nodes[0] !== from) nodes.unshift(prev.get(nodes[0]) as string);
  return { nodes, hours: dist.get(to) ?? 0 };
}

export const roadKey = (a: string, b: string): string => [a, b].sort().join('~');

/** Picks the text of the current language from a `{ uk, en }` pair of the server content (classes, bestiary). */
export function useLocalText(): (text: { uk: string; en: string } | undefined) => string {
  const { i18n } = useTranslation();
  const lang = i18n.language.startsWith('uk') ? 'uk' : 'en';
  return useCallback((text) => (text ? text[lang] : ''), [lang]);
}
