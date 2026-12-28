/** Visits round the pilot (M6 J2 "locals", flown by npcPose.ts since P2): a route flown once during its window, dropping out of cruise at its start and
 *  back into it at its end with a streak, laid round the pilot's place when its window opens. Pure functions of the Voyage clock and the seed. */
import type { Vec3 } from './math';
import { End, type Limits, type Route, makeLeg } from './npcPose';

/** A visit's longest time out (s) and how many are out together. */
export const LOCAL_LIFE = 120, LOCAL_SLOTS = 2;

/** A visit's schedule: slot j's n-th window opens at `localStart(n, j, seed)`; the windows of one slot follow on from each other. */
export const localShift = (seed: number, j: number): number => hash(seed, j, 77) * (LOCAL_LIFE / LOCAL_SLOTS);
export const localStart = (n: number, j: number, seed: number): number => n * LOCAL_LIFE + j * (LOCAL_LIFE / LOCAL_SLOTS) + localShift(seed, j);
/** The window of slot j that is on at clock `t` (negative windows are fine: a clock of 0 is part-way through one). */
export const localWindow = (t: number, seed: number, j: number): number => Math.floor((t - j * (LOCAL_LIFE / LOCAL_SLOTS) - localShift(seed, j)) / LOCAL_LIFE);

export function hash(seed: number, n: number, k: number): number {
  let x = Math.imul((seed | 0) ^ Math.imul((n | 0) + 0x3c6ef372, 0x9e3779b1) ^ Math.imul(k, 0x85ebca6b), 0x27d4eb2d);
  x ^= x >>> 15; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 13; return (x >>> 0) / 4294967296;
}

/** The window a visit's route was laid in (-1e9 none). */
export interface Visit { id: number; route: Route }
export const newVisit = (): Visit => ({ id: -1e9, route: { legs: [], cycle: 1, phase: 0, once: true, t0: 0 } });

/** Lays window `id`'s route: it starts 7-13k off the pilot's place (ahead of a moving pilot, where he will be), turns 20-70 degrees at each of
 *  its `nWay` waypoints with a pull back toward that place, near level, and is flown at `speed` within the window. A rare event: it makes the route. */
export function latchLocal(w: Visit, id: number, seed: number, t0: number, t: number, P: Readonly<Vec3>, V: Readonly<Vec3>, speed: number, nWay: number, l: Limits, words: string): void {
  const vp = Math.hypot(V.x, V.y, V.z), ahead = Math.max(0, t0 + LOCAL_LIFE / 2 - t), hv = (k: number): number => hash(seed, id, k);
  w.id = id; w.route.t0 = t0; w.route.legs = [];
  if (vp > 600) return;   // cruising: no visit this window
  const m = vp > 40 ? ahead : 0, cx = P.x + V.x * m, cy = P.y + V.y * m, cz = P.z + V.z * m, legs = nWay - 1, hop = 0.86 * speed * LOCAL_LIFE / legs;
  const r0 = Math.min(13_000, Math.max(7_000, 0.42 * speed * LOCAL_LIFE)) * (0.85 + 0.3 * hv(1)), a0 = hv(2) * 2 * Math.PI, pts: Vec3[] = [];
  let px = cx + Math.cos(a0) * r0, py = cy + (hv(3) - 0.5) * 5_000, pz = cz + Math.sin(a0) * r0;
  let dx = -Math.cos(a0 + (hv(4) - 0.5) * 1.2), dy = 0, dz = -Math.sin(a0 + (hv(4) - 0.5) * 1.2);
  pts.push({ x: px, y: py, z: pz });
  for (let i = 1; i < nWay; i++) {
    const yaw = (i === 1 ? 0 : 20 + 50 * hv(7 + i)) * Math.PI / 180 * (hv(18 + i) < 0.5 ? -1 : 1), c = Math.cos(yaw), s = Math.sin(yaw), nx = dx * c - dz * s, nz = dx * s + dz * c;
    let tx = cx - px, ty = cy - py, tz = cz - pz; const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
    dx = nx * 0.7 + tx * 0.3; dy = dy * 0.5 + ty * 0.2; dz = nz * 0.7 + tz * 0.3;
    const n = Math.hypot(dx, dy, dz) || 1, step = hop * (0.8 + 0.35 * hv(29 + i)); dx /= n; dy /= n; dz /= n;
    px += dx * step; py += dy * step; pz += dz * step; pts.push({ x: px, y: py, z: pz });
  }
  w.route.legs = [makeLeg({ pts, v: speed, from: End.Warp, to: End.Warp, words, wide: 2 }, l)];
}
