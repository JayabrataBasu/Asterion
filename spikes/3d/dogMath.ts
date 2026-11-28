/** Allocation-free vector and quaternion helpers for the dogfight. `math.ts` uses Math.hypot, inside which browsers
 *  allocate, and qFromBasis makes a new object: dog* files use these instead of len, norm, qNorm, qSlerp and
 *  qFromBasis. Results go into the first argument, which may also be an input. Ship axes: nose -Z, up +Y, right +X. */
import type { Rng } from '../../src/core/util';
import type { Quat, Vec3 } from './math';

export const DEG = Math.PI / 180;

export function lenS(a: Vec3): number { return Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z); }
export function distS(a: Vec3, b: Vec3): number {
  const x = a.x - b.x, y = a.y - b.y, z = a.z - b.z;
  return Math.sqrt(x * x + y * y + z * z);
}
/** Unit length; zero stays zero. */
export function normS(o: Vec3, a: Vec3): Vec3 {
  const l = lenS(a), k = l > 0 ? 1 / l : 1;
  o.x = a.x * k; o.y = a.y * k; o.z = a.z * k;
  return o;
}
/** Unit length; zero becomes identity. */
export function qNormS(o: Quat, a: Quat): Quat {
  const l = Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z + a.w * a.w);
  if (l > 0) { o.x = a.x / l; o.y = a.y / l; o.z = a.z / l; o.w = a.w / l; } else { o.x = 0; o.y = 0; o.z = 0; o.w = 1; }
  return o;
}
/** Shortest-way interpolation between unit quaternions (the same arithmetic as math.ts qSlerp). */
export function qSlerpS(o: Quat, a: Quat, b: Quat, t: number): Quat {
  let c = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
  const sign = c < 0 ? -1 : 1;
  c *= sign;
  let ka = 1 - t, kb = t;
  if (c < 0.9995) {
    const th = Math.acos(c), s = Math.sin(th);
    ka = Math.sin(ka * th) / s; kb = Math.sin(kb * th) / s;
  }
  kb *= sign;
  const x = a.x * ka + b.x * kb, y = a.y * ka + b.y * kb, z = a.z * ka + b.z * kb, w = a.w * ka + b.w * kb;
  o.x = x; o.y = y; o.z = z; o.w = w;
  return qNormS(o, o);
}
/** Into `o`: the rotation whose matrix columns are the given unit axes (right, up, back). */
export function qFromBasisS(o: Quat, r: Vec3, u: Vec3, b: Vec3): Quat {
  const tr = r.x + u.y + b.z;
  let x: number, y: number, z: number, w: number;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    w = s / 4; x = (u.z - b.y) / s; y = (b.x - r.z) / s; z = (r.y - u.x) / s;
  } else if (r.x > u.y && r.x > b.z) {
    const s = Math.sqrt(1 + r.x - u.y - b.z) * 2;
    w = (u.z - b.y) / s; x = s / 4; y = (u.x + r.y) / s; z = (b.x + r.z) / s;
  } else if (u.y > b.z) {
    const s = Math.sqrt(1 + u.y - r.x - b.z) * 2;
    w = (b.x - r.z) / s; x = (u.x + r.y) / s; y = s / 4; z = (b.y + u.z) / s;
  } else {
    const s = Math.sqrt(1 + b.z - r.x - u.y) * 2;
    w = (r.y - u.x) / s; x = (b.x + r.z) / s; y = (b.y + u.z) / s; z = s / 4;
  }
  o.x = x; o.y = y; o.z = z; o.w = w;
  return qNormS(o, o);
}

// ------------------------------------------------------------------ ship axes and looking

/** The nose (-Z), right (+X) and up (+Y) of a pose, without a temporary. */
export function noseOf(o: Vec3, q: Quat): Vec3 {
  const { x, y, z, w } = q;
  o.x = -2 * (x * z + w * y); o.y = -2 * (y * z - w * x); o.z = -(1 - 2 * (x * x + y * y));
  return o;
}
export function rightOf(o: Vec3, q: Quat): Vec3 {
  const { x, y, z, w } = q;
  o.x = 1 - 2 * (y * y + z * z); o.y = 2 * (x * y + w * z); o.z = 2 * (x * z - w * y);
  return o;
}
export function upOf(o: Vec3, q: Quat): Vec3 {
  const { x, y, z, w } = q;
  o.x = 2 * (x * y - w * z); o.y = 1 - 2 * (x * x + z * z); o.z = 2 * (y * z + w * x);
  return o;
}

const lr = { x: 0, y: 0, z: 0 }, lu = { x: 0, y: 0, z: 0 }, lb = { x: 0, y: 0, z: 0 };
/** Into `o`: the pose whose nose is the unit `fwd` and whose up is as near `upHint` as it can be. When `upHint` is
 *  (nearly) along `fwd`, some other up is taken. */
export function qLookS(o: Quat, fwd: Vec3, upHint: Vec3): Quat {
  lb.x = -fwd.x; lb.y = -fwd.y; lb.z = -fwd.z;
  // right = up x back
  lr.x = upHint.y * lb.z - upHint.z * lb.y; lr.y = upHint.z * lb.x - upHint.x * lb.z; lr.z = upHint.x * lb.y - upHint.y * lb.x;
  if (lr.x * lr.x + lr.y * lr.y + lr.z * lr.z < 1e-12) {
    const ax = Math.abs(lb.x) < 0.9 ? 1 : 0, ay = 1 - ax; // any axis not along fwd
    lr.x = ay * lb.z; lr.y = -ax * lb.z; lr.z = ax * lb.y - ay * lb.x;
  }
  normS(lr, lr);
  lu.x = lb.y * lr.z - lb.z * lr.y; lu.y = lb.z * lr.x - lb.x * lr.z; lu.z = lb.x * lr.y - lb.y * lr.x;
  return qFromBasisS(o, lr, lu, lb);
}

/** Angle between two vectors (radians), exact also near 0 and pi; 0 if either is zero. */
export function angleS(a: Vec3, b: Vec3): number {
  const cx = a.y * b.z - a.z * b.y, cy = a.z * b.x - a.x * b.z, cz = a.x * b.y - a.y * b.x;
  return Math.atan2(Math.sqrt(cx * cx + cy * cy + cz * cz), a.x * b.x + a.y * b.y + a.z * b.z);
}

/** Into `o`: unit `a` turned toward unit `b` by at most `step` radians (onto `b` if nearer). A half turn goes about
 *  some axis across `a`. */
export function turnTowardS(o: Vec3, a: Vec3, b: Vec3, step: number): Vec3 {
  const th = angleS(a, b);
  if (th <= step || th < 1e-12) { o.x = b.x; o.y = b.y; o.z = b.z; return normS(o, o); }
  // the part of b across a, as a unit vector
  const d = a.x * b.x + a.y * b.y + a.z * b.z;
  let px = b.x - a.x * d, py = b.y - a.y * d, pz = b.z - a.z * d;
  let pl = Math.sqrt(px * px + py * py + pz * pz);
  if (pl < 1e-12) { // b opposite a: any direction across
    const ax = Math.abs(a.x) < 0.9 ? 1 : 0, ay = 1 - ax;
    px = ax - a.x * a.x * ax - a.x * a.y * ay; py = ay - a.y * a.x * ax - a.y * a.y * ay; pz = -a.z * (a.x * ax + a.y * ay);
    pl = Math.sqrt(px * px + py * py + pz * pz);
  }
  const c = Math.cos(step), s = Math.sin(step) / pl;
  const ox = a.x * c + px * s, oy = a.y * c + py * s, oz = a.z * c + pz * s;
  o.x = ox; o.y = oy; o.z = oz;
  return normS(o, o);
}

/** Into `o`: unit `d` tilted to a point uniform over a disc of angular radius `radius` about it. Two draws of `rng`. */
export function discDirS(o: Vec3, d: Vec3, radius: number, rng: Rng): Vec3 {
  const rad = Math.sqrt(rng.next()) * radius, phi = rng.next() * 2 * Math.PI;
  if (!(radius > 0)) { o.x = d.x; o.y = d.y; o.z = d.z; return o; }
  // two axes across d
  const ax = Math.abs(d.y) < 0.9 ? 0 : 1, ay = 1 - ax;
  let e1x = -d.z * ay, e1y = d.z * ax, e1z = d.x * ay - d.y * ax; // d x (ax, ay, 0)
  const l = Math.sqrt(e1x * e1x + e1y * e1y + e1z * e1z);
  e1x /= l; e1y /= l; e1z /= l;
  const e2x = d.y * e1z - d.z * e1y, e2y = d.z * e1x - d.x * e1z, e2z = d.x * e1y - d.y * e1x;
  const t = Math.tan(rad), cx = t * Math.cos(phi), cy = t * Math.sin(phi);
  o.x = d.x + e1x * cx + e2x * cy; o.y = d.y + e1y * cx + e2y * cy; o.z = d.z + e1z * cx + e2z * cy;
  return normS(o, o);
}

// ------------------------------------------------------------------ gunnery

/** Smallest positive time at which something leaving the origin at `speed` meets a point that starts at r and moves
 *  at w (both relative to the shooter's frame of motion); -1 if never. */
export function intercept(rx: number, ry: number, rz: number, wx: number, wy: number, wz: number, speed: number): number {
  const a = wx * wx + wy * wy + wz * wz - speed * speed, b = 2 * (rx * wx + ry * wy + rz * wz), c = rx * rx + ry * ry + rz * rz;
  if (Math.abs(a) < 1e-9) return b < 0 ? -c / b : -1;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return -1;
  const q = Math.sqrt(disc), t1 = (-b - q) / (2 * a), t2 = (-b + q) / (2 * a);
  const lo = t1 < t2 ? t1 : t2, hi = t1 < t2 ? t2 : t1;
  return lo > 0 ? lo : hi > 0 ? hi : -1;
}

/** First share s in [0, 1] of a straight move from a to b (relative to a sphere's centre) at which the point is within
 *  r of the centre; 0 if a is already inside; -1 if never. */
export function sweptHit(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number): number {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const A = dx * dx + dy * dy + dz * dz, B = 2 * (ax * dx + ay * dy + az * dz), C = ax * ax + ay * ay + az * az - r * r;
  if (C <= 0) return 0;
  if (A < 1e-12) return -1;
  const disc = B * B - 4 * A * C;
  if (disc < 0) return -1;
  const s = (-B - Math.sqrt(disc)) / (2 * A);
  return s >= 0 && s <= 1 ? s : -1;
}
