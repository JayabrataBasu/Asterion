/** Sun visibility of the default planet's ground: how much of the (fixed) sun reaches the surface, from a march
 *  toward the sun over a coarse cube-face lattice of surface heights. The sun is fixed and the planet does not turn,
 *  so every value is static: the worker bakes it into the tile vertices. */
import type { Vec3 } from '../math';
import { type Planet, layoutOf, rawSurfaceRadius } from '../planet';
import { TILE_N, faceDir, faceOf, faceUV, finestDepth } from './cube';

/** Sun direction as the shaders write it (FS_SCENE's L). */
export const SUN = [0.568, 0.5165, 0.640] as const;
const SN = Math.hypot(SUN[0], SUN[1], SUN[2]);
/** SUN, normalised: HELIX's sun. */
export const SUN_DIR: Vec3 = { x: SUN[0] / SN, y: SUN[1] / SN, z: SUN[2] / SN };
/** The sun over planet `p`: its system's (Planet.sun, set only outside HELIX) or HELIX's. */
export const sunOf = (p: { readonly sun?: Vec3 }): Vec3 => p.sun ?? SUN_DIR;
/** GLSL for a shader's sun direction L: HELIX's `base` (as the shader always wrote it) plus uSunD, the system's sun
 *  less HELIX's. A program's uniforms start at zero, so HELIX's programs need no call; another system's are set
 *  once a jump (render.ts), never recompiled. */
export const sunGlsl = (base: string): string => `const vec3 L0 = vec3(${base});\nuniform vec3 uSunD;\n#define L (L0 + uSunD)`;

/** Lattice steps, in steps of the finest tile grid: 4 x and 16 x (42 and 170 units at the default radius). */
const LATTICE = [4, 16] as const;
export const SUN_LEVELS = LATTICE.length;
/** Half-width of the penumbra, in tangent of elevation. */
export const PENUMBRA = 0.06;
/** March distances: D0 x RATIO^i, below DMAX (units). */
const D0 = 20, RATIO = 1.55, DMAX = 4000;
/** Lattice cells along a block's edge; a block holds (B + 1)^2 heights. */
const SHIFT = 3, B = 1 << SHIFT, W = B + 1;

export interface SunField {
  radius: number; ceil: number;
  /** Lattice cells along a face's edge, per level. */
  cells: number[];
  /** Blocks along a face's edge, per level. */
  side: number[];
  /** Per level: face-major block arrays of heights above `radius`, filled on first use. */
  blocks: (Float32Array | undefined)[][];
  /** Per march step: distance, and the cosine and sine of the angle it spans at the centre. */
  dist: Float64Array; cos: Float64Array; sin: Float64Array;
  planet: Planet;
}

export function makeSunField(p: Planet): SunField {
  const fine = TILE_N * 2 ** finestDepth(p);
  const cells = LATTICE.map(k => fine / k), side = cells.map(n => Math.ceil(n / B));
  const d: number[] = [];
  for (let x = D0; x < DMAX; x *= RATIO) d.push(x);
  return {
    radius: p.radius, ceil: p.relief, cells, side, planet: p,
    blocks: side.map(s => new Array<Float32Array | undefined>(6 * s * s)),
    dist: Float64Array.from(d),
    cos: Float64Array.from(d, x => Math.cos(x / p.radius)),
    sin: Float64Array.from(d, x => Math.sin(x / p.radius)),
  };
}

let cached: SunField | undefined, cachedFor: object | undefined, cachedRadius = 0;
/** The planet's field, kept while its layout and radius stay the same (one per worker in practice). */
export function sunFieldOf(p: Planet): SunField {
  const l = layoutOf(p);
  if (!cached || cachedFor !== l || cachedRadius !== p.radius) {
    cached = makeSunField(p); cachedFor = l; cachedRadius = p.radius;
  }
  return cached;
}

const at = { x: 0, y: 0, z: 0 }, uv = { x: 0, y: 0 };

function fill(f: SunField, level: number, face: number, bi: number, bj: number): Float32Array {
  const n = f.cells[level], a = new Float32Array(W * W);
  for (let j = 0; j <= B; j++) {
    const gj = Math.min(n, bj * B + j);
    for (let i = 0; i <= B; i++) {
      const gi = Math.min(n, bi * B + i);
      // the same expression as the tile grid: lattice points are finest grid points
      faceDir(at, face, -1 + 2 * gi / n, -1 + 2 * gj / n);
      a[j * W + i] = rawSurfaceRadius(f.planet, at) - f.radius;
    }
  }
  return a;
}

/** Height above the radius at the unit direction (x, y, z), bilinear over the level's lattice. */
function lattice(f: SunField, level: number, x: number, y: number, z: number): number {
  at.x = x; at.y = y; at.z = z;
  const face = faceOf(at);
  faceUV(uv, face, at);
  const n = f.cells[level], s = f.side[level];
  const fu = Math.min(n - 1e-9, Math.max(0, (uv.x + 1) * 0.5 * n));
  const fv = Math.min(n - 1e-9, Math.max(0, (uv.y + 1) * 0.5 * n));
  const i = Math.floor(fu), j = Math.floor(fv), bi = i >> SHIFT, bj = j >> SHIFT;
  const k = (face * s + bj) * s + bi, list = f.blocks[level];
  const a = list[k] ?? (list[k] = fill(f, level, face, bi, bj));
  const li = i - bi * B, lj = j - bj * B, o = lj * W + li, du = fu - i, dv = fv - j;
  return (a[o] * (1 - du) + a[o + 1] * du) * (1 - dv) + (a[o + W] * (1 - du) + a[o + W + 1] * du) * dv;
}

/** 0..1, the share of the sun reaching the surface at the unit direction `dir`. It marches toward the sun over the
 *  level's lattice (bilinear heights, distances 20 x 1.55^i below 4,000, along the great circle, so curvature is
 *  exact), keeping the steepest elevation seen, and stops once the ray is above the highest ground. A smoothstep
 *  penumbra of +-PENUMBRA in tangent of elevation; 0 once the sun is that far below the horizon. A pure function of
 *  (dir, level): the lattice only caches the planet's heights. */
export function sunVisibility(f: SunField, dir: Vec3, level: number): number {
  const s = sunOf(f.planet), su = dir.x * s.x + dir.y * s.y + dir.z * s.z, ce = Math.sqrt(Math.max(0, 1 - su * su));
  if (ce < 1e-9) return su > 0 ? 1 : 0;
  const tanS = su / ce;
  if (tanS <= -PENUMBRA) return 0;
  // unit tangent toward the sun
  const tx = (s.x - dir.x * su) / ce, ty = (s.y - dir.y * su) / ce, tz = (s.z - dir.z * su) / ce;
  const R = f.radius, h0 = lattice(f, level, dir.x, dir.y, dir.z), r0 = R + h0, top = tanS + PENUMBRA;
  let hor = 0;
  for (let i = 0; i < f.dist.length; i++) {
    const d = f.dist[i];
    if (h0 + d * tanS + d * d / (2 * R) > f.ceil) break; // the ray is above any ground from here on
    const c = f.cos[i], sn = f.sin[i];
    const r = R + lattice(f, level, dir.x * c + tx * sn, dir.y * c + ty * sn, dir.z * c + tz * sn);
    const e = (r * c - r0) / (r * sn); // tangent of the elevation of that ground, seen from here
    if (e > hor) { hor = e; if (hor >= top) return 0; }
  }
  const q = Math.min(1, Math.max(0, (tanS - hor + PENUMBRA) / (2 * PENUMBRA)));
  return q * q * (3 - 2 * q);
}

/** The lattice level for a tile at `depth`: level 0 while the tile step is under twice its lattice step (84 units at
 *  the default radius), level 1 likewise (340); coarser tiles none (-1: drawn lit). At the default radius: level 0 for
 *  the finest depth and two above it, level 1 for the next two. */
export function sunLevel(p: Planet, depth: number): number {
  const coarser = 2 ** (finestDepth(p) - depth); // tile step in finest steps
  for (let level = 0; level < SUN_LEVELS; level++) if (coarser < 2 * LATTICE[level]) return level;
  return -1;
}
