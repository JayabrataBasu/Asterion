/** The roaming ships of a system's plan (M6 J2, laid anew in P2): everything that is not the station's own. Each is a repeating cycle of its own
 *  (npcPose.ts Route), so coming back a few minutes later finds the same traffic in its next phase, and no two have the same period. P2: a ship is
 *  seen where there is something to do. It drops out of cruise a few kilometres from a world's port, a site, a gate or the station, does what it came
 *  for there (circles while it loads, skims a gas giant, weaves over a belt, looks a derelict over, keeps a beat) and goes into cruise again; the long
 *  way between two worlds is flown at cruise, out of sight. The mix comes from the system: ringed worlds draw haulers, gas giants tankers, ore belts
 *  prospectors, piracy patrols, wealth couriers and more hulls; a few come in from the far edge or a wormhole and leave again.
 *  Pure: made once a visit, nothing per frame. */
import { Rng } from '../src/core/util';
import { COMMODITIES, Poi } from '../src/sim/galaxy';
import { type Vec3, cross, v3 } from './math';
import { arcPath } from './npcPath';
import { End, Kin, LIMITS, type Leg, loopLeg, makeLeg, makeRoute } from './npcPose';
import { type Site, keepOut } from './sites';
import { type Body } from './system';
import { type Climate, type ShipDef, Role, ROLES, blankDef, factionWord, portToward, rngOf } from './traffic';

const pick = (r: Rng, a: number, b: number): number => a + (b - a) * r.next();
const unit3 = (x: number, y: number, z: number): Vec3 => { const l = Math.hypot(x, y, z) || 1; return v3(x / l, y / l, z / l); };
const words = (b: Body): string => `${b.name} ${b.label}`;

/** The classes of roamer; the plan draws them by weight. */
const enum K { Haul, Tanker, Prospect, Weave, Loop, Race, Courier, Orbit, Depart, Cross, Gate, Stop }
const N_K = 12;
/** The highest over a world's keep-out an orbit or a beat is flown (all of it counts as near the world), and the port's height there (traffic.ts). */
export const NEAR_WORLD = 15_000;
/** Units a second a ship makes out of sight between two places, and the least and most seconds that takes here. */
const CRUISE = 9_000, AWAY_MIN = 14, AWAY_MAX = 75;

export interface RoamCtx { bodies: Body[]; sites: readonly Site[]; station: { pos: Readonly<Vec3>; name: string } | null; extent: number }

/** A place to do something at: its middle, a level way through it and the way up and out from what it stands over. */
interface Spot { c: Vec3; t: Vec3; o: Vec3; name: string }
const spotOf = (c: Vec3, over: Readonly<Vec3>, name: string, flip: boolean): Spot => {
  const o = unit3(c.x - over.x, c.y - over.y, c.z - over.z), t = cross(v3(), o, v3(0, 1, 0)), l = Math.hypot(t.x, t.y, t.z);
  if (l < 1e-3) { t.x = 1; t.y = 0; t.z = 0; } else { const g = flip ? -1 : 1; t.x *= g / l; t.y *= g / l; t.z *= g / l; }
  return { c, t, o, name };
};
/** A point `a` along the spot's way, `b` out from the world, `h` up. */
const on = (s: Spot, a: number, b: number, h = 0): Vec3 => v3(s.c.x + s.t.x * a + s.o.x * b, s.c.y + s.t.y * a + s.o.y * b + h, s.c.z + s.t.z * a + s.o.z * b);

export function roamers(out: ShipDef[], count: number, ctx: RoamCtx, climate: Climate, seed: number, sid: number): void {
  const { bodies, sites } = ctx, tag = factionWord(climate.faction).slice(0, 3);
  const gas = bodies.filter(b => b.kind === 'gas'), ring = bodies.filter(b => b.ring), moons = bodies.filter(b => b.moon);
  const belts = sites.filter(s => s.kind === Poi.OreBelt), stops = sites.filter(s => s.kind === Poi.Derelict || s.kind === Poi.Beacon || s.kind === Poi.Signal);
  const gates = sites.filter(s => s.kind === Poi.Wormhole), wl = climate.wealth, pi = climate.piracy, W = new Float64Array(N_K);
  W[K.Haul] = 3 + 3 * wl + 1.6 * ring.length; W[K.Tanker] = gas.length ? 1 + 2.4 * gas.length : 0; W[K.Prospect] = belts.length ? 1.4 + 2.6 * belts.length : 0;
  W[K.Weave] = 0.6 + 2 * pi; W[K.Loop] = 1.3 + 3.5 * pi; W[K.Race] = 1.1; W[K.Courier] = 1.6 + 2.2 * wl; W[K.Orbit] = 2.6;
  W[K.Depart] = bodies.length > 1 ? 1.6 : 0; W[K.Cross] = 1 + pi; W[K.Gate] = 0.7 + 2.5 * gates.length; W[K.Stop] = (stops.length + moons.length) ? 1 + stops.length * 0.7 + moons.length * 0.5 : 0;
  let total = 0; for (let k = 0; k < N_K; k++) total += W[k];
  for (let j = 0; j < count; j++) {
    const i = out.length, r = rngOf(seed, sid, i, 0x7a5c);
    let x = r.next() * total, cls = 0; for (let k = 0; k < N_K; k++) { x -= W[k]; if (x <= 0) { cls = k; break; } }
    const num = 1000 + Math.floor(r.next() * 9000);
    out.push(build(cls as K, i, num, tag, r, ctx, climate, { gas, ring, moons, belts, stops, gates }));
  }
}

interface Pools { gas: Body[]; ring: Body[]; moons: Body[]; belts: Site[]; stops: Site[]; gates: Site[] }

function build(cls: K, i: number, num: number, tag: string, r: Rng, ctx: RoamCtx, climate: Climate, pl: Pools): ShipDef {
  const { bodies, extent } = ctx, one = <T>(a: readonly T[]): T => a[Math.floor(r.next() * a.length)], flip = (): boolean => r.next() < 0.5;
  const otherThan = (b: Body): Body => { if (bodies.length < 2) return b; let o = one(bodies); while (o.index === b.index) o = one(bodies); return o; };
  const good = (): string => `${8 + Math.floor(r.next() * 33)} UNITS ${one(COMMODITIES)}`;
  const port = (b: Body, toward: Readonly<Vec3>): Spot => { const o = v3(), d = v3(); portToward(b, toward, o, d); return spotOf(o, b.pos, words(b), flip()); };
  const home = (): Spot => { const s = ctx.station!, a = r.next() * 2 * Math.PI; return spotOf(v3(s.pos.x + Math.cos(a) * 11_500, s.pos.y + pick(r, 900, 2_200), s.pos.z + Math.sin(a) * 11_500), s.pos, s.name, flip()); };
  const site = (s: Site, name: string): Spot => { const a = r.next() * 2 * Math.PI, c = v3(s.pos.x, s.pos.y + pick(r, -500, 700), s.pos.z); return { c, t: v3(Math.cos(a), 0, Math.sin(a)), o: v3(-Math.sin(a), 0, Math.cos(a)), name }; };
  let role: Role = Role.Hauler, cargo = '', title = '';
  const legs: Leg[] = [], spots: Spot[] = [];
  const L = (): (typeof LIMITS)[number] => LIMITS[role as number as Kin];
  const add = (s: Spot, g: Leg): void => { spots.push(s); legs.push(g); };
  /** Out of cruise, `laps` slow rounds over the port while it loads, and away. */
  const hold = (s: Spot, laps: number, say: string): void => {
    const V = L().vMax, big = role === Role.Hauler, H = big ? 2_100 : 1_700, W = big ? 900 : 850, v = pick(r, 0.4, 0.5) * V, pts = [on(s, -12_500, 3_600, 500), on(s, -5_200, W)], vs = [V, 0.75 * V], a = pts.length;
    for (let k = 0; k < laps; k++) { pts.push(on(s, H, W), on(s, H, -W), on(s, -H, -W), on(s, -H, W)); vs.push(v, v, v, v); }
    const b = pts.length - 1; pts.push(on(s, H + 2_600, W + 300), on(s, 13_000, 4_600, 700)); vs.push(V, V);
    add(s, makeLeg({ pts, v: vs, from: End.Warp, to: End.Warp, words: say, hold: [a, b] }, L()));
  };
  /** Out of cruise, by, and away again. */
  const by = (s: Spot, v: number, say: string): void => add(s, makeLeg({ pts: [on(s, -13_500, 4_200, 600), on(s, -3_000, 400), on(s, 5_500, 700, -200), on(s, 13_500, 6_000, 400)], v, from: End.Warp, to: End.Warp, words: say }, L()));
  /** Round and round without end. */
  const round = (s: Spot, pts: Vec3[], v: number, say: string, wide = 1.4): void => add(s, makeLeg({ pts, v, from: End.Loop, to: End.Loop, words: say, wide }, L()));
  const orbit = (b: Body, v: number, say: string): void => {
    const n = unit3(r.next() - 0.5, 0.9 + r.next() * 0.6, r.next() - 0.5), e1 = cross(v3(), n, v3(1, 0, 0)), l1 = Math.hypot(e1.x, e1.y, e1.z) || 1; e1.x /= l1; e1.y /= l1; e1.z /= l1;
    const e2 = cross(v3(), n, e1), R = keepOut(b) + pick(r, 3_500, NEAR_WORLD - 1_000);
    add({ c: v3(b.pos.x, b.pos.y, b.pos.z), t: e1, o: e2, name: words(b) }, loopLeg(arcPath(b.pos, e1, e2, R, r.next() * 6.283, (flip() ? -1 : 1) * 2 * Math.PI), v, L(), say));
  };
  const people = (): string => flip() ? 'CREW AND MAIL' : `${2 + Math.floor(r.next() * 9)} PASSENGERS`;
  switch (cls) {
    case K.Haul: {   // from port to port to port, circling at each while it loads
      const a = pl.ring.length && r.next() < 0.6 ? one(pl.ring) : one(bodies), b = otherThan(a), c = otherThan(b), stops = c.index === a.index || c.index === b.index ? [a, b] : [a, b, c];
      cargo = good(); title = `HAULING ${words(a)} - ${words(b)}`;
      for (let q = 0; q < stops.length; q++) hold(port(stops[q], stops[(q + 1) % stops.length].pos), 2 + Math.floor(r.next() * 3), title);
      if (ctx.station && r.next() < 0.6) by(home(), 0.85 * L().vMax, title);
      break;
    }
    case K.Tanker: {   // skims a gas giant, then home with it
      const g = one(pl.gas), hb = otherThan(g); cargo = `${20 + Math.floor(r.next() * 20)} UNITS FUEL CELLS`; title = `TANKER RUN: ${words(g)} - ${ctx.station ? 'STATION' : words(hb)}`;
      const skim = pick(r, 90, 125), s = port(g, ctx.station ? ctx.station.pos : hb.pos);   // low over the clouds, along them, and round again
      add(s, makeLeg({ pts: [on(s, -14_000, 3_500), on(s, -7_000, -2_800), on(s, 7_000, -2_800), on(s, 9_000, 1_600), on(s, -8_000, 1_600), on(s, -9_500, -2_800), on(s, 6_000, -2_800), on(s, 14_000, 4_000)], v: [170, skim, skim, skim, skim, skim, 170], from: End.Warp, to: End.Warp, words: title }, L()));
      if (ctx.station) hold(home(), 2, title); else hold(port(hb, g.pos), 3, title);
      break;
    }
    case K.Prospect: {   // weaves to and fro over a belt
      role = Role.Drifter; cargo = flip() ? 'EMPTY' : 'ORE SAMPLES'; title = 'PROSPECTING THE ORE BELT';
      const s = site(one(pl.belts), title), pts: Vec3[] = [], k = 5 + Math.floor(r.next() * 3), a0 = r.next() * 6.283;
      for (let q = 0; q < k; q++) { const a = a0 + (q + pick(r, -0.2, 0.2)) / k * 6.283, d = pick(r, 3_500, 11_000); pts.push(on(s, Math.cos(a) * d, Math.sin(a) * d, pick(r, -1_200, 1_200))); }
      round(s, pts, pick(r, 0.36, 0.5) * L().vMax, title, 2);
      break;
    }
    case K.Weave: {   // a patrol's beat between two points over a world
      const a = one(bodies), s = port(a, otherThan(a).pos); role = Role.Patrol; cargo = 'NONE - PATROL CRAFT'; title = `SWEEP: ${words(a)} APPROACHES`;
      const H = pick(r, 6_000, 10_000), W = pick(r, 1_500, 2_600);
      round(s, [on(s, -H, -W), on(s, H, -W, pick(r, -800, 800)), on(s, H, W), on(s, -H, W, pick(r, -800, 800))], pick(r, 0.7, 0.9) * L().vMax, title);
      break;
    }
    case K.Loop: { const b = one(bodies); role = Role.Patrol; cargo = 'NONE - PATROL CRAFT'; title = `SLOW PATROL ROUND ${words(b)}`; orbit(b, pick(r, 0.45, 0.65) * L().vMax, title); break; }
    case K.Orbit: {
      const b = pl.ring.length && r.next() < 0.3 ? pl.ring[0] : one(bodies); role = one([Role.Shuttle, Role.Shuttle, Role.Hauler, Role.Patrol, Role.Drifter]);
      cargo = role === Role.Patrol ? 'NONE - PATROL CRAFT' : role === Role.Shuttle ? people() : good(); title = `IN ORBIT OF ${words(b)}`; orbit(b, pick(r, 0.5, 0.95) * L().vMax, title);
      break;
    }
    case K.Race: {   // a racetrack or a figure of eight over a world's approaches
      const a = one(bodies), s = port(a, otherThan(a).pos), eight = flip(), H = pick(r, 4_500, 7_500), W = pick(r, 1_600, 2_800); role = flip() ? Role.Patrol : Role.Shuttle;
      cargo = role === Role.Patrol ? 'NONE - PATROL CRAFT' : 'CREW AND MAIL'; title = `${eight ? 'FIGURE OF EIGHT' : 'RACETRACK'} OVER ${words(a)}`;
      round(s, eight ? [on(s, -H, -W), on(s, H, W), on(s, H, -W), on(s, -H, W)] : [on(s, -H, -W), on(s, H, -W), on(s, H, W), on(s, -H, W)], pick(r, 0.55, 0.85) * L().vMax, title);
      break;
    }
    case K.Courier: {   // a round of quick calls
      role = Role.Shuttle; cargo = people(); title = 'COURIER ROUTE ACROSS THE SYSTEM'; const k = 3 + Math.floor(r.next() * 3);
      for (let q = 0; q < k; q++) { const b = one(bodies); if (ctx.station && q === 1) by(home(), pick(r, 0.8, 1) * L().vMax, title); else if (r.next() < 0.4) hold(port(b, otherThan(b).pos), 1, title); else by(port(b, otherThan(b).pos), pick(r, 0.7, 1) * L().vMax, title); }
      break;
    }
    case K.Depart: {   // part of an orbit, then off to another world and back
      const a = one(bodies), b = otherThan(a), s = port(a, b.pos), R = Math.hypot(s.c.x - a.pos.x, s.c.y - a.pos.y, s.c.z - a.pos.z), n = 6, st = Math.min(0.5, 9_000 / R);
      role = flip() ? Role.Shuttle : Role.Hauler; cargo = role === Role.Hauler ? good() : 'CREW AND MAIL'; title = `LAPS OF ${words(a)}, THEN ${words(b)}`;
      const pts: Vec3[] = []; for (let q = 0; q <= n; q++) { const th = (q - n / 2) * st; pts.push(on(s, Math.sin(th) * R, (Math.cos(th) - 1) * R)); }
      add(s, makeLeg({ pts, v: pick(r, 0.7, 1) * L().vMax, from: End.Warp, to: End.Warp, words: title, wide: 40 }, L()));
      hold(port(b, a.pos), 1 + Math.floor(r.next() * 3), title);
      break;
    }
    case K.Cross: case K.Gate: {   // in from the far edge (or a wormhole), a call or two, and out again
      const gate = cls === K.Gate && pl.gates.length ? one(pl.gates) : null, b = one(bodies), c = otherThan(b);
      role = one([Role.Shuttle, Role.Hauler, Role.Drifter]); cargo = role === Role.Hauler ? good() : role === Role.Shuttle ? 'CREW AND MAIL' : 'SALVAGE LOAD';
      title = cls === K.Cross ? 'CROSSING THE SYSTEM, EDGE TO EDGE' : `ARRIVING FROM ${gate ? 'THE WORMHOLE' : 'DEEP SPACE'}, BOUND FOR ${words(b)}`;
      if (gate) { const s = site(gate, title); add(s, makeLeg({ pts: [on(s, 300, 0), on(s, 6_000, 500, 300), on(s, 13_500, 4_500, 900)], v: 0.85 * L().vMax, from: End.Warp, to: End.Warp, words: title }, L())); }
      by(port(b, c.pos), pick(r, 0.7, 1) * L().vMax, title); if (cls === K.Gate) hold(port(b, c.pos), 2, title); else by(port(c, b.pos), pick(r, 0.7, 1) * L().vMax, title);
      break;
    }
    default: {   // out to a derelict or a beacon (or a moon), round it for a good while, then away
      const useSite = pl.stops.length > 0 && (pl.moons.length === 0 || r.next() < 0.55); role = one([Role.Shuttle, Role.Patrol, Role.Drifter, Role.Hauler]);
      cargo = role === Role.Patrol ? 'NONE - PATROL CRAFT' : role === Role.Hauler ? good() : role === Role.Shuttle ? 'CREW AND MAIL' : 'EMPTY';
      if (!useSite) { const m = pl.moons.length ? one(pl.moons) : one(bodies); title = `STOPPED AT ${words(m)}`; hold(port(m, otherThan(m).pos), 4, title); break; }
      const s0 = one(pl.stops); title = `STOPPED AT ${s0.kind === Poi.Derelict ? 'A DERELICT' : s0.kind === Poi.Beacon ? 'A BEACON' : 'A QUIET SIGNAL'}`;
      const s = site(s0, title), V = L().vMax, D = role === Role.Hauler ? 2_700 : 2_100, v = pick(r, 0.4, 0.5) * V, pts = [on(s, -13_000, -D - 1_500, 600), on(s, -D - 2_000, -D, 200)], vs = [V, 0.8 * V], a = pts.length, laps = 2 + Math.floor(r.next() * 3);
      for (let q = 0; q < laps; q++) { pts.push(on(s, D, -D), on(s, D, D), on(s, -D, D), on(s, -D, -D)); vs.push(v, v, v, v); }
      const e = pts.length - 1; pts.push(on(s, D + 2_500, -D - 400, 200), on(s, 13_000, -D - 3_500, 700)); vs.push(V, V);
      add(s, makeLeg({ pts, v: vs, from: End.Warp, to: End.Warp, words: title, hold: [a, e] }, L()));
    }
  }
  // between two places it is away at cruise, the longer the farther; one that leaves the system stays out a while
  if (!(legs.length === 1 && legs[0].from === End.Loop)) for (let q = 0; q < legs.length; q++) {
    const a = spots[q].c, b = spots[(q + 1) % spots.length].c, d = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z), last = q === legs.length - 1;
    legs[q].hid = Math.min(AWAY_MAX, AWAY_MIN + d / CRUISE) * pick(r, 0.8, 1.2) + (last && (cls === K.Cross || cls === K.Gate) ? pick(r, 60, 240) : 0);
  }
  void extent;
  const info = ROLES[role], d = blankDef(i, role, num, `${tag}-${info.letter}${num}`, climate.factionIndex, climate.faction, cargo);
  d.centreName = title; d.route = makeRoute(legs); d.route.phase = r.next() * d.route.cycle;
  return d;
}
