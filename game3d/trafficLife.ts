/** What makes the ambient ships look alive and easy to find (M6 I2), all pure: how far a far ship is blown up so it keeps a
 *  readable size on screen, the formation of a convoy and its escort, a ring of the last places of each ship (its engine
 *  trail, filled in place, nothing made per frame), and the dock timetable (who goes into the slot when, one at a time). */

/** A ship is drawn at least MIN_ROWS rows tall (its length on the scene grid) until a blow-up of MAX_BOOST would not be
 *  enough, then it is the painter's bright speck. */
export const MIN_ROWS = 3, MAX_BOOST = 6;

/** The factor by which a hull of `length` at `dist` is enlarged so it is at least MIN_ROWS rows long (1 when it already is). */
export function sizeBoost(length: number, dist: number, rows: number, tanY: number): number {
  const px = length * rows / (Math.max(dist, 1) * 2 * tanY);
  return px >= MIN_ROWS ? 1 : Math.min(MAX_BOOST, MIN_ROWS / Math.max(px, 1e-6));
}

/** Seconds between two ships going into the slot (and a convoy's spacing: each hauler this far behind the last). */
export const DOCK_GAP = 24;
/** A patrol wingman flies this many seconds behind its leader (about four hull lengths at a patrol's speed). */
export const WING_LAG = 1.2;
/** On the bay's loop, flown slower at its ends, the wingman keeps farther back. */
export const BAY_LAG = 1.6;

export interface Form { lag: number; side: number; lift: number }
/** Where a convoy's ship holds, in time behind the leader and to the side and above its lane (units). `n` 0 is the
 *  leader, 1 and 2 the haulers behind (an echelon), the escort flies ahead and wide. */
export function convoyForm(n: number, out: Form): Form {
  out.lag = n * DOCK_GAP; out.side = n === 0 ? 0 : n % 2 === 1 ? 500 : -500; out.lift = n === 0 ? 0 : 60 * n;
  return out;
}
export function escortForm(out: Form): Form { out.lag = -DOCK_GAP / 2; out.side = 900; out.lift = 150; return out; }
/** A patrol's wingman: a little behind and beside its leader. */
export function wingForm(out: Form): Form { out.lag = WING_LAG; out.side = 320; out.lift = 0; return out; }

/** The most a ship leans into a turn, radians. */
export const TRAFFIC_BANK = 0.75;

/** How many positions a ship's trail keeps, and the clock seconds between them. */
export const TRAIL_N = 14, TRAIL_DT = 1.3;

/** The last TRAIL_N places of every slot, a ring in fixed arrays. */
export class Trails {
  readonly pts: Float64Array;
  private readonly head: Uint8Array; private readonly len: Uint8Array; private readonly last: Float64Array;
  constructor(readonly slots: number) {
    this.pts = new Float64Array(slots * TRAIL_N * 3); this.head = new Uint8Array(slots); this.len = new Uint8Array(slots); this.last = new Float64Array(slots);
  }
  reset(k: number): void { this.head[k] = 0; this.len[k] = 0; }
  resetAll(): void { this.head.fill(0); this.len.fill(0); }
  count(k: number): number { return this.len[k]; }
  /** Notes the place at clock `t`, if TRAIL_DT has passed since the last. A clock gone back starts the trail again. */
  push(k: number, t: number, x: number, y: number, z: number): boolean {
    if (this.len[k] > 0) {
      const dt = t - this.last[k];
      if (dt < 0) this.reset(k); else if (dt < TRAIL_DT - 1e-9) return false;
    }
    const h = this.head[k], o = (k * TRAIL_N + h) * 3;
    this.pts[o] = x; this.pts[o + 1] = y; this.pts[o + 2] = z;
    this.head[k] = (h + 1) % TRAIL_N; if (this.len[k] < TRAIL_N) this.len[k]++;
    this.last[k] = t;
    return true;
  }
  /** Offset into `pts` of the i-th newest place of slot k (0 newest), or -1 when there is none. */
  at(k: number, i: number): number {
    if (i >= this.len[k]) return -1;
    return (k * TRAIL_N + ((this.head[k] - 1 - i + 2 * TRAIL_N) % TRAIL_N)) * 3;
  }
}

/** One thing to put on the dock timetable: when it would like to go in, the offsets of its events from that time (a convoy
 *  goes in one after another), and how many times a period it comes round (a shuttle's short cycle). */
export interface DockItem { pref: number; offsets: readonly number[]; times: number }

const circ = (a: number, b: number, P: number): number => { const d = (((a - b) % P) + P) % P; return Math.min(d, P - d); };

/** The time (0..P) each item's first event takes, so that no two docking events anywhere on the timetable are nearer than
 *  `gap` seconds (apart, in the worst case, from what the period leaves). Deterministic: the items are placed in order, each
 *  at its preferred time or the next free one after it. */
export function placeDocks(P: number, items: readonly DockItem[], gap = DOCK_GAP): number[] {
  const taken: number[] = [], out: number[] = [], step = gap / 4;
  for (const it of items) {
    const evs = (base: number): number[] => { const e: number[] = []; for (let j = 0; j < it.times; j++) for (const o of it.offsets) e.push(base + o + j * P / it.times); return e; };
    let best = it.pref, ok = false;
    for (let m = 0; m * step < P && !ok; m++) {
      const base = it.pref + m * step, e = evs(base);
      ok = e.every(x => taken.every(y => circ(x, y, P) >= gap * 0.9)) && e.every((x, i) => e.every((y, j) => i === j || circ(x, y, P) >= gap * 0.45));
      if (ok) best = base;
    }
    out.push(best);
    for (const x of evs(best)) taken.push(x);
  }
  return out;
}
