/** How big an ambient ship is on screen, and the rule that keeps it a readable ship (M6 J1). Pure, nothing made per call.
 *
 *  - `cellBox`: the on-screen size, in scene cells (columns x rows), of a hull's box as it is turned (its F, U, R axes)
 *    seen from a camera (its right, up, back rows `m`, as dogCells.ts Projector keeps them): the box's outline projected
 *    flat at the ship's depth. A cell is twice as tall as wide.
 *  - `floorCells`: the least box a ship must have at a distance (FLOOR, log-interpolated between its points; P2: about two thirds of J1's near, now that hulls are to the
 *    player's scale: J1's 26 columns at 1.5k would draw a 90 long patrol six times its size), times the
 *    role's factor (a hauler 1.7x a shuttle). Beyond SHOW_FAR the ship is the painter's speck.
 *  - `silBoost`: the factor by which the hull is drawn larger (the whole ship, keeping its shape); capped so the hull never
 *    reaches the camera. The mesh and the painter's lights use the same. It depends on the distance alone (L1): the box it
 *    holds to the floor is the hull's typical one (`refBox`: the mean over the bearings it is seen from), not the box in this
 *    frame's view. A factor that followed the view made a ship swell and shrink as the camera turned or it did. */
import type { Vec3 } from './math';

/** Within this a ship keeps the floor's size; from here to MESH_FAR it shrinks to a speck little by little (L1: it is never swapped for one at once). */
export const SHOW_FAR = 25_000, MESH_FAR = 34_000;
export type Floor = readonly (readonly [number, number, number])[];
/** The hostiles' floor's points: distance, columns, rows (for a role of factor 1), on the hull's box. The glyphs drawn fill about
 *  0.7-0.8 of the box (thin parts and corners), so the box's floor is above the targets the drawn ship must meet (24x10 at
 *  1.5k, 14x6 at 3k, 7x3 to 25k: measured in the browser, M6 J1). */
export const FOE_FLOOR: Floor = [[1_500, 18, 7.4], [3_000, 17, 7], [10_000, 15, 6.3], [25_000, 14, 6], [MESH_FAR, 2.4, 1]];
/** The ambient ships' floor (P2b): it falls with the distance, so a far ship is small beside the station and the worlds and grows as it comes nearer. (It was the
 *  hostiles': 14 columns out to 25k, a hauler drawn thirty times its size, hung in the sky like a picture on a window.) A hauler is under 2.6 times its true size out to 10k. */
export const FLOOR: Floor = [[1_500, 14, 3.8], [3_000, 10.5, 2.8], [6_000, 7, 1.9], [10_000, 4.8, 1.3], [16_000, 3.4, 0.9], [25_000, 2.5, 0.7], [MESH_FAR, 1.6, 0.45]];
/** The floor's factor by role (hauler, shuttle, patrol, drifter): a hauler reads about 1.7x a shuttle. */
export const ROLE_K: readonly number[] = [1.7, 1, 1.15, 1], BULK_K = 2.6;
/** The most a hull is blown up, and the most of the distance its half length may take. */
export const MAX_BOOST = 90, REACH = 0.4;
/** How sharply the floor gives way to the true size: the drawn size is the p-norm of the two, so it always grows as a ship comes nearer, has no
 *  corner, and is the true size to 4% once that is twice the floor (P2: a patrol from about 250, a shuttle 350, a hauler 700). */
export const BLEND = 3;

export interface Cells { w: number; h: number }

/** The floor at `dist` for a role of factor `k`. */
export function floorCells(dist: number, k: number, out: Cells, F: Floor = FLOOR): Cells {
  const n = F.length;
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

/** The most a far ship is leaned toward the camera (radians). */
export const SHOW_ROLL = 0.95;
/** The lean of a ship seen from the unit way (a along its level up, b to its starboard, the rest along its nose): its top turned toward the
 *  camera; smooth all round the ship (L1): nothing from ahead or astern, and from below, where its belly shows its width, it fades away. */
export function leanOf(a: number, b: number): number {
  const u = Math.min(1, Math.max(0, 1 + a / 0.7));
  return -SHOW_ROLL * b * u * u * (3 - 2 * u);
}

const refs = new WeakMap<object, Cells>();
/** The typical on-screen width and height (world units, square to the view) of a hull's box at scale 1: the mean over bearings all round and
 *  a little above and below it, leaned as it is flown. Worked out once a hull and kept. */
export function refBox(min: readonly number[], max: readonly number[]): Cells {
  let r = refs.get(min);
  if (r) return r;
  const hx = (max[0] - min[0]) / 2, hy = (max[1] - min[1]) / 2, hz = (max[2] - min[2]) / 2;
  let w = 0, h = 0, n = 0;
  for (let i = 0; i < 24; i++) for (const el of [-0.35, -0.1, 0.1, 0.35]) {
    // the camera's way d (x ahead, y up, z starboard), its right (level) and up; the hull rolled about x by the lean
    const az = i / 24 * 2 * Math.PI, ce = Math.cos(el), dx = Math.cos(az) * ce, dy = Math.sin(el), dz = Math.sin(az) * ce, l = Math.hypot(dx, dz);
    const rx = dz / l, rz = -dx / l, ux = -dy * dx / l, uy = l, uz = -dy * dz / l, th = leanOf(dy, dz), c = Math.cos(th), s = Math.sin(th);
    // U = up cos - starboard sin, R = starboard cos + up sin (props.ts shipBasis)
    w += 2 * (Math.abs(rx) * hx + Math.abs(rz * s) * hy + Math.abs(rz * c) * hz);
    h += 2 * (Math.abs(ux) * hx + Math.abs(uy * c - uz * s) * hy + Math.abs(uz * c + uy * s) * hz); n++;
  }
  r = { w: w / n, h: h / n };
  refs.set(min, r);
  return r;
}

const fl: Cells = { w: 0, h: 0 };
/** The blow-up of a hull of role factor `k` and `length` (its built box `min`..`max` scaled by `s` to that length) at `dist` from the camera, on a
 *  grid of `rows` rows with half-angle tangent `tanY`: its typical box is at least the floor; 1 when it already is, 0 beyond MESH_FAR (the speck). */
export function silBoost(k: number, length: number, min: readonly number[], max: readonly number[], s: number, dist: number, rows: number, tanY: number, cap = MAX_BOOST, floor: Floor = FLOOR): number {
  if (dist > MESH_FAR) return 0;
  const box = refBox(min, max), row = 2 * dist * tanY / rows;   // world units a row; a column is half
  floorCells(dist, k, fl, floor);
  const f = Math.max(fl.w * row * 0.5 / (box.w * s), fl.h * row / (box.h * s));   // the blow-up that would just meet the floor
  return Math.max(1, Math.min(Math.cbrt(1 + f * f * f), cap, REACH * 2 * dist / length));
}
