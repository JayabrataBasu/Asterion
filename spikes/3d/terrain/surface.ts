/** One surface for drawing and collision: the default planet's finest tile mesh. A vertex is max(ground, water) at a
 *  grid point of the finest depth (tiles.ts builds the same vertices); between vertices the surface is the mesh
 *  triangle, so what is drawn near the ground is exactly what is hit. Moon and gas giants keep their own surfaces. */
import { type Vec3, v3 } from '../math';
import { type Planet, layoutOf, rawSurfaceRadius } from '../planet';
import { TILE_N, faceDir, faceOf, faceUV, finestDepth } from './cube';
import { MAX_SLOPE } from './sample';

/** Bound on the rise / run of any mesh triangle: a linear piece through three points of a function with slope at
 *  most s, two of its edges square to each other, can slope up to s * sqrt(2). */
export const SURFACE_SLOPE = MAX_SLOPE * Math.SQRT2;
/** Distance to the surface is at least the height above it divided by this. */
export const SLOPE_K = Math.sqrt(1 + SURFACE_SLOPE * SURFACE_SLOPE);
/** SLOPE_K of a planet's own land: a desert's mesas and dunes are steeper than MAX_SLOPE allows (sample.ts
 *  reliefSlope); every other land keeps SLOPE_K. */
export function slopeKOf(p: Planet): number {
  const s = layoutOf(p).maxSlope;
  return s === MAX_SLOPE ? SLOPE_K : Math.sqrt(1 + 2 * s * s);
}

// Vertex cache: direct-mapped on the low 6 bits of each grid index (a 64 x 64 window of the finest grid).
const BITS = 6, MASK = (1 << BITS) - 1, SLOTS = 1 << (2 * BITS);
const keys = new Float64Array(SLOTS).fill(-1);
const vals = new Float64Array(4 * SLOTS); // x, y, z (unit direction), radius
let owner: object | null = null, ownerRadius = 0;

const uv = { x: 0, y: 0 }, tmp = v3();
const A = v3(), B = v3(), C = v3();

/** The vertex (gi, gj) of the face's finest grid: direction and radius into `out`, `r` returned. */
function vertex(p: Planet, face: number, n: number, gi: number, gj: number, out: Vec3): number {
  const key = (face * (n + 1) + gi) * (n + 1) + gj, slot = ((gi & MASK) << BITS) | (gj & MASK), o = 4 * slot;
  if (keys[slot] === key) {
    out.x = vals[o]; out.y = vals[o + 1]; out.z = vals[o + 2];
    return vals[o + 3];
  }
  // the same expression as tiles.ts coord(): shared grid lines come out identical
  faceDir(out, face, -1 + 2 * gi / n, -1 + 2 * gj / n);
  const r = rawSurfaceRadius(p, out);
  keys[slot] = key;
  vals[o] = out.x; vals[o + 1] = out.y; vals[o + 2] = out.z; vals[o + 3] = r;
  return r;
}

/** Distance from the planet's centre to the surface toward the unit direction `dir`. For the default planet: the
 *  finest mesh triangle under `dir`, and `normal` (if given) gets its outward unit normal. For the moon and gas
 *  giants: their own surface, and the radial direction as normal. Allocation-free. */
export function surfaceAt(p: Planet, dir: Vec3, normal?: Vec3): number {
  if (p.kind) {
    if (normal) { normal.x = dir.x; normal.y = dir.y; normal.z = dir.z; }
    return rawSurfaceRadius(p, dir);
  }
  const l = layoutOf(p);
  if (l !== owner || p.radius !== ownerRadius) { owner = l; ownerRadius = p.radius; keys.fill(-1); }
  const n = TILE_N * 2 ** finestDepth(p);
  const face = faceOf(dir);
  faceUV(uv, face, dir);
  const gi = Math.min(n - 1, Math.max(0, Math.floor((uv.x + 1) / 2 * n)));
  const gj = Math.min(n - 1, Math.max(0, Math.floor((uv.y + 1) / 2 * n)));
  // the cell's triangles, as tiles.ts winds them: (a, b, c) and (a, c, d), a = (gi, gj), c = (gi + 1, gj + 1)
  const ra = vertex(p, face, n, gi, gj, A), rc = vertex(p, face, n, gi + 1, gj + 1, C);
  // the plane through the centre, a and c: which side of it dir is, against b's side (b = (gi + 1, gj))
  const cx = A.y * C.z - A.z * C.y, cy = A.z * C.x - A.x * C.z, cz = A.x * C.y - A.y * C.x;
  faceDir(tmp, face, -1 + 2 * (gi + 1) / n, -1 + 2 * gj / n);
  const bSide = tmp.x * cx + tmp.y * cy + tmp.z * cz, side = dir.x * cx + dir.y * cy + dir.z * cz;
  const rb = side * bSide >= 0 ? vertex(p, face, n, gi + 1, gj, B) : vertex(p, face, n, gi, gj + 1, B);
  // corners as points; B is the third one (b or d)
  const ax = A.x * ra, ay = A.y * ra, az = A.z * ra;
  const ux = B.x * rb - ax, uy = B.y * rb - ay, uz = B.z * rb - az;
  const vx = C.x * rc - ax, vy = C.y * rc - ay, vz = C.z * rc - az;
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const along = nx * dir.x + ny * dir.y + nz * dir.z;
  const r = (nx * ax + ny * ay + nz * az) / along;
  if (normal) {
    const k = (along < 0 ? -1 : 1) / Math.hypot(nx, ny, nz);
    nx *= k; ny *= k; nz *= k;
    normal.x = nx; normal.y = ny; normal.z = nz;
  }
  return r;
}
