/** The roaming ships of a system's plan (M6 J2): everything that is not the station's lanes. Each is a repeating cycle of its
 *  own (trafficRoam.ts), so coming back a few minutes later finds the same traffic in its next phase, and no two have the same
 *  period. The mix comes from the system: ringed worlds draw haulers, gas giants tankers, ore belts prospectors, piracy
 *  patrols, wealth couriers and more hulls; a few ships come in from the far edge or a wormhole and leave again.
 *  Pure: made once a visit, nothing per frame. */
import { Rng } from '../src/core/util';
import { Poi } from '../src/sim/galaxy';
import { COMMODITIES } from '../src/sim/galaxy';
import { type Vec3, cross, v3 } from './math';
import { type Site, extentOf, keepOut } from './sites';
import { type Body } from './system';
import { MAXW, finishCircuit, finishLoop, newWander, type Wander } from './trafficRoam';
import { type Climate, type ShipDef, Mode, Role, ROLES, blankDef, factionWord, orbitDef, portToward, rngOf } from './traffic';

const pick = (r: Rng, a: number, b: number): number => a + (b - a) * r.next();
const unit3 = (x: number, y: number, z: number): Vec3 => { const l = Math.hypot(x, y, z) || 1; return v3(x / l, y / l, z / l); };

/** The classes of roamer; the plan draws them by weight. */
const enum K { Haul, Tanker, Prospect, Weave, Loop, Race, Courier, Orbit, Depart, Cross, Gate, Stop }
const N_K = 12;

export interface RoamCtx { bodies: Body[]; sites: readonly Site[]; station: { pos: Readonly<Vec3> } | null; extent: number }

/** The kind of a hull for a class: the role whose hull and speed it uses. */
function pointWords(b: Body): string { return `${b.name} ${b.label}`; }

export function roamers(out: ShipDef[], count: number, ctx: RoamCtx, climate: Climate, seed: number, sid: number): void {
  const { bodies, sites } = ctx, tag = factionWord(climate.faction).slice(0, 3);
  const gas = bodies.filter(b => b.kind === 'gas'), ring = bodies.filter(b => b.ring), moons = bodies.filter(b => b.moon);
  const belts = sites.filter(s => s.kind === Poi.OreBelt), stops = sites.filter(s => s.kind === Poi.Derelict || s.kind === Poi.Beacon || s.kind === Poi.Signal);
  const gates = sites.filter(s => s.kind === Poi.Wormhole);
  const wl = climate.wealth, pi = climate.piracy;
  const W = new Float64Array(N_K);
  W[K.Haul] = 3 + 3 * wl + 1.6 * ring.length; W[K.Tanker] = gas.length ? 1 + 2.4 * gas.length : 0; W[K.Prospect] = belts.length ? 1.4 + 2.6 * belts.length : 0;
  W[K.Weave] = 0.6 + 2 * pi; W[K.Loop] = 1.3 + 3.5 * pi; W[K.Race] = bodies.length > 1 ? 1.1 : 0; W[K.Courier] = 1.6 + 2.2 * wl; W[K.Orbit] = 2.6;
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
  const { bodies, extent } = ctx, anyBody = (): Body => bodies[Math.floor(r.next() * bodies.length)];
  const otherThan = (b: Body): Body => { if (bodies.length < 2) return b; let o = anyBody(); while (o.index === b.index) o = anyBody(); return o; };
  let role: Role = Role.Hauler, words = '', cargo = '';
  const w = newWander();
  const good = (): string => `${8 + Math.floor(r.next() * 33)} UNITS ${COMMODITIES[Math.floor(r.next() * COMMODITIES.length)]}`;
  let n = 0;
  const add = (x: number, y: number, z: number, dwell = 0, spd = 0): void => { if (n >= MAXW) return; w.p[3 * n] = x; w.p[3 * n + 1] = y; w.p[3 * n + 2] = z; w.dw[n] = dwell; w.spd[n] = spd; n++; };
  const addV = (p: Readonly<Vec3>, dwell = 0, spd = 0): void => add(p.x, p.y, p.z, dwell, spd);
  /** A point clear of every world (pushed out of its keep-out). */
  const clear = (p: Vec3): Vec3 => { for (const b of bodies) { const d = Math.hypot(p.x - b.pos.x, p.y - b.pos.y, p.z - b.pos.z), k = keepOut(b) + 6_000; if (d < k) { const s = k / (d || 1); p.x = b.pos.x + (p.x - b.pos.x) * s; p.y = b.pos.y + (p.y - b.pos.y) * s; p.z = b.pos.z + (p.z - b.pos.z) * s; } } return p; };
  const anywhere = (): Vec3 => { const a = r.next() * 2 * Math.PI, d = extent * pick(r, 0.1, 1.0); return clear(v3(Math.cos(a) * d, pick(r, -20_000, 20_000), Math.sin(a) * d)); };
  const mid = (a: Readonly<Vec3>, b: Readonly<Vec3>, off: number): Vec3 => {
    // halfway, shifted sideways (level) by `off`
    const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
    return clear(v3((a.x + b.x) / 2 - dz / l * off, (a.y + b.y) / 2 + pick(r, -6_000, 6_000), (a.z + b.z) / 2 + dx / l * off));
  };
  const port = (b: Body, toward: Readonly<Vec3>): Vec3 => { const o = v3(), d = v3(); portToward(b, toward, o, d); return o; };
  let kind: 'loop' | 'circuit' | 'orbit' = 'circuit';
  let orbitOf: Body | null = null;
  let hidA = false, hidB = false, pauseA = 0, pauseB = 0;
  switch (cls) {
    case K.Haul: {   // A -> B -> C -> A with a wait at each stop
      const a = pl.ring.length && r.next() < 0.6 ? pl.ring[Math.floor(r.next() * pl.ring.length)] : anyBody(), b = otherThan(a);
      let c = otherThan(b); if (c.index === a.index && bodies.length > 2) c = bodies.find(q => q.index !== a.index && q.index !== b.index)!;
      const stopsAt = c.index === a.index || c.index === b.index ? [a, b] : [a, b, c];
      for (let s = 0; s < stopsAt.length; s++) {
        const cur = stopsAt[s], nxt = stopsAt[(s + 1) % stopsAt.length], prv = stopsAt[(s + stopsAt.length - 1) % stopsAt.length];
        const away = v3((nxt.pos.x + prv.pos.x) / 2, (nxt.pos.y + prv.pos.y) / 2, (nxt.pos.z + prv.pos.z) / 2);
        addV(port(cur, stopsAt.length > 2 ? away : nxt.pos), pick(r, 40, 170), pick(r, 80, 135));
        addV(mid(cur.pos, nxt.pos, pick(r, 15_000, 70_000) * (r.next() < 0.5 ? -1 : 1)), 0, pick(r, 80, 135));
      }
      role = Role.Hauler; cargo = good(); words = `HAULING ${pointWords(a)} - ${pointWords(b)}${stopsAt.length > 2 ? ' - ' + pointWords(c) : ''} CIRCUIT`;
      break;
    }
    case K.Tanker: {   // gas giant <-> the station (else another world), a lens-shaped circuit
      const g = pl.gas[Math.floor(r.next() * pl.gas.length)], home = ctx.station ? ctx.station.pos : otherThan(g).pos, hb = ctx.station ? null : otherThan(g);
      const away = hb ? port(hb, g.pos) : v3(home.x, home.y, home.z);
      if (!hb) { const u = unit3(g.pos.x - home.x, g.pos.y - home.y, g.pos.z - home.z); away.x += u.x * 9_000; away.y += u.y * 9_000; away.z += u.z * 9_000; }
      const gp = port(g, away), s1 = pick(r, 25_000, 60_000);
      addV(away, pick(r, 50, 130), pick(r, 70, 110)); addV(mid(away, gp, s1), 0, pick(r, 70, 110)); addV(gp, pick(r, 90, 240), pick(r, 70, 110)); addV(mid(away, gp, -s1 * pick(r, 0.6, 1.2)), 0, pick(r, 70, 110));
      role = Role.Hauler; cargo = `${20 + Math.floor(r.next() * 20)} UNITS FUEL CELLS`; words = `TANKER RUN: ${pointWords(g)} - ${ctx.station ? 'STATION' : pointWords(hb!)}`;
      break;
    }
    case K.Prospect: {   // weaves to and fro over a belt
      kind = 'loop'; const s = pl.belts[Math.floor(r.next() * pl.belts.length)], k = 3 + Math.floor(r.next() * 3), dir = r.next() * 2 * Math.PI;
      for (let q = 0; q < k; q++) {
        const a = dir + q * 0.9 * (q % 2 ? 1 : -1) + pick(r, -0.5, 0.5), d = pick(r, 3_000, 13_000);
        add(s.pos.x + Math.cos(a) * d, s.pos.y + pick(r, -2_500, 2_500), s.pos.z + Math.sin(a) * d, 0, pick(r, 28, 58));
      }
      pauseA = pick(r, 70, 150); pauseB = pick(r, 70, 150);
      role = Role.Drifter; cargo = r.next() < 0.5 ? 'EMPTY' : 'ORE SAMPLES'; words = 'PROSPECTING THE ORE BELT';
      break;
    }
    case K.Weave: {   // a patrol sweeping between worlds
      kind = 'loop'; const a = anyBody(), b = otherThan(a), s = r.next() < 0.5 ? -1 : 1;
      addV(port(a, b.pos), 0, pick(r, 140, 190)); addV(mid(a.pos, b.pos, s * pick(r, 20_000, 60_000)), 0, pick(r, 140, 190)); addV(port(b, a.pos), 0, pick(r, 140, 190));
      pauseA = pick(r, 45, 65); pauseB = pick(r, 45, 65); role = Role.Patrol; cargo = 'NONE - PATROL CRAFT'; words = `SWEEP: ${pointWords(a)} - ${pointWords(b)}`;
      break;
    }
    case K.Loop: case K.Orbit: {   // slow loops round a world at a steady altitude
      const b = pl.ring.length && r.next() < 0.3 ? pl.ring[0] : anyBody(), R = keepOut(b) + pick(r, 3_500, 48_000), flat = pick(r, 0.45, 1);
      if (cls === K.Orbit) { kind = 'orbit'; orbitOf = b; role = [Role.Shuttle, Role.Shuttle, Role.Hauler, Role.Patrol, Role.Drifter][Math.floor(r.next() * 5)]; cargo = role === Role.Patrol ? 'NONE - PATROL CRAFT' : role === Role.Shuttle ? 'CREW AND MAIL' : good(); words = `IN ORBIT OF ${pointWords(b)}`; break; }
      circle(add, b.pos, R, flat, r, 1, 8, pick(r, 62, 105)); role = Role.Patrol; cargo = 'NONE - PATROL CRAFT'; words = `SLOW PATROL ROUND ${pointWords(b)}`;
      break;
    }
    case K.Race: {   // a racetrack or a figure of eight round two worlds
      const a = anyBody(), b = otherThan(a), h = Math.hypot(b.pos.x - a.pos.x, b.pos.y - a.pos.y, b.pos.z - a.pos.z) / 2, e1 = unit3(b.pos.x - a.pos.x, b.pos.y - a.pos.y, b.pos.z - a.pos.z);
      const e2 = cross(v3(), e1, unit3(pick(r, -0.15, 0.15), 1, pick(r, -0.15, 0.15))), l2 = Math.hypot(e2.x, e2.y, e2.z) || 1; e2.x /= l2; e2.y /= l2; e2.z /= l2;
      const m = v3((a.pos.x + b.pos.x) / 2, (a.pos.y + b.pos.y) / 2, (a.pos.z + b.pos.z) / 2), kk = Math.max(keepOut(a), keepOut(b)) + 16_000;
      const eight = r.next() < 0.5 && h > kk, spd = pick(r, 95, 150), np = eight ? 12 : 10, A = eight ? 2 * h : h + kk, B = eight ? kk * 1.1 : kk;
      for (let q = 0; q < np; q++) {
        const th = q / np * 2 * Math.PI, x = eight ? A * Math.cos(th) / 2 * 1 : A * Math.cos(th), y = eight ? B * Math.sin(2 * th) : B * Math.sin(th);
        add(m.x + e1.x * x + e2.x * y, m.y + e1.y * x + e2.y * y, m.z + e1.z * x + e2.z * y, 0, spd * pick(r, 0.9, 1.15));
      }
      role = r.next() < 0.5 ? Role.Patrol : Role.Shuttle; cargo = role === Role.Patrol ? 'NONE - PATROL CRAFT' : 'CREW AND MAIL'; words = `${eight ? 'FIGURE OF EIGHT' : 'RACETRACK'}: ${pointWords(a)} - ${pointWords(b)}`;
      break;
    }
    case K.Courier: {   // a long repeating route through odd places
      const k = 4 + Math.floor(r.next() * 3);
      for (let q = 0; q < k; q++) addV(q % 2 === 0 && bodies.length ? port(anyBody(), anywhere()) : anywhere(), pick(r, 4, 28), pick(r, 125, 215));
      role = Role.Shuttle; cargo = r.next() < 0.5 ? 'CREW AND MAIL' : `${2 + Math.floor(r.next() * 9)} PASSENGERS`; words = 'COURIER ROUTE ACROSS THE SYSTEM';
      break;
    }
    case K.Depart: {   // laps of a world, then off to another and back
      const a = anyBody(), b = otherThan(a), laps = 2 + Math.floor(r.next() * 3), R = keepOut(a) + pick(r, 6_000, 30_000), os = pick(r, 70, 120);
      circle(add, a.pos, R, pick(r, 0.6, 1), r, laps, 8, os);
      addV(mid(a.pos, b.pos, pick(r, 20_000, 50_000) * (r.next() < 0.5 ? -1 : 1)), 0, pick(r, 150, 200)); addV(port(b, a.pos), pick(r, 40, 120), pick(r, 150, 200));
      addV(mid(a.pos, b.pos, pick(r, 20_000, 50_000) * (r.next() < 0.5 ? -1 : 1)), 0, pick(r, 150, 200));
      role = r.next() < 0.5 ? Role.Shuttle : Role.Hauler; cargo = role === Role.Hauler ? good() : 'CREW AND MAIL'; words = `${laps} LAPS OF ${pointWords(a)}, THEN ${pointWords(b)}`;
      break;
    }
    case K.Cross: case K.Gate: {   // in from the far edge (or a wormhole) and out again, a hidden wait outside the system
      kind = 'loop'; const th = r.next() * 2 * Math.PI, gate = cls === K.Gate && pl.gates.length ? pl.gates[Math.floor(r.next() * pl.gates.length)] : null;
      const E1 = gate ? v3(gate.pos.x, gate.pos.y, gate.pos.z) : v3(Math.cos(th) * extent * 1.12, 0, Math.sin(th) * extent * 1.12);
      if (cls === K.Cross) {
        const E2 = v3(Math.cos(th + Math.PI + pick(r, -0.6, 0.6)) * extent * 1.12, 0, Math.sin(th + Math.PI + pick(r, -0.6, 0.6)) * extent * 1.12);
        addV(E1, 0, pick(r, 170, 250)); addV(mid(E1, E2, pick(r, -140_000, 140_000)), 0, pick(r, 170, 250)); addV(E2, 0, 0);
        hidA = hidB = true; pauseA = pick(r, 200, 900); pauseB = pick(r, 200, 900); words = 'CROSSING THE SYSTEM, EDGE TO EDGE';
      } else {
        const b = anyBody(); addV(E1, 0, pick(r, 150, 220)); addV(mid(E1, b.pos, pick(r, -50_000, 50_000)), 0, pick(r, 150, 220)); addV(port(b, E1), 0, 0);
        hidA = true; pauseA = pick(r, 120, 600); pauseB = pick(r, 60, 220); words = `ARRIVING FROM ${gate ? 'THE WORMHOLE' : 'DEEP SPACE'}, BOUND FOR ${pointWords(b)}`;
      }
      role = [Role.Shuttle, Role.Hauler, Role.Drifter][Math.floor(r.next() * 3)]; cargo = role === Role.Hauler ? good() : role === Role.Shuttle ? 'CREW AND MAIL' : 'SALVAGE LOAD';
      break;
    }
    default: {   // a stop: out to a moon, a derelict or a beacon, wait there a good while, then away
      kind = 'loop'; const useSite = pl.stops.length > 0 && (pl.moons.length === 0 || r.next() < 0.55);
      let target: Vec3, name: string;
      if (useSite) { const s = pl.stops[Math.floor(r.next() * pl.stops.length)], a = r.next() * 2 * Math.PI; target = v3(s.pos.x + Math.cos(a) * 4_200, s.pos.y + pick(r, -800, 800), s.pos.z + Math.sin(a) * 4_200); name = s.kind === Poi.Derelict ? 'A DERELICT' : s.kind === Poi.Beacon ? 'A BEACON' : 'A QUIET SIGNAL'; }
      else { const m = pl.moons[Math.floor(r.next() * pl.moons.length)]; target = port(m, anywhere()); name = pointWords(m); }
      const start = anywhere();
      addV(start, 0, pick(r, 100, 170)); addV(mid(start, target, pick(r, -45_000, 45_000)), 0, pick(r, 100, 170)); addV(target, 0, 0);
      pauseA = pick(r, 45, 80); pauseB = pick(r, 90, 300); role = [Role.Shuttle, Role.Patrol, Role.Drifter, Role.Hauler][Math.floor(r.next() * 4)];
      cargo = role === Role.Patrol ? 'NONE - PATROL CRAFT' : role === Role.Hauler ? good() : role === Role.Shuttle ? 'CREW AND MAIL' : 'EMPTY'; words = `STOPPED AT ${name}`;
    }
  }
  const info = ROLES[role], name = `${tag}-${info.letter}${num}`;
  const d = blankDef(i, role, kind === 'orbit' ? Mode.Orbit : Mode.Wander, num, name, climate.factionIndex, climate.faction, cargo);
  d.centreName = words;
  if (kind === 'orbit') { orbitDef(d, r, orbitOf!.pos, keepOut(orbitOf!) + pick(r, 3_500, 48_000), pick(r, 0.4, 1), pick(r, 65, 150), words); return d; }
  w.n = n; w.turn = 2.2 * info.length;
  if (kind === 'loop') { w.pauseA = pauseA; w.pauseB = pauseB; w.hidA = hidA; w.hidB = hidB; for (let q = 0; q < n - 1; q++) if (w.spd[q] === 0) w.spd[q] = w.spd[Math.max(0, q - 1)] || 150; finishLoop(w); }
  else finishCircuit(w);
  w.phase = r.next() * w.period;
  d.roam = w;
  return d;
}

/** Appends `laps` laps of an ellipse (half widths R and R x flat, tilted plane) round `c`, `per` waypoints a lap, at `speed`. */
function circle(add: (x: number, y: number, z: number, dwell?: number, spd?: number) => void, c: Readonly<Vec3>, R: number, flat: number, r: Rng, laps: number, per: number, speed: number): void {
  const n = unit3(r.next() - 0.5, 0.6 + r.next() * 0.4, r.next() - 0.5), ref = Math.abs(n.y) < 0.9 ? v3(0, 1, 0) : v3(1, 0, 0);
  const e1 = cross(v3(), n, ref), l1 = Math.hypot(e1.x, e1.y, e1.z) || 1; e1.x /= l1; e1.y /= l1; e1.z /= l1;
  const e2 = cross(v3(), n, e1), l2 = Math.hypot(e2.x, e2.y, e2.z) || 1; e2.x /= l2; e2.y /= l2; e2.z /= l2;
  const a0 = r.next() * 2 * Math.PI, sg = r.next() < 0.5 ? -1 : 1;
  for (let q = 0; q < laps * per; q++) {
    const a = a0 + sg * q / per * 2 * Math.PI, x = Math.cos(a) * R, y = Math.sin(a) * R * flat;
    add(c.x + e1.x * x + e2.x * y, c.y + e1.y * x + e2.y * y, c.z + e1.z * x + e2.z * y, 0, speed * (0.97 + 0.06 * r.next()));
  }
}

export type { Wander };
void extentOf;
