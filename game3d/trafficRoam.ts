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
export const LOCAL_LIFE = 120, LOCAL_SLOTS = 2, LOCAL_WARP = 14, LOCAL_GAP = 32_000;

/** A ship that must go back the way it came flies round a drop-shaped loop (never about on the spot, L1): out along `-dir`, round, and back
 *  over the point it left with its nose along `dir`. Length of the loop for a radius of 1. */
export const LOOP_LEN = 8.32;
const LX = [0, 1, 3.6, 3.6], LY = [0, 0, -1.6, 0];
/** The place and heading at share `u` (0..1, eased from rest to rest) of the loop of radius `r` at `P`, which leaves along the unit `dir`; returns
 *  the way flown per unit of `u`. */
export function turnLoop(px: number, py: number, pz: number, dx: number, dy: number, dz: number, r: number, u: number, out: PoseLike): number {
  const S = 2 * u * u * (3 - 2 * u), back = S > 1, s = back ? 2 - S : S, q = 1 - s;   // the second half is the first one's mirror image, flown the other way
  const c1 = 3 * q * q * s, c2 = 3 * q * s * s, c3 = s * s * s, d0 = 3 * q * q, d1 = 6 * q * s, d2 = 3 * s * s;
  const x = c1 * LX[1] + c2 * LX[2] + c3 * LX[3], y = (c1 * LY[1] + c2 * LY[2]) * (back ? -1 : 1);
  let tx = d0 * LX[1] + d1 * (LX[2] - LX[1]) + d2 * (LX[3] - LX[2]), ty = d1 * (LY[2] - LY[1]) + d2 * (LY[3] - LY[2]);
  if (back) tx = -tx;
  const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
  let sx = dz, sz = -dx; const sl = Math.hypot(sx, sz);
  if (sl < 1e-6) { sx = 1; sz = 0; } else { sx /= sl; sz /= sl; }
  out.x = px + (-dx * x + sx * y) * r; out.y = py - dy * x * r; out.z = pz + (-dz * x + sz * y) * r;
  out.fx = -dx * tx + sx * ty; out.fy = -dy * tx; out.fz = -dz * tx + sz * ty;
  return l * r * 12 * u * (1 - u);
}

/** The share of its size a ship is drawn at `left` seconds from the end (or the start) of its time in the open: it shrinks to nothing (or grows)
 *  over FADE_S, so it is never gone at once. */
export const FADE_S = 3;
export const fadeOf = (left: number): number => { const u = left >= FADE_S ? 1 : left <= 0 ? 0 : left / FADE_S; return u * u * (3 - 2 * u); };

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
  /** The speed at each waypoint, the same for the leg before it and the leg after it (0 where the ship stops), and the radius it turns round with. */
  readonly vj: Float64Array; turn: number;
  /** Loops: waits at the two ends (s) and whether the ship is out of the system (hidden) during it; the clock offset. */
  pauseA: number; pauseB: number; hidA: boolean; hidB: boolean; phase: number; period: number;
  /** Visits: the route is flown once from t0 for life seconds; `id` the window that set it (-1e9 none), `on` it is set. */
  once: boolean; t0: number; life: number; id: number; on: boolean;
}

export const newWander = (): Wander => ({
  n: 0, p: new Float64Array(3 * MAXW), tg: new Float64Array(3 * MAXW), L: new Float64Array(MAXW), T: new Float64Array(MAXW), spd: new Float64Array(MAXW), dw: new Float64Array(MAXW), closed: false, vj: new Float64Array(MAXW), turn: 500,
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

/** The speeds at the waypoints once the legs' times are set: between the two legs' mean speeds, so the ship eases from one to the other and
 *  never changes speed at once; 0 where it stops in the open; the leg's own at a free end (in from, or out to, cruise). */
function joints(w: Wander, stopA: boolean, stopB: boolean): void {
  const n = w.n, nl = w.closed ? n : n - 1;
  for (let i = 0; i < n; i++) {
    if (w.closed ? w.dw[i] > 0 : (i === 0 && stopA) || (i === n - 1 && stopB)) { w.vj[i] = 0; continue; }
    const a = w.closed ? (i + n - 1) % n : i - 1, b = i, va = a >= 0 ? w.L[a] / w.T[a] : -1, vb = b < nl ? w.L[b] / w.T[b] : -1;
    w.vj[i] = va < 0 ? vb : vb < 0 ? va : Math.min((va + vb) / 2, 2 * Math.min(va, vb));
  }
}

/** A loop's timing from its speeds: each leg takes (its length x 1.1 for the curve) / its speed; the whole round. */
export function finishLoop(w: Wander): void {
  w.closed = false; shape(w);
  let s = 0;
  for (let i = 0; i < w.n - 1; i++) { w.T[i] = Math.max(8, w.L[i] * 1.1 / Math.max(10, w.spd[i])); s += w.T[i]; }
  w.period = 2 * s + w.pauseA + w.pauseB; w.once = false; w.on = true;
  joints(w, w.pauseA > 0 && !w.hidA, w.pauseB > 0 && !w.hidB);
}

/** A circuit's timing: legs as a loop's, the waits `dw` at each waypoint added to the round. */
export function finishCircuit(w: Wander): void {
  w.closed = true; shape(w);
  let s = 0;
  for (let i = 0; i < w.n; i++) { w.T[i] = Math.max(6, w.L[i] * 1.05 / Math.max(10, w.spd[i])); s += w.T[i] + w.dw[i]; }
  w.period = s; w.once = false; w.on = true; w.pauseA = w.pauseB = 0;
  joints(w, false, false);
}

/** A visit's timing: the legs share `life` seconds in proportion to length / speed factor `spd[i]` (relative speeds). */
export function finishVisit(w: Wander, t0: number): void {
  w.closed = false; shape(w);
  let s = 0;
  for (let i = 0; i < w.n - 1; i++) s += w.L[i] / w.spd[i];
  for (let i = 0; i < w.n - 1; i++) w.T[i] = w.life * (w.L[i] / w.spd[i]) / s;
  w.once = true; w.t0 = t0; w.on = true; w.pauseA = w.pauseB = 0;
  joints(w, false, false);
}

/** The share of a leg flown at share `u` of its time, starting with slope `a` and ending with slope `b` (1: its mean speed). */
export const ease = (u: number, a: number, b: number, o: { s: number; ds: number }): void => {
  const k2 = 3 - 2 * a - b, k3 = a + b - 2;
  o.s = u * (a + u * (k2 + u * k3)); o.ds = a + u * (2 * k2 + 3 * k3 * u);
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

export interface PoseLike { x: number; y: number; z: number; fx: number; fy: number; fz: number; speed: number; state: 0 | 1 | 2; launch: number; /** The share of its size it is drawn at (1, but for the seconds in which it comes or goes). */ fade: number }

/** Flies leg `i` at fraction `u` of its time, forwards or back, eased; into `out` (place, heading, speed). */
function fly(w: Wander, i: number, u: number, back: boolean, out: PoseLike): void {
  const j = (i + 1) % w.n, k = w.T[i] / w.L[i], a = w.vj[back ? j : i] * k, b = w.vj[back ? i : j] * k;
  ease(Math.max(0, Math.min(1, u)), a, b, E);
  leg(w, i, back ? 1 - E.s : E.s);
  const l = Math.hypot(Q[3], Q[4], Q[5]) || 1, sg = back ? -1 : 1;
  out.x = Q[0]; out.y = Q[1]; out.z = Q[2]; out.fx = sg * Q[3] / l; out.fy = sg * Q[4] / l; out.fz = sg * Q[5] / l;
  out.speed = l * E.ds / w.T[i]; out.state = 1;
}

/** Waiting at waypoint `at` (0 the first, else the last) `t` seconds into a pause of `T`: hidden, or at rest and then once round a loop (turnLoop)
 *  to leave the way it came. */
function stop(w: Wander, at: number, t: number, T: number, hidden: boolean, out: PoseLike): 0 | 1 | 2 {
  const k = 3 * at, sg = at === 0 ? 1 : -1;
  const dx = sg * w.tg[k], dy = sg * w.tg[k + 1], dz = sg * w.tg[k + 2];   // the way it leaves
  out.x = w.p[k]; out.y = w.p[k + 1]; out.z = w.p[k + 2]; out.speed = 0;
  if (hidden) { out.fx = dx; out.fy = dy; out.fz = dz; out.state = 0; return 0; }
  const v = 0.6 * Math.max(40, w.spd[at === 0 ? 0 : w.n - 2]);
  about(out, dx, dy, dz, w.turn, v, t, T);
  return out.state;
}

/** At rest where `out` is, nose along -d, and in the last part of the wait (`t` of `T` seconds) once round a loop of radius `r` at about `v`
 *  units a second (a smaller one when the wait is short), to leave along d. */
export function about(out: PoseLike, dx: number, dy: number, dz: number, r: number, v: number, t: number, T: number): void {
  const need = LOOP_LEN * r / v, Tl = Math.min(need, T), u = Tl > 0 ? (t - (T - Tl)) / Tl : 1;
  if (u <= 0) { out.fx = -dx; out.fy = -dy; out.fz = -dz; out.speed = 0; out.state = 2; return; }
  out.speed = turnLoop(out.x, out.y, out.z, dx, dy, dz, r * Tl / need, Math.min(1, u), out) / Tl; out.state = 1;
}

/** A route's place at clock `t`: false when the ship is out of the system or its visit is not on. Allocates nothing. */
export function wanderPose(w: Wander, t: number, out: PoseLike): boolean {
  out.launch = -1; out.fade = 1;
  if (!w.on) { out.state = 0; return false; }
  const nl = w.n - 1;
  if (w.once) {
    const tau = t - w.t0;
    if (tau < 0 || tau > w.life) { out.state = 0; return false; }
    let u = tau, i = 0;
    while (i < nl - 1 && u > w.T[i]) { u -= w.T[i]; i++; }
    fly(w, i, u / w.T[i], false, out);
    out.fade = fadeOf(Math.min(tau, w.life - tau));
    // out of cruise at the start and back into it at the end, along the route's own line
    const W = LOCAL_WARP;
    if (tau < W) {
      const g = 1 - tau / W, k = LOCAL_GAP * g * g * g;
      out.x -= w.tg[0] * k; out.y -= w.tg[1] * k; out.z -= w.tg[2] * k; along(out, w.tg[0], w.tg[1], w.tg[2], 3 * LOCAL_GAP * g * g / W);
    } else if (tau > w.life - W) {
      const g = (tau - (w.life - W)) / W, k = LOCAL_GAP * g * g * g, e = 3 * (nl + 0);
      out.x += w.tg[e] * k; out.y += w.tg[e + 1] * k; out.z += w.tg[e + 2] * k; along(out, w.tg[e], w.tg[e + 1], w.tg[e + 2], 3 * LOCAL_GAP * g * g / W);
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
      if (u < w.T[i]) { fly(w, i, u / w.T[i], false, out); if (d > 0 && u < 4) out.launch = u; return true; }
      u -= w.T[i]; void prev;
    }
    return true;
  }
  let u = (((t + w.phase) % w.period) + w.period) % w.period, sum = 0;
  for (let i = 0; i < nl; i++) sum += w.T[i];
  const pA = w.pauseA, pB = w.pauseB;
  if (u < pA) return stop(w, 0, u, pA, w.hidA, out) !== 0;
  u -= pA;
  if (u < sum) {
    if (w.hidA) out.fade = fadeOf(u); if (w.hidB) out.fade = Math.min(out.fade, fadeOf(sum - u));
    let i = 0; while (i < nl - 1 && u > w.T[i]) { u -= w.T[i]; i++; }
    fly(w, i, u / w.T[i], false, out);
    if (i === 0 && u < 4 && pA > 0) out.launch = u;
    return true;
  }
  u -= sum;
  if (u < pB) return stop(w, nl, u, pB, w.hidB, out) !== 0;
  u -= pB;
  if (w.hidB) out.fade = fadeOf(u); if (w.hidA) out.fade = Math.min(out.fade, fadeOf(sum - u));
  let i = nl - 1; while (i > 0 && u > w.T[i]) { u -= w.T[i]; i--; }
  fly(w, i, u / w.T[i], true, out);
  if (i === nl - 1 && u < 4 && pB > 0) out.launch = u;
  return true;
}

/** Adds a speed `v` along the unit (x, y, z) to a pose's own: the nose then points the way it goes. */
function along(out: PoseLike, x: number, y: number, z: number, v: number): void {
  const a = out.fx * out.speed + x * v, b = out.fy * out.speed + y * v, c = out.fz * out.speed + z * v, l = Math.hypot(a, b, c);
  if (l < 1e-6) return;
  out.fx = a / l; out.fy = b / l; out.fz = c / l; out.speed = l;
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
