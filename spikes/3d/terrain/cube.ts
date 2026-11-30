/** The cube-sphere grid that tiles, collision and (stage 2) the sun lattice share. A face's u runs along its right
 *  axis and v along its up axis, both -1..1, tangent-warped so that equal steps are near equal angles. */
import { type Vec3, addScaled, norm, v3 } from '../math';

export const TILE_N = 16; // grid cells along a tile edge
/** Grid step near the ground to aim for, in units: the mesh then stays within 3 units of the height function. */
const FINE_STEP = 11;
const MIN_FINEST = 6, MAX_FINEST = 10;

/** The finest depth of a planet's tiles: the first whose grid step is at most FINE_STEP, kept within 6..10 (past 10,
 *  radii above 16 times the default, the step grows with the radius again). */
export function finestDepth(p: { radius: number }): number {
  const depth = Math.ceil(Math.log2(p.radius * Math.PI / 2 / TILE_N / FINE_STEP));
  return Math.min(MAX_FINEST, Math.max(MIN_FINEST, depth));
}

/** Outward, right and up axis of each face (+X -X +Y -Y +Z -Z); right x up = outward. */
export const FACES: readonly (readonly [Vec3, Vec3, Vec3])[] = [
  [v3(1, 0, 0), v3(0, 0, -1), v3(0, 1, 0)],
  [v3(-1, 0, 0), v3(0, 0, 1), v3(0, 1, 0)],
  [v3(0, 1, 0), v3(1, 0, 0), v3(0, 0, -1)],
  [v3(0, -1, 0), v3(1, 0, 0), v3(0, 0, 1)],
  [v3(0, 0, 1), v3(1, 0, 0), v3(0, 1, 0)],
  [v3(0, 0, -1), v3(-1, 0, 0), v3(0, 1, 0)],
];

/** Unit direction through the point (u, v) of a cube face. */
export function faceDir(out: Vec3, face: number, u: number, v: number): Vec3 {
  const [n, right, up] = FACES[face];
  addScaled(out, n, right, Math.tan(u * Math.PI / 4));
  return norm(out, addScaled(out, out, up, Math.tan(v * Math.PI / 4)));
}

/** The face a direction falls on (largest axis; ties to the lower face number). */
export function faceOf(d: Vec3): number {
  const ax = Math.abs(d.x), ay = Math.abs(d.y), az = Math.abs(d.z);
  if (ax >= ay && ax >= az) return d.x >= 0 ? 0 : 1;
  if (ay >= az) return d.y >= 0 ? 2 : 3;
  return d.z >= 0 ? 4 : 5;
}

/** The inverse of faceDir: face coordinates (u, v) of a direction on face `face`, written to out.x, out.y. */
export function faceUV(out: { x: number; y: number }, face: number, d: Vec3): { x: number; y: number } {
  const [n, right, up] = FACES[face];
  const dn = d.x * n.x + d.y * n.y + d.z * n.z;
  out.x = Math.atan((d.x * right.x + d.y * right.y + d.z * right.z) / dn) * 4 / Math.PI;
  out.y = Math.atan((d.x * up.x + d.y * up.y + d.z * up.z) / dn) * 4 / Math.PI;
  return out;
}
