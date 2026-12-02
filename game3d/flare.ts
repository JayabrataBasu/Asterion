/** The engine flare: how far out it is, eased toward how hard the engines burn, and how it swishes: it trails behind
 *  the way the tail swings, the tip later than the root, and swings back once when the turn ends. */
import { type Quat, qIdentity } from './math';

/** 0 coasting, 1 thrust, 2 boost or cruise. */
export type Burn = 0 | 1 | 2;
/** Flare level for each burn, as the 2D game has them: the engine is never fully dark. */
export const FLARE_LEVEL: readonly [number, number, number] = [0.25, 0.9, 1.35];
/** Length behind the engines at level 1, in ship units. */
export const FLARE_LENGTH = 9;
const RATE = 14; // per second

export interface Flare { level: number; boost: boolean }

export const newFlare = (): Flare => ({ level: FLARE_LEVEL[0], boost: false });

export function easeFlare(f: Flare, burn: Burn, dt: number): void {
  f.level += (FLARE_LEVEL[burn] - f.level) * (1 - Math.exp(-RATE * Math.max(0, dt)));
  f.boost = burn === 2;
}

// ------------------------------------------------------------------ swish

/** Cross sections along the flame mesh, ring 0 at the engine exits, the last at the end of its fading tail. */
export const FLARE_RINGS = 8;
/** Length of flame and tail together at level 1, in ship units. */
export const FLARE_REACH = FLARE_LENGTH * 1.35;
const SWING = 11;    // the most the tail tip trails, in ship units
const SOFT = 1.4;    // rad/s of turn that gives three quarters of that: gentle turns show too
const TWIST = 0.16;  // radians the tail tip winds per rad/s of roll
const ROOT = 0.08;   // the root's share of the tip's swing: the nozzles give a little
const DAMP = 0.45, MAX_RATE = 4, JUMP_S = 0.25, STILL = 1e-3, SUB = 1 / 240;

/** Per ring: how far the flame is off its straight line (ship units, across and up) and how far it is wound. */
export interface Swish {
  x: Float64Array; y: Float64Array; twist: Float64Array;
  vx: Float64Array; vy: Float64Array; vt: Float64Array;
  prev: Quat; seen: boolean;
}
export function newSwish(): Swish {
  const a = (): Float64Array => new Float64Array(FLARE_RINGS);
  return { x: a(), y: a(), twist: a(), vx: a(), vy: a(), vt: a(), prev: qIdentity(), seen: false };
}
/** Straight again, and the next orientation seen counts as no turn. */
export function resetSwish(s: Swish): void {
  s.x.fill(0); s.y.fill(0); s.twist.fill(0); s.vx.fill(0); s.vy.fill(0); s.vt.fill(0); s.seen = false;
}

const rateOf = (v: number): number => (Math.abs(v) < STILL ? 0 : Math.max(-MAX_RATE, Math.min(MAX_RATE, v)));

function spring(p: Float64Array, v: Float64Array, i: number, target: number, w: number, h: number): void {
  v[i] += (w * w * (target - p[i]) - 2 * DAMP * w * v[i]) * h;
  p[i] += v[i] * h;
  if (target === 0 && Math.abs(p[i]) < STILL && Math.abs(v[i]) < STILL * w) p[i] = v[i] = 0;
}

/** `q`: the ship as drawn now; `dt`: the time since it was last drawn. 0 moves nothing; a long gap counts as no turn. */
export function stepSwish(s: Swish, q: Quat, dt: number): void {
  if (!(dt > 0)) return;
  let wx = 0, wy = 0, wz = 0; // turn rate about the ship's own axes
  if (s.seen && dt <= JUMP_S) {
    const a = s.prev, k = (a.w * q.w + a.x * q.x + a.y * q.y + a.z * q.z < 0 ? -2 : 2) / dt;
    wx = rateOf(k * (a.w * q.x - a.x * q.w - a.y * q.z + a.z * q.y));
    wy = rateOf(k * (a.w * q.y - a.y * q.w - a.z * q.x + a.x * q.z));
    wz = rateOf(k * (a.w * q.z - a.z * q.w - a.x * q.y + a.y * q.x));
  }
  s.prev.x = q.x; s.prev.y = q.y; s.prev.z = q.z; s.prev.w = q.w; s.seen = true;
  const n = Math.ceil(Math.min(dt, JUMP_S) / SUB), h = Math.min(dt, JUMP_S) / n;
  for (let r = 0; r < FLARE_RINGS; r++) {
    const u = r / (FLARE_RINGS - 1), share = ROOT + (1 - ROOT) * u ** 1.4, w = 20 - 12 * u;
    // the tail (+z) moves at (wy, -wx): the flame is left behind the other way
    const tx = -Math.tanh(wy / SOFT) * SWING * share || 0, ty = Math.tanh(wx / SOFT) * SWING * share || 0;
    const tt = -wz * TWIST * u || 0;
    for (let i = 0; i < n; i++) {
      spring(s.x, s.vx, r, tx, w, h); spring(s.y, s.vy, r, ty, w, h); spring(s.twist, s.vt, r, tt, w, h);
    }
  }
}

/** Writes the flame mesh's corners (`base`, z 0..1 along the flame) swished into `out`. A short flame bends less. */
export function bendFlame(out: Float32Array, base: Float32Array, s: Swish, level: number): void {
  const k = 0.35 + 0.65 * Math.min(1, level);
  for (let i = 0; i < base.length; i += 3) {
    const r = Math.round(base[i + 2] * (FLARE_RINGS - 1)), x = base[i], y = base[i + 1];
    const c = Math.cos(s.twist[r] * k), n = Math.sin(s.twist[r] * k);
    out[i] = x * c - y * n + s.x[r] * k; out[i + 1] = x * n + y * c + s.y[r] * k; out[i + 2] = base[i + 2];
  }
}
