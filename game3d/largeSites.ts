/** Large sites (blueprint A5, A7, A9, M4 D7): the wormhole, the rogue planet and the megastructure. Pure: no DOM, no
 *  graphics; the page feeds `Large.step` the ship and acts on what it finds (largeDraw.ts paints the staging).
 *
 *  - Wormhole: a swirl you fly into. Its eye (WORM_EYE) throws the ship to the linked system (2D PoiDef.link) through
 *    the hyperspace tunnel at no fuel cost, arriving by the far system's own wormhole when that one links back (a
 *    mutual pair), else in deep space as a jump does (2D explore.ts wormhole: `enter(def.link)`).
 *  - Rogue planet: a real body of the system (system.ts appends it, at its site's place), a dark ice world of 2D radius
 *    38 + 30 x seed (2D explore.ts addBody), lit by faint starlight only (render.ts gives it its own light).
 *  - Megastructure: a broken ring arc round the site's centre, seen across the system, flown along (not solid).
 *  Everything is deterministic from the galaxy and the site's seed; nothing is made per frame. */
import { Poi, type PoiDef } from '../src/sim/galaxy';
import { axes } from './hazards';
import { type Vec3, cross, norm, v3 } from './math';
import type { Sites } from './sites';

// ================================================================== wormhole
/** The swirl's outer reach (drawn), the eye that throws the ship, and where a ship thrown here is put from the far end's
 *  centre (outside the eye, inside the swirl). */
export const WORM_RADIUS = 24_000, WORM_EYE = 2_500, WORM_ARRIVE = 9_000;
/** Spiral arms, their turns from the eye out, and the swirl's turns a second at the eye. */
export const WORM_ARMS = 4, WORM_TURNS = 1.25, WORM_SPIN = 0.35;

/** Where a wormhole leads: the system (`to`), the wormhole there that leads back (its site index, -1 none) and so
 *  whether the pair is mutual. */
export interface WormLink { readonly to: number; readonly partner: number; readonly mutual: boolean }

/** The link of site `i` of system `sys` in a galaxy's systems: null when it is no wormhole or has no link. */
export function wormLink(systems: readonly { readonly id: number; readonly pois: readonly PoiDef[] }[], sys: number, i: number): WormLink | null {
  const def = systems[sys]?.pois[i];
  if (!def || def.kind !== Poi.Wormhole || def.link < 0 || def.link === sys || !systems[def.link]) return null;
  const partner = systems[def.link].pois.findIndex(p => p.kind === Poi.Wormhole && p.link === sys);
  return { to: def.link, partner, mutual: partner >= 0 };
}

/** How far to the side of the eye's line a ship thrown out of it stands, in WORM_ARRIVE. */
export const WORM_SIDE = 0.6;
/** The arrival by a wormhole at `centre` (system coordinates), the system's sun toward `sun` (unit): WORM_ARRIVE back
 *  from the eye on the side away from the sun and WORM_SIDE of that off to one side (by the site's seed), nose to the
 *  sun, so the swirl is seen beside the star (as hyperspace.ts arrivalPose shows a body) and flying on misses its eye. */
export function wormArrival(centre: Readonly<Vec3>, seed: number, sun: Readonly<Vec3>): { pos: Vec3; fwd: Vec3; up: Vec3 } {
  const fwd = norm(v3(), v3(sun.x, sun.y, sun.z));
  const helper = Math.abs(fwd.y) < 0.9 ? v3(0, 1, 0) : v3(1, 0, 0);
  const side = norm(v3(), cross(v3(), fwd, helper)), up = norm(v3(), cross(v3(), side, fwd));
  const k = seed < 0.5 ? -WORM_SIDE : WORM_SIDE;
  const pos = v3(centre.x + (-fwd.x + side.x * k) * WORM_ARRIVE, centre.y + (-fwd.y + side.y * k) * WORM_ARRIVE, centre.z + (-fwd.z + side.z * k) * WORM_ARRIVE);
  return { pos, fwd, up };
}

/** A point of the swirl, centre-relative (into `out`): arm `arm`, `u` 0 at the eye to 1 at the rim, at clock `t`, in
 *  the plane of `a`, `b` (orthonormal; the painter turns it to face the viewer, so the spiral always reads as one). */
export function swirlIn(a: Readonly<Vec3>, b: Readonly<Vec3>, arm: number, u: number, t: number, out: Vec3): Vec3 {
  const r = WORM_EYE + (WORM_RADIUS - WORM_EYE) * u;
  // the inner turns spin faster than the rim, so the arms wind in
  const ang = arm * (2 * Math.PI / WORM_ARMS) + u * WORM_TURNS * 2 * Math.PI - t * WORM_SPIN * 2 * Math.PI * (1.6 - u);
  const c = Math.cos(ang) * r, s = Math.sin(ang) * r;
  out.x = a.x * c + b.x * s; out.y = a.y * c + b.y * s; out.z = a.z * c + b.z * s;
  return out;
}
/** The same in the plane fixed by the site's seed. */
const e1 = v3(), e2 = v3();
export function swirlPoint(seed: number, arm: number, u: number, t: number, out: Vec3): Vec3 {
  axes(seed, 21, e1, e2);
  return swirlIn(e1, e2, arm, u, t, out);
}

/** Whether a step from `a` to `b` passes within `r` of `c` (all in one frame). */
export function passesWithin(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, r: number): boolean {
  const dx = bx - ax, dy = by - ay, dz = bz - az, l2 = dx * dx + dy * dy + dz * dz;
  let s = l2 > 0 ? ((cx - ax) * dx + (cy - ay) * dy + (cz - az) * dz) / l2 : 0;
  s = s < 0 ? 0 : s > 1 ? 1 : s;
  const x = ax + dx * s - cx, y = ay + dy * s - cy, z = az + dz * s - cz;
  return x * x + y * y + z * z <= r * r;
}

// ================================================================== rogue planet
/** A rogue planet's 2D radius (2D explore.ts addBody: 38 + 30 x seed). */
export function rogueRadius2d(seed: number): number { return Math.round(38 + seed * 30); }
/** The world seed of a rogue planet from its site's seed (positive, as a body's). */
export function rogueSeed(seed: number): number { return 1 + Math.floor(seed * 0x7ffffffe); }

// ================================================================== megastructure
/** The ring's radius round the site's centre (inside SITE_CLEAR, so no body's keep-out is crossed), the band's half
 *  width and its thickness. */
export const MEGA_R = 45_000, MEGA_HALF = 1_600, MEGA_THICK = 500;
/** The arc is broken into this many pieces; together they cover this share of the ring at most. */
export const MEGA_PIECES_MIN = 3, MEGA_PIECES_MAX = 5;

/** The ring's plane (into `a`, `b`: two orthonormal axes in it) by the site's seed. */
export function megaAxes(seed: number, a: Vec3, b: Vec3): void { axes(seed, 31, a, b); }

const piecesMade = new Map<number, Float32Array>();
/** The arc's pieces: [start, end] angles (radians, 0 to 2 pi, start < end), in order round the ring, with gaps between.
 *  Kept once made. */
export function megaPieces(seed: number): Float32Array {
  const key = Math.floor(seed * 0x7fffffff);
  let p = piecesMade.get(key);
  if (p) return p;
  // a little generator of the seed's own (hazards.ts draws are first draws only)
  let x = (key ^ 0x6d2b79f5) >>> 0;
  const next = (): number => { x = (x + 0x6d2b79f5) >>> 0; let t = x; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const n = MEGA_PIECES_MIN + Math.floor(next() * (MEGA_PIECES_MAX - MEGA_PIECES_MIN + 1));
  // the ring's share left whole: one long missing span (the break), and smaller gaps between the pieces
  const start = next() * 2 * Math.PI, span = (0.55 + 0.2 * next()) * 2 * Math.PI;
  const weights: number[] = [];
  let total = 0;
  for (let k = 0; k < n; k++) { const w = 0.5 + next(); weights.push(w); total += w; }
  const gap = 0.05 + 0.05 * next();   // radians between pieces
  const usable = span - gap * (n - 1);
  p = new Float32Array(n * 2);
  let a = start;
  for (let k = 0; k < n; k++) {
    const len = usable * weights[k] / total;
    p[k * 2] = a; p[k * 2 + 1] = a + len;
    a += len + gap;
  }
  if (piecesMade.size >= 256) piecesMade.clear();   // bounded; the pieces are a pure function of the seed
  piecesMade.set(key, p);
  return p;
}

/** A point of the band, centre-relative (into `out`): at angle `a` round the ring, `across` out from its middle line
 *  (in the ring's plane), `up` off the plane. */
const ma = v3(), mb = v3();
export function megaPoint(seed: number, a: number, across: number, up: number, out: Vec3): Vec3 {
  megaAxes(seed, ma, mb);
  const nx = ma.y * mb.z - ma.z * mb.y, ny = ma.z * mb.x - ma.x * mb.z, nz = ma.x * mb.y - ma.y * mb.x;
  const r = MEGA_R + across, c = Math.cos(a) * r, s = Math.sin(a) * r;
  out.x = ma.x * c + mb.x * s + nx * up; out.y = ma.y * c + mb.y * s + ny * up; out.z = ma.z * c + mb.z * s + nz * up;
  return out;
}

/** Whether angle `a` (any) is within one of the pieces. */
export function onPiece(pieces: Float32Array, a: number): boolean {
  for (let k = 0; k < pieces.length; k += 2) {
    const d = ((a - pieces[k]) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
    if (d <= pieces[k + 1] - pieces[k]) return true;
  }
  return false;
}

/** Distance from `pos` to the arc's middle line (the pieces only), the ring's centre at `centre` (one frame). Allocates
 *  nothing. */
export function megaDistance(seed: number, centre: Readonly<Vec3>, pos: Readonly<Vec3>): number {
  megaAxes(seed, ma, mb);
  const nx = ma.y * mb.z - ma.z * mb.y, ny = ma.z * mb.x - ma.x * mb.z, nz = ma.x * mb.y - ma.y * mb.x;
  const dx = pos.x - centre.x, dy = pos.y - centre.y, dz = pos.z - centre.z;
  const x = dx * ma.x + dy * ma.y + dz * ma.z, y = dx * mb.x + dy * mb.y + dz * mb.z, h = dx * nx + dy * ny + dz * nz;
  const rho = Math.sqrt(x * x + y * y), pieces = megaPieces(seed);
  const a = Math.atan2(y, x);
  if (onPiece(pieces, a)) return Math.sqrt((rho - MEGA_R) * (rho - MEGA_R) + h * h);
  // the nearest piece end
  let best = Infinity;
  for (let k = 0; k < pieces.length; k++) {
    const c = Math.cos(pieces[k]) * MEGA_R, s = Math.sin(pieces[k]) * MEGA_R;
    const d2 = (x - c) * (x - c) + (y - s) * (y - s) + h * h;
    if (d2 < best) best = d2;
  }
  return Math.sqrt(best);
}

// ================================================================== in a flight
/** Each site is made and drawn within this range (the wormhole and the arc are seen from far), let go beyond 1.25x. */
export const LIVE_RANGE: Readonly<Record<number, number>> = { [Poi.Wormhole]: 350_000, [Poi.Mega]: 600_000 };
/** A megastructure is reached (resolved) this near its arc. */
export const MEGA_REACH = 6_000;
/** Cues within these. */
const WORM_CUE = 60_000, MEGA_CUE = 40_000, ROGUE_CUE = 60_000;
export const ALERT = {
  wormhole: 'WORMHOLE - FLY INTO THE EYE: THROWN FAR, NO FUEL',
  mega: 'MEGASTRUCTURE - FLY ALONG THE ARC',
  rogue: 'ROGUE PLANET - NO STAR LIGHT HERE',
} as const;

export const isLargeKind = (k: number): boolean => k === Poi.Wormhole || k === Poi.Mega;

export class Large {
  /** What the last step found: a wormhole entered and a megastructure reached (site index, -1 none), and the cue. */
  entered = -1; reached = -1;
  alert = '';
  /** Per site: in range (drawn). */
  readonly live: Uint8Array;
  /** Per site: a megastructure already reached this visit. */
  private readonly met: Uint8Array;
  /** Rogue planets: their radius by site (0 none), for the cue. */
  readonly rogueR: Float32Array;
  private readonly prev = v3(); private havePrev = false;

  constructor(readonly sites: Sites, rogueRadius: (i: number) => number = () => 0) {
    const n = sites.count;
    this.live = new Uint8Array(n); this.met = new Uint8Array(n);
    this.rogueR = new Float32Array(n);
    for (let i = 0; i < n; i++) this.rogueR[i] = sites.list[i].kind === Poi.Rogue ? rogueRadius(i) : 0;
  }

  idle(): void { this.entered = this.reached = -1; this.alert = ''; this.havePrev = false; }
  dispose(): void { this.live.fill(0); }
  /** A new voyage, or the ship put somewhere new (an arrival): nothing is carried over from the last step. */
  reset(): void { this.met.fill(0); this.dispose(); this.idle(); }

  /** One step, the ship at `pos` (the active body's coordinates). Allocates nothing. */
  step(dt: number, pos: Readonly<Vec3>): void {
    this.entered = this.reached = -1; this.alert = '';
    const sites = this.sites;
    if (!sites.enabled) { this.dispose(); this.havePrev = false; return; }
    // a step longer than any flight makes (a jump of place, a first step) is not swept
    const jx = pos.x - this.prev.x, jy = pos.y - this.prev.y, jz = pos.z - this.prev.z, far = 30_000 * dt + 50;
    if (!this.havePrev || jx * jx + jy * jy + jz * jz > far * far) { this.prev.x = pos.x; this.prev.y = pos.y; this.prev.z = pos.z; }
    this.havePrev = true;
    for (let i = 0; i < sites.count; i++) {
      const s = sites.list[i];
      if (s.state === 'hidden') continue;
      if (s.kind === Poi.Rogue) {
        if (sites.distance(i, pos) < this.rogueR[i] + ROGUE_CUE && !this.alert) this.alert = ALERT.rogue;
        continue;
      }
      if (!isLargeKind(s.kind)) continue;
      const d = sites.distance(i, pos), range = LIVE_RANGE[s.kind];
      if (d < range) this.live[i] = 1; else if (d > range * 1.25) this.live[i] = 0;
      if (s.kind === Poi.Wormhole) {
        const c = sites.rel[i];
        if (passesWithin(this.prev.x, this.prev.y, this.prev.z, pos.x, pos.y, pos.z, c.x, c.y, c.z, WORM_EYE)) this.entered = i;
        if (d < WORM_CUE) this.alert = ALERT.wormhole;
      } else if (this.live[i]) {
        const m = megaDistance(s.seed, sites.rel[i], pos);
        if (m < MEGA_CUE && !this.alert) this.alert = ALERT.mega;
        if (m < MEGA_REACH && !this.met[i] && s.state !== 'resolved') { this.met[i] = 1; this.reached = i; }
      }
    }
    this.prev.x = pos.x; this.prev.y = pos.y; this.prev.z = pos.z;
  }
}
