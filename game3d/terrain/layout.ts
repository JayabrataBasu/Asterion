/** The planned geography of the default planet, built once from the seed: continents (skeleton lines with a half
 *  width), mountain chains with spurs, valleys from high in the chains to the sea, rivers on their floors and upland
 *  lakes, all indexed by a cube-face grid so that a height query (sample.ts) looks at few features.
 *  Deterministic: one seeded generator, no Math.random, no clock. Lengths are standard units (radius 6,900), see
 *  sample.ts; Line widths and levels are in true units, as the sampler returns them. */
import { type Vec3, v3 } from '../math';
import { noise } from './sample';
import {
  BANK, CAP_DN, CHAIN_HW_MIN, CONT_L, CREST_GRADE, CREST_PER_HW, COAST_AMP, E0_GRADE, FLOOR_GRADE, FOOT_L1, FOOT_OUT, G_CHAIN,
  G_CONT, G_FOOT, G_LAKE, G_RIVER, G_VALLEY, GRID, GROUPS, GULLY_GRADE, VALLEY_WG, LAT_MAX, RAMP, RING, RING_FALL, RING_W, RS, SHELF,
  SMAX_GRADE, STRIDE, WALL_K, WALL_MAX, WARP_AMP, WIDTH_GRADE, BASE_MAX, CEIL, baseAt, bodyBound, sampleTerrain, cellOf, coastNoise,
  contField, contRaw, contSeg, faceToDir, footSeg, warpOf, type Relief, reliefSlope,
} from './sample';
import { SUN } from './sun';

export type { Relief };
/** The kinds of world other than Terran whose land is planned here (T9). */
export type Biome = 'ice' | 'desert' | 'lava';
/** Each kind's relief (sample.ts Relief). Terran is today's land exactly. Ice keeps its seas (frozen, drawn so) and has
 *  a little more land; the desert is mostly land, dry, with mesas and dunes; lava keeps its seas, lakes and rivers
 *  (molten, drawn so) and about half land. */
export const RELIEF: Readonly<Record<'terran' | Biome, Readonly<Relief>>> = {
  terran: { share: 0.33, spread: 0.08, dry: false, mesa: 0, mesaStep: 1, dune: 0 },
  ice: { share: 0.42, spread: 0.08, dry: false, mesa: 0, mesaStep: 1, dune: 0 },
  desert: { share: 0.62, spread: 0.08, dry: true, mesa: 0.82, mesaStep: 46, dune: 9 },
  lava: { share: 0.48, spread: 0.08, dry: false, mesa: 0, mesaStep: 1, dune: 0 },
};

/** A line on the planet from head to mouth: unit points, full width and level (true units) at each point. */
export interface Line { pts: Float32Array; width: Float32Array; level: Float32Array }
/** A valley: level is the floor, width the floor width. `trunk` is the point range [from, to) of its mountain trunk
 *  (the fly-through part; empty if none); `rim` the rim-to-rim width it was laid out for; `end` how it ends: in the
 *  sea, or joining valley `into` at its point `at`. */
export interface Valley extends Line {
  trunk: [number, number]; end: 'sea' | 'join'; into: number; at: number; lake: number;
  /** Lowest smooth ground beside the floor (axis and both sides) that the floor was laid out against. */
  side: Float32Array;
}
/** A river: level is the water surface, width the full width; it lies on valley `valley` from its point `from`. */
export interface River extends Line { valley: number; from: number }
export interface Lake { centre: Vec3; radius: number; level: number; /** half axes, standard units */ a: number; b: number; valley: number; chain: number }
/** Per group, per cell (CSR): the segments that can matter there. Chain items are sorted by `ub`, an upper bound of
 *  their body over the cell, so a query stops early; continent and foot items are only those that can be the largest
 *  somewhere in the cell. */
export interface Index { start: Int32Array[]; items: Int32Array[]; ub: Float32Array[] }

export interface Layout {
  seed: number; radius: number; k: number; /** height scale, min(k, 1) */ hk: number;
  continents: Line[]; chains: Line[]; spurs: Line[]; valleys: Valley[]; rivers: River[]; lakes: Lake[];
  /** Gullies that fade out on the lower flanks (gullies that reach a valley are valleys, joining it). */
  gullies: Line[];
  /** Segment table (sample.ts STRIDE), its index, the continent field's floor and offset. */
  seg: Float64Array; index: Index; contFloor: number; delta: number;
  /** How the land is shaped (RELIEF), and the bound on its slope that follows (sample.ts reliefSlope). */
  relief: Readonly<Relief>; maxSlope: number;
  /** The sun the land was made under (Planet.sun, unit) outside HELIX; absent: HELIX's, SUN as written. */
  sun?: P3;
  /** Build time in milliseconds (performance.now where present). */
  buildMs: number;
  /** Build time by phase, milliseconds. */
  phases: Record<string, number>;
}

// ---- seeded randomness --------------------------------------------------------------------------------------------
function rngOf(seed: number): () => number {
  let a = (seed * 0x9e3779b1 + 0x6d2b79f5) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- sphere helpers (unit vectors; distances in standard units) ---------------------------------------------------
type P3 = { x: number; y: number; z: number };
const unit = (o: P3): P3 => { const n = 1 / Math.hypot(o.x, o.y, o.z); o.x *= n; o.y *= n; o.z *= n; return o; };
const cross3 = (a: P3, b: P3): P3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const dot3 = (a: P3, b: P3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const distS = (a: P3, b: P3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) * RS;
/** Moves p by `len` along the tangent h, and keeps h a unit tangent at the new point. */
function advance(p: P3, h: P3, len: number): void {
  const s = len / RS;
  p.x += h.x * s; p.y += h.y * s; p.z += h.z * s; unit(p);
  const d = dot3(h, p);
  h.x -= p.x * d; h.y -= p.y * d; h.z -= p.z * d; unit(h);
}
/** Turns the tangent h about the normal p by `a` radians (positive: toward p x h). */
function turn(h: P3, p: P3, a: number): void {
  const s = cross3(p, h), c = Math.cos(a), sn = Math.sin(a);
  h.x = h.x * c + s.x * sn; h.y = h.y * c + s.y * sn; h.z = h.z * c + s.z * sn; unit(h);
}
const offsetPt = (p: P3, side: P3, len: number): P3 => unit({ x: p.x + side.x * len / RS, y: p.y + side.y * len / RS, z: p.z + side.z * len / RS });
/** A random unit tangent at p. */
function randomTangent(p: P3, r: () => number): P3 {
  const a = Math.abs(p.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const e1 = unit(cross3(p, a)), e2 = cross3(p, e1), t = r() * Math.PI * 2;
  return unit({ x: e1.x * Math.cos(t) + e2.x * Math.sin(t), y: e1.y * Math.cos(t) + e2.y * Math.sin(t), z: e1.z * Math.cos(t) + e2.z * Math.sin(t) });
}
const sm = (t: number): number => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
const clamp = (v: number, a: number, b: number): number => v < a ? a : v > b ? b : v;

// ---- working polylines --------------------------------------------------------------------------------------------
interface Poly { p: P3[]; s: number[]; w: number[]; h: number[] } // points, arc position, half width, height
const newPoly = (): Poly => ({ p: [], s: [], w: [], h: [] });
function push(l: Poly, p: P3, w: number, h: number): void {
  l.s.push(l.p.length ? l.s[l.s.length - 1] + distS(l.p[l.p.length - 1], p) : 0);
  l.p.push(p); l.w.push(w); l.h.push(h);
}
/** Point of a polyline at arc position s (linear between points), with the tangent. */
function at(l: Poly, s: number): { p: P3; t: P3; i: number; f: number } {
  let i = 0;
  while (i < l.s.length - 2 && l.s[i + 1] < s) i++;
  const a = l.p[i], b = l.p[i + 1], f = clamp((s - l.s[i]) / Math.max(1e-9, l.s[i + 1] - l.s[i]), 0, 1);
  const p = unit({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f });
  const t0 = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }, d = dot3(t0, p);
  return { p, t: unit({ x: t0.x - p.x * d, y: t0.y - p.y * d, z: t0.z - p.z * d }), i, f };
}
/** Smooths a line's points in place (each moved toward the middle of its neighbours, ends kept), `passes` times:
 *  lines built from offsets of others inherit their kinks, which show as creases. */
function smoothPts(p: P3[], passes: number): void {
  for (let q = 0; q < passes; q++) {
    for (let i = 1; i + 1 < p.length; i++) {
      const a = p[i - 1], b = p[i + 1];
      p[i] = unit({ x: 0.5 * p[i].x + 0.25 * (a.x + b.x), y: 0.5 * p[i].y + 0.25 * (a.y + b.y), z: 0.5 * p[i].z + 0.25 * (a.z + b.z) });
    }
  }
}
/** Arc positions again after the points moved. */
function reArc(l: Poly): void { for (let i = 1; i < l.p.length; i++) l.s[i] = l.s[i - 1] + distS(l.p[i - 1], l.p[i]); }
/** Five-point moving average (ends use what they have). */
function smooth5(v: number[]): number[] {
  return v.map((_, i) => {
    let s = 0, n = 0;
    for (let k = Math.max(0, i - 2); k <= Math.min(v.length - 1, i + 2); k++) { s += v[k]; n++; }
    return s / n;
  });
}
/** Limits how fast values change along the line: |dv/ds| <= g (lowering only). */
function gradeLimit(v: number[], s: number[], g: number): void {
  for (let i = 1; i < v.length; i++) v[i] = Math.min(v[i], v[i - 1] + g * (s[i] - s[i - 1]));
  for (let i = v.length - 2; i >= 0; i--) v[i] = Math.min(v[i], v[i + 1] + g * (s[i + 1] - s[i]));
}

// ---- the segment table and index ----------------------------------------------------------------------------------
class Segs {
  data = new Float64Array(STRIDE * 1024); n = 0; group: number[] = []; lim: number[] = []; last: boolean[] = [];
  add(g: number, a: P3, b: P3, vals: number[], radius: number): number {
    if ((this.n + 1) * STRIDE > this.data.length) { const d = new Float64Array(this.data.length * 2); d.set(this.data); this.data = d; }
    const o = this.n * STRIDE, d = this.data;
    d[o] = a.x; d[o + 1] = a.y; d[o + 2] = a.z;
    d[o + 3] = b.x - a.x; d[o + 4] = b.y - a.y; d[o + 5] = b.z - a.z;
    const l2 = d[o + 3] ** 2 + d[o + 4] ** 2 + d[o + 5] ** 2;
    d[o + 6] = l2 > 0 ? 1 / l2 : 0;
    for (let i = 0; i < vals.length; i++) d[o + 7 + i] = vals[i];
    d[o + 15] = radius;
    this.group.push(g); this.lim.push(2); this.last.push(false);
    return this.n++;
  }
}

const COARSE = 8, FINE = GRID / COARSE;
/** Cube-face cells: centre directions and the chord radius (standard units) that holds each cell. */
function cells(n: number): { c: Float64Array; r: Float64Array } {
  const c = new Float64Array(6 * n * n * 3), r = new Float64Array(6 * n * n), d = v3(), q = v3();
  for (let f = 0; f < 6; f++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = f * n * n + j * n + i;
    faceToDir(d, f, (i + 0.5) / n * 2 - 1, (j + 0.5) / n * 2 - 1);
    c[3 * k] = d.x; c[3 * k + 1] = d.y; c[3 * k + 2] = d.z;
    let m = 0;
    for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      faceToDir(q, f, (i + a) / n * 2 - 1, (j + b) / n * 2 - 1);
      m = Math.max(m, distS(d, q));
    }
    r[k] = m * 1.02 + 1;
  }
  return { c, r };
}
const FINE_CELLS = cells(GRID), COARSE_CELLS = cells(COARSE);
/** Largest fine cell radius, and the smallest distance between neighbouring fine cell centres (standard units). */
const FINE_R_MAX = Math.max(...FINE_CELLS.r);
const FINE_PITCH = (() => {
  const c = FINE_CELLS.c;
  let m = Infinity;
  for (let k = 0; k < 6 * GRID * GRID; k++) {
    const i = k % GRID, j = Math.floor(k / GRID) % GRID;
    for (const n of [i + 1 < GRID ? k + 1 : -1, j + 1 < GRID ? k + GRID : -1]) if (n >= 0) {
      m = Math.min(m, Math.hypot(c[3 * k] - c[3 * n], c[3 * k + 1] - c[3 * n + 1], c[3 * k + 2] - c[3 * n + 2]) * RS);
    }
  }
  return m;
})();

function segCellDist(d: Float64Array, o: number, cx: number, cy: number, cz: number): number {
  const px = cx - d[o], py = cy - d[o + 1], pz = cz - d[o + 2];
  let t = (px * d[o + 3] + py * d[o + 4] + pz * d[o + 5]) * d[o + 6];
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = px - t * d[o + 3], dy = py - t * d[o + 4], dz = pz - t * d[o + 5];
  return Math.sqrt(dx * dx + dy * dy + dz * dz) * RS;
}

/** CSR list of the segments of group g whose reach overlaps each fine cell; coarse cells first narrow the search.
 *  A lake is a point (its record holds axes where a segment holds b - a). */
/** `coarseKeep`, if given, filters each coarse cell's candidates (segment numbers) before the fine pass. */
function buildGroup(segs: Segs, g: number, coarseKeep?: (k: number, cand: number[]) => number[]): { start: Int32Array; items: Int32Array } {
  const d = segs.data, nc = 6 * COARSE * COARSE, nf = 6 * GRID * GRID, cc = COARSE_CELLS.c, fc = FINE_CELLS.c;
  const cr = COARSE_CELLS.r, fr = FINE_CELLS.r, lake = g === G_LAKE;
  // each segment's bounding sphere (unit-sphere chord units): its middle, and half its length plus its reach
  const ids: number[] = [];
  for (let s = 0; s < segs.n; s++) if (segs.group[s] === g) ids.push(s);
  const m = ids.length, mid = new Float64Array(3 * m), rad = new Float64Array(m), reach = new Float64Array(m);
  ids.forEach((s, q) => {
    const o = s * STRIDE, h = lake ? 0 : 0.5;
    mid[3 * q] = d[o] + h * d[o + 3]; mid[3 * q + 1] = d[o + 1] + h * d[o + 4]; mid[3 * q + 2] = d[o + 2] + h * d[o + 5];
    reach[q] = d[o + 15];
    rad[q] = d[o + 15] / RS + (lake ? 0 : 0.5 / Math.sqrt(d[o + 6] || 1e30));
  });
  let pairs = new Int32Array(1 << 16), np = 0;
  const count = new Int32Array(nf + 1);
  const pair = (k: number, s: number): void => {
    if (np + 2 > pairs.length) { const p2 = new Int32Array(pairs.length * 2); p2.set(pairs); pairs = p2; }
    pairs[np++] = k; pairs[np++] = s; count[k + 1]++;
  };
  // short reach: a window of cells round the segment on its own face (the coarse pass below takes the rest)
  const local = new Uint8Array(m);
  if (!lake && g !== G_CONT) for (let q = 0; q < m; q++) {
    const mx = mid[3 * q], my = mid[3 * q + 1], mz = mid[3 * q + 2], c0 = cellOf(mx, my, mz);
    const f = Math.floor(c0 / (GRID * GRID)), i0 = c0 % GRID, j0 = Math.floor(c0 / GRID) % GRID;
    const R = Math.ceil((rad[q] * RS + FINE_R_MAX) / FINE_PITCH);
    if (R > 8 || i0 - R < 0 || j0 - R < 0 || i0 + R >= GRID || j0 + R >= GRID) continue;
    local[q] = 1;
    const o = ids[q] * STRIDE;
    for (let j = j0 - R; j <= j0 + R; j++) for (let i = i0 - R; i <= i0 + R; i++) {
      const k = f * GRID * GRID + j * GRID + i, x = fc[3 * k], y = fc[3 * k + 1], z = fc[3 * k + 2], rk = fr[k];
      const dx = x - mx, dy = y - my, dz = z - mz, lim = rad[q] + rk / RS;
      if (dx * dx + dy * dy + dz * dz > lim * lim) continue;
      if (segCellDist(d, o, x, y, z) <= reach[q] + rk) pair(k, ids[q]);
    }
  }
  const coarse: number[][] = Array.from({ length: nc }, () => []);
  for (let q = 0; q < m; q++) {
    if (local[q]) continue;
    const mx = mid[3 * q], my = mid[3 * q + 1], mz = mid[3 * q + 2];
    for (let k = 0; k < nc; k++) {
      const dx = cc[3 * k] - mx, dy = cc[3 * k + 1] - my, dz = cc[3 * k + 2] - mz, lim = rad[q] + cr[k] / RS;
      if (dx * dx + dy * dy + dz * dz <= lim * lim) coarse[k].push(q);
    }
  }
  if (coarseKeep) for (let k = 0; k < nc; k++) if (coarse[k].length) {
    const keep = new Set(coarseKeep(k, coarse[k].map(q => ids[q])));
    coarse[k] = coarse[k].filter(q => keep.has(ids[q]));
  }
  for (let f = 0; f < 6; f++) for (let cj = 0; cj < COARSE; cj++) for (let ci = 0; ci < COARSE; ci++) {
    const cand = coarse[f * COARSE * COARSE + cj * COARSE + ci];
    if (!cand.length) continue;
    for (let j = cj * FINE; j < (cj + 1) * FINE; j++) for (let i = ci * FINE; i < (ci + 1) * FINE; i++) {
      const k = f * GRID * GRID + j * GRID + i, x = fc[3 * k], y = fc[3 * k + 1], z = fc[3 * k + 2], rk = fr[k];
      for (let c = 0; c < cand.length; c++) {
        const q = cand[c], dx = x - mid[3 * q], dy = y - mid[3 * q + 1], dz = z - mid[3 * q + 2], lim = rad[q] + rk / RS;
        if (dx * dx + dy * dy + dz * dz > lim * lim) continue;
        const o = ids[q] * STRIDE;
        // continents are pruned by value afterwards: the sphere test is enough for them
        const dd = lake || g === G_CONT ? Math.sqrt(dx * dx + dy * dy + dz * dz) * RS - (lake ? 0 : rad[q] * RS - reach[q]) : segCellDist(d, o, x, y, z);
        if (dd > reach[q] + rk) continue;
        pair(k, ids[q]);
      }
    }
  }
  for (let k = 0; k < nf; k++) count[k + 1] += count[k];
  const items = new Int32Array(np / 2), fill = count.slice(0, nf);
  for (let q = 0; q < np; q += 2) items[fill[pairs[q]]++] = pairs[q + 1];
  return { start: count, items };
}
/** Keeps in each cell only the items whose value at the centre, raised by `lip` per unit over the cell's radius,
 *  can reach the best value there lowered the same way (`floor`: the value when none is larger). */
function prune(start: Int32Array, items: Int32Array, val: (o: number, k: number) => number, centre: (k: number) => void, lip: number, floor: number): { start: Int32Array; items: Int32Array } {
  const nf = start.length - 1, out = new Int32Array(items.length), ns = new Int32Array(nf + 1), v: number[] = [];
  let n = 0;
  for (let k = 0; k < nf; k++) {
    const a = start[k], b = start[k + 1];
    ns[k] = n;
    if (b <= a) continue;
    centre(k);
    let best = floor;
    v.length = 0;
    for (let q = a; q < b; q++) { const x = val(items[q] * STRIDE, k); v.push(x); if (x > best) best = x; }
    const m = 2 * lip * FINE_CELLS.r[k];
    if (best === floor && Math.max(...v) + m / 2 < floor) continue;
    for (let q = a; q < b; q++) if (v[q - a] + m >= best) out[n++] = items[q];
  }
  ns[nf] = n;
  return { start: ns, items: out.slice(0, n) };
}

function setGroup(L: Layout, segs: Segs, g: number): void {
  const d = segs.data, fc = FINE_CELLS.c, cc = COARSE_CELLS.c;
  // continents reach far: prune by value on the coarse cells first, then on the fine ones
  const keepCont = (k: number, cand: number[]): number[] => {
    warpOf(L.seed, cc[3 * k], cc[3 * k + 1], cc[3 * k + 2]);
    const v = cand.map(s => contSeg(d, s * STRIDE)), best = Math.max(-L.contFloor, ...v), m = 2 * CONT_L * COARSE_CELLS.r[k];
    return cand.filter((_, i) => v[i] + m >= best);
  };
  let { start, items } = buildGroup(segs, g, g === G_CONT ? keepCont : undefined);
  let ub = new Float32Array(0);
  if (g === G_CONT) {
    L.seg = d;
    ({ start, items } = prune(start, items, o => contSeg(d, o), k => warpOf(L.seed, fc[3 * k], fc[3 * k + 1], fc[3 * k + 2]), CONT_L, -L.contFloor));
  } else if (g === G_FOOT) {
    ({ start, items } = prune(start, items, (o, k) => footSeg(d, o, fc[3 * k], fc[3 * k + 1], fc[3 * k + 2]), () => undefined, FOOT_L1, 0));
  } else if (g === G_CHAIN) {
    ub = new Float32Array(items.length);
    const nf = start.length - 1;
    for (let k = 0; k < nf; k++) {
      const a = start[k], b = start[k + 1];
      if (b <= a) continue;
      const pairs: [number, number][] = [];
      for (let q = a; q < b; q++) {
        const o = items[q] * STRIDE;
        pairs.push([bodyBound(d, o, Math.max(0, segCellDist(d, o, fc[3 * k], fc[3 * k + 1], fc[3 * k + 2]) - FINE_CELLS.r[k])), items[q]]);
      }
      pairs.sort((x, y) => y[0] - x[0]);
      pairs.forEach(([u, it], i) => { ub[a + i] = u; items[a + i] = it; });
    }
  }
  L.seg = d; L.index.start[g] = start; L.index.items[g] = items; L.index.ub[g] = ub;
}

function toLine(l: Poly, widthK: number, levelK: number): Line {
  const pts = new Float32Array(l.p.length * 3);
  l.p.forEach((p, i) => { pts[3 * i] = p.x; pts[3 * i + 1] = p.y; pts[3 * i + 2] = p.z; });
  return { pts, width: Float32Array.from(l.w, w => 2 * w * widthK), level: Float32Array.from(l.h, h => h * levelK) };
}
const ptOf = (line: Line, i: number): P3 => ({ x: line.pts[3 * i], y: line.pts[3 * i + 1], z: line.pts[3 * i + 2] });

// ---- the build ----------------------------------------------------------------------------------------------------
/** Highest laid-out crest: rock on top makes the summits, up to about 480. */
const CREST_TOP = 460;
const CONT_STEP = 700, CHAIN_STEP = 120, VALLEY_STEP = 50, FOOT_EVERY = 4;

/** `sun`: the system's sun direction (unit) outside HELIX; absent: HELIX's. */
export function makeLayout(seed: number, radius: number, relief: Readonly<Relief> = RELIEF.terran, sun?: P3): Layout {
  const t0 = typeof performance === 'undefined' ? 0 : performance.now();
  const r = rngOf(seed), k = radius / RS, hk = Math.min(k, 1);
  const L: Layout = {
    seed, radius, k, hk, continents: [], chains: [], spurs: [], valleys: [], rivers: [], lakes: [], gullies: [],
    seg: new Float64Array(0), index: { start: [], items: [], ub: [] }, contFloor: SHELF + COAST_AMP, delta: 0, buildMs: 0, phases: {},
    relief, maxSlope: reliefSlope(relief),
  };
  if (sun) L.sun = { x: sun.x, y: sun.y, z: sun.z };
  const segs = new Segs();
  const now = (): number => typeof performance === 'undefined' ? 0 : performance.now();
  let tp = t0;
  const phase = (name: string): void => { const t = now(); L.phases[name] = (L.phases[name] ?? 0) + t - tp; tp = t; };
  const conts = continents(r, sunOfLayout(L));
  phase('contGen');
  // calibrate the coast offset to the land share wanted, on an even spread of points
  const contSegs = (floor: number): void => {
    segs.n = 0; segs.group = []; segs.lim = []; segs.last = [];
    for (const c of conts) {
      for (let i = 0; i + 1 < c.p.length; i++) segs.add(G_CONT, c.p[i], c.p[i + 1], [c.w[i], c.w[i + 1]], Math.max(c.w[i], c.w[i + 1]) + floor + WARP_AMP);
    }
  };
  // empty lists for every group, then the continents in one cell that every query is sent to, for the calibration
  const nf = 6 * GRID * GRID;
  for (let g = 0; g < GROUPS; g++) { L.index.start[g] = new Int32Array(nf + 1); L.index.items[g] = new Int32Array(0); L.index.ub[g] = new Float32Array(0); }
  // the index is built once with the most the floor can be (a superset of what the final floor needs), then the
  // calibration reads it
  L.contFloor = SHELF + COAST_AMP + 2500;
  contSegs(L.contFloor);
  setGroup(L, segs, G_CONT);
  phase('contIndex');
  const share = relief.share + relief.spread * r(), N = 2500, cfs = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const y = 1 - 2 * (i + 0.5) / N, q = Math.sqrt(1 - y * y), a = i * Math.PI * (3 - Math.sqrt(5));
    const x = q * Math.cos(a), z = q * Math.sin(a);
    cfs[i] = contRaw(L, x, y, z, cellOf(x, y, z)) + coastNoise(seed);
  }
  const sorted = Array.from(cfs).sort((a, b) => a - b);
  L.delta = clamp(-sorted[Math.floor((1 - share) * N)], -2000, 2500);
  L.contFloor = SHELF + COAST_AMP + Math.max(0, L.delta);

  phase('continents');
  // mountain chains and spurs
  const chains: Poly[] = [], spurs: Poly[] = [], chainOf: number[] = [];
  conts.forEach((c, ci) => {
    const made = chainsFor(L, c, r);
    for (const ch of made) { chains.push(ch); chainOf.push(ci); }
  });
  for (const ch of chains) {
    const tw = twinFor(L, ch, r);
    if (tw) spurs.push(tw);
    spurs.push(...spursFor(L, ch, r));
  }
  const addChain = (ch: Poly): void => {
    for (let i = 0; i + 1 < ch.p.length; i++) {
      const hw = Math.max(ch.w[i], ch.w[i + 1]);
      segs.add(G_CHAIN, ch.p[i], ch.p[i + 1], [ch.h[i], ch.h[i + 1], ch.w[i], ch.w[i + 1]], hw + 1);
    }
    // the foot reaches far but is smooth: a coarser copy of the line, every FOOT_EVERY points
    for (let i = 0; i + 1 < ch.p.length; i += FOOT_EVERY) {
      const j = Math.min(i + FOOT_EVERY, ch.p.length - 1), hw = Math.max(ch.w[i], ch.w[j]);
      segs.add(G_FOOT, ch.p[i], ch.p[j], [ch.w[i], ch.w[j]], hw + FOOT_OUT + 1);
    }
  };
  phase('chains');
  chains.forEach(addChain); spurs.forEach(addChain);
  setGroup(L, segs, G_CHAIN); setGroup(L, segs, G_FOOT);
  phase('index2');

  // valleys, then lakes on them, then rivers
  const hash = new PointHash(), vb = valleys(L, chains, r, hash);
  phase('valleys');
  const lakeX = lakes(L, chains, vb, r);
  // a lake may have raised a host's floor below it: joining valleys meet it again (hosts come first)
  for (const v of vb) {
    if (v.end !== 'join') continue;
    const n = v.floor.length, host = vb[v.into], hf = host.floor[upAt(v, host)], jp = host.poly.p[v.at];
    for (let i = 0; i < n; i++) if (distS(v.poly.p[i], jp) < host.poly.w[v.at] + 60) v.floor[i] = hf;
    v.floor[n - 1] = hf;
    for (let i = n - 2; i >= 0; i--) v.floor[i] = Math.max(v.floor[i], v.floor[i + 1]);
  }
  const rivers = riversFor(vb);
  phase('lakes+rivers');
  const all = vb.slice();
  gullies(L, [...chains, ...spurs], all, hash, r);
  phase('gullies');

  // final segments and index
  for (const [vi, v] of all.entries()) {
    for (let i = 0; i + 1 < v.poly.p.length; i++) {
      const fl = Math.min(v.floor[i], v.floor[i + 1]), wf = Math.max(v.poly.w[i], v.poly.w[i + 1]);
      // the carve no longer bites once floor + wall passes the highest base
      const reach = wf + v.lat + WALL_K + Math.max(0, BASE_MAX - fl - wallAt(WALL_K, v, i)) / WALL_MAX + 1;
      segs.add(G_VALLEY, v.poly.p[i], v.poly.p[i + 1], [v.floor[i], v.floor[i + 1], v.poly.w[i], v.poly.w[i + 1],
        v.e0[i], v.e0[i + 1], v.smax[i], v.smax[i + 1]], reach);
      const o = (segs.n - 1) * STRIDE, last = v.poly.p.length - 1, tg = (arr: number[], j: number): number => (arr[Math.min(last, j + 1)] - arr[Math.max(0, j - 1)]) / (Math.min(last, j + 1) - Math.max(0, j - 1));
      segs.data[o + 17] = v.lat; segs.data[o + 24] = vi;
      [v.poly.w, v.e0, v.smax].forEach((arr, q) => { segs.data[o + 18 + 2 * q] = tg(arr, i); segs.data[o + 19 + 2 * q] = tg(arr, i + 1); });
      segs.last[segs.n - 1] = i + 2 === v.poly.p.length;
    }
  }
  for (const rv of rivers) {
    for (let i = 0; i + 1 < rv.poly.p.length; i++) {
      segs.add(G_RIVER, rv.poly.p[i], rv.poly.p[i + 1], [rv.poly.h[i], rv.poly.h[i + 1], rv.poly.w[i], rv.poly.w[i + 1], rv.depth], Math.max(rv.poly.w[i], rv.poly.w[i + 1]) + 13);
      segs.last[segs.n - 1] = i + 2 === rv.poly.p.length;
    }
  }
  L.lakes.forEach((lk, li) => {
    const u = lakeX[li].u, vv = cross3(lk.centre, u);
    const reach = (1.2 + (RING_W + (lk.level / hk + RING + 260) / RING_FALL) / lk.b) * lk.a;
    segs.add(G_LAKE, lk.centre, lk.centre, [], reach);
    const o = (segs.n - 1) * STRIDE, d = segs.data;
    d[o + 3] = u.x; d[o + 4] = u.y; d[o + 5] = u.z; d[o + 6] = vv.x; d[o + 7] = vv.y; d[o + 8] = vv.z;
    d[o + 9] = lk.a; d[o + 10] = lk.b; d[o + 11] = lk.level / hk; d[o + 12] = lakeX[li].depth;
  });
  phase('segments');
  setGroup(L, segs, G_VALLEY); setGroup(L, segs, G_RIVER); setGroup(L, segs, G_LAKE);
  for (let s = 0; s < segs.n; s++) if (segs.group[s] === G_VALLEY || segs.group[s] === G_RIVER) {
    const o = s * STRIDE, d = segs.data, len = RS / Math.sqrt(d[o + 6] || 1);
    d[o + 15] = len;
    // the fall per unit past the foot: the gentler of this and the next segment's grade; past a line's end, a rise
    const g = Math.max(0, (d[o + 7] - d[o + 8]) / len), on = (s + 1) * STRIDE;
    const gn = segs.last[s] ? -CAP_DN : Math.max(0, (d[on + 7] - d[on + 8]) / (RS / Math.sqrt(d[on + 6] || 1)));
    d[o + 16] = segs.last[s] ? -CAP_DN : Math.min(g, gn);
  }
  L.seg = segs.data.slice(0, segs.n * STRIDE);
  clearTrunks(L, all);
  phase('index3');

  // exported lines (true units)
  L.continents = conts.map(c => toLine(c, k, hk));
  L.chains = chains.map(c => toLine(c, k, hk));
  L.spurs = spurs.map(c => toLine(c, k, hk));
  // valleys, then the gullies that reach a valley (as side valleys joining it); those that fade out apart
  const ids = new Map<number, number>();
  all.forEach((v, i) => { if (!v.gully || v.into !== -2) ids.set(i, ids.size); });
  L.valleys = all.filter((_, i) => ids.has(i)).map(v => {
    const line = toLine({ ...v.poly, h: v.floor }, k, hk);
    return { ...line, trunk: v.trunk, end: v.end, into: v.end === 'join' ? ids.get(v.into)! : v.into, at: v.at, lake: v.lake, side: Float32Array.from(v.cmin, c => c * hk) };
  });
  L.gullies = all.filter((_, i) => !ids.has(i)).map(v => toLine({ ...v.poly, h: v.floor }, k, hk));
  L.rivers = rivers.map(rv => ({ ...toLine(rv.poly, k, hk), valley: rv.valley, from: rv.from }));
  L.buildMs = (typeof performance === 'undefined' ? 0 : performance.now()) - t0;
  return L;
}

// ---- continents ---------------------------------------------------------------------------------------------------
function continents(r: () => number, sun: readonly number[]): Poly[] {
  const n = 4 + Math.floor(r() * 4), area = 4 * Math.PI * RS * RS;
  const weights = Array.from({ length: n }, (_, i) => i === 0 ? 1.5 : 0.6 + 0.8 * r()), wsum = weights.reduce((a, b) => a + b, 0);
  const out: Poly[] = [], centres: P3[] = [];
  for (let c = 0; c < n; c++) {
    // a centre away from the others
    let p: P3 = { x: 1, y: 0, z: 0 };
    for (let tries = 0; tries < 200; tries++) {
      // the last one near a pole (land under the ice), the others away from them
      const y0 = (2 * r() - 1) * 0.72, y = c === n - 1 ? Math.sign(y0 || 1) * (0.78 + 0.12 * Math.abs(y0) / 0.72) : y0;
      const q = Math.sqrt(1 - y * y), a = r() * Math.PI * 2;
      p = { x: q * Math.cos(a), y, z: q * Math.sin(a) };
      // the first and largest one in daylight: about 55 degrees from the point under the sun (the sun is fixed)
      if (c === 0) {
        const sn = Math.hypot(sun[0], sun[1], sun[2]), su = { x: sun[0] / sn, y: sun[1] / sn, z: sun[2] / sn }, t = randomTangent(su, r);
        p = unit({ x: su.x * Math.cos(0.96) + t.x * Math.sin(0.96), y: su.y * Math.cos(0.96) + t.y * Math.sin(0.96), z: su.z * Math.cos(0.96) + t.z * Math.sin(0.96) });
        if (Math.abs(p.y) > 0.72) continue;
      }
      if (centres.every(o => Math.acos(clamp(dot3(o, p), -1, 1)) > 1.05 - tries * 0.003)) break;
    }
    centres.push(p);
    const a = 0.4 * area * weights[c] / wsum, aspect = 2.2 + 2.2 * r();
    const hw = Math.sqrt(a / (2 * aspect + Math.PI)), len = aspect * hw;
    // skeleton: walk both ways from the centre with a wandering heading
    const h0 = randomTangent(p, r), poly = newPoly(), half: P3[][] = [];
    for (const sgn of [1, -1]) {
      const q = { ...p }, h = { x: h0.x * sgn, y: h0.y * sgn, z: h0.z * sgn }, pts: P3[] = [];
      let bend = (r() - 0.5) * 0.25;
      for (let s = CONT_STEP; s <= len / 2; s += CONT_STEP) {
        bend = clamp(bend * 0.7 + (r() - 0.5) * 0.18, -0.22, 0.22);
        turn(h, q, bend); advance(q, h, CONT_STEP);
        if (centres.some((o, i) => i !== c && distS(o, q) < 4200)) break;
        pts.push({ ...q });
      }
      half.push(pts);
    }
    const all = [...half[1].reverse(), p, ...half[0]];
    const phase = r() * 100;
    for (const q of all) push(poly, q, 0, 0);
    poly.w = poly.s.map(s => hw * (0.55 + 0.6 * noise(s / 2600 + phase, 0.5, 0.5, 7) + 0.25 * noise(s / 1100 + phase, 3.5, 0.5, 7)));
    gradeLimit(poly.w, poly.s, WIDTH_GRADE);
    out.push(poly);
    // one or two lobes branching off
    const lobes = 2 + Math.floor(r() * 3);
    for (let b = 0; b < lobes && poly.p.length > 4; b++) {
      const i = 1 + Math.floor(r() * (poly.p.length - 2)), base = at(poly, poly.s[i]);
      const q = { ...base.p }, h = { ...base.t };
      turn(h, q, (r() < 0.5 ? 1 : -1) * (0.7 + 0.5 * r()));
      const lobe = newPoly(), lw = poly.w[i] * (0.3 + 0.3 * r()), ll = len * (0.2 + 0.3 * r());
      push(lobe, { ...q }, lw, 0);
      for (let s = CONT_STEP; s <= ll; s += CONT_STEP) {
        turn(h, q, (r() - 0.5) * 0.3); advance(q, h, CONT_STEP);
        if (centres.some((o, j) => j !== c && distS(o, q) < 4200)) break;
        push(lobe, { ...q }, lw * (1 - 0.55 * s / ll), 0);
      }
      gradeLimit(lobe.w, lobe.s, WIDTH_GRADE);
      if (lobe.p.length > 1) out.push(lobe);
    }
  }
  return out;
}

// ---- chains -------------------------------------------------------------------------------------------------------
const cfAt = (l: Layout, p: P3): number => contField(l, p.x, p.y, p.z, cellOf(p.x, p.y, p.z));
const baseOf = (l: Layout, p: P3): number => baseAt(l, p.x, p.y, p.z, cellOf(p.x, p.y, p.z));

/** Crest heights along a chain: summits and saddles, one or two passes, ends tapering into foothills. */
function crest(ch: Poly, hc: number, r: () => number): void {
  const len = ch.s[ch.s.length - 1], phase = r() * 100;
  const passes = Array.from({ length: 1 + Math.floor(r() * 2) }, () => len * (0.25 + 0.5 * r()));
  ch.h = ch.s.map((s, i) => {
    // summits and saddles at two scales: a peaked (folded) noise along the crest
    const n1 = 1 - Math.abs(2 * noise(s / 900 + phase, 0.5, 0.5, 9) - 1), n2 = noise(s / 330 + phase, 2.5, 0.5, 9);
    let h = Math.min(CREST_TOP, hc * (0.66 + 0.26 * n1 + 0.2 * n2));
    for (const ps of passes) { const x = (s - ps) / 420; if (Math.abs(x) < 1) h *= 1 - 0.45 * (1 - x * x) ** 2; }
    h *= 0.3 + 0.7 * sm(Math.min(s, len - s) / 900);
    return Math.min(h, CREST_PER_HW * ch.w[i]);
  });
  gradeLimit(ch.h, ch.s, CREST_GRADE);
  (ch as Poly & { passes?: number[] }).passes = passes;
}

function chainsFor(l: Layout, c: Poly, r: () => number): Poly[] {
  const len = c.s[c.s.length - 1];
  if (len < 3600) return [];
  const out: Poly[] = [];
  const want = len > 11000 ? 2 : 1;
  for (let n = 0; n < want; n++) {
    let best: Poly | null = null;
    for (let attempt = 0; attempt < 6 && !best; attempt++) {
      const hw = 620 + 280 * r(), span = clamp(len * (want === 2 ? 0.45 : 0.82), 3000, 9000);
      const s0 = want === 2 ? (n === 0 ? 0.04 : 0.53) * len : (len - span) / 2 * (0.4 + 0.6 * r());
      const side = r() < 0.5 ? 1 : -1, frac = attempt < 3 ? 0.25 + 0.5 * r() : 0, phase = r() * 100;
      const ch = newPoly();
      for (let s = s0; s <= s0 + span; s += CHAIN_STEP) {
        const a = at(c, s), cw = c.w[a.i] + (c.w[Math.min(a.i + 1, c.w.length - 1)] - c.w[a.i]) * a.f;
        const perp = cross3(a.p, a.t);
        const off = side * frac * Math.max(0, cw - hw - 900) + 380 * (2 * noise(s / 2200 + phase, 0.5, 0.5, 13) - 1);
        push(ch, offsetPt(a.p, perp, off), hw * (0.92 + 0.16 * noise(s / 3000 + phase, 1.5, 0.5, 13)), 0);
      }
      // the offsets follow the skeleton's straight pieces: smooth away the kinks at its points
      smoothPts(ch.p, 12); reArc(ch);
      gradeLimit(ch.w, ch.s, WIDTH_GRADE);
      // keep the longest run that stays well inland
      let runA = 0, bestA = 0, bestB = -1;
      for (let i = 0; i < ch.p.length; i++) {
        if (cfAt(l, ch.p[i]) < ch.w[i] * 0.9 + 350) { runA = i + 1; continue; }
        if (i - runA > bestB - bestA) { bestA = runA; bestB = i; }
      }
      if (bestB < 0 || ch.s[bestB] - ch.s[bestA] < 3000) continue;
      const kept = newPoly();
      for (let i = bestA; i <= bestB; i++) push(kept, ch.p[i], ch.w[i], 0);
      crest(kept, Math.min(CREST_TOP, CREST_PER_HW * hw) * (0.88 + 0.12 * r()), r);
      best = kept;
    }
    if (best) out.push(best);
  }
  return out;
}

interface Twin { s0: number; s1: number; sd: number; o: number }
/** A lower sister ridge along one flank of a chain for part of its length, close enough that the longitudinal valley
 *  between them is 250..700 rim to rim: the long trunk valleys and their lakes lie there. */
function twinFor(l: Layout, ch: Poly, r: () => number): Poly | null {
  const len = ch.s[ch.s.length - 1], sd0 = r() < 0.5 ? 1 : -1, o = 450 + 50 * r();
  const ls = clamp(len * (0.35 + 0.15 * r()), 1800, 3600), s0 = (len - ls) * (0.3 + 0.4 * r()), s1 = s0 + ls;
  return twinSide(l, ch, sd0, o, s0, s1) ?? twinSide(l, ch, -sd0, o, s0, s1);
}
function twinSide(l: Layout, ch: Poly, sd: number, o: number, s0: number, s1: number): Poly | null {
  const tw = newPoly();
  for (let s = s0; s <= s1; s += CHAIN_STEP) {
    const a = at(ch, s), perp = cross3(a.p, a.t), q = offsetPt(a.p, perp, sd * o);
    const hw = Math.max(CHAIN_HW_MIN, ch.w[a.i] * 0.75);
    if (cfAt(l, q) < 0.6 * hw + 200) return null;
    push(tw, q, hw, 0);
    tw.h[tw.h.length - 1] = Math.min(CREST_PER_HW * hw, ch.h[a.i] * 0.85 * (0.35 + 0.65 * sm(Math.min(s - s0, s1 - s) / 500)));
  }
  gradeLimit(tw.h, tw.s, CREST_GRADE);
  (ch as Poly & { twin?: Twin }).twin = { s0, s1, sd, o };
  return tw;
}

function spursFor(l: Layout, ch: Poly, r: () => number): Poly[] {
  const out: Poly[] = [], len = ch.s[ch.s.length - 1], n = 3 + Math.floor(r() * 4);
  for (let b = 0; b < n; b++) {
    const a = at(ch, len * (0.1 + 0.8 * (b + r()) / n)), q = { ...a.p }, h = { ...a.t };
    if (r() < 0.5) { h.x = -h.x; h.y = -h.y; h.z = -h.z; }
    turn(h, q, (b % 2 ? 1 : -1) * (0.7 + 0.5 * r()));
    const sp = newPoly(), hw = Math.max(CHAIN_HW_MIN / 0.7, ch.w[a.i] * 0.62), ll = 1100 + 1700 * r(), h0 = ch.h[a.i] * (0.7 + 0.15 * r());
    push(sp, { ...q }, hw, h0);
    for (let s = CHAIN_STEP; s <= ll; s += CHAIN_STEP) {
      turn(h, q, (r() - 0.5) * 0.2); advance(q, h, CHAIN_STEP);
      if (cfAt(l, q) < hw + 400) break;
      push(sp, { ...q }, hw * (1 - 0.3 * s / ll), h0 * (1 - 0.6 * s / ll));
    }
    for (let i = 0; i < sp.h.length; i++) sp.h[i] = Math.min(sp.h[i], CREST_PER_HW * sp.w[i]);
    gradeLimit(sp.h, sp.s, CREST_GRADE);
    if (sp.p.length > 3) out.push(sp);
  }
  return out;
}

// ---- valleys ------------------------------------------------------------------------------------------------------
interface VB {
  poly: Poly; floor: number[]; cmin: number[]; depth: number[]; e0: number[]; smax: number[]; lat: number; steep: number; gully: boolean;
  trunk: [number, number]; end: 'sea' | 'join'; into: number; at: number; lake: number; lakeAt: number; chain: number;
}

/** Hash of valley points for joining: 300-unit cells of the unit cube. */
class PointHash {
  m = new Map<number, number[]>(); pts: { p: P3; v: number; i: number }[] = [];
  private key(x: number, y: number, z: number): number { const c = RS / 420; return (Math.floor(x * c) + 64) * 16641 + (Math.floor(y * c) + 64) * 129 + Math.floor(z * c) + 64; }
  add(p: P3, v: number, i: number): void {
    const k = this.key(p.x, p.y, p.z), id = this.pts.length;
    this.pts.push({ p, v, i });
    const b = this.m.get(k); if (b) b.push(id); else this.m.set(k, [id]);
  }
  near(p: P3, within: number, skip: number): { v: number; i: number; d: number } | null {
    const c = RS / 420, bx = Math.floor(p.x * c), by = Math.floor(p.y * c), bz = Math.floor(p.z * c);
    let best: { v: number; i: number; d: number } | null = null;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const b = this.m.get((bx + dx + 64) * 16641 + (by + dy + 64) * 129 + bz + dz + 64);
      if (!b) continue;
      for (const id of b) {
        const e = this.pts[id];
        if (e.v === skip) continue;
        const d = distS(e.p, p);
        if (d < within && (!best || d < best.d)) best = { v: e.v, i: e.i, d };
      }
    }
    return best;
  }
}

function valleys(l: Layout, chains: Poly[], r: () => number, hash: PointHash): VB[] {
  const out: VB[] = [];
  const heads: { p: P3; h: P3; chain: number; prio: number; sgn: number; pre?: P3[]; alt?: { p: P3; h: P3; pre: P3[] } }[] = [];
  chains.forEach((ch, ci) => {
    const len = ch.s[ch.s.length - 1], passes = (ch as Poly & { passes?: number[] }).passes ?? [];
    const spacing = 560 + 260 * r();
    let side = r() < 0.5 ? 1 : -1;
    for (let s = 350; s < len - 350; s += spacing * (0.8 + 0.4 * r())) {
      const a = at(ch, s), hw = ch.w[a.i];
      for (const sd of [side, -side]) {
        if (r() < 0.15) continue;
        const perp = cross3(a.p, a.t), p = offsetPt(a.p, perp, sd * hw * 0.12);
        const fwd = r() < 0.5 ? 1 : -1, h = { x: a.t.x * fwd, y: a.t.y * fwd, z: a.t.z * fwd };
        // rotate the along-chain heading toward this side by 30..55 degrees
        const ang = (0.52 + 0.44 * r()) * sd * fwd;
        turn(h, p, ang);
        heads.push({ p, h, chain: ci, prio: r(), sgn: Math.sign(ang) });
      }
      side = -side;
    }
    for (const ps of passes) {
      const a = at(ch, ps), hw = ch.w[a.i], perp = cross3(a.p, a.t);
      for (const sd of [1, -1]) {
        const p = offsetPt(a.p, perp, sd * hw * 0.08), h = { x: perp.x * sd, y: perp.y * sd, z: perp.z * sd };
        turn(h, p, (r() - 0.5) * 0.6);
        heads.push({ p, h, chain: ci, prio: -1, sgn: 0 }); // passes first: they make the crossings
      }
    }
  });
  // the longitudinal valley between each chain and its twin, first: the long trunks
  chains.forEach((ch, ci) => {
    const tw = (ch as Poly & { twin?: Twin }).twin;
    if (!tw) return;
    const pre: P3[] = [];
    for (let s = tw.s0 + 250; s <= tw.s1 - 100; s += VALLEY_STEP) {
      const a = at(ch, s);
      pre.push(offsetPt(a.p, cross3(a.p, a.t), tw.sd * tw.o / 2));
    }
    if (pre.length < 8) return;
    smoothPts(pre, 6);
    const end = at(ch, tw.s1 - 100), h = { ...end.t };
    turn(h, pre[pre.length - 1], tw.sd * 0.5);
    // or out of the other end
    const back = pre.slice().reverse(), start = at(ch, tw.s0 + 250), hb = { x: -start.t.x, y: -start.t.y, z: -start.t.z };
    turn(hb, back[back.length - 1], -tw.sd * 0.5);
    heads.push({ p: pre[0], h, chain: ci, prio: -2, sgn: 0, pre, alt: { p: back[0], h: hb, pre: back } });
  });
  heads.sort((a, b) => a.prio - b.prio);
  for (const hd of heads) {
    let v = walk(l, hd.p, hd.h, hash, out, out.length, r, hd.pre);
    if (!v && hd.sgn) { // straighter down the flank
      const h = { ...hd.h };
      turn(h, hd.p, hd.sgn * 0.6);
      v = walk(l, hd.p, h, hash, out, out.length, r);
    }
    if (!v && hd.alt) v = walk(l, hd.alt.p, hd.alt.h, hash, out, out.length, r, hd.alt.pre);
    if (!v) continue;
    v.chain = hd.chain;
    floors(l, v, out, r);
    if (hd.pre) v.lat = 10; // between a chain and its twin: little room for bays
    if (!v.floor.length) continue;
    const id = out.length;
    out.push(v);
    v.poly.p.forEach((p, i) => { if (v.poly.s[i] > 250 || v.end === 'sea') hash.add(p, id, i); });
  }
  return out;
}

/** Floor grade below a lake's flat span. */
const OUTLET_GRADE = 0.25;
const MAX_TURN = VALLEY_STEP / 650; // bends no tighter than a 650 radius

/** A heading toward a nearby valley that meets it at a natural angle (about 50 degrees, pointing downstream), as an
 *  angle relative to h (positive toward p x h); null when none is near or it would mean turning back up the host. */
function steerTo(p: P3, h: P3, hash: PointHash, all: VB[], self: number, within: number): number | null {
  const n = hash.near(p, within, self);
  if (!n) return null;
  const hp = all[n.v].poly.p, a = hp[Math.max(0, n.i - 1)], b = hp[Math.min(hp.length - 1, n.i + 1)];
  const t = unit({ x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }), q = hp[n.i];
  const to = { x: q.x - p.x, y: q.y - p.y, z: q.z - p.z }, k = dot3(to, p);
  to.x -= p.x * k; to.y -= p.y * k; to.z -= p.z * k; unit(to);
  if (dot3(h, t) < -0.2) return null;
  const c = Math.cos(0.87), sn = Math.sin(0.87), dx = t.x * c + to.x * sn, dy = t.y * c + to.y * sn, dz = t.z * c + to.z * sn;
  const side = cross3(p, h);
  return Math.atan2(dx * side.x + dy * side.y + dz * side.z, dx * h.x + dy * h.y + dz * h.z);
}

/** Walks a valley from its head down to the sea or into an earlier valley. Null if it cannot get there. Bends at
 *  several scales; near another valley it turns to meet it at a natural angle; at the sea it runs on into an inlet. */
function walk(l: Layout, start: P3, head: P3, hash: PointHash, all: VB[], self: number, r: () => number, pre?: P3[]): VB | null {
  const p = { ...start }, h = { ...head }, poly = newPoly();
  const eps = 40;
  let b = baseOf(l, p), low = b, s = 0;
  if (b < 150) return null;
  push(poly, { ...p }, 0, b);
  // a laid-out start (the longitudinal valley), then walk on from its end
  for (const q of pre?.slice(1) ?? []) {
    b = baseOf(l, q); low = Math.min(low, b);
    push(poly, { ...q }, 0, b);
    Object.assign(p, q);
  }
  s = poly.s[poly.s.length - 1];
  if (pre) { const d = dot3(h, p); h.x -= p.x * d; h.y -= p.y * d; h.z -= p.z * d; unit(h); }
  let end: 'sea' | 'join' | null = null, into = -1, atI = -1, seaSteps = 0;
  const phase = r() * 100;
  let want = 0, step = 0, turned = 0;
  while (s < 16000) {
    // which way is down (every other step; the heading turns little in between): the smooth ground's gradient in the
    // mountains, the coast's on the plains
    let w = s < 300 ? 0 : b > 180 ? 0.12 : 0.8;
    if ((step++ & 1) === 0) {
      const side = cross3(p, h);
      let fx: number, fy: number;
      if (b > 120) {
        fx = baseOf(l, offsetPt(p, h, eps)) - b; fy = baseOf(l, offsetPt(p, side, eps)) - b;
      } else {
        const c = cfAt(l, p);
        fx = cfAt(l, offsetPt(p, h, eps * 3)) - c; fy = cfAt(l, offsetPt(p, side, eps * 3)) - c;
      }
      want = Math.atan2(-fy, -fx); // angle of steepest descent relative to the heading, positive toward `side`
      if (s > 300 && !end) { const j = steerTo(p, h, hash, all, self, 420); if (j !== null) { want = j; w = 0.5; } }
    } else want -= turned;
    // bends at three scales, irregular: long sweeps, mid bends, short kinks (all within the turn limit)
    const mag = b > 150 ? 0.5 : 1;
    const meander = mag * (0.55 * (2 * noise(s / 2600 + phase, 0.5, 0.5, 17) - 1) + 0.3 * (2 * noise(s / 900 + phase, 1.5, 0.5, 17) - 1)
      + 0.25 * (2 * noise(s / 330 + phase, 2.5, 0.5, 17) - 1));
    turned = clamp(want * w + meander * MAX_TURN, -MAX_TURN, MAX_TURN);
    turn(h, p, turned);
    advance(p, h, VALLEY_STEP); s += VALLEY_STEP;
    b = baseOf(l, p);
    if (!end && b > low + (low < 60 ? 25 : 110)) return null; // would climb out of the mountains, or across a lowland ridge
    // never back alongside itself (its own floor would cut its walls)
    if ((step & 3) === 0) for (let i = 0; i < poly.p.length && poly.s[i] < s - 500; i += 4) if (distS(poly.p[i], p) < 380) return null;
    low = Math.min(low, b);
    push(poly, { ...p }, 0, b);
    // into the sea: on as an inlet until the shelf drops away
    if (end === 'sea') { if (++seaSteps >= 14 || b < -40) break; continue; }
    if (b < -4) { end = 'sea'; continue; }
    if (s > 300) {
      const n = hash.near(p, 230, self);
      if (n) { end = 'join'; into = n.v; atI = n.i; break; }
    }
  }
  if (!end) return null;
  return { poly, floor: [], cmin: [], depth: [], e0: [], smax: [], lat: 0, steep: 1.5 + 0.4 * r(), trunk: [0, 0], end, into, at: atI, lake: -1, lakeAt: -1, chain: -1, gully: false };
}

/** The host point whose floor a joining valley meets: its own floor's half width upstream of the junction, so that
 *  its floor, reaching that far round the junction, never digs below the host's. */
function upAt(v: VB, host: VB): number {
  const half = v.poly.w[v.poly.w.length - 2] ?? 60;
  let j = v.at;
  while (j > 0 && host.poly.s[v.at] - host.poly.s[j] < half + 10) j--;
  return j;
}

/** Floor levels and widths along a walked valley: below the smooth ground beside it by the depth wanted, never rising
 *  toward the sea, no steeper than FLOOR_GRADE, meeting the valley it joins at that valley's floor. */
function floors(l: Layout, v: VB, done: VB[], r: () => number): void {
  const P = v.poly, n = P.p.length, dv = 170 + 80 * r(), wm = 58 + 40 * r(), wp = 55 + 30 * r(), ph = r() * 100;
  v.lat = LAT_MAX * (0.55 + 0.45 * r());
  if (v.end === 'join') {
    const host = done[v.into];
    P.p[n - 1] = host.poly.p[v.at]; P.s[n - 1] = P.s[n - 2] + distS(P.p[n - 2], P.p[n - 1]);
  }
  const fl: number[] = [], cmin: number[] = [], depth: number[] = [], e0: number[] = [], smax: number[] = [];
  const sideG = new Float64Array(n), pend: { i: number; bAxis: number; m: number; wf: number }[] = [];
  for (let i = 0; i < n; i++) {
    const p = P.p[i], tn = i + 1 < n ? P.p[i + 1] : P.p[i], tp = i > 0 ? P.p[i - 1] : P.p[i];
    const t = unit({ x: tn.x - tp.x, y: tn.y - tp.y, z: tn.z - tp.z });
    const side = cross3(p, t), bAxis = P.h[i];
    const m = sm((bAxis - 110) / 200), head = 0.3 + 0.7 * sm(P.s[i] / 250);
    // narrow near the head, wider downstream, varying along the course, spreading into an inlet at the sea
    const grow = 0.78 + 0.4 * sm(P.s[i] / 3500), vary = 0.82 + 0.36 * noise(P.s[i] / 1300 + ph, 0.5, 0.5, 19);
    let wf = (wp + (wm - wp) * m) * head * grow * vary * (1 + 0.9 * sm((25 - bAxis) / 50));
    wf = Math.min(wf, 124);
    if (P.s[i] >= 200) wf = Math.max(wf, 47);
    // beside the floor and out where the rims will be, on every other point (the others take their neighbours')
    if (i % 2 === 0 || i === n - 1) {
      const off = wf + 70, far = wf + 70 + dv / v.steep;
      sideG[i] = Math.min(baseOf(l, offsetPt(p, side, off)), baseOf(l, offsetPt(p, side, -off)),
        m > 0.3 ? Math.min(baseOf(l, offsetPt(p, side, far)), baseOf(l, offsetPt(p, side, -far))) : Infinity);
    }
    pend.push({ i, bAxis, m, wf });
  }
  for (let i = 1; i < n - 1; i += 2) sideG[i] = Math.min(sideG[i - 1], sideG[i + 1]);
  for (const { i, bAxis, m, wf } of pend) {
    const c = Math.min(bAxis, sideG[i]);
    // deep in the mountains, shallow on the plains: at most 45% (plains) to 70% (mountains) of the height above
    // the lowlands
    const dvi = dv * (0.8 + 0.4 * noise(P.s[i] / 2000 + ph, 3.5, 0.5, 19));
    const d = Math.max(12, Math.min(dvi * (0.35 + 0.65 * sm(P.s[i] / 400)), (0.45 + 0.25 * m) * (c - 10)));
    P.w[i] = wf; cmin.push(c); depth.push(d); fl.push(c - d);
    e0.push(150 + (80 - 150) * m); smax.push(Math.min(WALL_MAX * 0.97, (0.3 + (v.steep - 0.3) * m) * (0.85 + 0.3 * noise(P.s[i] / 1100 + ph, 5.5, 0.5, 19))));
  }
  // smooth along the course (kinks in width or wall shape show as creases across the walls)
  for (let q = 0; q < 3; q++) { P.w = smooth5(P.w); e0.splice(0, n, ...smooth5(e0)); smax.splice(0, n, ...smooth5(smax)); }
  gradeLimit(P.w, P.s, VALLEY_WG);
  // wall shape changes slowly along the valley
  for (const [arr, g] of [[e0, E0_GRADE], [smax, SMAX_GRADE]] as const) {
    for (let i = 1; i < n; i++) arr[i] = clamp(arr[i], arr[i - 1] - g * (P.s[i] - P.s[i - 1]), arr[i - 1] + g * (P.s[i] - P.s[i - 1]));
  }
  v.e0 = e0; v.smax = smax;
  for (let i = 1; i < n; i++) fl[i] = Math.min(fl[i], fl[i - 1]);
  // above the sea at most 20 below it; in the inlet it follows the sea floor down
  for (let i = 0; i < n; i++) fl[i] = Math.max(fl[i], Math.min(-20, cmin[i] - 30));
  for (let i = 1; i < n; i++) fl[i] = Math.min(fl[i], fl[i - 1]);
  if (v.end === 'join') {
    const host = done[v.into], hf = host.floor[upAt(v, host)], reach = host.poly.w[v.at] + 60, jp = host.poly.p[v.at];
    for (let i = 0; i < n; i++) fl[i] = Math.max(fl[i], hf);
    // on the host's floor it is the host's floor: no hanging river where it comes in
    for (let i = 0; i < n; i++) if (distS(P.p[i], jp) < reach) fl[i] = hf;
  }
  // the head (not flown, no river yet) may fall as fast as a gully, so it does not dig a deep pit into the crest
  for (let i = n - 2; i >= 0; i--) fl[i] = Math.min(fl[i], fl[i + 1] + (P.s[i + 1] < 450 ? GULLY_GRADE : FLOOR_GRADE) * (P.s[i + 1] - P.s[i]));
  // round off the floor's bends in grade (they show as creases across the walls); lowering only keeps it monotone
  // a floor kept from rising runs flat and then drops: steps that show as bands across the walls. Moving averages keep
  // it falling (an average of a falling run falls), and smooth the steps out; then the junction and grade again
  const end = fl[n - 1], fixed = fl.map((_, i) => v.end === 'join' && distS(P.p[i], done[v.into].poly.p[v.at]) < done[v.into].poly.w[v.at] + 60);
  const target = fl.slice();
  for (let q = 0; q < 4; q++) { const sm5 = smooth5(fl); for (let i = 0; i < n - 1; i++) if (!fixed[i]) fl[i] = Math.min(sm5[i], target[i] + 6); }
  fl[n - 1] = end;
  for (let i = 1; i < n; i++) fl[i] = Math.min(fl[i], fl[i - 1]);
  for (let i = n - 2; i >= 0; i--) fl[i] = Math.min(fl[i], fl[i + 1] + (P.s[i + 1] < 450 ? GULLY_GRADE : FLOOR_GRADE) * (P.s[i + 1] - P.s[i]));
  // a joined valley may have been raised: it must still lie below the ground beside it
  for (let i = 0; i < n; i++) if (fl[i] > cmin[i] - 4 && cmin[i] > 0) { v.floor = []; return; }
  v.floor = fl; v.cmin = cmin; v.depth = depth;
  // the trunk: the longest run past the head where the valley is well over 100 deep
  let a = -1, best: [number, number] = [0, 0];
  for (let i = 0; i <= n; i++) {
    const ok = i < n && P.s[i] >= 300 && cmin[i] - fl[i] >= 135; // margin: rims are measured on real ground
    if (ok && a < 0) a = i;
    if (!ok && a >= 0) { if (i - a > best[1] - best[0]) best = [a, i]; a = -1; }
  }
  // trimmed: its ends are where the walls are only just high enough
  v.trunk = best[1] - best[0] >= 6 ? [best[0] + 2, best[1] - 1] : [0, 0];
}

/** Lower bound of a valley's wall at WALL_K (smallest wall slope and largest parabola of the two ends). */
function wallAt(e: number, v: VB, i: number): number {
  const sm0 = Math.min(v.smax[i], v.smax[i + 1]), e0 = Math.max(v.e0[i], v.e0[i + 1]);
  return e < e0 ? sm0 * e * e / (2 * e0) : sm0 * (e - e0 / 2);
}

/** A trunk is flown low between walls: keep it to where the finished ground (other valleys and gullies cut rims too)
 *  stands at least TRUNK_DEPTH above the floor on both sides within 400 of the floor's edge. */
const TRUNK_DEPTH = 110;
function clearTrunks(L: Layout, all: VB[]): void {
  const g = { ground: 0, water: 0 }, q = v3(), hash = new PointHash();
  // points of the valleys and of the gullies that join them: within reach of these a wall is open by design (a junction)
  all.forEach((v, vi) => { if (!(v.gully && v.into === -2)) v.poly.p.forEach((p, i) => hash.add(p, vi, i)); });
  for (const [vi, v] of all.entries()) {
    const [a, b] = v.trunk;
    if (b <= a) continue;
    const P = v.poly, ok: boolean[] = [];
    for (let i = a; i < b; i++) {
      const p = P.p[i], tn = P.p[Math.min(P.p.length - 1, i + 1)], tp = P.p[Math.max(0, i - 1)];
      const side = cross3(p, unit({ x: tn.x - tp.x, y: tn.y - tp.y, z: tn.z - tp.z }));
      const nb = hash.near(p, P.w[i] + 300, vi);
      if (nb) { ok.push(true); continue; }
      let lo = Infinity;
      for (const sd of [1, -1]) {
        let top = -Infinity;
        for (let e = 60; e <= 345; e += 35) Object.assign(q, offsetPt(p, side, sd * (P.w[i] + e))), top = Math.max(top, sampleTerrain(L, q, g).ground / L.hk);
        lo = Math.min(lo, top);
      }
      ok.push(lo - v.floor[i] >= TRUNK_DEPTH);
    }
    let run = -1, best: [number, number] = [0, 0];
    for (let i = 0; i <= ok.length; i++) {
      if (i < ok.length && ok[i]) { if (run < 0) run = i; continue; }
      if (run >= 0 && i - run > best[1] - best[0]) best = [run, i];
      run = -1;
    }
    v.trunk = best[1] - best[0] >= 6 ? [a + best[0] + 1, a + best[1] - 1] : [0, 0];
  }
}

// ---- gullies -------------------------------------------------------------------------------------------------------
const GULLY_STEP = 60, GULLY_TURN = GULLY_STEP / 220;
/** Short V-shaped valleys down the flanks of every chain, a few hundred apart on both sides: they dissect the flanks
 *  into spurs and notch the crest between summits. Each runs downhill until it reaches a valley or a gully (joining it
 *  at a natural angle, as a side valley) or fades out on the lower slopes. Returns them in `all` after the valleys;
 *  those that fade out are marked by end 'sea' with into -2. */
function gullies(l: Layout, chains: Poly[], all: VB[], hash: PointHash, r: () => number): void {
  const nv = all.length;
  chains.forEach((ch, ci) => {
    const len = ch.s[ch.s.length - 1], spacing = 300 + 120 * r();
    for (let s0 = 220; s0 < len - 220; s0 += spacing * (0.75 + 0.5 * r())) {
      for (const sd of [1, -1]) {
        if (r() < 0.15) continue;
        const a = at(ch, clamp(s0 + sd * spacing * 0.25, 0, len)), hw = ch.w[a.i], perp = cross3(a.p, a.t);
        const p = offsetPt(a.p, perp, sd * hw * (0.15 + 0.12 * r())), h = { x: perp.x * sd, y: perp.y * sd, z: perp.z * sd };
        turn(h, p, (r() - 0.5) * 0.7);
        const g = gullyWalk(l, p, h, hash, all, all.length, r);
        if (!g) continue;
        g.chain = ci;
        gullyFloors(l, g, all, r);
        if (!g.floor.length) continue;
        const id = all.length;
        all.push(g);
        g.poly.p.forEach((q, i) => { if (g.poly.s[i] > 150) hash.add(q, id, i); });
      }
    }
  });
  // which reach the sea through their hosts
  for (let i = nv; i < all.length; i++) {
    const g = all[i];
    if (g.end === 'join' && all[g.into].into === -2) g.into = -2;
  }
}

function gullyWalk(l: Layout, start: P3, head: P3, hash: PointHash, all: VB[], self: number, r: () => number): VB | null {
  const p = { ...start }, h = { ...head }, poly = newPoly();
  let b = baseOf(l, p), low = b, s = 0, step = 0, want = 0, turned = 0, nearV = false;
  if (b < 200) return null;
  push(poly, { ...p }, 0, b);
  const phase = r() * 100;
  let end: 'sea' | 'join' = 'sea', into = -2, atI = -1;
  while (s < 2600) {
    let w = 0.35;
    if ((step++ % 3) === 0) {
      const side = cross3(p, h);
      const fx = baseOf(l, offsetPt(p, h, 40)) - b, fy = baseOf(l, offsetPt(p, side, 40)) - b;
      want = Math.atan2(-fy, -fx);
      if (s > 150) {
        const j = steerTo(p, h, hash, all, self, 380);
        if (j !== null) { want = j; w = 0.6; nearV = true; }
      }
    } else want -= turned;
    const meander = 0.6 * (2 * noise(s / 500 + phase, 0.5, 0.5, 23) - 1);
    turned = clamp(want * w + meander * GULLY_TURN, -GULLY_TURN, GULLY_TURN);
    turn(h, p, turned);
    advance(p, h, GULLY_STEP); s += GULLY_STEP;
    const nb = baseOf(l, p);
    if (nb > low + 20 || nb < 40) break; // climbing again, or down on the low ground: it fades out here
    // keep clear of lakes (their rings) 
    if (l.lakes.some(k => distS(k.centre, p) < k.a * 1.4 + 250)) return null;
    b = nb; low = Math.min(low, b);
    push(poly, { ...p }, 0, b);
    if (s > 150) {
      const n = hash.near(p, 150, self);
      if (n && n.d < all[n.v].poly.w[n.i] + 25) { end = 'join'; into = n.v; atI = n.i; break; }
    }
  }
  if (poly.p.length < 6) return null;
  // one that came near a valley but fades out beside it would cut that valley's walls: drop it
  if (end === 'sea' && nearV) return null;
  return { poly, floor: [], cmin: [], depth: [], e0: [], smax: [], lat: 0, steep: 0, trunk: [0, 0], end, into, at: atI, lake: -1, lakeAt: -1, chain: -1, gully: true };
}

/** Floor of a gully: below the ground beside it by a depth that grows from the head and fades on the low ground, never
 *  rising downstream, at most GULLY_GRADE, meeting its host's floor. */
function gullyFloors(l: Layout, v: VB, done: VB[], r: () => number): void {
  const P = v.poly, n = P.p.length, D = (60 + 90 * r()) * Math.min(1, P.h[0] / 380), wf = 14 + 8 * r(), sl = 0.6 + 0.3 * r();
  if (v.end === 'join') {
    const host = done[v.into];
    P.p[n - 1] = host.poly.p[v.at]; P.s[n - 1] = P.s[n - 2] + distS(P.p[n - 2], P.p[n - 1]);
  }
  const fl: number[] = [], c: number[] = [];
  for (let i = 0; i < n; i++) {
    let ci = P.h[i];
    if (i % 2 === 1 && i < n - 1) {
      const p = P.p[i], a = P.p[i - 1], b = P.p[i + 1], side = cross3(p, unit({ x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }));
      ci = Math.min(ci, baseOf(l, offsetPt(p, side, wf + 45)), baseOf(l, offsetPt(p, side, -wf - 45)));
    }
    c.push(ci);
  }
  for (let i = 2; i < n - 1; i += 2) c[i] = Math.min(c[i], c[i - 1], c[i + 1]);
  const len = P.s[n - 1];
  for (let i = 0; i < n; i++) {
    const taper = v.end === 'join' ? 1 : sm((len - P.s[i]) / 240);
    fl.push(c[i] - D * sm(P.s[i] / 200) * sm((c[i] - 40) / 150) * taper);
    P.w[i] = wf * (0.6 + 0.4 * sm(P.s[i] / 300));
  }
  for (let i = 1; i < n; i++) fl[i] = Math.min(fl[i], fl[i - 1]);
  // no steeper than GULLY_GRADE by keeping the lower floor up (not by digging the head in): where the flank is
  // steeper the gully only starts lower down
  for (let i = 1; i < n; i++) fl[i] = Math.max(fl[i], fl[i - 1] - GULLY_GRADE * (P.s[i] - P.s[i - 1]));
  if (v.end === 'join') {
    // a gully host falls fast: meet it at the junction itself
    const host = done[v.into], hf = host.floor[host.gully ? v.at : upAt(v, host)], reach = host.poly.w[v.at] + 60, jp = host.poly.p[v.at];
    for (let i = 0; i < n; i++) fl[i] = Math.max(fl[i], hf);
    for (let i = 0; i < n; i++) if (distS(P.p[i], jp) < reach) fl[i] = hf;
  }
  for (let i = n - 2; i >= 0; i--) fl[i] = Math.min(fl[i], fl[i + 1] + GULLY_GRADE * (P.s[i + 1] - P.s[i]));
  for (let q = 0; q < 2; q++) { const sm5 = smooth5(fl); for (let i = 0; i < n - 1; i++) fl[i] = Math.min(fl[i], sm5[i]); }
  if (Math.max(...fl.map((f, i) => c[i] - f)) < 35) { v.floor = []; return; }
  v.floor = fl; v.cmin = c; v.depth = fl.map((f, i) => c[i] - f);
  v.e0 = fl.map(() => 70); v.smax = fl.map(() => sl);
}

// ---- lakes --------------------------------------------------------------------------------------------------------
function lakes(l: Layout, chains: Poly[], vb: VB[], r: () => number): { u: P3; depth: number }[] {
  const extra: { u: P3; depth: number }[] = [];
  chains.forEach((_, ci) => {
    const cands = vb.map((v, i) => ({ v, i })).filter(({ v }) => v.chain === ci && v.trunk[1] - v.trunk[0] >= 4)
      .sort((a, b) => (b.v.trunk[1] - b.v.trunk[0]) - (a.v.trunk[1] - a.v.trunk[0]));
    const tryLake = (v: VB, vi: number, mid: number, a: number, b: number): boolean => {
      const P = v.poly, sL = P.s[mid], lv = v.floor[mid], fl = v.floor.slice();
      if (lv < 60) return false; // upland lakes
      const sEnd = sL + a * 1.3 + 80;
      for (let j = mid; j < P.p.length; j++) {
        if (P.s[j] <= sEnd) fl[j] = lv;
        else fl[j] = Math.max(fl[j], lv - OUTLET_GRADE * (P.s[j] - sEnd)); // a gentle outlet: the river leaves the lake slowly
        if (fl[j] > v.cmin[j] - 25) return false;
        if (P.s[j] > sEnd && fl[j] === v.floor[j]) break;
      }
      // the lake must sit in ground well above it (except along the valley, which the floor holds), away from other
      // valleys, which would cut its rim
      const t = at(P, sL).t, c = P.p[mid], side = cross3(c, t);
      const spanEnd = P.s.findIndex(x => x > sEnd);
      for (let w = 0; w < vb.length; w++) {
        // valleys joining this one at or above the lake's outlet meet it at the lake's level or higher
        if (w === vi || (vb[w].end === 'join' && vb[w].into === vi && (spanEnd < 0 || vb[w].at <= spanEnd))) continue;
        const o = vb[w].poly;
        for (let i = 0; i < o.p.length; i += 2) if (distS(o.p[i], c) < a * 1.2 + o.w[i] + 150) return false;
      }
      for (let q = 0; q < 16; q++) {
        const ang = q / 16 * Math.PI * 2;
        const pt = offsetPt(offsetPt(c, t, Math.cos(ang) * a * 1.25), side, Math.sin(ang) * b * 1.25);
        if (baseOf(l, pt) < lv + 20 && Math.abs(Math.cos(ang)) < 0.8) return false;
      }
      v.floor = fl; v.lake = l.lakes.length; v.lakeAt = mid;
      l.lakes.push({ centre: { ...c }, radius: a * l.k, level: lv * l.hk, a, b, valley: vi, chain: ci });
      extra.push({ u: t, depth: 18 + 20 * r() });
      return true;
    };
    const a0 = 170 + 190 * r(), ratio = 0.55 + 0.25 * r();
    search: for (const { v, i: vi } of cands) {
      const [ta, tb] = v.trunk, mid = Math.floor((ta + tb) / 2);
      for (let k = 0; k <= (tb - ta) / 2 + 4; k += 2) {
        for (const m of [mid + k, mid - k]) {
          if (m <= ta - 4 || m >= tb + 4 || m < 6 || m >= v.poly.p.length - 6) continue;
          for (const f of [1, 0.7]) if (tryLake(v, vi, m, a0 * f, Math.max(125, a0 * f * ratio))) break search;
        }
      }
    }
    if (l.lakes.some(x => x.chain === ci)) return;
    // no trunk could hold one: any valley of the chain, wherever it is at least 100 deep
    for (const [vi, v] of vb.entries()) {
      if (v.chain !== ci || v.lake >= 0) continue;
      for (let m = 6; m < v.poly.p.length - 6; m += 2) {
        if (v.cmin[m] - v.floor[m] < 100) continue;
        for (const f of [1, 0.7]) if (tryLake(v, vi, m, a0 * f, Math.max(125, a0 * f * ratio))) return;
      }
    }
  });
  return extra;
}

// ---- rivers -------------------------------------------------------------------------------------------------------
interface RB { poly: Poly; depth: number; valley: number; from: number }
function riversFor(vb: VB[]): RB[] {
  const need = vb.map(() => Infinity); // a tributary's river needs its host to carry one from that point
  const from = vb.map(() => -1);
  for (let vi = vb.length - 1; vi >= 0; vi--) {
    const v = vb[vi], P = v.poly, len = P.s[P.s.length - 1];
    let f = -1;
    if (v.lake >= 0) {
      // from the lake's outlet: the first point past the flat span
      const mid = v.lakeAt;
      f = mid; while (f < P.p.length - 1 && v.floor[f + 1] === v.floor[mid]) f++;
    } else if ((v.end === 'sea' && len > 1800) || (v.trunk[1] - v.trunk[0] >= 4 && len > 1500)) {
      f = 0; while (f < P.p.length - 1 && P.s[f] < Math.max(500, 0.25 * len)) f++;
    }
    if (need[vi] < Infinity) f = f < 0 ? need[vi] : Math.min(f, need[vi]);
    if (f < 0 || f >= P.p.length - 2) continue;
    if (v.end === 'join') {
      // only where the host runs gently past the junction (else this river would fall into it)
      const hf = vb[v.into].floor, a = Math.max(0, v.at - 3), b = Math.min(hf.length - 1, v.at + 3);
      if (hf[a] - hf[b] > 12) continue;
      // the host's river must be there from the junction
      need[v.into] = Math.min(need[v.into], v.at);
    }
    from[vi] = f;
  }
  // hosts processed after their tributaries may have gained a need: second pass sets them
  for (let vi = 0; vi < vb.length; vi++) if (need[vi] < Infinity) from[vi] = from[vi] < 0 ? need[vi] : Math.min(from[vi], need[vi]);
  const out: RB[] = [];
  vb.forEach((v, vi) => {
    const f = from[vi], P = v.poly;
    if (f < 0 || f >= P.p.length - 1) return;
    const poly = newPoly(), s0 = P.s[f], len = P.s[P.s.length - 1] - s0;
    for (let i = f; i < P.p.length; i++) {
      const u = (P.s[i] - s0) / Math.max(1, len);
      const rw = Math.min(20 + 25 * sm(u * 1.4), Math.max(20, P.w[i] - 14));
      push(poly, P.p[i], rw, v.floor[i] - BANK * sm((P.s[i] - s0) / RAMP));
    }
    out.push({ poly, depth: 6 + 4 * Math.min(1, len / 4000), valley: vi, from: f });
  });
  return out;
}

// ---- starts -------------------------------------------------------------------------------------------------------
export interface Start { dir: Vec3; heading: Vec3; alt: number }
/** A layout's sun as SUN is written: its own (unit) outside HELIX, else SUN. */
export const sunOfLayout = (l: { sun?: P3 }): readonly number[] => l.sun ? [l.sun.x, l.sun.y, l.sun.z] : SUN;
/** Sine of the sun's elevation at a unit direction (the sun is fixed and the planet does not turn). `sun`: as SUN is
 *  written (sunOfLayout). */
export function sunUp(d: P3, sun: readonly number[] = SUN): number {
  const n = Math.hypot(sun[0], sun[1], sun[2]);
  return (d.x * sun[0] + d.y * sun[1] + d.z * sun[2]) / n;
}
/** Daylight wanted at a start: the sun 0.3..0.8 up (sine), with a margin. */
const DAY_LO = 0.34, DAY_HI = 0.76;
const lit = (d: P3, sun: readonly number[]): boolean => { const u = sunUp(d, sun); return u >= DAY_LO && u <= DAY_HI; };
/** Across the sun: the heading `h` at `d` is at least 60 degrees from the sun's bearing. */
export function sunBearingCos(d: P3, h: P3, sun: readonly number[] = SUN): number {
  const u = sunUp(d, sun), n = Math.hypot(sun[0], sun[1], sun[2]);
  const tx = sun[0] / n - d.x * u, ty = sun[1] / n - d.y * u, tz = sun[2] / n - d.z * u;
  return (h.x * tx + h.y * ty + h.z * tz) / (Math.hypot(tx, ty, tz) || 1);
}
const across = (d: P3, h: P3, sun: readonly number[]): boolean => Math.abs(sunBearingCos(d, h, sun)) <= 0.5;
/** Floor depth below the ground beside it wanted at an across-the-sun valley start. */
const ACROSS_DEEP = 100;
/** Starting places in daylight (alt: height above `radius`): over the highest lit crest, at the mouth of the longest
 *  lit valley trunk heading up it, and along a lit coast where a valley reaches the sea. */
export function startPlaces(l: Layout): Record<'chain' | 'valley' | 'coast', Start> {
  const sun = sunOfLayout(l);
  const vec = (q: Float32Array, i: number): Vec3 => v3(q[3 * i], q[3 * i + 1], q[3 * i + 2]);
  const tangent = (q: Float32Array, i: number, j: number): Vec3 => {
    const a = vec(q, i), b = vec(q, j), d = v3(b.x - a.x, b.y - a.y, b.z - a.z), k = dot3(d, a);
    return unit({ x: d.x - a.x * k, y: d.y - a.y * k, z: d.z - a.z * k }) as Vec3;
  };
  // chain: the highest crest point in daylight (any chain point if none is)
  let ch = l.chains[0], cm = 0, best = -Infinity;
  for (const pass of [true, false]) {
    for (const c of l.chains) for (let i = 1; i + 1 < c.level.length; i++) {
      if (pass && !lit(vec(c.pts, i), sun)) continue;
      if (c.level[i] > best) { best = c.level[i]; ch = c; cm = i; }
    }
    if (best > -Infinity) break;
  }
  // valley: first choice, a lit point where a valley runs across the sun (one wall shades the floor), at least
  // ACROSS_DEEP deep there and for the most points up it (at least 6); else the longest trunk run that is lit, from
  // its lowest lit point (the trunk's mouth when that is lit)
  let va = l.valleys[0], mouth = 0, bestT = -1;
  for (const v of l.valleys) {
    const deep = (i: number): boolean => v.side[i] - v.level[i] >= ACROSS_DEEP;
    for (let m = v.level.length - 2; m > 6; m--) {
      if (!deep(m) || !lit(vec(v.pts, m), sun) || !across(vec(v.pts, m), tangent(v.pts, m, m - 2), sun)) continue;
      let t = 1;
      while (t < 20 && m - t >= 0 && deep(m - t)) t++;
      if (t >= 6 && t > bestT) { bestT = t; va = v; mouth = m; }
    }
  }
  for (const pass of [true, false]) {
    if (bestT >= 0) break;
    for (const v of l.valleys) {
      if (v.trunk[1] <= v.trunk[0]) continue;
      for (let m = Math.min(v.level.length - 2, v.trunk[1] + 8); m > v.trunk[0] + 2; m--) {
        if (pass && !lit(vec(v.pts, m), sun)) continue;
        const t = Math.min(m, v.trunk[1]) - v.trunk[0];
        if (t > bestT) { bestT = t; va = v; mouth = m; }
        break;
      }
    }
  }
  const up = Math.max(0, mouth - 2);
  // coast: where the longest lit valley to the sea meets it
  let cdir = vec(va.pts, 0), along = tangent(va.pts, 0, 1), bestL = -1;
  for (const pass of [true, false]) {
    for (const v of l.valleys) {
      if (v.end !== 'sea') continue;
      const n = v.level.length;
      let i = 1;
      while (i < n - 1 && v.side[i] > 0) i++;
      if (pass && !lit(vec(v.pts, i), sun)) continue;
      if (n > bestL) { bestL = n; cdir = vec(v.pts, i); along = tangent(v.pts, i - 1, i); }
    }
    if (bestL >= 0) break;
  }
  const coastH = unit(cross3(cdir, along)) as Vec3;
  return {
    chain: { dir: vec(ch.pts, cm), heading: tangent(ch.pts, cm, cm + 1), alt: CEIL * l.hk + 150 * l.k },
    valley: { dir: vec(va.pts, mouth), heading: tangent(va.pts, mouth, up), alt: va.level[mouth] + 70 * l.hk },
    coast: { dir: cdir, heading: coastH, alt: 120 * l.hk },
  };
}

export { ptOf };
