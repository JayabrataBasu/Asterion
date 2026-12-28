/** Small steering behaviours shared by the ambient ships (traffic.ts, as a sidestep from their way) and the hostiles (foes.ts, as the way they want):
 *  each is an acceleration or a direction worked out from places and velocities, added into an `out`. Pure, no state, no allocation. The avoiding push
 *  (`pushAside`) and the up's carrying are in shipMotion.ts. */
import { type Vec3 } from './math';

/** How hard a kind of ship can sidestep (units a second squared), by npcPose.ts Kin: a bulk freighter gives way to nobody. */
export const REACT: readonly number[] = [48, 95, 140, 60, 0];
/** How far a ship of this length keeps from the pilot: over 1.5 of its lengths, never under 320. */
export const keepOf = (length: number): number => Math.max(320, 1.6 * length + 60);

/** The fastest a ship may turn at speed `v`: what its sideways thrust `aLat` allows, and never over `most` (radians a second). */
export const turnCap = (aLat: number, most: number, v: number): number => Math.min(most, aLat / Math.max(v, 1));

/** A spring and damper toward a moving place: the error (x, y, z) (from the place to the ship) and its rate (u, v, w); the pull is at most `most`. */
export function spring(x: number, y: number, z: number, u: number, v: number, w: number, k: number, c: number, most: number, out: Vec3): void {
  const l = Math.sqrt(x * x + y * y + z * z) * k, q = l > most ? k * most / l : k;
  out.x -= x * q + u * c; out.y -= y * q + v * c; out.z -= z * q + w * c;
}

/** How frightening a danger at distance `d` is, 0 (at `reach`) to 1, eased. */
export const fearOf = (d: number, reach: number): number => { const u = Math.max(0, Math.min(1, 1.6 * (1 - d / reach))); return u * u * (3 - 2 * u); };
/** Away from a danger: (x, y, z) from it to the ship, `d` its length, at `a`. */
export function flee(x: number, y: number, z: number, d: number, a: number, out: Vec3): void { const k = a / Math.max(d, 1); out.x += x * k; out.y += y * k; out.z += z * k; }

/** Seconds until a thing at (x, y, z) from the shooter moving at (u, v, w) can be met at speed `s` (the nearest root; without one, the straight time), at most `most`. */
export function interceptTime(x: number, y: number, z: number, u: number, v: number, w: number, s: number, most: number): number {
  const a = u * u + v * v + w * w - s * s, b = x * u + y * v + z * w, c = x * x + y * y + z * z;
  let t = Math.sqrt(c) / Math.max(s, 1);
  if (Math.abs(a) < 1e-3) { if (b < 0) t = -c / (2 * b); }
  else { const q = b * b - a * c; if (q >= 0) { const r = Math.sqrt(q), t1 = (-b - r) / a, t2 = (-b + r) / a, lo = Math.min(t1, t2), hi = Math.max(t1, t2); if (lo > 0) t = lo; else if (hi > 0) t = hi; } }
  return Math.min(most, t);
}

/** Whether to be in a state, with hysteresis: entered under `enter`, left over `enter * wide`, and never left before `least` seconds. */
export const stays = (inside: boolean, x: number, enter: number, held: number, least = 1.5, wide = 1.3): boolean => inside ? held < least || x < enter * wide : x < enter;
