/** Homing missiles' pure parts (M6 I3): the lock cone, the lock's build-up and the guidance step. No state of the world here;
 *  weapon.ts holds the missiles and shatter.ts finds the targets. Nothing is allocated. */
import type { Vec3 } from './math';
import { MISSILE } from './weaponTable';

/** Whether the point at (dx, dy, dz) from the ship is inside the lock cone about the unit nose (nx, ny, nz): within `reach`
 *  units and within `half` radians of the nose (widened by the target's own angular size, radius `r`). Returns the cosine
 *  of the angle to the target's centre (higher is closer to the crosshair), or -2 when outside. */
export function coneScore(nx: number, ny: number, nz: number, dx: number, dy: number, dz: number, r: number, half: number, reach: number): number {
  const d2 = dx * dx + dy * dy + dz * dz;
  if (d2 < 1 || d2 > reach * reach) return -2;
  const d = Math.sqrt(d2), c = (nx * dx + ny * dy + nz * dz) / d;
  if (c <= 0) return -2;
  const ang = Math.acos(c > 1 ? 1 : c), size = Math.asin(Math.min(1, r / d));
  return ang <= half + size * 0.5 ? c : -2;
}

/** The lock: 0 none, 1 building, 2 locked. A target seen for `lockTime` seconds in a row is locked; it is kept for `MISSILE.grace`
 *  seconds after it leaves the cone. A different target starts again. */
export class Lock {
  state = 0; progress = 0;
  site = -1; rock = -1; x = 0; y = 0; z = 0;
  /** Counts the lock gained (the sound reads it). */
  gained = 0;
  private lost = 0;
  /** One step. `found`: a target is in the cone now (site, rock, centre x y z). */
  step(dt: number, found: boolean, site: number, rock: number, x: number, y: number, z: number, lockTime: number): void {
    if (found) {
      if (site !== this.site || rock !== this.rock) { this.site = site; this.rock = rock; this.progress = 0; this.state = 1; }
      this.lost = 0; this.x = x; this.y = y; this.z = z;
      this.progress = Math.min(1, this.progress + dt / Math.max(0.05, lockTime));
      if (this.progress >= 1 && this.state !== 2) { this.state = 2; this.gained++; }
      return;
    }
    if (this.state === 0) return;
    this.lost += dt;
    if (this.lost >= MISSILE.grace) this.reset();
  }
  reset(): void { this.state = 0; this.progress = 0; this.site = -1; this.rock = -1; this.lost = 0; }
}

/** Turns the direction of the velocity (vx, vy, vz) toward (tx, ty, tz) (the way to the target) by at most `turn` radians and
 *  gives it speed `speed`, into `out`. Along the great circle; a target dead behind turns about a sideways axis. */
export function steer(v: Vec3, to: Vec3, turn: number, speed: number, out: Vec3): Vec3 {
  const vx = v.x, vy = v.y, vz = v.z, tx = to.x, ty = to.y, tz = to.z;
  const vl = Math.sqrt(vx * vx + vy * vy + vz * vz) || 1, tl = Math.sqrt(tx * tx + ty * ty + tz * tz);
  const ux = vx / vl, uy = vy / vl, uz = vz / vl;
  if (tl < 1e-6) { out.x = ux * speed; out.y = uy * speed; out.z = uz * speed; return out; }
  const wx = tx / tl, wy = ty / tl, wz = tz / tl;
  let c = ux * wx + uy * wy + uz * wz; c = c > 1 ? 1 : c < -1 ? -1 : c;
  const ang = Math.acos(c);
  if (ang <= turn) { out.x = wx * speed; out.y = wy * speed; out.z = wz * speed; return out; }
  const s = Math.sin(ang);
  let rx: number, ry: number, rz: number;
  if (s < 1e-5) {   // dead behind: swing about any axis across the velocity
    let ax = -uy, ay = ux, az = 0;
    if (ax * ax + ay * ay < 1e-9) { ax = 0; ay = -uz; az = uy; }
    const al = Math.sqrt(ax * ax + ay * ay + az * az) || 1;
    rx = ux * Math.cos(turn) + ax / al * Math.sin(turn); ry = uy * Math.cos(turn) + ay / al * Math.sin(turn); rz = uz * Math.cos(turn) + az / al * Math.sin(turn);
  } else {
    const a = Math.sin(ang - turn) / s, b = Math.sin(turn) / s;
    rx = ux * a + wx * b; ry = uy * a + wy * b; rz = uz * a + wz * b;
  }
  const rl = Math.sqrt(rx * rx + ry * ry + rz * rz) || 1;
  out.x = rx / rl * speed; out.y = ry / rl * speed; out.z = rz / rl * speed;
  return out;
}

/** The missile's speed at age `t`: from MISSILE.v0 climbing to MISSILE.vMax over MISSILE.climb seconds. */
export const missileSpeed = (t: number): number => MISSILE.v0 + (MISSILE.vMax - MISSILE.v0) * Math.min(1, Math.max(0, t / MISSILE.climb));

/** Blast damage at distance `d` from the centre of a blast of radius `R` on something of radius `r`: full at the centre, `edge`
 *  of it at the rim (a target's skin counts: it is hit if `d < R + r`), 0 outside. */
export function blastDamage(total: number, d: number, R: number, r: number): number {
  const reach = R + r;
  if (d >= reach) return 0;
  return total * (1 - (1 - MISSILE.edge) * Math.max(0, Math.min(1, d / reach)));
}
