/** Where the ambient ships belong (P2b): how much traffic there is depends on where the pilot is. Busy at a station, a good deal along the lanes and at
 *  the gates and belts, a few over a world, little in open space, next to nothing in pirate space, and none at all low over a world's ground, but for a
 *  rare lander on its way between the ground and the station (`landerRoute`). Pure; the per-frame part (`placeAt`) makes nothing. */
import type { Vec3 } from './math';
import { End, type Leg, type Limits, makeLeg } from './npcPose';
import { Poi } from '../src/sim/galaxy';
import { type Site, keepOut } from './sites';
import type { Body } from './system';

export const enum Place { Surface = 0, LowOrbit = 1, HighOrbit = 2, Station = 3, Lane = 4, Gate = 5, Belt = 6, Space = 7, Pirate = 8 }
/** By place: the plan's ships that may be near the pilot at once, and the shares of the fly-bys' and the visits' windows that bring a ship. */
export interface Density { readonly name: string; readonly near: number; readonly pass: number; readonly visit: number }
export const DENSITY: readonly Density[] = [
  { name: 'surface', near: 0, pass: 0, visit: 0 }, { name: 'low orbit', near: 2, pass: 0.2, visit: 0.25 }, { name: 'high orbit', near: 4, pass: 0.35, visit: 0.5 },
  { name: 'station', near: 8, pass: 1, visit: 1 }, { name: 'lane', near: 5, pass: 0.7, visit: 0.6 }, { name: 'gate', near: 4, pass: 0.5, visit: 0.7 },
  { name: 'belt', near: 4, pass: 0.25, visit: 0.8 }, { name: 'open space', near: 2, pass: 0.25, visit: 0.35 }, { name: 'pirate space', near: 1, pass: 0.1, visit: 0.15 },
];
/** Low over a world: up to SURFACE_K of its radius over it, at least SURFACE_MIN, no ship but a lander is seen (from a valley the traffic of the orbit is far
 *  too far to see); it comes into view over the next VEIL_K. */
export const SURFACE_K = 0.2, SURFACE_MIN = 700, VEIL_K = 0.15, VEIL_MIN = 500;
/** Reaches: low orbit in radii over the ground; high orbit past a world's keep-out; the station's surroundings and its lanes; a gate's and a belt's; how far
 *  to the side of the line from the station to a world its lane goes; the piracy from which open space is the pirates'. */
export const LOW_K = 1, HIGH_OVER = 25_000, STATION_NEAR = 25_000, LANE_NEAR = 60_000, GATE_NEAR = 25_000, BELT_NEAR = 30_000, LANE_WIDE = 9_000, PIRATE_AT = 0.55;
/** No way of a ship laid round the pilot comes nearer to a world's centre than this many radii (and SURFACE_MIN more). */
export const CLEAR_K = 1.25;

export interface PlaceCtx { bodies: readonly Body[]; sites: readonly Site[]; station: Readonly<Vec3> | null; piracy: number }
/** What `placeAt` found: the place, how much of the orbit's traffic is in sight (0 low over a world, 1 clear of it), and the world the pilot is low over (index
 *  in the list, -1 none or its moon). */
export interface Where { place: Place; veil: number; low: number }
export const newWhere = (): Where => ({ place: Place.Space, veil: 1, low: -1 });

const veilOf = (h: number, r: number): number => { const a = Math.max(SURFACE_MIN, SURFACE_K * r), u = (h - a) / Math.max(VEIL_MIN, VEIL_K * r); return u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u); };

/** A length (Math.hypot boxes its numbers). */
const far = (x: number, y: number, z: number): number => Math.sqrt(x * x + y * y + z * z);

/** The place of a pilot at `p` (system coordinates); `moon`: the active world's moon with its radius, if it has one. Allocates nothing. */
export function placeAt(p: Readonly<Vec3>, c: PlaceCtx, moon: Readonly<{ x: number; y: number; z: number; r: number }> | null, out: Where): Where {
  let veil = 1, low = -1, inLow = false, inHigh = false;
  if (moon && moon.r > 0) { const h = far(p.x - moon.x, p.y - moon.y, p.z - moon.z) - moon.r; veil = veilOf(h, moon.r); if (h < LOW_K * moon.r) inLow = true; }
  for (let i = 0; i < c.bodies.length; i++) {
    const b = c.bodies[i], h = far(p.x - b.pos.x, p.y - b.pos.y, p.z - b.pos.z) - b.radius, v = veilOf(h, b.radius);
    if (v < veil) veil = v;
    if (v < 1) low = i;
    if (h < LOW_K * b.radius) inLow = true; else if (h + b.radius < keepOut(b) + HIGH_OVER) inHigh = true;
  }
  out.veil = veil; out.low = low;
  const st = c.station, sd = st ? far(p.x - st.x, p.y - st.y, p.z - st.z) : Infinity;
  out.place = veil < 0.5 ? Place.Surface : inLow ? Place.LowOrbit : sd < STATION_NEAR ? Place.Station : -1 as Place;
  if (out.place as number >= 0) return out;
  for (let i = 0; i < c.sites.length; i++) {
    const s = c.sites[i];
    const reach = s.kind === Poi.Wormhole ? GATE_NEAR : s.kind === Poi.OreBelt ? BELT_NEAR : 0;
    if (reach > 0 && far(p.x - s.pos.x, p.y - s.pos.y, p.z - s.pos.z) < reach) { out.place = s.kind === Poi.Wormhole ? Place.Gate : Place.Belt; return out; }
  }
  out.place = inHigh ? Place.HighOrbit : sd < LANE_NEAR || (st !== null && onLane(p, st, c.bodies)) ? Place.Lane : c.piracy >= PIRATE_AT ? Place.Pirate : Place.Space;
  return out;
}
/** Whether `p` is beside the straight way from the station to one of the worlds. */
function onLane(p: Readonly<Vec3>, s: Readonly<Vec3>, bodies: readonly Body[]): boolean {
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i].pos, dx = b.x - s.x, dy = b.y - s.y, dz = b.z - s.z, u = ((p.x - s.x) * dx + (p.y - s.y) * dy + (p.z - s.z) * dz) / (dx * dx + dy * dy + dz * dz);
    if (u > 0 && u < 1 && far(p.x - s.x - dx * u, p.y - s.y - dy * u, p.z - s.z - dz * u) < LANE_WIDE) return true;
  }
  return false;
}

/** Whether the straight way from a to b keeps clear of every world, the moon and the station's hull. */
export function clearWay(a: Readonly<Vec3>, b: Readonly<Vec3>, c: PlaceCtx, moon: Readonly<{ x: number; y: number; z: number; r: number }> | null): boolean {
  for (let i = 0; i < c.bodies.length; i++) { const w = c.bodies[i]; if (nearest(a, b, w.pos) < CLEAR_K * w.radius + SURFACE_MIN) return false; }
  if (moon && moon.r > 0 && nearest(a, b, moon) < CLEAR_K * moon.r + SURFACE_MIN) return false;
  return !c.station || nearest(a, b, c.station) > STATION_HULL;
}
/** As far as this from the station's middle a way laid round the pilot keeps (its ring is 1,400 out). */
export const STATION_HULL = 2_100;
function nearest(a: Readonly<Vec3>, b: Readonly<Vec3>, q: Readonly<Vec3>): number {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, l = dx * dx + dy * dy + dz * dz, u = l > 0 ? Math.min(1, Math.max(0, ((q.x - a.x) * dx + (q.y - a.y) * dy + (q.z - a.z) * dz) / l)) : 0;
  return Math.hypot(a.x + dx * u - q.x, a.y + dy * u - q.y, a.z + dz * u - q.z);
}

/** The share of the visits' windows of one slot in which, low over the station's own world, a lander flies; and the farthest world from the station that has any. */
export const LANDER_SHARE = 0.3, LANDER_REACH = 90_000;
/** How high over the datum a lander is at the low end of its way (over the highest ground there is), and how far round the world from the pilot that end lies:
 *  past the horizon, so it is seen to climb over it (or to go down behind it) and is never near the ground in sight. */
export const LANDER_LOW = 160, LANDER_ROUND = 4_600;
/** The way of a lander between the ground past the horizon and the station: up in a long curve beside the pilot at `p` and away toward `to`, or the same way
 *  down. `side`: 1 or -1, the side it passes on; `aside`: how far. A rare event: it makes the leg. */
export function landerRoute(w: Pick<Body, 'pos' | 'radius'>, relief: number, p: Readonly<Vec3>, to: Readonly<Vec3>, up: boolean, side: number, aside: number, speed: number, l: Limits, words: string): Leg {
  const c = w.pos, n = unit(p.x - c.x, p.y - c.y, p.z - c.z), s = unit(to.x - p.x, to.y - p.y, to.z - p.z);
  // along the ground toward the station (any way where it stands right overhead), and to the side
  let k = s.x * n.x + s.y * n.y + s.z * n.z, t = { x: s.x - n.x * k, y: s.y - n.y * k, z: s.z - n.z * k };
  if (Math.hypot(t.x, t.y, t.z) < 0.05) { k = n.x; t = { x: 1 - n.x * k, y: -n.y * k, z: -n.z * k }; if (Math.hypot(t.x, t.y, t.z) < 0.05) t = { x: 0, y: 0, z: 1 }; }
  t = unit(t.x, t.y, t.z);
  const b = { x: n.y * t.z - n.z * t.y, y: n.z * t.x - n.x * t.z, z: n.x * t.y - n.y * t.x }, R = w.radius, low = R + relief + LANDER_LOW;
  // a point `a` round the world from the pilot (toward the station +), `h` out from its centre, `o` to the side
  const at = (a: number, h: number, o: number): Vec3 => { const th = a / R, cs = Math.cos(th) * h, sn = Math.sin(th) * h; return { x: c.x + n.x * cs + t.x * sn + b.x * o, y: c.y + n.y * cs + t.y * sn + b.y * o, z: c.z + n.z * cs + t.z * sn + b.z * o }; };
  const o = side * aside, pts = [at(-LANDER_ROUND, low, o), at(-0.55 * LANDER_ROUND, low + 60, o), at(0.35 * LANDER_ROUND, low + 1_500, o), at(1.3 * LANDER_ROUND, low + 6_500, o * 1.2)];
  if (!up) pts.reverse();
  return makeLeg({ pts, v: speed, from: End.Warp, to: End.Warp, words, wide: 6 }, l);
}
const unit = (x: number, y: number, z: number): Vec3 => { const l = Math.hypot(x, y, z) || 1; return { x: x / l, y: y / l, z: z / l }; };
