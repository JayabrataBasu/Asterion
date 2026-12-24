/** Fly-bys (M6 J1): every PASS_EVERY seconds of the Voyage clock a ship passes the pilot within PASS_NEAR, so a pilot
 *  flying near a station or along a route keeps meeting traffic. Pure and allocation-free.
 *
 *  - When: window n's ship is nearest at `passTime(n, seed)` (n * PASS_EVERY plus a seeded jitter) and lives PASS_HALF
 *    seconds either side; windows alternate between two fly-by ships, so at most two are out at once.
 *  - Where: fixed when its window opens (`latchPass`) from the pilot's place, velocity and nose then: flying, it comes the
 *    other way at a slant and passes beside the pilot's path where the pilot will be; standing, it crosses in front of
 *    the nose. Cruising (over PASS_CRUISE) there is no fly-by that window.
 *  - How: along a straight line, out of cruise and back in: s(tau) = v tau + a tau^3, slow (the role's speed) at the pass,
 *    PASS_FAR away at either end of its life (beyond trafficSize.ts MESH_FAR: a speck), so it never pops in near. */
import type { Vec3 } from './math';
import { fadeOf } from './trafficRoam';

export const PASS_EVERY = 36, PASS_HALF = 32, PASS_FAR = 36_000, PASS_CRUISE = 600, PASS_SLOTS = 2;
/** The nearest a fly-by comes (units): beside a flying pilot's path, or ahead of a standing pilot's nose. */
export const PASS_NEAR: readonly [number, number] = [1_350, 2_200];

export const hp = (seed: number, n: number, k: number): number => {
  let x = Math.imul((seed | 0) ^ Math.imul(n + 0x3c6ef372, 0x9e3779b1) ^ Math.imul(k, 0x85ebca6b), 0x27d4eb2d);
  x ^= x >>> 15; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 13; return (x >>> 0) / 4294967296;
};

/** The clock at which window n's ship passes nearest. */
export const passTime = (n: number, seed: number): number => n * PASS_EVERY + 2 + 6 * hp(seed, n, 1);
/** Window n's role: haulers, shuttles and patrols in turn, shuffled by the seed (0 hauler, 1 shuttle, 2 patrol). */
export const passRole = (n: number, seed: number): number => (n + Math.floor(hp(seed, 0, 2) * 3)) % 3;

/** The window whose ship fly-by slot `j` (0, 1: even and odd windows) holds at clock `t`: the latest of its windows whose
 *  life has begun; -1 before the first. */
export function passWindow(t: number, seed: number, j: number): number {
  let n = Math.floor((t + PASS_HALF) / PASS_EVERY) + 1;
  while (n >= 0 && (((n % 2) + 2) % 2 !== j || passTime(n, seed) - PASS_HALF > t)) n--;
  return n;
}

export interface Pass {
  n: number; on: boolean; tMid: number; v: number; a: number;
  /** The place of the nearest pass and the line's direction. */
  readonly c: Vec3; readonly dir: Vec3;
}
export const newPass = (): Pass => ({ n: -1, on: false, tMid: 0, v: 0, a: 0, c: { x: 0, y: 0, z: 0 }, dir: { x: 1, y: 0, z: 0 } });

/** Fixes window n's line at clock `t` for a pilot at `P` with velocity `V`, nose `nose`, up `up` (system frame), at a cruise
 *  speed of `speed` units a second at the pass. */
export function latchPass(n: number, seed: number, t: number, P: Readonly<Vec3>, V: Readonly<Vec3>, nose: Readonly<Vec3>, up: Readonly<Vec3>, speed: number, out: Pass): Pass {
  out.n = n; out.tMid = passTime(n, seed);
  const vp = Math.hypot(V.x, V.y, V.z);
  out.on = vp <= PASS_CRUISE;
  if (!out.on) return out;
  const moving = vp > 40;
  // h ahead (the way flown, else the nose), s to its side, u up
  let hx = moving ? V.x / vp : nose.x, hy = moving ? V.y / vp : nose.y, hz = moving ? V.z / vp : nose.z;
  const hl = Math.hypot(hx, hy, hz) || 1; hx /= hl; hy /= hl; hz /= hl;
  let sx = hy * up.z - hz * up.y, sy = hz * up.x - hx * up.z, sz = hx * up.y - hy * up.x;
  let sl = Math.hypot(sx, sy, sz);
  if (sl < 1e-3) { sx = 1; sy = 0; sz = 0; sl = 1; }
  sx /= sl; sy /= sl; sz /= sl;
  const ux = sy * hz - sz * hy, uy = sz * hx - sx * hz, uz = sx * hy - sy * hx;
  const sg = hp(seed, n, 3) < 0.5 ? -1 : 1, near = PASS_NEAR[0] + (PASS_NEAR[1] - PASS_NEAR[0]) * hp(seed, n, 4), lift = (hp(seed, n, 5) - 0.5) * 700;
  const ahead = Math.max(0, out.tMid - t);
  const px = P.x + V.x * ahead, py = P.y + V.y * ahead, pz = P.z + V.z * ahead;
  const d = out.dir, c = out.c;
  if (moving) {
    // the other way, at a slant from the far side: beside the pilot's path where the pilot will be
    const al = (20 + 15 * hp(seed, n, 6)) * Math.PI / 180, ca = Math.cos(al), sa = Math.sin(al) * sg;
    d.x = -hx * ca + sx * sa; d.y = -hy * ca + sy * sa; d.z = -hz * ca + sz * sa;
    c.x = px + sx * sg * near + ux * lift; c.y = py + sy * sg * near + uy * lift; c.z = pz + sz * sg * near + uz * lift;
  } else {
    // across the nose
    d.x = sx * sg; d.y = sy * sg; d.z = sz * sg;
    const lat = (hp(seed, n, 7) - 0.5) * 600;
    c.x = px + hx * near + sx * lat + ux * lift; c.y = py + hy * near + sy * lat + uy * lift; c.z = pz + hz * near + sz * lat + uz * lift;
  }
  out.v = speed; out.a = (PASS_FAR - speed * PASS_HALF) / (PASS_HALF * PASS_HALF * PASS_HALF);
  return out;
}

/** The fly-by's place, heading and speed at clock `t`: false outside its life (or a window without one). */
export function passPose(p: Pass, t: number, out: { x: number; y: number; z: number; fx: number; fy: number; fz: number; speed: number; fade?: number }): boolean {
  const tau = t - p.tMid;
  if (!p.on || p.n < 0 || Math.abs(tau) > PASS_HALF) return false;
  const s = p.v * tau + p.a * tau * tau * tau;
  out.x = p.c.x + p.dir.x * s; out.y = p.c.y + p.dir.y * s; out.z = p.c.z + p.dir.z * s;
  out.fade = fadeOf(PASS_HALF - Math.abs(tau));
  out.fx = p.dir.x; out.fy = p.dir.y; out.fz = p.dir.z; out.speed = p.v + 3 * p.a * tau * tau;
  return true;
}
