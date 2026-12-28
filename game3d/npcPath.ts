/** Smooth ways for ships to fly (P2), pure and exact. A path is a chain of pieces, each flown at a curvature that is constant or changes evenly
 *  along it: straight lines, circle arcs, and the easing pieces (clothoids) that lead from the one into the other. So place, tangent AND
 *  curvature are continuous all along it, a ship rolls into a turn and out of it, and the way is measured in its own length: `s` units along it
 *  is `s` units flown (the pieces' lengths added up are the arc-length table; there is nothing to look up or to approximate in between).
 *
 *  `buildPath` lays one through waypoints: straight between them, each corner rounded with the radius asked for (`R`) or the widest that fits, a
 *  corner sharper than SPLIT turned into two (a U-turn is a half racetrack: no ship ever turns on the spot). `pathAt` allocates nothing. */
import type { Vec3 } from './math';

/** What `pathAt` gives: the place, the unit tangent and the curvature vector (the turn a unit of way, toward the inside). */
export interface PathPoint { x: number; y: number; z: number; tx: number; ty: number; tz: number; kx: number; ky: number; kz: number }
export const newPathPoint = (): PathPoint => ({ x: 0, y: 0, z: 0, tx: 1, ty: 0, tz: 0, kx: 0, ky: 0, kz: 0 });

export interface NpcPath {
  /** Pieces; per piece its start along the way, its length, its curvature at either end; start place, tangent there, and the unit normal it turns toward. */
  readonly n: number; readonly len: number; readonly closed: boolean;
  readonly s0: Float64Array; readonly L: Float64Array; readonly k0: Float64Array; readonly k1: Float64Array;
  readonly P: Float64Array; readonly T: Float64Array; readonly N: Float64Array;
}

/** Corners sharper than this (radians) are flown as two. */
export const SPLIT = 1.75;

// 8-point Gauss-Legendre on 0..1: exact to about 1e-12 for a clothoid piece of under 1.5 rad
const GX = [0.019855071751231884, 0.10166676129318664, 0.2372337950418355, 0.4082826787521751, 0.5917173212478249, 0.7627662049581645, 0.8983332387068134, 0.9801449282487681];
const GW = [0.05061426814518813, 0.11119051722668724, 0.15685332293894363, 0.18134189168918100, 0.18134189168918100, 0.15685332293894363, 0.11119051722668724, 0.05061426814518813];
const XY = { x: 0, y: 0 };
/** How far a piece (curvature k0 at its start, changing by c a unit) has gone ahead (x) and aside (y) after s units. */
function run(k0: number, c: number, s: number): void {
  if (c === 0) {
    const a = k0 * s;
    if (Math.abs(a) < 1e-6) { XY.x = s; XY.y = 0.5 * k0 * s * s; } else { XY.x = Math.sin(a) / k0; XY.y = (1 - Math.cos(a)) / k0; }
    return;
  }
  let x = 0, y = 0;
  for (let i = 0; i < 8; i++) { const u = GX[i] * s, a = u * (k0 + 0.5 * c * u); x += GW[i] * Math.cos(a); y += GW[i] * Math.sin(a); }
  XY.x = x * s; XY.y = y * s;
}

/** `pathReg`'s way in (units along the path) and its answer (place, tangent, curvature: nine numbers). Numbers handed from function to function are
 *  boxed by the engine, tens of thousands a second here; numbers left in a typed array are not. */
export const PATH_S = new Float64Array(1), PATH_Q = new Float64Array(9);
/** The point PATH_S[0] units along the path (a closed one goes round; an open one stops at its ends), into PATH_Q. */
export function pathReg(p: NpcPath): void {
  let s = PATH_S[0];
  if (p.closed) { s %= p.len; if (s < 0) s += p.len; } else s = s < 0 ? 0 : s > p.len ? p.len : s;
  let lo = 0, hi = p.n - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (p.s0[m] <= s) lo = m; else hi = m - 1; }
  const u = Math.min(p.L[lo], s - p.s0[lo]), k0 = p.k0[lo], c = (p.k1[lo] - k0) / p.L[lo], j = 3 * lo, P = p.P, T = p.T, N = p.N, Q = PATH_Q, a = u * (k0 + 0.5 * c * u), cs = Math.cos(a), sn = Math.sin(a), k = k0 + c * u;
  let x = u, y = 0;   // (as `run`, in place)
  if (c !== 0) { x = 0; for (let i = 0; i < 8; i++) { const g = GX[i] * u, h = g * (k0 + 0.5 * c * g); x += GW[i] * Math.cos(h); y += GW[i] * Math.sin(h); } x *= u; y *= u; }
  else if (Math.abs(a) >= 1e-6) { x = sn / k0; y = (1 - cs) / k0; } else y = 0.5 * k0 * u * u;
  Q[0] = P[j] + T[j] * x + N[j] * y; Q[1] = P[j + 1] + T[j + 1] * x + N[j + 1] * y; Q[2] = P[j + 2] + T[j + 2] * x + N[j + 2] * y;
  Q[3] = T[j] * cs + N[j] * sn; Q[4] = T[j + 1] * cs + N[j + 1] * sn; Q[5] = T[j + 2] * cs + N[j + 2] * sn;
  Q[6] = k * (N[j] * cs - T[j] * sn); Q[7] = k * (N[j + 1] * cs - T[j + 1] * sn); Q[8] = k * (N[j + 2] * cs - T[j + 2] * sn);
}
/** The same, asked with a number and answered in an object. */
export function pathAt(p: NpcPath, s: number, out: PathPoint): void {
  PATH_S[0] = s; pathReg(p); const Q = PATH_Q;
  out.x = Q[0]; out.y = Q[1]; out.z = Q[2]; out.tx = Q[3]; out.ty = Q[4]; out.tz = Q[5]; out.kx = Q[6]; out.ky = Q[7]; out.kz = Q[8];
}

/** The sharpest curvature of piece i. */
export const sharpest = (p: NpcPath, i: number): number => Math.max(Math.abs(p.k0[i]), Math.abs(p.k1[i]));

class Maker {
  readonly L: number[] = []; readonly k0: number[] = []; readonly k1: number[] = []; readonly P: number[] = []; readonly T: number[] = []; readonly N: number[] = [];
  add(L: number, k0: number, k1: number, P: Readonly<Vec3>, T: Readonly<Vec3>, N: Readonly<Vec3>): void {
    if (L < 1e-6) return;
    this.L.push(L); this.k0.push(k0); this.k1.push(k1); this.P.push(P.x, P.y, P.z); this.T.push(T.x, T.y, T.z); this.N.push(N.x, N.y, N.z);
  }
  done(closed: boolean): NpcPath {
    const n = this.L.length, s0 = new Float64Array(n); let len = 0;
    for (let i = 0; i < n; i++) { s0[i] = len; len += this.L[i]; }
    return { n, len, closed, s0, L: Float64Array.from(this.L), k0: Float64Array.from(this.k0), k1: Float64Array.from(this.k1), P: Float64Array.from(this.P), T: Float64Array.from(this.T), N: Float64Array.from(this.N) };
  }
}

/** A rounded corner of `th` radians: the ease-in's length, the arc's, the curvature, and how far before the corner it begins (and after it ends). */
interface Corner { Lr: number; La: number; K: number; d: number }
export function corner(th: number, R: number, ramp: number): Corner {
  if (th < 1e-7) return { Lr: 0, La: 0, K: 0, d: 0 };
  let Lr = ramp, La = th * R - ramp, K = 1 / R;
  if (La < 0) { La = 0; K = th / Lr; }   // a slight corner: in and out again, never up to the full turn
  // walk it in its own plane: in, arc, out
  let x = 0, y = 0, h = 0;
  const go = (k0: number, k1: number, L: number): void => { if (L <= 0) return; run(k0, (k1 - k0) / L, L); const c = Math.cos(h), s = Math.sin(h); x += XY.x * c - XY.y * s; y += XY.x * s + XY.y * c; h += (k0 + k1) / 2 * L; };
  go(0, K, Lr); go(K, K, La); go(K, 0, Lr);
  return { Lr, La, K, d: th > 0.6 ? y / Math.sin(th) : x / (1 + Math.cos(th)) };
}

export interface PathOpts {
  /** The radius to turn with and the length of the ease into a turn (and out of it): a ship's speed times the time it takes to roll. */
  readonly R: number; readonly ramp: number;
  readonly closed?: boolean;
  /** Corners may be flown up to this many times wider where the legs leave room (1: no wider). */
  readonly wide?: number;
}

const sub = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const norm = (a: Vec3): number => { const l = Math.hypot(a.x, a.y, a.z) || 1; a.x /= l; a.y /= l; a.z /= l; return l; };
const angleOf = (a: Readonly<Vec3>, b: Readonly<Vec3>): number => Math.atan2(Math.hypot(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x), a.x * b.x + a.y * b.y + a.z * b.z);

/** The way through the waypoints (two or more; three or more for a closed one, which starts just after its first corner). Made once per route. */
export function buildPath(points: readonly Readonly<Vec3>[], o: PathOpts): NpcPath {
  const closed = !!o.closed, wide = o.wide ?? 1;
  let pts: Vec3[] = [];
  for (const p of points) { const q = pts[pts.length - 1]; if (!q || Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) > 1) pts.push({ x: p.x, y: p.y, z: p.z }); }
  if (closed && pts.length > 1) { const a = pts[0], b = pts[pts.length - 1]; if (Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) <= 1) pts.pop(); }
  // a corner sharper than SPLIT becomes two, set apart across the way by what the half-turn needs
  const gap = 2.3 * corner(1.6, o.R, o.ramp).d, first: Vec3[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], inner = closed || (i > 0 && i < pts.length - 1);
    if (inner) {
      const a = sub(p, pts[(i + pts.length - 1) % pts.length]), b = sub(pts[(i + 1) % pts.length], p); norm(a); norm(b);
      if (angleOf(a, b) > SPLIT) {
        const k = a.x * b.x + a.y * b.y + a.z * b.z, m = { x: b.x - a.x * k, y: b.y - a.y * k, z: b.z - a.z * k };
        if (Math.hypot(m.x, m.y, m.z) < 0.1) { m.x = -a.z; m.y = 0; m.z = a.x; if (Math.hypot(m.x, m.z) < 1e-3) m.x = 1; }
        norm(m);
        first.push({ x: p.x - m.x * gap / 2, y: p.y - m.y * gap / 2, z: p.z - m.z * gap / 2 }, { x: p.x + m.x * gap / 2, y: p.y + m.y * gap / 2, z: p.z + m.z * gap / 2 });
        continue;
      }
    }
    first.push(p);
  }
  pts = first;
  const n = pts.length, legs = closed ? n : n - 1, D: Vec3[] = [], len: number[] = [];
  for (let i = 0; i < legs; i++) { const v = sub(pts[(i + 1) % n], pts[i]); len.push(norm(v)); D.push(v); }
  // the corners, each scaled so that the two on a leg fit on it
  const th: number[] = [], cs: Corner[] = [], sc: number[] = [];
  for (let i = 0; i < n; i++) {
    const inner = closed || (i > 0 && i < n - 1), a = inner ? angleOf(D[(i + legs - 1) % legs], D[i % legs]) : 0;
    th.push(a); cs.push(corner(a, o.R, o.ramp)); sc.push(wide);
  }
  for (let i = 0; i < legs; i++) {
    const j = (i + 1) % n, need = cs[i].d + cs[j].d; if (need <= 0) continue;
    const k = 0.998 * len[i] / need; sc[i] = Math.min(sc[i], k); sc[j] = Math.min(sc[j], k);
  }
  const mk = new Maker();
  const turnAt = (i: number): void => {
    const c = cs[i], k = sc[i]; if (c.d <= 0) return;
    const a = D[(i + legs - 1) % legs], b = D[i % legs], ct = Math.cos(th[i]), N = { x: b.x - a.x * ct, y: b.y - a.y * ct, z: b.z - a.z * ct }; norm(N);
    const d = c.d * k, P = { x: pts[i].x - a.x * d, y: pts[i].y - a.y * d, z: pts[i].z - a.z * d }, T = { ...a }, K = c.K / k;
    const piece = (L: number, k0: number, k1: number): void => {
      if (L <= 0) return;
      mk.add(L, k0, k1, P, T, N);
      run(k0, (k1 - k0) / L, L);
      const h = (k0 + k1) / 2 * L, cc = Math.cos(h), s = Math.sin(h), t = { ...T }, m = { ...N };
      P.x += t.x * XY.x + m.x * XY.y; P.y += t.y * XY.x + m.y * XY.y; P.z += t.z * XY.x + m.z * XY.y;
      T.x = t.x * cc + m.x * s; T.y = t.y * cc + m.y * s; T.z = t.z * cc + m.z * s;
      N.x = m.x * cc - t.x * s; N.y = m.y * cc - t.y * s; N.z = m.z * cc - t.z * s;
    };
    piece(c.Lr * k, 0, K); piece(c.La * k, K, K); piece(c.Lr * k, K, 0);
  };
  for (let i = 0; i < legs; i++) {
    const j = (i + 1) % n, d0 = cs[i].d * sc[i], d1 = cs[j].d * sc[j], a = D[i];
    // any vector square to the line stands in for its normal
    const N = Math.abs(a.y) < 0.9 ? { x: -a.z, y: 0, z: a.x } : { x: 1, y: 0, z: 0 }; norm(N);
    mk.add(len[i] - d0 - d1, 0, 0, { x: pts[i].x + a.x * d0, y: pts[i].y + a.y * d0, z: pts[i].z + a.z * d0 }, a, N);
    if (closed || i < legs - 1) turnAt(j);
  }
  return mk.done(closed);
}

/** An arc about `c` in the plane of the unit vectors e1 and e2, radius R, from angle `a0` over `sweep` radians (negative: the other way); a full turn is closed. */
export function arcPath(c: Readonly<Vec3>, e1: Readonly<Vec3>, e2: Readonly<Vec3>, R: number, a0: number, sweep: number): NpcPath {
  const cs = Math.cos(a0), sn = Math.sin(a0), g = sweep < 0 ? -1 : 1, mk = new Maker();
  const r = { x: e1.x * cs + e2.x * sn, y: e1.y * cs + e2.y * sn, z: e1.z * cs + e2.z * sn }, t = { x: g * (e2.x * cs - e1.x * sn), y: g * (e2.y * cs - e1.y * sn), z: g * (e2.z * cs - e1.z * sn) };
  const all = Math.abs(sweep) >= 2 * Math.PI - 1e-9;
  mk.add(R * Math.min(2 * Math.PI, Math.abs(sweep)), 1 / R, 1 / R, { x: c.x + r.x * R, y: c.y + r.y * R, z: c.z + r.z * R }, t, { x: -r.x, y: -r.y, z: -r.z });
  return mk.done(all);
}
