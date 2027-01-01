/** Stations (blueprint A10, M5 E2): which systems of a Voyage's galaxy have one, its type, name and place among the
 *  system's bodies, and the approach to it in a flight (the dock prompt, cruise slowing near it, a keep-out sphere, the
 *  docked and launch poses). The station screen, trade and contracts are in stationScreen.ts, trade.ts and jobs.ts.
 *
 *  Which systems: HELIX always (its home depot); every other system by its wealth (the galaxy's first state,
 *  src/sim/galaxy.ts `fresh`, pinned by a test) and its size (its bodies), so that about half have one; and if no
 *  system within the Wren's jump range of HELIX has one, the nearest such system gets one (none in range: the nearest
 *  of all), so the first jump can reach a station. Type from the system's seed in the 2D shares (src/sim/world.ts stationType: 40% depot, 35% armory; the
 *  2D black market's 25% is split between the two here: 52.5% depot, 47.5% armory); HELIX's a depot. Name from the 2D `stationName` (src/game/contracts.ts).
 *
 *  Where: in space near one of the system's bodies (the first that has room; HELIX: the home world), clear of every
 *  body's keep-out (sites.ts keepOut: rings and moon orbits), well away from the hazard sites and clear of the others.
 *  Deterministic from the galaxy seed and the system. Positions are in the system's coordinates, as the bodies' and the
 *  sites'; a flight reads them from the active body (`Station.look`).
 *
 *  Pure: no DOM, no graphics; nothing is made per frame. */
import { touch, touchLine } from './mobile';
import { hash2, Rng } from '../src/core/util';
import { stationName } from '../src/game/contracts';
import { Galaxy, Poi, type StarSystem } from '../src/sim/galaxy';
import { WREN } from '../src/sim/ships';
import { STATION_MULT, STATION_NAMES } from '../src/sim/world';
import { type Quat, type Vec3, cross, qFromBasis, v3 } from './math';
import { keepOut, placeSites } from './sites';
import { HOME_SYSTEM, type LocalSystem, makeSystem } from './system';

export { STATION_MULT, STATION_NAMES };
/** There is no black market in the 3D game (M5d H1): the 2D game's third type is a Depot or an Armory here. */
export const enum StationType { Depot = 0, Armory = 1 }

/** The station's size: the ring's radius and half its width, the spindle's half length (its bay at the +axis end). */
export const STATION_RING = 1_400, RING_HALF = 220, SPINDLE_HALF = 1_100;
/** Nothing comes nearer the station's centre than this (a push, no damage). */
export const KEEP_OUT = 1_800;
/** The dock prompt and E work this near the centre, at most this fast and out of cruise. Forgiving: no alignment. */
export const DOCK_RANGE = 4_000, DOCK_SPEED = 160;
/** The prompt says to slow down from this near. */
export const PROMPT_RANGE = 12_000;
/** Cruise toward the station slows from this near (as a planet's does: the gap sets the pace) and ends this near: a few
 *  hundred units outside the keep-out sphere, at the arrival speed, so the dock prompt is open when it ends (M5b F1; was
 *  6 000 out at the Wren's top speed). The pace past CRUISE_BASE is (gap) x SLOW_GAIN, no less than ARRIVE_SPEED: a
 *  smooth brake, no overshoot. */
export const SLOW_ZONE = 80_000, CRUISE_DROP = 2_500, CRUISE_BASE = 2_200, SLOW_GAIN = 0.4, ARRIVE_SPEED = 120;
/** Docked: the ship this far out along the bay's axis, facing the bay. Launched: this far out, facing away, this fast. */
export const DOCK_SIT = SPINDLE_HALF + 900, LAUNCH_OUT = SPINDLE_HALF + 1_100, LAUNCH_SPEED = 60;
/** The docking glide, seconds. */
export const DOCK_TIME = 1.6;
/** Clearances: from a body's keep-out, from a hazard site (pulsar jets, storms, comets, belts reach far), from any other. */
export const STATION_BODY_CLEAR = 20_000, STATION_HAZARD_CLEAR = 90_000, STATION_SITE_CLEAR = 60_000;
/** The station's own glyph (radar, marker, maps, chart): from the atlas, none of the radar's or the sites'. */
export const STATION_GLYPH = '╬';
export const STATION_RGB: readonly [number, number, number] = [1.9, 1.7, 0.8];
/** The share of systems with a station is decided by wealth + SIZE_K x (bodies - 3) over this. */
export const STATION_SCORE = 0.62, SIZE_K = 0.06;
const TRIES = 96;

/** A system's station: what it is and where. */
export interface StationDef {
  readonly system: number;
  readonly type: StationType;
  /** "HALCYON DEPOT". */
  readonly name: string;
  /** Its centre, system coordinates. */
  readonly pos: Readonly<Vec3>;
  /** The spin axis, unit; the docking bay faces along +axis. */
  readonly axis: Readonly<Vec3>;
  /** A unit vector square to the axis: the launch pose's up. */
  readonly up: Readonly<Vec3>;
  /** The body it stands by. */
  readonly anchor: number;
  readonly seed: number;
  /** P7c: the home base's core level (1-3) when the player's base is here, else 0: the page sets it; it changes the look (baseShape.ts), never the type's prices. */
  base: number;
}

/** A galaxy's first wealth of a system (src/sim/galaxy.ts `fresh`): what decides a station, never what trade makes of it. */
export function firstWealth(seed: number, id: number): number { return 0.3 + 0.5 * hash2(id * 13 + 2, seed & 0xffff); }

/** The station type of a system (HELIX: a depot), in the 2D shares. */
export function stationTypeOf(seed: number, id: number): StationType {
  if (id === HOME_SYSTEM) return StationType.Depot;
  const h = hash2(id * 7 + 3, (seed & 0xffff) + 11);
  // the 2D game's black market share (the last 25%) has no 3D station: half of it is a Depot, half an Armory
  return h < 0.4 ? StationType.Depot : h < 0.75 ? StationType.Armory : h < 0.875 ? StationType.Depot : StationType.Armory;
}

/** The 2D name of a system's station. */
export function nameOf(s: StarSystem, type: StationType): string { return stationName(s.saltX, s.saltY, 0, 0, STATION_NAMES[type]); }

/** Whether each system of a galaxy has a station; made once per galaxy seed. */
const tables = new Map<number, readonly boolean[]>();
export function stationTable(seed: number): readonly boolean[] {
  const had = tables.get(seed);
  if (had) return had;
  const g = new Galaxy(seed), out = g.systems.map(s => {
    if (s.id === HOME_SYSTEM) return true;
    const n = makeSystem(s, seed).bodies.filter(b => b.rogue === undefined).length;
    return firstWealth(seed, s.id) + SIZE_K * (n - 3) >= STATION_SCORE;
  });
  // the first jump can reach one: the nearest system in range of HELIX gets one if none there has
  // (a galaxy with none in range: the nearest of all, which a reserve jump reaches)
  const others = g.systems.filter(s => s.id !== HOME_SYSTEM), inRange = others.filter(s => g.dist(HOME_SYSTEM, s.id) <= WREN.jumpRange);
  const near = (inRange.length ? inRange : others).sort((a, b) => g.dist(HOME_SYSTEM, a.id) - g.dist(HOME_SYSTEM, b.id));
  if (!(inRange.length ? inRange : near.slice(0, 1)).some(s => out[s.id])) out[near[0].id] = true;
  tables.set(seed, out);
  return out;
}

export function hasStation(seed: number, id: number): boolean { return !!stationTable(seed)[id]; }

/** The station of a system flown (null where it has none), placed. The same for the same galaxy seed and system. */
export function stationOf(system: Pick<LocalSystem, 'id' | 'bodies' | 'pois' | 'galaxySeed'>, here?: StarSystem): StationDef | null {
  const seed = system.galaxySeed;
  if (!hasStation(seed, system.id)) return null;
  const s = here ?? new Galaxy(seed).systems[system.id];
  const type = stationTypeOf(seed, system.id);
  const sites = placeSites(system);
  const r = new Rng((Math.imul(seed ^ 0x6a09e667, 0x9e3779b1) ^ Math.imul(system.id + 1, 0x7f4a7c15)) >>> 0);
  const bodies = system.bodies.map((_, i) => i).filter(i => system.bodies[i].rogue === undefined);
  const clear = (x: number, y: number, z: number): boolean => {
    for (const b of system.bodies) if (Math.hypot(x - b.pos.x, y - b.pos.y, z - b.pos.z) < keepOut(b) + STATION_BODY_CLEAR) return false;
    for (const t of sites) {
      const hz = t.kind === Poi.Pulsar || t.kind === Poi.IonStorm || t.kind === Poi.Comet || t.kind === Poi.OreBelt;
      if (Math.hypot(x - t.pos.x, y - t.pos.y, z - t.pos.z) < (hz ? STATION_HAZARD_CLEAR : STATION_SITE_CLEAR)) return false;
    }
    return true;
  };
  let a = r.next() * 2 * Math.PI;
  for (const anchor of bodies) {
    const b = system.bodies[anchor];
    for (let t = 0; t < TRIES; t++) {
      // round the body by a golden turn, a little out of its plane, out past its keep-out
      const d = keepOut(b) + STATION_BODY_CLEAR + 2_000 + r.next() * 12_000, up = (r.next() * 2 - 1) * 0.35;
      const x = b.pos.x + Math.cos(a) * Math.cos(up) * d, y = b.pos.y + Math.sin(up) * d, z = b.pos.z + Math.sin(a) * Math.cos(up) * d;
      a += 2.39996;
      if (!clear(x, y, z)) continue;
      const pos = v3(Math.round(x), Math.round(y), Math.round(z));
      // the bay faces across the line to the body, turned by the seed: launching, the world is off to one side
      const tb = v3(b.pos.x - pos.x, b.pos.y - pos.y, b.pos.z - pos.z), tl = Math.hypot(tb.x, tb.y, tb.z) || 1;
      tb.x /= tl; tb.y /= tl; tb.z /= tl;
      const side = cross(v3(), tb, v3(0, 1, 0)), sl = Math.hypot(side.x, side.y, side.z) || 1;
      side.x /= sl; side.y /= sl; side.z /= sl;
      const turn = 0.6 + r.next() * 0.5, c = Math.cos(turn), sn = Math.sin(turn);
      const axis = v3(side.x * sn + tb.x * c, side.y * sn + tb.y * c, side.z * sn + tb.z * c);
      const al = Math.hypot(axis.x, axis.y, axis.z) || 1; axis.x /= al; axis.y /= al; axis.z /= al;
      const u = cross(v3(), axis, cross(v3(), v3(0, 1, 0), axis)), ul = Math.hypot(u.x, u.y, u.z) || 1;
      u.x /= ul; u.y /= ul; u.z /= ul;
      return { system: system.id, type, name: nameOf(s, type), pos, axis, up: u, anchor, seed: r.next(), base: 0 };
    }
  }
  return null;
}

/** A pose (position from the active body, nose and up, speed along the nose) by a station seen from `origin`. */
export interface Pose { readonly pos: Vec3; readonly fwd: Vec3; readonly up: Vec3; speed: number }
export const newPose = (): Pose => ({ pos: v3(), fwd: v3(), up: v3(), speed: 0 });

/** Docked: out along the bay's axis, facing the bay. */
export function dockedPose(d: StationDef, origin: Readonly<Vec3>, o: Pose = newPose()): Pose {
  return pose(d, origin, DOCK_SIT, -1, 0, o);
}
/** Launched: in front of the bay, facing away, with a short speed. */
export function launchPose(d: StationDef, origin: Readonly<Vec3>, o: Pose = newPose()): Pose {
  return pose(d, origin, LAUNCH_OUT, 1, LAUNCH_SPEED, o);
}
function pose(d: StationDef, origin: Readonly<Vec3>, out: number, face: 1 | -1, speed: number, o: Pose): Pose {
  const a = d.axis;
  o.pos.x = d.pos.x - origin.x + a.x * out; o.pos.y = d.pos.y - origin.y + a.y * out; o.pos.z = d.pos.z - origin.z + a.z * out;
  o.fwd.x = a.x * face; o.fwd.y = a.y * face; o.fwd.z = a.z * face;
  o.up.x = d.up.x; o.up.y = d.up.y; o.up.z = d.up.z;
  o.speed = speed;
  return o;
}

/** The ship's turn for a pose (nose along -z of the ship, as everywhere). */
export function poseQ(p: Pose, q: Quat): Quat {
  const back = v3(-p.fwd.x, -p.fwd.y, -p.fwd.z), right = cross(v3(), p.up, back);
  return Object.assign(q, qFromBasis(right, p.up, back));
}

/** Whether a ship at `distance` from the centre, at `speed`, may dock. */
export function canDockAt(distance: number, speed: number, cruising: boolean): boolean {
  return distance <= DOCK_RANGE && speed <= DOCK_SPEED && !cruising;
}

/** The most a cruise heading for the station may go at `distance` from its centre (as a planet's pace: the gap). */
export function cruiseCap(distance: number): number {
  return Math.max(ARRIVE_SPEED, (distance - CRUISE_BASE) * SLOW_GAIN);
}

/** What a ship needs of itself for the approach (flight.ts ShipState). */
interface ShipLike { pos: Vec3; prevPos: Vec3; vel: Vec3; cruising: boolean }

/** A system's station in a flight: where it is from the active body, the prompt, the approach. Off (Free flight, a
 *  system other than the Voyage's), nothing of it shows or acts. */
export class Station {
  /** Its centre from the active body (look): the same vector for the whole flight. */
  readonly rel = v3();
  /** Set by the page in a Voyage of this system. */
  enabled = false;
  /** Distance from the ship to the centre, and whether it may dock now (update). */
  distance = Infinity;
  canDock = false;
  /** The warning line's text, '' none; made once. */
  prompt = '';
  private readonly ready: string;
  private readonly slow: string;

  constructor(readonly def: StationDef | null) {
    this.ready = def ? (touch.on ? touchLine(`${def.name} - E TO DOCK`) : `${def.name} - E TO DOCK`) : '';
    this.slow = def ? `${def.name} - SLOW DOWN TO DOCK` : '';
  }

  get name(): string { return this.def?.name ?? ''; }
  /** Shown (radar, map, marker, target) when there is one and it is enabled. */
  get shown(): boolean { return this.enabled && !!this.def; }

  /** The station seen from a body at `origin` (system coordinates). Allocates nothing. */
  look(origin: Readonly<Vec3>): void {
    const d = this.def;
    if (!d) return;
    this.rel.x = d.pos.x - origin.x; this.rel.y = d.pos.y - origin.y; this.rel.z = d.pos.z - origin.z;
  }

  /** The prompt and whether docking is open, for a ship at `pos` (active body's coordinates). Allocates nothing. */
  update(pos: Readonly<Vec3>, vel: Readonly<Vec3>, cruising: boolean, fighting: boolean): void {
    if (!this.shown) { this.distance = Infinity; this.canDock = false; this.prompt = ''; return; }
    const r = this.rel;
    this.distance = Math.hypot(pos.x - r.x, pos.y - r.y, pos.z - r.z);
    const speed = Math.hypot(vel.x, vel.y, vel.z);
    this.canDock = !fighting && canDockAt(this.distance, speed, cruising);
    this.prompt = fighting || this.distance > PROMPT_RANGE ? '' : this.canDock ? this.ready : this.slow;
  }

  /** After each flight step (not in a fight): a cruise heading for the station slows as it nears and ends by it; the
   *  keep-out sphere pushes the ship out to its surface and takes the speed going in (no damage). Allocates nothing. */
  afterStep(s: ShipLike): void {
    if (!this.shown) return;
    const r = this.rel;
    let dx = s.pos.x - r.x, dy = s.pos.y - r.y, dz = s.pos.z - r.z, d = Math.hypot(dx, dy, dz);
    if (s.cruising && d < SLOW_ZONE) {
      const speed = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
      // heading for it: the closing speed is most of the speed
      const closing = speed > 0 ? -(s.vel.x * dx + s.vel.y * dy + s.vel.z * dz) / (d || 1) : 0;
      if (closing > 0.7 * speed) {
        const cap = cruiseCap(d);
        if (speed > cap) {
          const k = cap / speed;
          s.pos.x = s.prevPos.x + (s.pos.x - s.prevPos.x) * k; s.pos.y = s.prevPos.y + (s.pos.y - s.prevPos.y) * k; s.pos.z = s.prevPos.z + (s.pos.z - s.prevPos.z) * k;
          s.vel.x *= k; s.vel.y *= k; s.vel.z *= k;
          dx = s.pos.x - r.x; dy = s.pos.y - r.y; dz = s.pos.z - r.z; d = Math.hypot(dx, dy, dz);
        }
        if (d < CRUISE_DROP) {
          s.cruising = false;
          const v = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
          if (v > ARRIVE_SPEED) { const k = ARRIVE_SPEED / v; s.vel.x *= k; s.vel.y *= k; s.vel.z *= k; }
        }
      }
    }
    if (d < KEEP_OUT && d > 0) {
      const nx = dx / d, ny = dy / d, nz = dz / d;
      s.pos.x = r.x + nx * KEEP_OUT; s.pos.y = r.y + ny * KEEP_OUT; s.pos.z = r.z + nz * KEEP_OUT;
      const inward = s.vel.x * nx + s.vel.y * ny + s.vel.z * nz;
      if (inward < 0) { s.vel.x -= inward * nx; s.vel.y -= inward * ny; s.vel.z -= inward * nz; }
      s.cruising = false;
    }
  }
}
