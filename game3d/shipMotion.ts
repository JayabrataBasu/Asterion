/** How a ship that is drawn here leaves its planned way and turns (L1), pure and without allocation: it is steered aside from what it would
 *  meet by a push that grows and fades softly (never put aside), its nose follows the way it goes at a limited rate, and its hull's up
 *  follows the nose without a flip, going back level little by little. Used by traffic.ts (all of it) and foes.ts (the up). */
import type { Vec3 } from './math';

/** The most a ship pushes itself aside (units a second squared), how fast the push itself may change (a share a second), how far ahead (s) it looks,
 *  the pull back to its way (1/s^2) and what slows the sidestep (1/s). */
export const PUSH = Object.freeze({ most: 170, ease: 5, ahead: 12, pull: 0.03, drag: 0.55 });

/** Adds to `out` the push (units a second squared) that keeps a ship `keep` away from another: (x, y, z) from the other to the ship, (u, v, w)
 *  the ship's speed less the other's; (sx, sy, sz) the side it takes when it would go straight through it. Smooth in all of them. `gain`: how much harder
 *  (the pilot, who does not steer by the same rules, is given way to in better time). */
export function pushAside(x: number, y: number, z: number, u: number, v: number, w: number, keep: number, sx: number, sy: number, sz: number, out: Vec3, gain = 1): void {
  const s2 = u * u + v * v + w * w, tau = Math.min(PUSH.ahead, Math.max(0, -(x * u + y * v + z * w) / (s2 + 25)));
  // too near already, and where it will lie from the other when they are nearest (it sets in little by little as the meeting comes near)
  one(x, y, z, keep, 0.3, sx, sy, sz, out);
  const near = Math.max(tau, 2.2 / gain);
  if (tau > 0) one(x + u * tau, y + v * tau, z + w * tau, keep, (1 - (tau / PUSH.ahead) ** 4) * 2.2 * gain / (near * near) * Math.min(1, tau), sx, sy, sz, out);
}
/** A push along (x, y, z) (and a little to the side taken) for what its length lacks of `keep`. */
function one(x: number, y: number, z: number, keep: number, k: number, sx: number, sy: number, sz: number, out: Vec3): void {
  const lack = keep - Math.hypot(x, y, z);
  if (lack <= 0) return;
  const side = 0.25 * lack, cx = x + sx * side, cy = y + sy * side, cz = z + sz * side, a = k * lack * (0.6 + lack / keep) / (Math.hypot(cx, cy, cz) || 1);
  out.x += cx * a; out.y += cy * a; out.z += cz * a;
}

/** Turns the unit `f` toward the unit (x, y, z), a share `rate` a second of what is left and at most `most` radians a second. */
export function turnTo(f: Vec3, x: number, y: number, z: number, rate: number, most: number, dt: number): void {
  const c = Math.max(-1, Math.min(1, f.x * x + f.y * y + f.z * z)), ang = Math.acos(c);
  if (ang < 1e-5) { f.x = x; f.y = y; f.z = z; return; }
  const by = Math.min(ang * (1 - Math.exp(-rate * dt)), most * dt);
  // the part of the wanted way square to the nose (dead astern: round to one side)
  let px = x - f.x * c, py = y - f.y * c, pz = z - f.z * c, l = Math.hypot(px, py, pz);
  if (l < 1e-4) { px = -f.z; py = 0; pz = f.x; l = Math.hypot(px, pz); if (l < 1e-4) { px = 1; pz = 0; l = 1; } }
  const cs = Math.cos(by), sn = Math.sin(by) / l;
  f.x = f.x * cs + px * sn; f.y = f.y * cs + py * sn; f.z = f.z * cs + pz * sn;
  const n = Math.hypot(f.x, f.y, f.z) || 1; f.x /= n; f.y /= n; f.z /= n;
}

/** Carries the hull's up `U` along with the nose `f` (unit): square to it again, and back toward level (the system's +y) at up to `rate` a second,
 *  slower the steeper it flies, so a loop over the top rolls the ship upright softly and never flips it. */
export function carryUp(U: Vec3, f: Readonly<Vec3>, rate: number, dt: number): void {
  const k = U.x * f.x + U.y * f.y + U.z * f.z;
  U.x -= f.x * k; U.y -= f.y * k; U.z -= f.z * k;
  let l = Math.hypot(U.x, U.y, U.z);
  if (l < 1e-4) { levelUp(U, f); return; }
  U.x /= l; U.y /= l; U.z /= l;
  const h = Math.sqrt(Math.max(0, 1 - f.y * f.y));
  if (h < 1e-3) return;
  // the level up, and the turn about the nose to it
  const lx = -f.y * f.x / h, ly = h, lz = -f.y * f.z / h, c = U.x * lx + U.y * ly + U.z * lz;
  const rx = f.y * U.z - f.z * U.y, ry = f.z * U.x - f.x * U.z, rz = f.x * U.y - f.y * U.x, s = rx * lx + ry * ly + rz * lz;
  const a = Math.atan2(s, c), by = Math.sign(a) * Math.min(Math.abs(a) * (1 - Math.exp(-rate * h * h * dt)), 1.2 * h * dt), cs = Math.cos(by), sn = Math.sin(by);
  U.x = U.x * cs + rx * sn; U.y = U.y * cs + ry * sn; U.z = U.z * cs + rz * sn;
  l = Math.hypot(U.x, U.y, U.z) || 1;
  U.x /= l; U.y /= l; U.z /= l;
}
/** The level up of a ship with its nose along `f` (its starboard for a nose straight up or down). */
export function levelUp(U: Vec3, f: Readonly<Vec3>): void {
  const h = Math.sqrt(Math.max(0, 1 - f.y * f.y));
  if (h < 1e-3) { U.x = 1; U.y = 0; U.z = 0; return; }
  U.x = -f.y * f.x / h; U.y = h; U.z = -f.y * f.z / h;
}
