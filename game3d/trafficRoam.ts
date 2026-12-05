/** Roaming routes for the ambient ships (M6 J2): a path of 2 to MAXW waypoints with a speed of its own on each leg, gentle
 *  curves through them (a cubic per leg whose ends share the neighbours' tangent), an ease out of and into a stop, and a
 *  pause (in the open, or hidden: "left the system by the far edge or a wormhole") at either end. Two kinds, both a pure
 *  function of the Voyage clock and the route (nothing random is held, nothing allocated per call):
 *   - a loop (`once` false): out along the legs, wait, and back the same way, round and round; the clock plus `phase`
 *     picks where in it a ship is, so ships that share a route are not in step;
 *   - a visit (`once` true, M6 J2 "locals"): a route flown once during [t0, t0 + life], dropping out of cruise at its start
 *     and back into it at its end from `gap` units off along its line (as trafficPass.ts's fly-bys), so a ship is never
 *     made out of nothing near the pilot. `latchLocal` fixes its waypoints round the pilot's place when its window opens. */
import type { Vec3 } from './math';

/** Most waypoints of a route: a circuit that circles a world for laps takes 8 a lap. */
export const MAXW = 40;
/** A visit's length (s), how many are out together, the cruise-in/out time and the distance it starts and ends from. */
export const LOCAL_LIFE = 120, LOCAL_SLOTS = 4, LOCAL_WARP = 14, LOCAL_GAP = 32_000;

export interface Wander {
  /** Waypoints in use. */
  n: number;
  readonly p: Float64Array;
  /** Unit tangents at the waypoints. */
  readonly tg: Float64Array;
  /** Per leg: its straight length, its time (s) and its speed (units a second, loops: sets T). */
  readonly L: Float64Array; readonly T: Float64Array; readonly spd: Float64Array;
  /** A circuit (closed): the last waypoint leads back to the first, and the ship waits `dw[i]` s at waypoint i before each leg. */
  readonly dw: Float64Array; closed: boolean;
  /** Loops: waits at the two ends (s) and whether the ship is out of the system (hidden) during it; the clock offset. */
  pauseA: number; pauseB: number; hidA: boolean; hidB: boolean; phase: number; period: number;
  /** Visits: the route is flown once from t0 for life seconds; `id` the window that set it (-1e9 none), `on` it is set. */
  once: boolean; t0: number; life: number; id: number; on: boolean;
}

export const newWander = (): Wander => ({
  n: 0, p: new Float64Array(3 * MAXW), tg: new Float64Array(3 * MAXW), L: new Float64Array(MAXW), T: new Float64Array(MAXW), spd: new Float64Array(MAXW), dw: new Float64Array(MAXW), closed: false,
  pauseA: 0, pauseB: 0, hidA: false, hidB: false, phase: 0, period: 1, once: false, t0: 0, life: LOCAL_LIFE, id: -1e9, on: false,
});

/** Sets the tangents and leg lengths of the waypoints already in `p` (n of them). */
function shape(w: Wander): void {
  const n = w.n, p = w.p, tg = w.tg;
  const nl = w.closed ? n : n - 1;
  for (let i = 0; i < nl; i++) { const j = 3 * ((i + 1) % n); w.L[i] = Math.hypot(p[j] - p[3 * i], p[j + 1] - p[3 * i + 1], p[j + 2] - p[3 * i + 2]) || 1; }
  for (let i = 0; i < n; i++) {
    const a = w.closed ? (i + n - 1) % n : Math.max(0, i - 1), b = w.closed ? (i + 1) % n : Math.min(n - 1, i + 1);
    let x = p[3 * b] - p[3 * a], y = p[3 * b + 1] - p[3 * a + 1], z = p[3 * b + 2] - p[3 * a + 2];
    const l = Math.hypot(x, y, z) || 1; x /= l; y /= l; z /= l;
    tg[3 * i] = x; tg[3 * i + 1] = y; tg[3 * i + 2] = z;
  }
}

/** A loop's timing from its speeds: each leg takes (its length x 1.1 for the curve) / its speed; the whole round. */
export function finishLoop(w: Wander): void {
  w.closed = false; shape(w);
  let s = 0;
  for (let i = 0; i < w.n - 1; i++) { w.T[i] = Math.max(8, w.L[i] * 1.1 / Math.max(10, w.spd[i])); s += w.T[i]; }
  w.period = 2 * s + w.pauseA + w.pauseB; w.once = false; w.on = true;
}

/** A circuit's timing: legs as a loop's, the waits `dw` at each waypoint added to the round. */
export function finishCircuit(w: Wander): void {
  w.closed = true; shape(w);
  let s = 0;
  for (let i = 0; i < w.n; i++) { w.T[i] = Math.max(6, w.L[i] * 1.05 / Math.max(10, w.spd[i])); s += w.T[i] + w.dw[i]; }
  w.period = s; w.once = false; w.on = true; w.pauseA = w.pauseB = 0;
}

/** A visit's timing: the legs share `life` seconds in proportion to length / speed factor `spd[i]` (relative speeds). */
export function finishVisit(w: Wander, t0: number): void {
  w.closed = false; shape(w);
  let s = 0;
  for (let i = 0; i < w.n - 1; i++) s += w.L[i] / w.spd[i];
  for (let i = 0; i < w.n - 1; i++) w.T[i] = w.life * (w.L[i] / w.spd[i]) / s;
  w.once = true; w.t0 = t0; w.on = true; w.pauseA = w.pauseB = 0;
}

const ease = (u: number, ein: boolean, eout: boolean, o: { s: number; ds: number }): void => {
  if (ein && eout) { o.s = u * u * (3 - 2 * u); o.ds = 6 * u * (1 - u); }
  else if (ein) { o.s = u * u * (2 - u); o.ds = u * (4 - 3 * u); }
  else if (eout) { const v = 1 - u; o.s = 1 - v * v * (2 - v); o.ds = v * (4 - 3 * v); }
  else { o.s = u; o.ds = 1; }
};
const E = { s: 0, ds: 1 };
/** Point and (unnormalised) derivative of leg `i` at s, into `q` (x y z dx dy dz). */
const Q = new Float64Array(6);
function leg(w: Wander, i: number, s: number): void {
  const p = w.p, tg = w.tg, k = w.L[i] * 0.34, a = 3 * i, b = 3 * ((i + 1) % w.n);
  const x1 = p[a] + tg[a] * k, y1 = p[a + 1] + tg[a + 1] * k, z1 = p[a + 2] + tg[a + 2] * k;
  const x2 = p[b] - tg[b] * k, y2 = p[b + 1] - tg[b + 1] * k, z2 = p[b + 2] - tg[b + 2] * k;
  const q = 1 - s, c0 = q * q * q, c1 = 3 * q * q * s, c2 = 3 * q * s * s, c3 = s * s * s;
  Q[0] = c0 * p[a] + c1 * x1 + c2 * x2 + c3 * p[b]; Q[1] = c0 * p[a + 1] + c1 * y1 + c2 * y2 + c3 * p[b + 1]; Q[2] = c0 * p[a + 2] + c1 * z1 + c2 * z2 + c3 * p[b + 2];
  const d0 = 3 * q * q, d1 = 6 * q * s, d2 = 3 * s * s;
  Q[3] = d0 * (x1 - p[a]) + d1 * (x2 - x1) + d2 * (p[b] - x2); Q[4] = d0 * (y1 - p[a + 1]) + d1 * (y2 - y1) + d2 * (p[b + 1] - y2); Q[5] = d0 * (z1 - p[a + 2]) + d1 * (z2 - z1) + d2 * (p[b + 2] - z2);
}

export interface PoseLike { x: number; y: number; z: number; fx: number; fy: number; fz: number; speed: number; state: 0 | 1 | 2; launch: number }

/** Flies leg `i` at fraction `u` of its time, forwards or back, eased; into `out` (place, heading, speed). */
function fly(w: Wander, i: number, u: number, back: boolean, ein: boolean, eout: boolean, out: PoseLike): void {
  ease(Math.max(0, Math.min(1, u)), ein, eout, E);
  leg(w, i, back ? 1 - E.s : E.s);
  const l = Math.hypot(Q[3], Q[4], Q[5]) || 1, sg = back ? -1 : 1;
  out.x = Q[0]; out.y = Q[1]; out.z = Q[2]; out.fx = sg * Q[3] / l; out.fy = sg * Q[4] / l; out.fz = sg * Q[5] / l;
  out.speed = l * E.ds / w.T[i]; out.state = 1;
}

/** Waiting at waypoint `at` (0 the first, else the last): hidden, or turning round on the spot from the arrival heading to the departure. */
function stop(w: Wander, at: number, frac: number, hidden: boolean, out: PoseLike): 0 | 1 | 2 {
  const k = 3 * at, sg = at === 0 ? 1 : -1;
  const dx = sg * w.tg[k], dy = sg * w.tg[k + 1], dz = sg * w.tg[k + 2];   // the way it leaves
  out.x = w.p[k]; out.y = w.p[k + 1]; out.z = w.p[k + 2]; out.speed = 0;
  if (hidden) { out.fx = dx; out.fy = dy; out.fz = dz; out.state = 0; return 0; }
  const sx = dz, sz = -dx, sl = Math.hypot(sx, sz) || 1, th = Math.max(0, Math.min(1, frac)), a = th * th * (3 - 2 * th) * Math.PI, c = Math.cos(a), s = Math.sin(a);
  out.fx = -dx * c + (sx / sl) * s; out.fy = -dy * c; out.fz = -dz * c + (sz / sl) * s; out.state = 2;
  return 2;
}

/** A route's place at clock `t`: false when the ship is out of the system or its visit is not on. Allocates nothing. */
export function wanderPose(w: Wander, t: number, out: PoseLike): boolean {
  out.launch = -1;
  if (!w.on) { out.state = 0; return false; }
  const nl = w.n - 1;
  if (w.once) {
    const tau = t - w.t0;
    if (tau < 0 || tau > w.life) { out.state = 0; return false; }
    let u = tau, i = 0;
    while (i < nl - 1 && u > w.T[i]) { u -= w.T[i]; i++; }
    fly(w, i, u / w.T[i], false, false, false, out);
    // out of cruise at the start and back into it at the end, along the route's own line
    const W = LOCAL_WARP;
    if (tau < W) {
      const g = 1 - tau / W, k = LOCAL_GAP * g * g * g;
      out.x -= w.tg[0] * k; out.y -= w.tg[1] * k; out.z -= w.tg[2] * k; out.speed += 3 * LOCAL_GAP * g * g / W;
    } else if (tau > w.life - W) {
      const g = (tau - (w.life - W)) / W, k = LOCAL_GAP * g * g * g, e = 3 * (nl + 0);
      out.x += w.tg[e] * k; out.y += w.tg[e + 1] * k; out.z += w.tg[e + 2] * k; out.speed += 3 * LOCAL_GAP * g * g / W;
    }
    if (tau >= W && tau < W + 3) out.launch = tau - W;
    return true;
  }
  if (w.closed) {
    let u = (((t + w.phase) % w.period) + w.period) % w.period;
    for (let i = 0; i < w.n; i++) {
      const d = w.dw[i], prev = (i + w.n - 1) % w.n;
      if (u < d) { const k = 3 * i; out.x = w.p[k]; out.y = w.p[k + 1]; out.z = w.p[k + 2]; out.fx = w.tg[k]; out.fy = w.tg[k + 1]; out.fz = w.tg[k + 2]; out.speed = 0; out.state = 2; return true; }
      u -= d;
      if (u < w.T[i]) { fly(w, i, u / w.T[i], false, d > 0, w.dw[(i + 1) % w.n] > 0, out); if (d > 0 && u < 4) out.launch = u; return true; }
      u -= w.T[i]; void prev;
    }
    return true;
  }
  let u = (((t + w.phase) % w.period) + w.period) % w.period, sum = 0;
  for (let i = 0; i < nl; i++) sum += w.T[i];
  const pA = w.pauseA, pB = w.pauseB;
  if (u < pA) return stop(w, 0, u / (pA || 1), w.hidA, out) !== 0;
  u -= pA;
  if (u < sum) {
    let i = 0; while (i < nl - 1 && u > w.T[i]) { u -= w.T[i]; i++; }
    fly(w, i, u / w.T[i], false, i === 0 && pA > 0, i === nl - 1 && pB > 0, out);
    if (i === 0 && u < 4 && pA > 0) out.launch = u;
    return true;
  }
  u -= sum;
  if (u < pB) return stop(w, nl, u / (pB || 1), w.hidB, out) !== 0;
  u -= pB;
  let i = nl - 1; while (i > 0 && u > w.T[i]) { u -= w.T[i]; i--; }
  fly(w, i, u / w.T[i], true, i === nl - 1 && pB > 0, i === 0 && pA > 0, out);
  if (i === nl - 1 && u < 4 && pB > 0) out.launch = u;
  return true;
}

// ------------------------------------------------------------------ visits round the pilot

/** A visit's schedule: slot j's n-th window opens at `localStart(n, j, seed)`; the windows of one slot follow on from each other. */
export const localShift = (seed: number, j: number): number => hash(seed, j, 77) * (LOCAL_LIFE / LOCAL_SLOTS);
export const localStart = (n: number, j: number, seed: number): number => n * LOCAL_LIFE + j * (LOCAL_LIFE / LOCAL_SLOTS) + localShift(seed, j);
/** The window of slot j that is on at clock `t` (negative windows are fine: a clock of 0 is part-way through one). */
export const localWindow = (t: number, seed: number, j: number): number => Math.floor((t - j * (LOCAL_LIFE / LOCAL_SLOTS) - localShift(seed, j)) / LOCAL_LIFE);

export function hash(seed: number, n: number, k: number): number {
  let x = Math.imul((seed | 0) ^ Math.imul((n | 0) + 0x3c6ef372, 0x9e3779b1) ^ Math.imul(k, 0x85ebca6b), 0x27d4eb2d);
  x ^= x >>> 15; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 13; return (x >>> 0) / 4294967296;
}

/** The waypoint count and mean speed of the visit's role flavours are the caller's (traffic.ts picks the role from what the
 *  pilot is near); this lays the route: it starts 8-15k off `C`, turns 20-70 degrees at each waypoint with a pull back toward `C`
 *  (so the visit stays near the pilot's place), and has about `speed` x life of length. `up` is unused: routes are near level. */
export function latchLocal(w: Wander, id: number, seed: number, t0: number, t: number, P: Readonly<Vec3>, V: Readonly<Vec3>, speed: number, nWay: number): void {
  const vp = Math.hypot(V.x, V.y, V.z), mid = t0 + LOCAL_LIFE / 2, ahead = Math.max(0, mid - t);
  w.id = id; w.life = LOCAL_LIFE;
  if (vp > 600) { w.on = false; return; }   // cruising: no visit this window
  const hv = (k: number) => hash(seed, id, k);
  const cx = P.x + (vp > 40 ? V.x * ahead : 0), cy = P.y + (vp > 40 ? V.y * ahead : 0), cz = P.z + (vp > 40 ? V.z * ahead : 0);
  const legs = nWay - 1, hop = speed * LOCAL_LIFE / legs;
  w.n = nWay;
  {   // one try: the route must not depend on when it is latched (a reload mid-window agrees)
    const tries = 0;
    const r0 = 8_000 + 7_000 * hv(1 + tries * 16), a0 = hv(2 + tries * 16) * 2 * Math.PI, h0 = (hv(3 + tries * 16) - 0.5) * 8_000;
    let px = cx + Math.cos(a0) * r0, py = cy + h0, pz = cz + Math.sin(a0) * r0;
    let dx = -Math.cos(a0 + (hv(4 + tries * 16) - 0.5) * 2.2), dy = (hv(5 + tries * 16) - 0.5) * 0.2, dz = -Math.sin(a0 + (hv(6 + tries * 16) - 0.5) * 2.2);
    w.p[0] = px; w.p[1] = py; w.p[2] = pz;
    for (let i = 1; i < nWay; i++) {
      // turn the heading by 20-70 degrees either way, then lean it 35% toward the centre
      const yaw = (20 + 50 * hv(7 + i + tries * 16)) * Math.PI / 180 * (hv(8 + i + tries * 16) < 0.5 ? -1 : 1), c = Math.cos(yaw), s = Math.sin(yaw);
      const nx = dx * c - dz * s, nz = dx * s + dz * c;
      let tx = cx - px, ty = cy - py, tz = cz - pz; const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
      dx = nx * 0.65 + tx * 0.35; dy = dy * 0.5 + ty * 0.2; dz = nz * 0.65 + tz * 0.35;
      const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
      const step = hop * (0.7 + 0.6 * hv(9 + i + tries * 16));
      px += dx * step; py += dy * step; pz += dz * step;
      w.p[3 * i] = px; w.p[3 * i + 1] = py; w.p[3 * i + 2] = pz;
      w.spd[i - 1] = 0.6 + 0.9 * hv(10 + i + tries * 16);   // relative speeds
    }
    finishVisit(w, t0);
  }
}
