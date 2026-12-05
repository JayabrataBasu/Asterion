/** How big an ambient ship is on screen, and the rule that keeps it a readable ship (M6 J1). Pure, nothing made per call.
 *
 *  - `cellBox`: the on-screen size, in scene cells (columns x rows), of a hull's box as it is turned (its F, U, R axes)
 *    seen from a camera (its right, up, back rows `m`, as dogCells.ts Projector keeps them): the box's outline projected
 *    flat at the ship's depth. A cell is twice as tall as wide.
 *  - `floorCells`: the least box a ship must have at a distance (FLOOR, log-interpolated between its points), times the
 *    role's factor (a hauler 1.7x a shuttle). Beyond SHOW_FAR the ship is the painter's speck.
 *  - `silBoost`: the factor by which the hull is drawn larger (the whole ship, keeping its shape) so that its box is at
 *    least the floor; capped so the hull never reaches the camera. The mesh and the painter's lights use the same. */
import type { Vec3 } from './math';

/** Within this a ship is always its mesh, never a speck. */
export const SHOW_FAR = 25_000;
/** The floor's points: distance, columns, rows (for a role of factor 1), on the hull's box. The glyphs drawn fill about
 *  0.7-0.8 of the box (thin parts and corners), so the box's floor is above the targets the drawn ship must meet (24x10 at
 *  1.5k, 14x6 at 3k, 7x3 to 25k: measured in the browser, M6 J1). */
export const FLOOR: readonly (readonly [number, number, number])[] = [[1_500, 26, 11], [3_000, 22, 9], [10_000, 18, 7], [25_000, 14, 6]];
/** The floor's factor by role (hauler, shuttle, patrol, drifter): a hauler reads about 1.7x a shuttle. */
export const ROLE_K: readonly number[] = [1.7, 1, 1.15, 1];
/** The most a hull is blown up, and the most of the distance its half length may take. */
export const MAX_BOOST = 40, REACH = 0.4;

export interface Cells { w: number; h: number }

/** The floor at `dist` for a role of factor `k`. */
export function floorCells(dist: number, k: number, out: Cells): Cells {
  const F = FLOOR, n = F.length;
  let w: number, h: number;
  if (dist <= F[0][0]) { w = F[0][1]; h = F[0][2]; }
  else if (dist >= F[n - 1][0]) { w = F[n - 1][1]; h = F[n - 1][2]; }
  else {
    let i = 0; while (dist > F[i + 1][0]) i++;
    const a = F[i], b = F[i + 1], t = Math.log(dist / a[0]) / Math.log(b[0] / a[0]);
    w = a[1] + (b[1] - a[1]) * t; h = a[2] + (b[2] - a[2]) * t;
  }
  out.w = w * k; out.h = h * k;
  return out;
}

/** The camera's right, up and back axes from its rotation `q` (as dogCells.ts Projector.set), into `m` (9). */
export function camAxes(q: { x: number; y: number; z: number; w: number }, m: Float64Array | number[]): void {
  const { x, y, z, w } = q;
  m[0] = 1 - 2 * (y * y + z * z); m[1] = 2 * (x * y + w * z); m[2] = 2 * (x * z - w * y);
  m[3] = 2 * (x * y - w * z); m[4] = 1 - 2 * (x * x + z * z); m[5] = 2 * (y * z + w * x);
  m[6] = 2 * (x * z + w * y); m[7] = 2 * (y * z - w * x); m[8] = 1 - 2 * (x * x + y * y);
}

/** The on-screen box (cells) of a hull whose built box is `min`..`max` (x ahead, y up, z starboard), scaled by `s`, turned
 *  to F, U, R, at `rel` from the camera (axes `m`), on a grid of `rows` rows with half-angle tangent `tanY`. Zero when
 *  behind the camera. */
export function cellBox(min: readonly number[], max: readonly number[], s: number, F: Readonly<Vec3>, U: Readonly<Vec3>, R: Readonly<Vec3>,
  rel: Readonly<Vec3>, m: ArrayLike<number>, rows: number, tanY: number, out: Cells): Cells {
  const depth = -(m[6] * rel.x + m[7] * rel.y + m[8] * rel.z);
  if (!(depth > 1)) { out.w = 0; out.h = 0; return out; }
  const hx = (max[0] - min[0]) * 0.5 * s, hy = (max[1] - min[1]) * 0.5 * s, hz = (max[2] - min[2]) * 0.5 * s;
  const wide = 2 * (Math.abs(F.x * m[0] + F.y * m[1] + F.z * m[2]) * hx + Math.abs(U.x * m[0] + U.y * m[1] + U.z * m[2]) * hy + Math.abs(R.x * m[0] + R.y * m[1] + R.z * m[2]) * hz);
  const tall = 2 * (Math.abs(F.x * m[3] + F.y * m[4] + F.z * m[5]) * hx + Math.abs(U.x * m[3] + U.y * m[4] + U.z * m[5]) * hy + Math.abs(R.x * m[3] + R.y * m[4] + R.z * m[5]) * hz);
  const row = 2 * depth * tanY / rows;   // world units a row; a column is half
  out.w = wide / (row * 0.5); out.h = tall / row;
  return out;
}

const fl: Cells = { w: 0, h: 0 }, bx: Cells = { w: 0, h: 0 };
/** The blow-up of a hull of role factor `k` and `length` (its built box `min`..`max` scaled by `s` to that length) so its
 *  on-screen box is at least the floor at its distance; 1 when it already is (or behind the camera), 0 beyond SHOW_FAR
 *  (the speck). */
export function silBoost(k: number, length: number, min: readonly number[], max: readonly number[], s: number, F: Readonly<Vec3>, U: Readonly<Vec3>, R: Readonly<Vec3>,
  rel: Readonly<Vec3>, m: ArrayLike<number>, rows: number, tanY: number, cap = MAX_BOOST): number {
  const dist = Math.hypot(rel.x, rel.y, rel.z);
  if (dist > SHOW_FAR) return 0;
  cellBox(min, max, s, F, U, R, rel, m, rows, tanY, bx);
  if (bx.w <= 0) return 1;
  floorCells(dist, k, fl);
  const need = Math.max(1, fl.w / bx.w, fl.h / bx.h);
  return Math.max(1, Math.min(need, cap, REACH * 2 * dist / length));
}
