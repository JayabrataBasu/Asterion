/** The galaxy chart's route planning, filters and keys (blueprint A6, M5b F6): the jump range filter, the cheapest
 *  multi-hop route over known systems by fuel, the four filters, cycling through the known systems and the key map.
 *  Pure: no DOM, no graphics; made when a key is pressed, never per frame. */
import { Galaxy } from '../src/sim/galaxy';

/** What a route needs of a system and of the chart. */
export interface RouteNode { readonly id: number; readonly fog: number; readonly x: number; readonly y: number }
export interface RouteWorld { readonly systems: readonly RouteNode[]; readonly current: number; readonly range: number; readonly fuel: number; readonly burn?: number }

/** The Wren's burn factor (src/sim/ships.ts fuelBurn), used when a chart does not say. */
export const DEFAULT_BURN = 0.25;

export type Filter = 'all' | 'stations' | 'unvisited' | 'danger';
export const FILTERS: readonly Filter[] = ['all', 'stations', 'unvisited', 'danger'];
export const FILTER_LABEL: Readonly<Record<Filter, string>> = { all: 'ALL', stations: 'STATIONS', unvisited: 'UNVISITED', danger: 'DANGER' };

/** What a filter needs to know of a system. */
export interface Filterable { readonly fog: number; readonly station: string; readonly piracy: number; readonly hazards: number }
/** Piracy at or over this (or a hazard known there) is danger. */
export const DANGER_AT = 0.5;
export const isDanger = (s: Pick<Filterable, 'piracy' | 'hazards'>): boolean => s.piracy >= DANGER_AT || s.hazards > 0;

/** Whether a system shows under a filter. Unknown systems (no fix) never do. */
export function passes(f: Filter, s: Filterable): boolean {
  if (s.fog === 0) return false;
  switch (f) {
    case 'stations': return s.station !== '';
    case 'unvisited': return s.fog !== 2;
    case 'danger': return isDanger(s);
    default: return true;
  }
}

/** The jump range filter: the systems with a fix that can be jumped to from the current one (in range; fuel not counted). */
export function reachable(w: RouteWorld, id: number): boolean {
  const a = w.systems[w.current], b = w.systems[id];
  return !!a && !!b && id !== w.current && b.fog > 0 && Math.hypot(a.x - b.x, a.y - b.y) <= w.range;
}

export interface Hop { readonly from: number; readonly to: number; readonly dist: number; readonly cost: number }
export interface Route {
  /** The systems from the current one to the destination, both included. */
  readonly path: readonly number[];
  readonly hops: readonly Hop[];
  /** Total fuel and total light-years. */
  readonly fuel: number; readonly dist: number;
  /** The tank holds the whole route; else the first hop that it cannot pay (index), or -1. */
  readonly enough: boolean; readonly short: number;
}

/** The cheapest route (by fuel, then by hops) from the current system to `to` over systems with a fix, each hop within
 *  range; null when there is none, or `to` is the current system or has no fix. */
export function planRoute(w: RouteWorld, to: number): Route | null {
  const n = w.systems.length, from = w.current, burn = w.burn ?? DEFAULT_BURN;
  if (to === from || !w.systems[to] || !w.systems[from] || w.systems[to].fog === 0) return null;
  const cost = new Float64Array(n).fill(Infinity), hops = new Int32Array(n), prev = new Int32Array(n).fill(-1), done = new Uint8Array(n);
  cost[from] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!done[i] && cost[i] < Infinity && (u < 0 || cost[i] < cost[u])) u = i;
    if (u < 0 || u === to) break;
    done[u] = 1;
    const a = w.systems[u];
    for (let v = 0; v < n; v++) {
      const b = w.systems[v];
      if (done[v] || b.fog === 0) continue;
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d > w.range) continue;
      const c = cost[u] + Galaxy.jumpFuel(d, burn), h = hops[u] + 1;
      if (c < cost[v] || (c === cost[v] && h < hops[v])) { cost[v] = c; hops[v] = h; prev[v] = u; }
    }
  }
  if (prev[to] < 0) return null;
  const path: number[] = [];
  for (let at = to; at >= 0; at = prev[at]) path.push(at);
  path.reverse();
  const list: Hop[] = [];
  let fuel = 0, dist = 0, short = -1, left = w.fuel;
  for (let i = 1; i < path.length; i++) {
    const a = w.systems[path[i - 1]], b = w.systems[path[i]], d = Math.hypot(a.x - b.x, a.y - b.y), c = Galaxy.jumpFuel(d, burn);
    list.push({ from: path[i - 1], to: path[i], dist: d, cost: c });
    fuel += c; dist += d;
    if (short < 0 && c > left) short = i - 1;
    left -= c;
  }
  return { path, hops: list, fuel, dist, enough: short < 0, short };
}

/** The next (`dir` 1) or previous (-1) system with a fix that passes the filter, by id, wrapping; `from` when none does. */
export function cycle(systems: readonly Filterable[], from: number, dir: 1 | -1, f: Filter): number {
  const n = systems.length;
  for (let k = 1; k <= n; k++) {
    const i = (((from + dir * k) % n) + n) % n;
    if (i !== from && passes(f, systems[i])) return i;
  }
  return from;
}

// ------------------------------------------------------------------ keys

export type ChartAct =
  | { readonly t: 'filter'; readonly f: Filter }
  | { readonly t: 'cycle'; readonly dir: 1 | -1 }
  | { readonly t: 'route' } | { readonly t: 'go' } | { readonly t: 'home' };

/** The chart's own keys (KeyboardEvent.code): 1-4 the filters, N and P the next and previous known system, R plots the
 *  route to the selected system (again: clears it), G confirms it (the first hop begins), H selects the current system.
 *  The arrows, Enter, Esc, M and Tab are the panels' and the page's. */
export function chartKeyOf(code: string): ChartAct | null {
  const m = /^(?:Digit|Numpad)([1-4])$/.exec(code);
  if (m) return { t: 'filter', f: FILTERS[Number(m[1]) - 1] };
  switch (code) {
    case 'KeyN': return { t: 'cycle', dir: 1 };
    case 'KeyP': return { t: 'cycle', dir: -1 };
    case 'KeyR': return { t: 'route' };
    case 'KeyG': return { t: 'go' };
    case 'Home': return { t: 'home' };
    default: return null;
  }
}
