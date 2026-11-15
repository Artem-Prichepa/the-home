import type { Content, EdgePos, LinkDef } from './types';

export interface Point {
  x: number;
  y: number;
}

export interface Neighbor {
  to: string;
  hours: number;
  distance: number;
}

/** Road graph of the map plus geometry helpers (positions are in map units: percent * unitsPerPercent). */
export class Graph {
  private readonly adj = new Map<string, Neighbor[]>();
  private readonly pos = new Map<string, Point>();
  private readonly hopCache = new Map<string, Map<string, number>>();
  readonly hubs: string[];

  constructor(content: Content) {
    const k = content.balance.map.unitsPerPercent;
    for (const l of content.locationList) {
      this.adj.set(l.id, []);
      this.pos.set(l.id, { x: l.x * k, y: l.y * k });
    }
    for (const l of content.links) {
      this.adj.get(l.a)?.push({ to: l.b, hours: l.hours, distance: l.distance });
      this.adj.get(l.b)?.push({ to: l.a, hours: l.hours, distance: l.distance });
    }
    this.hubs = content.locationList.filter((l) => l.kind === 'hub').map((l) => l.id);
  }

  neighbors(id: string): Neighbor[] {
    return this.adj.get(id) ?? [];
  }

  isAdjacent(a: string, b: string): boolean {
    return this.neighbors(a).some((n) => n.to === b);
  }

  hours(a: string, b: string): number {
    const n = this.neighbors(a).find((x) => x.to === b);
    if (!n) throw new Error(`No road ${a}-${b}`);
    return n.hours;
  }

  position(id: string): Point {
    const p = this.pos.get(id);
    if (!p) throw new Error(`Unknown location ${id}`);
    return p;
  }

  /** Number of road transitions from `from` to every reachable location (BFS). */
  hopsFrom(from: string): Map<string, number> {
    const cached = this.hopCache.get(from);
    if (cached) return cached;
    const dist = new Map<string, number>([[from, 0]]);
    const queue = [from];
    while (queue.length) {
      const cur = queue.shift() as string;
      for (const n of this.neighbors(cur)) {
        if (!dist.has(n.to)) {
          dist.set(n.to, (dist.get(cur) ?? 0) + 1);
          queue.push(n.to);
        }
      }
    }
    this.hopCache.set(from, dist);
    return dist;
  }

  hops(a: string, b: string): number {
    return this.hopsFrom(a).get(b) ?? Infinity;
  }

  /** Fastest route by road hours (Dijkstra). `avoid` nodes are never entered. Returns nodes including both ends. */
  path(from: string, to: string, avoid: ReadonlySet<string> = new Set()): string[] | null {
    if (from === to) return [from];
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
      for (const n of this.neighbors(cur)) {
        if (avoid.has(n.to) && n.to !== to) continue;
        const nd = best + n.hours;
        if (nd < (dist.get(n.to) ?? Infinity)) {
          dist.set(n.to, nd);
          prev.set(n.to, cur);
          open.add(n.to);
        }
      }
    }
    if (!prev.has(to)) return null;
    const route = [to];
    while (route[0] !== from) route.unshift(prev.get(route[0]) as string);
    return route;
  }

  routeHours(route: string[]): number {
    let total = 0;
    for (let i = 0; i + 1 < route.length; i++) total += this.hours(route[i], route[i + 1]);
    return total;
  }

  /** Position of something travelling along an edge. */
  edgePoint(edge: EdgePos): Point {
    const a = this.position(edge.from);
    const b = this.position(edge.to);
    const t = edge.total > 0 ? Math.min(1, Math.max(0, edge.elapsed / edge.total)) : 0;
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  }
}

const graphs = new WeakMap<Content, Graph>();

export function graphOf(content: Content): Graph {
  let g = graphs.get(content);
  if (!g) {
    g = new Graph(content);
    graphs.set(content, g);
  }
  return g;
}

export const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Intersection of the segment p1-p2 with a circle. Returns the [t0, t1] interval (0..1 along the segment)
 * that lies inside the circle, or null when the road does not cross the zone.
 */
export function segmentCircle(p1: Point, p2: Point, c: Point, r: number): [number, number] | null {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const fx = p1.x - c.x;
  const fy = p1.y - c.y;
  const a = dx * dx + dy * dy;
  if (a === 0) return Math.hypot(fx, fy) <= r ? [0, 1] : null;
  const b = 2 * (fx * dx + fy * dy);
  const cc = fx * fx + fy * fy - r * r;
  const disc = b * b - 4 * a * cc;
  if (disc < 0) return null;
  const sq = Math.sqrt(disc);
  const t0 = Math.max(0, (-b - sq) / (2 * a));
  const t1 = Math.min(1, (-b + sq) / (2 * a));
  return t0 < t1 ? [t0, t1] : null;
}

export const linkKey = (l: Pick<LinkDef, 'a' | 'b'>): string => [l.a, l.b].sort().join('~');
