/** The planned land of the default planet, sampled at one direction: ground and water level above `radius`.
 *  Pure and allocation-free. Everything is worked out in standard units (a planet of radius 6,900) and scaled at the
 *  end: lengths by k = radius / 6,900, heights by min(k, 1), so no planet stands above 500 and slopes never grow.
 *
 *  Composition, each step Lipschitz-bounded (see MAX_SLOPE):
 *    base   = max(plain(cf), foothills, chain body) + rock(mid scales) * mask   (layout lays valleys out against it)
 *    ground = softcap(min(max(base, lake rings), valley carves, river beds, lake basins) + fine rock * mask * fade)
 *    water  = max(0 (sea), river levels, lake levels) where inside them.
 *  Rock is never negative and `fade` is 0 on valley floors, river beds and lakes, so a carve laid out against `base`
 *  (valley floors, river levels, lake levels) is exactly the ground there. */
import type { Vec3 } from '../math';
import type { Layout } from './layout';

// ---- value noise ----------------------------------------------------------------------------------------------------
/** Value noise of its own (a permutation table, faster than hashing every corner): values in [0, 1) at the integer
 *  lattice, smoothstep blends, so the gradient bound below holds for it as for any value noise. Period 1,024 cells,
 *  longer than any field here spans. A seed shifts the lattice by a hashed offset. */
const PM = 1023, PERM = new Uint16Array(2048), VAL = new Float64Array(1024);
{
  let a = 0x2545f491;
  const r = (): number => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  for (let i = 0; i < 1024; i++) { PERM[i] = i; VAL[i] = r(); }
  for (let i = 1023; i > 0; i--) { const j = Math.floor(r() * (i + 1)), t = PERM[i]; PERM[i] = PERM[j]; PERM[j] = t; }
  for (let i = 0; i < 1024; i++) PERM[1024 + i] = PERM[i];
}
export function noise(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(seed, 0x9e3779b1); h ^= h >>> 15; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13;
  const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
  const ix = (fx + h) & PM, iy = (fy + (h >>> 10)) & PM, iz = (fz + (h >>> 20)) & PM;
  let tx = x - fx, ty = y - fy, tz = z - fz;
  tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty); tz = tz * tz * (3 - 2 * tz);
  const a0 = PERM[ix], a1 = PERM[(ix + 1) & PM];
  const b00 = PERM[a0 + iy], b01 = PERM[a0 + ((iy + 1) & PM)], b10 = PERM[a1 + iy], b11 = PERM[a1 + ((iy + 1) & PM)];
  const iz1 = (iz + 1) & PM;
  const c000 = VAL[PERM[b00 + iz]], c100 = VAL[PERM[b10 + iz]], c010 = VAL[PERM[b01 + iz]], c110 = VAL[PERM[b11 + iz]];
  const c001 = VAL[PERM[b00 + iz1]], c101 = VAL[PERM[b10 + iz1]], c011 = VAL[PERM[b01 + iz1]], c111 = VAL[PERM[b11 + iz1]];
  const x00 = c000 + (c100 - c000) * tx, x10 = c010 + (c110 - c010) * tx, x01 = c001 + (c101 - c001) * tx, x11 = c011 + (c111 - c011) * tx;
  const y0 = x00 + (x10 - x00) * ty, y1 = x01 + (x11 - x01) * ty;
  return y0 + (y1 - y0) * tz;
}

export interface Ground { ground: number; water: number }

/** Standard radius: lengths in this file are for it. */
export const RS = 6900;
/** Ceiling in standard heights; the soft cap starts at CAP_KNEE. */
export const CEIL = 500;
const CAP_KNEE = 440;

/** Segment record layout in Layout.seg (Float64Array, STRIDE numbers each). 0..2 a (unit), 3..5 b - a, 6 1/|b - a|^2,
 *  then per group: */
export const STRIDE = 25;
export const G_CONT = 0, G_CHAIN = 1, G_VALLEY = 2, G_RIVER = 3, G_LAKE = 4, G_FOOT = 5, GROUPS = 6;
// continent skeleton: 7 hwA, 8 hwB
// chain / spur crest: 7 HA, 8 HB, 9 hwA, 10 hwB          foot (a coarser copy of the crest lines): 7 hwA, 8 hwB
// valley axis: 7 floorA, 8 floorB, 9 wfA, 10 wfB, 11 e0A, 12 e0B, 13 smaxA, 14 smaxB, 17 lateral wobble,
//   18..23 the tangents (change over the segment) of wf, e0 and smax at A and B: the wall's shape is a cubic (Hermite)
//   along the valley, smooth across the points, so the walls show no crease at each point; 24 which valley
// river: 7 levelA, 8 levelB, 9 rwA, 10 rwB, 11 bed depth
// lake (0..2 centre, 3..5 long axis u, 6..8 short axis v): 9 a, 10 b, 11 level, 12 depth
// 15: index reach (standard units) while building; afterwards, for valleys and rivers, the segment length
// 16: valleys and rivers: the fall per unit their level goes on at past the segment's foot (negative: rises)

/** Cells per cube-face edge of the index. */
export const GRID = 48;

/** Value noise has gradient at most 1.5 per lattice unit: the gradient is linear in the eight corner values, so its
 *  largest size is at corner values of 0 or 1, and an exhaustive search over those 256 cases on a 41^3 grid of cell
 *  positions finds 1.5 (all change along one axis, at the cell middle, where smoothstep's slope is 1.5). 2% spare for
 *  the grid. Ridged 1 - |2n - 1| doubles it. */
export const NOISE_GRAD = 1.5 * 1.02;
const nl = (amp: number, wave: number): number => NOISE_GRAD * amp / wave;

// ---- coasts -------------------------------------------------------------------------------------------------------
/** Continental shelf and slope: cf (signed distance inland, standard units) below which the sea floor is flat. */
export const SHELF = 1800;
/** Warp of the point before the distance to the continent skeletons and the coast noise: wavelength, amplitude. */
const WARP_L = 3000, WARP_A = 700;
/** Coast noise octaves: wavelength, amplitude. Rougher at small scales than a smooth outline: bays, headlands, coves,
 *  offshore islands where it lifts the shelf. */
const COAST: ReadonlyArray<readonly [number, number]> = [[5200, 850], [2400, 560], [1100, 380], [480, 200], [200, 80], [90, 26]];
export const COAST_AMP = COAST.reduce((s, o) => s + o[1], 0) + 0;
export const WARP_AMP = WARP_A * Math.sqrt(3);
const ABYSS = -230;

// ---- mountains ----------------------------------------------------------------------------------------------------
/** Ridged factor on the chain body: body * (1 - R1_K + R1_K * ridged(R1_L)). */
const R1_L = 620, R1_K = 0.12;
/** Foothills: height, ridged wavelength, start (share of chain half width) and reach beyond the chain. */
export const FOOT_H = 170, FOOT_L = 520, FOOT_IN = 0.4, FOOT_OUT = 1400;
const FOOT_OCT: ReadonlyArray<readonly [number, number]> = [[FOOT_L, 0.7], [FOOT_L / 2.3, 0.3]];
/** Mid-scale rock in the base and fine rock added after carving (ridged, >= 0), each wavelength, amplitude. The
 *  shortest is 40, as fine as the mesh shows. */
const MID: ReadonlyArray<readonly [number, number]> = [[420, 62], [210, 30]];
const FINE: ReadonlyArray<readonly [number, number]> = [[110, 10], [55, 4], [40, 1.5]];
export const BASE_MAX = 480 + MID.reduce((s, o) => s + o[1], 0);
const MID_AMP = MID.reduce((s, o) => s + o[1], 0), FINE_AMP = FINE.reduce((s, o) => s + o[1], 0);
/** Width of the smooth min between the base and the carves. */
const SMIN = 40;
/** Fine rock fades in over this distance from valley floors, river beds and lake shores. */
const FADE = 150;
/** Chain cross-profile (1 - d / hw)^ENV_P: a sharp crest, flanks easing into the foothills. */
export const ENV_P = 1.5;
/** The crest is rounded over about this distance. */
const CREST_R = 50;
/** Most crest height per unit of chain half width (keeps narrow chains lower, and slopes bounded). */
export const CREST_PER_HW = 0.7;
/** Most crest change per unit along a chain and most half-width change per unit along any line (layout enforces). */
export const CREST_GRADE = 0.45, WIDTH_GRADE = 0.2;
/** Most change per unit along a valley of its floor width (layout enforces). */
export const VALLEY_WG = 0.12;
/** Narrowest chain half width (layout keeps to it). */
export const CHAIN_HW_MIN = 450;
/** Rock strength: chain body over this height is full rock. */
const MASK_H = 400;

// ---- valleys, rivers, lakes ---------------------------------------------------------------------------------------
/** Most valley wall slope, and most floor grade along a valley (layout enforces); gullies (the short flank valleys)
 *  may fall faster. Beyond WALL_K from the floor's edge every wall climbs at WALL_MAX, so a carve stops biting within a
 *  known reach. */
export const WALL_MAX = 2.0, FLOOR_GRADE = 0.35, GULLY_GRADE = 0.5, WALL_K = 260;
/** Smooth min where two valleys' walls meet: width SPUR_K, in full SPUR_W beyond both floors' edges. */
const SPUR_K = 24, SPUR_W = 120;
/** Most change per unit along a valley of its wall slope and of its parabola length (layout enforces). */
export const SMAX_GRADE = 0.0006, E0_GRADE = 0.05;
/** Walls are pushed out by up to `lateral wobble` (a valley's own amount, at most LAT_MAX) times a noise of wavelength
 *  LAT_L: bays and spurs along the walls; the floor spreads into the bays and stays flat. */
export const LAT_L = 300, LAT_MAX = 36;
/** River banks: the river surface lies BANK below the valley floor, rising to it over BANK_W beyond the bed. */
export const BANK = 3, BANK_W = 12;
/** Lakes: shore slope outside, ring raise above the level, and its fall beyond RING_W. */
export const SHORE = 1.2, RING = 30, RING_W = 60, RING_FALL = 0.8, RING_LIFT = 40;
/** The river surface leaves the valley floor over RAMP; its grade is at most the floor's plus this ramp's. */
export const RAMP = 100;
export const RIVER_GRADE = FLOOR_GRADE + 1.5 * BANK / RAMP;

// ---- plains -------------------------------------------------------------------------------------------------------
const BEACH_H = 30, BEACH_W = 600, CLIFF_W = 3, INLAND_H = 50, INLAND_W = 3500;
const PLAIN: ReadonlyArray<readonly [number, number]> = [[1300, 26], [480, 9]];
/** Islands: height on the shelf, noise wavelength and the band of it that lifts them, faded in over ISL_W from the coast
 *  and out ISL_OUT from it. */
const ISL_H = 80, ISL_L = 700, ISL_LO = 0.7, ISL_HI = 0.92, ISL_W = 1000, ISL_OUT = 2200;
const PLAIN_IN = 600;
const PLAT_H = 90, PLAT_BASE = 30, PLAT_L = 4000, PLAT_LO = 0.6, PLAT_HI = 0.72, PLAT_IN = 1500, PLAT_K = 0.12;
/** Rock is gated off near the coast: it fades in from cf = GATE_A (where every cliff has topped out) over GATE_W. */
const GATE_W = 1200;
const Q_L = 3600, Q_LO = 0.42, Q_HI = 0.66, HC_LO = 30, HC_HI = 150, HC_L = 2600;

/** Seeds of the noise fields, offset from the planet seed. */
const S_COAST = 11, S_WARP = 21, S_R1 = 31, S_FOOT = 37, S_MID = 41, S_FINE = 45, S_PLAIN = 51, S_PLAT = 55, S_Q = 57,
  S_HC = 59, S_LAKE = 61, S_LAT = 65, S_ISL = 67;

// ---- relief of the other kinds of world (T9) ---------------------------------------------------------------------
/** How a kind of world shapes its land on top of the planned geography: how much of it is land, whether it holds water,
 *  and a desert's mesas (heights terraced into benches and cliffs) and dunes (ridges across the low ground). The
 *  Terran row (layout.ts RELIEF) adds nothing: today's land. */
export interface Relief {
  /** The land share is share + spread x a seeded fraction (Terran: 0.33 + 0.08). */
  share: number; spread: number;
  /** No water at all: seas, lakes and rivers are dry basins and canyons. */
  dry: boolean;
  /** Mesas: the terrace's depth, 0 (none) to below 1, and its step in standard height units. */
  mesa: number; mesaStep: number;
  /** Dunes: their height in standard units (0: none). */
  dune: number;
}
/** Dunes: crest spacing, the warp that bends their crests (amount, wavelength), the height below which they lie and
 *  the height over which they fade out above it (standard units). */
export const DUNE_L = 150, DUNE_WARP = 260, DUNE_WARP_L = 1300, DUNE_TOP = 40, DUNE_FADE = 140;
const S_DUNE = 71;
/** Heights terraced: flat benches at every `step` (slope x (1 - a)), cliffs between (x (1 + a)). Monotonic for a < 1. */
export function mesaOf(g: number, a: number, step: number): number {
  const t = g / step;
  return step * (t - a * Math.sin(2 * Math.PI * t) / (2 * Math.PI));
}
/** Dune ridges at the unit direction: 0 in the troughs, 1 on the crests, across a fixed wind, bent by noise. */
export function duneAt(seed: number, x: number, y: number, z: number): number {
  const w = DUNE_WARP * noise(x * RS / DUNE_WARP_L, y * RS / DUNE_WARP_L, z * RS / DUNE_WARP_L, seed * 97 + S_DUNE);
  const s = ((0.8 * x + 0.6 * z) * RS + w) / DUNE_L;
  return 0.5 - 0.5 * Math.cos(2 * Math.PI * s);
}

// ---- the slope bound ----------------------------------------------------------------------------------------------
/** A Hermite cubic whose end tangents are central differences of evenly spaced values changes at most this much faster
 *  than the steepest of the straight pieces next to it. */
const HK = 1.25;
const sumL = (oct: ReadonlyArray<readonly [number, number]>, k = 1): number => oct.reduce((s, [w, a]) => s + k * nl(a, w), 0);
/** The warp stretches by at most 1 + |its Jacobian| (<= sqrt(3) * per-component slope). */
const WARP_K = 1 + Math.sqrt(3) * nl(WARP_A, WARP_L);
/** cf = max(hw(t) - d(w)) + coast noise(w), w the warped point: distance has slope 1, the width WIDTH_GRADE. */
export const CONT_L = (1 + WIDTH_GRADE) * WARP_K * 1.02;
const CF_L = ((1 + WIDTH_GRADE) + sumL(COAST)) * WARP_K;
/** Sea floor slope: below sea level (only on the coast side of GATE_A) the foothills and chains stand on it. */
const SEA_SLOPE = Math.max(40 * 1.5 / 500, (-ABYSS - 40) * 1.5 / (SHELF - 500)) * CF_L;
/** Islands add to the sea floor (not to what chains and foothills stand on). */
const ISL_SLOPE = ISL_H * (1.5 / (ISL_HI - ISL_LO) * NOISE_GRAD / ISL_L + 2 * 1.5 / ISL_W * CF_L);
/** Plain: coast rise (worst: cliff, 1.5 / CLIFF_W per unit of cf) times cf's slope, the cliff/beach blend and cliff
 *  height fields, the inland rise, the rolling hills faded in over PLAIN_IN. Plateau (max-combined): edge or wedge.
 *  Inland of GATE_A every cliff has topped out, so there only the beach rise remains of the coast rise. */
const PLAIN_REST = HC_HI * 1.5 / (Q_HI - Q_LO) * NOISE_GRAD / Q_L + nl(HC_HI - HC_LO, HC_L)
  + 1.5 * INLAND_H / INLAND_W * CF_L + sumL(PLAIN, 2) + PLAIN.reduce((s, o) => s + o[1], 0) * 1.5 / PLAIN_IN * CF_L;
const PLAIN_SLOPE = Math.max(1.5 / CLIFF_W, 1.5 * BEACH_H / BEACH_W) * CF_L + PLAIN_REST;
const PLAIN_INLAND = 1.5 * BEACH_H / BEACH_W * CF_L + PLAIN_REST;
export const GATE_A = CLIFF_W * HC_HI;
const PLAT_SLOPE = Math.max(PLAT_H * 1.5 / (PLAT_HI - PLAT_LO) * NOISE_GRAD / PLAT_L, PLAT_K * CF_L);
/** Chain body H(t) env(d / hw) (1 - R1_K + R1_K ridged): crest grade + H ENV_P / hw (env is (1 - d / hw)^ENV_P) (1 + hw
 *  grade) + H R1_K 2 NOISE_GRAD / R1_L. */
const BODY_SLOPE = CREST_GRADE + CREST_PER_HW * ENV_P * (1 + WIDTH_GRADE);
const CHAIN_SLOPE = BODY_SLOPE + 480 * R1_K * 2 * NOISE_GRAD / R1_L;
const FOOT_SLOPE = FOOT_H * 1.5 / (CHAIN_HW_MIN * (1 - FOOT_IN) + FOOT_OUT) * (1 + WIDTH_GRADE) + FOOT_H * 0.5 * sumL(FOOT_OCT, 2);
/** Foot strength's slope (per unit), also the bound the index prunes foot segments with. */
export const FOOT_L1 = 1.5 / (CHAIN_HW_MIN * (1 - FOOT_IN) + FOOT_OUT) * (1 + WIDTH_GRADE) * 1.02;
/** Rock * mask, mask = max(body / MASK_H, foot * 0.6): the rock's slope plus its size times the mask's. */
const MASK_SLOPE = Math.max(BODY_SLOPE / MASK_H, 0.6 * FOOT_L1);
const GATE_SLOPE = 1.5 / GATE_W * CF_L;
/** Bounds hold point by point (a gradient bound at each point), so the coast, where rock is gated off, and inland are
 *  bounded apart: max() and the smooth min take one gradient or a blend of them, sums add. */
const COAST_SLOPE = Math.max(PLAIN_SLOPE, PLAT_SLOPE, SEA_SLOPE + ISL_SLOPE, CHAIN_SLOPE + SEA_SLOPE, FOOT_SLOPE + SEA_SLOPE);
const BASE_SLOPE = Math.max(PLAIN_INLAND, PLAT_SLOPE, CHAIN_SLOPE, FOOT_SLOPE) + sumL(MID, 2) + MID_AMP * (MASK_SLOPE + GATE_SLOPE);
/** Carves: valley wall (its distance stretched by the width grade and the wobble) + floor grade; river bed (depth <= 10
 *  over half width >= 20) and bank; lake shore, ring and basin (the ellipse metric with wobble overstates distance by at
 *  most 1.35). */
const CARVE_SLOPE = Math.max(WALL_MAX * (1 + HK * VALLEY_WG + nl(LAT_MAX, LAT_L)) + GULLY_GRADE + 0.4 + HK * (WALL_K * SMAX_GRADE + WALL_MAX / 2 * E0_GRADE)
  + SPUR_K / 4 * 2 * 1.5 / SPUR_W * (1 + HK * VALLEY_WG + nl(LAT_MAX, LAT_L)),
  2 * 10 / 20 + RIVER_GRADE + 0.4, 1.5 * BANK / BANK_W + RIVER_GRADE + 0.4, 1.35 * Math.max(SHORE, RING_FALL, 1.5 * 40 / 60));
const FINE_SLOPE = sumL(FINE, 2) + FINE_AMP * (MASK_SLOPE + GATE_SLOPE + 1.5 / FADE * 1.35 * (1 + nl(LAT_MAX, LAT_L)));
/** Proven bound on |ground rise / run| anywhere on any default planet: min and max keep the larger bound, sums add,
 *  the soft cap has slope <= 1, and chord-for-arc distances overstate slope by under 1%. */
export const MAX_SLOPE = Math.max(COAST_SLOPE, Math.max(BASE_SLOPE, CARVE_SLOPE) + FINE_SLOPE) * 1.01;
/** The parts, for the report. */
/** The slope bound of land shaped by `r`: MAX_SLOPE for Terran land; the terrace steepens by at most 1 + mesa, the dunes
 *  add their own slope and the fade's (dune height x its rate x the land's slope). */
export function reliefSlope(r: Relief): number {
  if (r.mesa <= 0 && r.dune <= 0) return MAX_SLOPE;
  const land = MAX_SLOPE * (1 + Math.max(0, r.mesa));
  return land + r.dune * (Math.PI / DUNE_L * (1 + nl(DUNE_WARP, DUNE_WARP_L)) * 1.01 + 1.5 / DUNE_FADE * land);
}
export const SLOPE_PARTS = { CF_L, COAST_SLOPE, PLAIN_INLAND, PLAIN_SLOPE, PLAT_SLOPE, CHAIN_SLOPE, FOOT_SLOPE, BASE_SLOPE, CARVE_SLOPE, FINE_SLOPE };

// ---- index lookup -------------------------------------------------------------------------------------------------
/** Index cell of a unit direction: face * GRID^2 + j * GRID + i (gnomonic face coordinates). */
export function cellOf(x: number, y: number, z: number): number {
  const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
  let f: number, u: number, v: number;
  if (ax >= ay && ax >= az) { f = x > 0 ? 0 : 1; u = y / ax; v = z / ax; }
  else if (ay >= az) { f = y > 0 ? 2 : 3; u = x / ay; v = z / ay; }
  else { f = z > 0 ? 4 : 5; u = x / az; v = y / az; }
  let i = Math.floor((u + 1) * 0.5 * GRID), j = Math.floor((v + 1) * 0.5 * GRID);
  if (i > GRID - 1) i = GRID - 1; else if (i < 0) i = 0;
  if (j > GRID - 1) j = GRID - 1; else if (j < 0) j = 0;
  return f * GRID * GRID + j * GRID + i;
}

/** Writes the unit direction of face coordinates (u, v in -1..1) into o. */
export function faceToDir(o: Vec3, f: number, u: number, v: number): Vec3 {
  const s = f % 2 === 0 ? 1 : -1;
  let x: number, y: number, z: number;
  if (f < 2) { x = s; y = u; z = v; } else if (f < 4) { x = u; y = s; z = v; } else { x = u; y = v; z = s; }
  const n = 1 / Math.hypot(x, y, z);
  o.x = x * n; o.y = y * n; o.z = z * n;
  return o;
}

// ---- helpers ------------------------------------------------------------------------------------------------------
function sm(t: number): number { return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t); }
function sstep(a: number, b: number, x: number): number { return sm((x - a) / (b - a)); }
function ridged(x: number, y: number, z: number, s: number): number { return 1 - Math.abs(2 * noise(x, y, z, s) - 1); }
/** Sum of octaves of signed noise; `ridge`: folded once over the whole sum (|sum| turned into a ridge of height
 *  sum of amplitudes), which joins the creases into long ridges instead of one crescent per octave. Same slope bound
 *  as ridging each octave: twice the sum's. */
function octaves(oct: ReadonlyArray<readonly [number, number]>, ridge: boolean, seed: number, x: number, y: number, z: number): number {
  let n = 0, a = 0;
  for (let i = 0; i < oct.length; i++) {
    const f = RS / oct[i][0];
    n += oct[i][1] * (2 * noise(x * f, y * f, z * f, seed + i) - 1);
    a += oct[i][1];
  }
  return ridge ? a - Math.abs(n) : n;
}

/** Parameter of the last segment measured: clamped (segT) and not (segU). Module state, so no allocation. */
let segT = 0, segU = 0;
/** Distance in standard units from a unit point to the chord segment at offset o. */
function segDist(seg: Float64Array, o: number, x: number, y: number, z: number): number {
  const px = x - seg[o], py = y - seg[o + 1], pz = z - seg[o + 2];
  const bx = seg[o + 3], by = seg[o + 4], bz = seg[o + 5];
  const u = (px * bx + py * by + pz * bz) * seg[o + 6];
  const t = u < 0 ? 0 : u > 1 ? 1 : u;
  segT = t; segU = u;
  const dx = px - t * bx, dy = py - t * by, dz = pz - t * bz;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) * RS;
}
/** A level along a downhill line (slots o, o + 1 of the record at s; length in s + 15, fall past the foot in s + 16):
 *  linear on the segment; past its head rising faster than its grade by CAP_UP, so a segment never carries a lower
 *  level upstream of where it applies; past its foot falling at the gentler of its own and the next segment's grade
 *  (so neighbours agree round a bend and it never undercuts the next), and past a line's very end rising by CAP_DN
 *  (a joining line never digs below its foot). The layout fills slot 16. */
export const CAP_UP = 0.4, CAP_DN = 0.02;
function levelAt(seg: Float64Array, o: number, s: number): number {
  const a = seg[o], b = seg[o + 1], len = seg[s + 15];
  if (segU < 0) return a - ((a - b) + CAP_UP * len) * segU;
  if (segU > 1) return b - seg[s + 16] * len * (segU - 1);
  return a + (b - a) * segU;
}

/** The warped point of the last contRaw call (the coast noise reads it). */
let wpx = 0, wpy = 0, wpz = 0;
/** The warp of a unit point, left in wpx, wpy, wpz. */
export function warpOf(seed: number, x: number, y: number, z: number): void {
  const s = seed * 97 + S_WARP, f = RS / WARP_L, w = WARP_A / RS;
  wpx = x + w * (2 * noise(x * f, y * f, z * f, s) - 1);
  wpy = y + w * (2 * noise(x * f, y * f, z * f, s + 1) - 1);
  wpz = z + w * (2 * noise(x * f, y * f, z * f, s + 2) - 1);
}
/** One skeleton segment's value at the warped point: half width minus distance. */
export function contSeg(seg: Float64Array, o: number): number {
  const d = segDist(seg, o, wpx, wpy, wpz);
  return seg[o + 7] + (seg[o + 8] - seg[o + 7]) * segT - d;
}
/** Continent field before noise and offset: max(hw(t) - d) over skeleton segments of the warped point, floored. The
 *  index lists for each cell only the segments that can be the largest somewhere in it. */
export function contRaw(l: Layout, x: number, y: number, z: number, cell: number): number {
  const seg = l.seg, st = l.index.start[G_CONT], it = l.index.items[G_CONT];
  warpOf(l.seed, x, y, z);
  let best = -l.contFloor;
  for (let k = st[cell], e = st[cell + 1]; k < e; k++) {
    const v = contSeg(seg, it[k] * STRIDE);
    if (v > best) best = v;
  }
  return best;
}

/** Coast noise at the point last warped. */
export function coastNoise(seed: number): number {
  return octaves(COAST, false, seed * 97 + S_COAST, wpx, wpy, wpz);
}

/** Signed distance inland (standard units, approximately): positive on land. */
export function contField(l: Layout, x: number, y: number, z: number, cell: number): number {
  const raw = contRaw(l, x, y, z, cell);
  if (raw <= -l.contFloor) return -SHELF - 1; // open ocean: noise cannot lift it above the abyss
  return raw + coastNoise(l.seed) + l.delta;
}

/** The sea floor without islands, left by plain() (0 on land): what chains and foothills stand on. */
let seaFloor = 0;
/** Ground of the plains and sea floor from the continent field. */
function plain(l: Layout, cf: number, x: number, y: number, z: number): number {
  seaFloor = 0;
  if (cf <= -SHELF) { seaFloor = ABYSS; return ABYSS; }
  if (cf < 0) {
    const h = -40 * sm(-cf / 500) + (ABYSS + 40) * sstep(500, SHELF, -cf);
    seaFloor = h;
    // islands: low ones on the shelf, a few hundred out from the coast
    if (cf > -ISL_OUT) {
      const f = sm(-cf / ISL_W) * (1 - sm((-cf - (ISL_OUT - ISL_W)) / ISL_W));
      if (f > 0) return h + ISL_H * f * sstep(ISL_LO, ISL_HI, noise(x * RS / ISL_L, y * RS / ISL_L, z * RS / ISL_L, l.seed * 97 + S_ISL));
    }
    return h;
  }
  const s = l.seed * 97;
  const q = sstep(Q_LO, Q_HI, noise(x * RS / Q_L, y * RS / Q_L, z * RS / Q_L, s + S_Q));
  const hc = HC_LO + (HC_HI - HC_LO) * noise(x * RS / HC_L, y * RS / HC_L, z * RS / HC_L, s + S_HC);
  const beach = BEACH_H * sm(cf / BEACH_W), cliff = hc * sm(cf / (CLIFF_W * hc));
  let h = beach + (cliff - beach) * q + INLAND_H * sm(cf / INLAND_W);
  h += octaves(PLAIN, true, s + S_PLAIN, x, y, z) * sm(cf / PLAIN_IN);
  if (cf > PLAT_IN) {
    const plat = Math.min(PLAT_BASE + PLAT_H * sstep(PLAT_LO, PLAT_HI, noise(x * RS / PLAT_L, y * RS / PLAT_L, z * RS / PLAT_L, s + S_PLAT)),
      PLAT_K * (cf - PLAT_IN));
    if (plat > h) h = plat;
  }
  return h;
}

/** Foot strength of one (coarse) crest segment at a unit point. */
export function footSeg(seg: Float64Array, o: number, x: number, y: number, z: number): number {
  const d = segDist(seg, o, x, y, z), hw = seg[o + 7] + (seg[o + 8] - seg[o + 7]) * segT;
  return 1 - sm((d - FOOT_IN * hw) / (hw * (1 - FOOT_IN) + FOOT_OUT));
}
/** Chain body of one crest segment at a unit point. */
export function bodySeg(seg: Float64Array, o: number, x: number, y: number, z: number): number {
  const d0 = segDist(seg, o, x, y, z), t = segT;
  const hw = seg[o + 9] + (seg[o + 10] - seg[o + 9]) * t;
  const d = Math.sqrt(d0 * d0 + CREST_R * CREST_R) - CREST_R; // rounds the crest
  if (d >= hw) return 0;
  return (seg[o + 7] + (seg[o + 8] - seg[o + 7]) * t) * Math.pow(1 - d / hw, ENV_P);
}
/** Upper bound of a crest segment's body at distance >= dmin from its line (the index sorts by it). */
export function bodyBound(seg: Float64Array, o: number, dmin: number): number {
  const hw = Math.max(seg[o + 9], seg[o + 10]), d = Math.sqrt(dmin * dmin + CREST_R * CREST_R) - CREST_R;
  return d >= hw ? 0 : Math.max(seg[o + 7], seg[o + 8]) * Math.pow(1 - d / hw, ENV_P);
}

/** Mask for rock, left by baseAt(). */
let rockMask = 0;
/** Ground without fine rock and without carving: what valley floors, rivers and lakes are laid out against. */
export function baseAt(l: Layout, x: number, y: number, z: number, cell: number): number {
  const cf = contField(l, x, y, z, cell);
  let h = plain(l, cf, x, y, z);
  const seg = l.seg, ix = l.index;
  let foot = 0;
  for (let k = ix.start[G_FOOT][cell], e = ix.start[G_FOOT][cell + 1], it = ix.items[G_FOOT]; k < e; k++) {
    const f = footSeg(seg, it[k] * STRIDE, x, y, z);
    if (f > foot) foot = f;
  }
  if (foot <= 0) { rockMask = 0; return h; }
  // the body: items sorted by their upper bound over the cell, so the loop stops once none can beat the best
  let body = 0;
  const ub = ix.ub[G_CHAIN], it = ix.items[G_CHAIN];
  for (let k = ix.start[G_CHAIN][cell], e = ix.start[G_CHAIN][cell + 1]; k < e; k++) {
    if (ub[k] <= body) break;
    const b = bodySeg(seg, it[k] * STRIDE, x, y, z);
    if (b > body) body = b;
  }
  const m = body / MASK_H;
  rockMask = (m > 0.6 * foot ? (m < 1 ? m : 1) : 0.6 * foot) * sm((cf - GATE_A) / GATE_W);
  const s = l.seed * 97;
  // both stand on the sea floor where it is below 0, so they fade into it where their reach ends
  const under = seaFloor;
  const fh = under + FOOT_H * foot * (0.5 + 0.5 * octaves(FOOT_OCT, true, s + S_FOOT, x, y, z));
  if (fh > h) h = fh;
  if (body > 0) {
    const c = under + body * (1 - R1_K + R1_K * ridged(x * RS / R1_L, y * RS / R1_L, z * RS / R1_L, s + S_R1));
    if (c > h) h = c;
  }
  if (rockMask > 0) h += rockMask * octaves(MID, true, s + S_MID, x, y, z);
  return h;
}

/** Valley wall above the floor at e beyond the floor's edge: parabola to e0, then slope smax, from WALL_K on WALL_MAX. */
export function wall(e: number, e0: number, smax: number): number {
  if (e <= 0) return 0;
  const k = e < WALL_K ? e : WALL_K;
  const w = k < e0 ? smax * k * k / (2 * e0) : smax * (k - e0 / 2);
  return e > WALL_K ? w + WALL_MAX * (e - WALL_K) : w;
}

/** Lake boundary value: < 0 inside, roughly distance beyond the shore in standard units outside. */
export function lakeDelta(seg: Float64Array, o: number, seed: number, x: number, y: number, z: number): number {
  const px = (x - seg[o]) * RS, py = (y - seg[o + 1]) * RS, pz = (z - seg[o + 2]) * RS;
  const lu = (px * seg[o + 3] + py * seg[o + 4] + pz * seg[o + 5]) / seg[o + 9];
  const lv = (px * seg[o + 6] + py * seg[o + 7] + pz * seg[o + 8]) / seg[o + 10];
  const wob = 0.15 * (2 * noise(x * RS / 260, y * RS / 260, z * RS / 260, seed * 97 + S_LAKE) - 1);
  return (Math.sqrt(lu * lu + lv * lv) - 1 + wob) * seg[o + 10];
}

/** Ground and water level above `radius` toward the unit direction `dir`. */
export function sampleTerrain(l: Layout, dir: Vec3, out: Ground): Ground {
  const x = dir.x, y = dir.y, z = dir.z, cell = cellOf(x, y, z), seg = l.seg;
  let g = baseAt(l, x, y, z, cell);
  const mask = rockMask;
  let water = 0, carve = Infinity, near = FADE; // near: distance beyond the nearest floor edge, bed or shore
  const ix = l.index, st = ix.start, it = ix.items;
  for (let k = st[G_LAKE][cell], e = st[G_LAKE][cell + 1]; k < e; k++) {
    const o = it[G_LAKE][k] * STRIDE, lv = seg[o + 11];
    const dl = lakeDelta(seg, o, l.seed, x, y, z);
    // the ring only fills dips near the lake, by at most RING_LIFT: it never raises land out of the sea
    const ring = lv + RING - RING_FALL * Math.max(0, dl - RING_W);
    if (ring > g) g = ring < g + RING_LIFT ? ring : g + RING_LIFT;
    const basin = dl < 0 ? lv - seg[o + 12] * sm(-dl / 60) : lv + SHORE * dl;
    if (basin < carve) carve = basin;
    if (dl < 0 && lv > water) water = lv;
    if (dl < near) near = dl;
  }
  const v0 = st[G_VALLEY][cell], v1 = st[G_VALLEY][cell + 1];
  if (v1 > v0) {
    const lat = noise(x * RS / LAT_L, y * RS / LAT_L, z * RS / LAT_L, l.seed * 97 + S_LAT);
    let carveId = -1, carveEd = -1;
    for (let k = v0; k < v1; k++) {
      const o = it[G_VALLEY][k] * STRIDE, d = segDist(seg, o, x, y, z), t = segT;
      const t2 = t * t, t3 = t2 * t, h01 = 3 * t2 - 2 * t3, h10 = t3 - 2 * t2 + t, h11 = t3 - t2;
      const ed = d - (seg[o + 9] + (seg[o + 10] - seg[o + 9]) * h01 + seg[o + 18] * h10 + seg[o + 19] * h11) - seg[o + 17] * lat;
      const sl = seg[o + 13] + (seg[o + 14] - seg[o + 13]) * h01 + seg[o + 22] * h10 + seg[o + 23] * h11;
      const c = levelAt(seg, o + 7, o) + wall(ed, seg[o + 11] + (seg[o + 12] - seg[o + 11]) * h01 + seg[o + 20] * h10 + seg[o + 21] * h11, sl < WALL_MAX ? sl : WALL_MAX);
      // where the walls of two valleys meet (a spur between gullies, a ridge between valleys) a smooth min rounds the
      // crest; none within a valley (its pieces meet smoothly) and none on floors (they stay exact)
      const id = seg[o + 24];
      if (id !== carveId && ed > 0 && carveEd > 0) {
        const ks = SPUR_K * sm(ed / SPUR_W) * sm(carveEd / SPUR_W), df = c - carve;
        if (df < ks && df > -ks) {
          if (c < carve) { carveId = id; carveEd = ed; }
          carve = (c < carve ? c : carve) - (ks - Math.abs(df)) ** 2 / (4 * ks);
          if (ed < near) near = ed;
          continue;
        }
      }
      if (c < carve) { carve = c; carveId = id; carveEd = ed; }
      if (ed < near) near = ed;
    }
  }
  for (let k = st[G_RIVER][cell], e = st[G_RIVER][cell + 1]; k < e; k++) {
    const o = it[G_RIVER][k] * STRIDE, d = segDist(seg, o, x, y, z), t = segT;
    const rw = seg[o + 9] + (seg[o + 10] - seg[o + 9]) * t;
    if (d >= rw + BANK_W) continue;
    const lv = levelAt(seg, o + 7, o), q = d / rw;
    const c = d < rw ? lv - seg[o + 11] * (1 - q * q) : lv + BANK * sm((d - rw) / BANK_W);
    if (c < carve) carve = c;
    if (d < rw) {
      // the water's level is the line's own, held flat past its head (the carve's steep rise there is not water)
      const wl = segU < 0 ? seg[o + 7] : lv;
      if (wl > water) water = wl;
    }
  }
  // smooth min: rounded rims, exact where the carve is SMIN or more below (floors, beds, shores)
  if (carve < g + SMIN) {
    const hh = SMIN - Math.abs(g - carve);
    g = (carve < g ? carve : g) - (hh > 0 ? hh * hh / (4 * SMIN) : 0);
  }
  if (mask > 0 && near > 0) g += mask * sm(near / FADE) * octaves(FINE, true, l.seed * 97 + S_FINE, x, y, z);
  const rl = l.relief;
  if (rl.mesa > 0) g = mesaOf(g, rl.mesa, rl.mesaStep);
  if (rl.dune > 0 && g < DUNE_TOP + DUNE_FADE) g += rl.dune * duneAt(l.seed, x, y, z) * (1 - sm((g - DUNE_TOP) / DUNE_FADE));
  if (g > CAP_KNEE) g = CAP_KNEE + (CEIL - CAP_KNEE) * Math.tanh((g - CAP_KNEE) / (CEIL - CAP_KNEE));
  out.ground = g * l.hk; out.water = rl.dry ? -Infinity : water * l.hk;
  return out;
}
