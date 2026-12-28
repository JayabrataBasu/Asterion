/** Ambient traffic (blueprint A11, M5b F5): neutral ships that live in a system so space is not empty. Haulers shuttle
 *  between the station and the worlds (or between worlds) on slow curved legs, shuttles go in and out of the station's
 *  slot or circle it, patrols fly loops in pairs near the station and a busy world, and now and then a lone drifter
 *  crosses on a straight line. Every ship's place is a pure function of the Voyage clock and its definition, which comes
 *  from the galaxy seed, the system and the system's wealth and piracy: Continue and a reload agree and nothing is
 *  saved. Only ships within TRAFFIC_RANGE of the player are given a slot, stepped and drawn (at most TRAFFIC_CAP); the
 *  rest are not touched, and a jump drops them all.
 *
 *  Standing: every ship here is NEUTRAL and never fires (M5b). `Standing.Hostile` and `isHostile` are the hook M6 uses
 *  (a piracy-driven raider, a faction at war) to turn some of them against the pilot; weapons come with M6, so nothing
 *  here can be shot.
 *
 *  Pure: no DOM, no graphics (trafficDraw.ts paints). Nothing is made per frame once the plan is. */
import { Rng } from '../src/core/util';
import { COMMODITIES, Poi } from '../src/sim/galaxy';
import { type Vec3, cross, v3 } from './math';
import { Neutrals } from './radarKinds';
import { type Body, type LocalSystem } from './system';
import { type Site, keepOut, extentOf, placeSites } from './sites';
import { type Wander, LOCAL_SLOTS, about, ease, fadeOf, hash, latchLocal, localStart, localWindow, newWander, wanderPose } from './trafficRoam';
import { roamers } from './trafficRoamPlan';
import { LAUNCH_OUT, type StationDef, SPINDLE_HALF } from './stations';
import { MESH_FAR, SHOW_FAR } from './trafficSize';
import { PUSH, carryUp, levelUp, pushAside, turnTo } from './shipMotion';
import { PASS_SLOTS, type Pass, hp, latchPass, newPass, passPose, passRole, passWindow } from './trafficPass';
import { BAY_LAG, DOCK_GAP, WING_LAG, type Form, TRAFFIC_BANK, Trails, convoyForm, escortForm, placeDocks, wingForm } from './trafficLife';

// ------------------------------------------------------------------ tables

export const enum Role { Hauler = 0, Shuttle = 1, Patrol = 2, Drifter = 3 }
export const enum Mode { Leg = 0, Orbit = 1, Line = 2, /** a fly-by (trafficPass.ts) */ Pass = 3, /** a roaming route (trafficRoam.ts): a loop or circuit, or a visit round the pilot */ Wander = 4 }
export const enum Standing { Neutral = 0, Hostile = 1 }

/** At most this many ships have a slot (are simulated, drawn, on the radar); the plan itself holds at most MAX_DEFS. */
export const TRAFFIC_CAP = 12, MAX_DEFS = 44;
/** Slots kept for the fly-bys and the visits round the pilot (they always find one). */
export const SPECIAL_SLOTS = PASS_SLOTS + LOCAL_SLOTS;
/** The station's own lane traffic (the roster): haulers, shuttles, a patrol pair, a convoy and its escort, the lane patrol pair, a holding
 *  shuttle. The rest of every plan roams the system (M6 J2); the station's share is at most a third. */
export const MIN_DEFS = 11, MIN_ROAM = 24, MAX_ROAM = 32;
/** A ship is taken up within TRAFFIC_RANGE of the player and let go beyond TRAFFIC_LET_GO (so one on the edge does not flicker). */
export const TRAFFIC_RANGE = 150_000, TRAFFIC_LET_GO = 180_000;
/** The keep-clear bubble round the player: a ship inside it steers aside, a little more the nearer it is (no collision). */
/** The longest lane a station's ships fly before they go out of sight into it, and the lane patrol's length (units). */
export const LANE_MAX = 26_000, SWEEP_LEN = 36_000;
export const KEEP_CLEAR = 800;
/** Under this the bubble is hard: a ship the pilot flies right at is carried along at its edge. */
export const KEEP_HARD = KEEP_CLEAR * 0.76, KEEP_SOFT = KEEP_CLEAR * 0.95;
/** Seconds in which a ship taken up in plain sight grows from nothing to its size (it is never there at once), and the pilot's speed over which
 *  (cruising) no ship minds them. */
export const GROW_S = 1.5, MIND_SPEED = 600;
/** Two ships stand at least this many times their mean hull length apart (M6 J2). */
export const SEP_K = 1.2, SEP_MIN = 120;
/** The least distance two hulls of these lengths keep. */
export const sepOf = (a: number, b: number): number => SEP_MIN + SEP_K * (a + b) / 2;
/** At most this many of the plan's ships have a slot within 25k of the pilot. */
export const PLAN_NEAR = 3;
/** Scanning a ship: seconds at scan rate 1, the reach for the targeted ship and for the nearest one. */
export const SHIP_SCAN_TIME = 1.5, SHIP_SCAN_RANGE = 3_500, SHIP_NEAR_SCAN = 1_500;

export interface RoleInfo {
  readonly name: string;
  /** Letter in the registry name. */
  readonly letter: string;
  /** Hull length in units (the painter's scale), and the cruising speed in units a second: the Wren's top speed is 206,
   *  its boost 390, so every ship can be caught with boost and the slower ones without. */
  readonly length: number; readonly speed: number;
  /** Seconds a visit at a port lasts (a range): docked in a station (hidden), or loading in space. */
  readonly dwell: readonly [number, number];
}
export const ROLES: readonly RoleInfo[] = [
  { name: 'HAULER', letter: 'H', length: 420, speed: 170, dwell: [50, 140] },
  { name: 'SHUTTLE', letter: 'S', length: 120, speed: 260, dwell: [20, 55] },
  { name: 'PATROL', letter: 'P', length: 90, speed: 300, dwell: [0, 0] },
  { name: 'DRIFTER', letter: 'D', length: 200, speed: 240, dwell: [0, 0] },
];

/** The rare bulk freighter (P2): a landmark four times a hauler's length, a hauler in all else but slow. */
export const BULK_LEN = 1_700, BULK_SPEED = 90;
/** The hull length of a ship of the plan. */
export const hullOf = (d: Pick<ShipDef, 'role' | 'bulk'>): number => d.bulk ? BULK_LEN : ROLES[d.role].length;

/** Who has the first places: the plan takes the first `count` entries (a patrol pair is both or neither). `v` picks the
 *  variant of the role: a hauler's route (0 station to its own world, 1 station to another world, 2 world to world), a
 *  shuttle's (0 goes in and out of the slot, 1 circles), a patrol's (0 leads, 1 follows; pair 0 near the station, pair 1 at
 *  a busy world). */
export interface Entry { readonly role: Role; readonly v: number; readonly pair?: number; /** Flies the route of roster entry `follow` (a convoy or its escort); `n` its place in the convoy. */ readonly follow?: number; readonly n?: number }
export const ROSTER: readonly Entry[] = [
  { role: Role.Hauler, v: 0 }, { role: Role.Shuttle, v: 0 }, { role: Role.Patrol, v: 0, pair: 0 }, { role: Role.Patrol, v: 1, pair: 0 },
  { role: Role.Shuttle, v: 1 }, { role: Role.Hauler, v: 1 }, { role: Role.Hauler, v: 1, follow: 5, n: 1 }, { role: Role.Hauler, v: 1, follow: 5, n: 2 },
  { role: Role.Patrol, v: 2, follow: 5 }, { role: Role.Patrol, v: 0, pair: 1 }, { role: Role.Patrol, v: 1, pair: 1 },
];

/** How many ships a system has: richer systems have more, pirate-heavy ones fewer (wealth and piracy 0..1, the galaxy's). */
export function trafficCount(wealth: number, piracy: number): number {
  const n = Math.round(MIN_ROAM + 9 * wealth - 7 * piracy);
  return MIN_DEFS + Math.max(MIN_ROAM, Math.min(MAX_ROAM, n));
}

/** The roster's first `count` entries, a patrol pair kept whole (a leader left last on its own is dropped). */
export function rosterFor(count: number): readonly Entry[] {
  const out = ROSTER.slice(0, Math.max(0, Math.min(ROSTER.length, count)));
  const last = out[out.length - 1];
  if (last && last.role === Role.Patrol && last.v === 0) out.pop();
  return out;
}

// ------------------------------------------------------------------ a ship

export interface Climate { readonly wealth: number; readonly piracy: number; /** The faction's name as the galaxy gives it ("THE ASH CONCORD"). */ readonly faction: string; readonly factionIndex: number }

/** One ship of the plan: what it is and the path it flies. Fields of the other modes stay zero. */
export interface ShipDef {
  readonly index: number; readonly role: Role; readonly mode: Mode; readonly seed: number; readonly standing: Standing;
  /** "CON-H4271". */
  readonly name: string; readonly faction: number; readonly factionName: string;
  readonly cargo: string;
  /** The bulk freighter's hull (BULK_LEN). */
  readonly bulk?: boolean;
  readonly prompt: string; readonly promptHeld: string;
  // leg: from A to B and back; ports, outward directions (toward the partner, or the bay's axis), control lengths
  readonly A: Vec3; readonly B: Vec3; readonly dA: Vec3; readonly dB: Vec3; kA: number; kB: number;
  dockA: boolean; dockB: boolean; nameA: string; nameB: string;
  legT: number; dwellA: number; dwellB: number; phase: number;
  /** A convoy's follower or escort: roster index of the leader (-1 none); the lane offset to the side and up (units, easing in and out along a leg). */
  follow: number; side: number; lift: number;
  /** Docking at a station: the leg ends at the queue point A, `qd` out along the bay's axis; there it waits `qwait` s, then runs `runT` s in to the slot (and the same out). 0: no run. */
  runT: number; qwait: number; qd: number;
  // orbit: centre, plane, radii, angular speed (signed), start angle, seconds behind its leader
  readonly c: Vec3; readonly e1: Vec3; readonly e2: Vec3; ra: number; rb: number; w: number; a0: number; lag: number; centreName: string;
  // line: start, direction, speed, length of the line
  readonly p0: Vec3; readonly dir: Vec3; v: number; span: number;
  /** A roaming route (Mode.Wander, trafficRoam.ts). */
  roam?: Wander;
  /** A fly-by's line (Mode.Pass), fixed when its window opens. */
  pass?: Pass;
}

export const blankDef = (index: number, role: Role, mode: Mode, seed: number, name: string, faction: number, factionName: string, cargo: string): ShipDef => ({
  index, role, mode, seed, standing: Standing.Neutral, name, faction, factionName, cargo, prompt: ('Q SCAN ' + name).slice(0, 26), promptHeld: ('SCANNING ' + name).slice(0, 26),
  A: v3(), B: v3(), dA: v3(), dB: v3(), kA: 0, kB: 0, dockA: false, dockB: false, nameA: '', nameB: '', legT: 1, dwellA: 0, dwellB: 0, phase: 0, follow: -1, side: 0, lift: 0, runT: 0, qwait: 0, qd: 0,
  c: v3(), e1: v3(), e2: v3(), ra: 0, rb: 0, w: 0, a0: 0, lag: 0, centreName: '', p0: v3(), dir: v3(), v: 0, span: 1,
});

/** M6's hook: whether a ship opens fire on the pilot. Always false in M5b. */
export const isHostile = (d: Pick<ShipDef, 'standing'>): boolean => d.standing === Standing.Hostile;
/** The word the scan card gives for a ship's standing. */
export const standingWord = (d: Pick<ShipDef, 'standing'>): string => isHostile(d) ? 'HOSTILE' : 'NEUTRAL';

/** The short faction word of the registry and the card: "THE ASH CONCORD" -> "CONCORD". */
export function factionWord(name: string): string { const w = name.split(' ').filter(Boolean); return w[w.length - 1] ?? name; }

export const rngOf = (...n: number[]): Rng => {
  let h = 0x811c9dc5;
  for (const x of n) h = Math.imul(h ^ (x | 0), 0x01000193) ^ (h >>> 13);
  return new Rng((h >>> 0) || 1);
};
const unit = (o: Vec3, x: number, y: number, z: number): Vec3 => { const l = Math.hypot(x, y, z) || 1; o.x = x / l; o.y = y / l; o.z = z / l; return o; };
const pick = (r: Rng, a: number, b: number): number => a + (b - a) * r.next();

/** Two unit vectors square to `n` (and to each other): a plane to orbit in. */
function planeOf(n: Vec3, e1: Vec3, e2: Vec3): void {
  const ref = Math.abs(n.y) < 0.9 ? v3(0, 1, 0) : v3(1, 0, 0);
  cross(e1, n, ref); unit(e1, e1.x, e1.y, e1.z);
  cross(e2, n, e1); unit(e2, e2.x, e2.y, e2.z);
}

/** What the plan needs of a system. */
export type PlanSystem = Pick<LocalSystem, 'id' | 'bodies' | 'galaxySeed'> & { readonly pois?: LocalSystem['pois'] };

const real = (s: PlanSystem): Body[] => s.bodies.filter(b => b.rogue === undefined);
const bodyName = (b: Body): string => `${b.name} ${b.label}`;
/** The port of a world toward a partner: out past its keep-out, on the partner's side. */
export function portToward(b: Body, toward: Readonly<Vec3>, out: Vec3, dir: Vec3): void { portOf(b, toward, out, dir); }
function portOf(b: Body, toward: Readonly<Vec3>, out: Vec3, dir: Vec3): void {
  unit(dir, toward.x - b.pos.x, toward.y - b.pos.y, toward.z - b.pos.z);
  const d = keepOut(b) + 6_000;
  out.x = b.pos.x + dir.x * d; out.y = b.pos.y + dir.y * d; out.z = b.pos.z + dir.z * d;
}

/** The ships of a system, in the roster's order, for its climate. The same for the same inputs; made once per visit. */
export function buildPlan(system: PlanSystem, station: StationDef | null, climate: Climate): ShipDef[] {
  const bodies = real(system), total = trafficCount(climate.wealth, climate.piracy), roster = rosterFor(MIN_DEFS), out: ShipDef[] = [];
  if (bodies.length === 0) return out;
  const tag = factionWord(climate.faction).slice(0, 3), seed = system.galaxySeed, sid = system.id;
  const anchor = station ? bodies.find(b => b.index === station.anchor) ?? bodies[0] : bodies[0];
  // the busiest other world: a ring or a moon, else the biggest
  const busy = [...bodies].sort((a, b) => (Number(b.ring) + Number(b.moon)) - (Number(a.ring) + Number(a.moon)) || b.radius - a.radius)[0];
  const patrolBody = station ? (busy.index === anchor.index && bodies.length > 1 ? bodies.find(b => b.index !== anchor.index)! : busy) : (busy.index === anchor.index && bodies.length > 1 ? bodies.find(b => b.index !== anchor.index)! : busy);
  const others = bodies.filter(b => b.index !== anchor.index);
  const slot = station ? SPINDLE_HALF : 0;
  for (let i = 0; i < roster.length; i++) {
    const e = roster[i], info = ROLES[e.role], r = rngOf(seed, sid, i, 0x7a5c);
    const num = 1000 + Math.floor(r.next() * 9000), name = `${tag}-${info.letter}${num}`;
    const faction = climate.factionIndex;
    let def: ShipDef;
    if (e.follow !== undefined && out[e.follow]) {
      // a convoy's hauler or its escort: the leader's route, a number of seconds behind (or ahead), to one side of its lane
      const L = out[e.follow], f: Form = { lag: 0, side: 0, lift: 0 };
      if (e.role === Role.Patrol) escortForm(f); else convoyForm(e.n ?? 1, f);
      const cargo = e.role === Role.Patrol ? 'NONE - CONVOY ESCORT' : `${8 + Math.floor(r.next() * 33)} UNITS ${COMMODITIES[Math.floor(r.next() * COMMODITIES.length)]}`;
      def = { ...L, index: i, role: e.role, seed: num, name, cargo, prompt: ('Q SCAN ' + name).slice(0, 26), promptHeld: ('SCANNING ' + name).slice(0, 26), follow: e.follow, lag: f.lag, side: f.side, lift: f.lift };
    } else if (e.role === Role.Hauler) {
      const good = Math.floor(r.next() * COMMODITIES.length), units = 8 + Math.floor(r.next() * 33);
      def = blankDef(i, e.role, Mode.Leg, num, name, faction, climate.faction, `${units} UNITS ${COMMODITIES[good]}`);
      // endpoints: the station (its slot) or a world, and a world
      let from: Body | null, to: Body;
      if (e.v === 0) { to = station ? anchor : (others[0] ?? anchor); from = station ? null : anchor; }
      else if (e.v === 1) { to = station ? patrolBody : others.length ? others[(i + Math.floor(r.next() * 7)) % others.length] : anchor; from = station ? null : anchor; }
      else { const n = bodies.length, a = (i * 3 + 1) % n; let b2 = (a + 1 + Math.floor(r.next() * (n - 1))) % n; if (b2 === a) b2 = (a + 1) % n; from = bodies[a]; to = bodies[b2]; }
      const d = def;
      if (from === null && station) {
        queuePoint(d, station, slot, 28, 14);
        d.nameA = station.name;
        portOf(to, station.pos, d.B, d.dB); unit(d.dB, station.pos.x - d.B.x, station.pos.y - d.B.y, station.pos.z - d.B.z);
        // a lane out of a station is flown only so far (LANE_MAX); there the ship goes out of sight, into the lane, and comes out of it again
        const ln = Math.hypot(d.B.x - d.A.x, d.B.y - d.A.y, d.B.z - d.A.z);
        if (ln > LANE_MAX) {
          const k = LANE_MAX / ln, dx = d.B.x - d.A.x, dy = d.B.y - d.A.y, dz = d.B.z - d.A.z;
          d.B.x = d.A.x + dx * k; d.B.y = d.A.y + dy * k; d.B.z = d.A.z + dz * k; unit(d.dB, -dx, -dy, -dz); d.dockB = true;
        }
        d.nameB = bodyName(to);
      } else {
        const f = from ?? anchor;
        portOf(f, to.pos, d.A, d.dA); portOf(to, f.pos, d.B, d.dB);
        d.nameA = bodyName(f); d.nameB = bodyName(to);
      }
      const len = Math.hypot(d.B.x - d.A.x, d.B.y - d.A.y, d.B.z - d.A.z), v = Math.max(info.speed, Math.min(300, len / 900));
      d.kA = Math.min(len * 0.35, 6_000); d.kB = Math.min(len * 0.35, 6_000);
      d.legT = Math.max(60, len * 1.25 / v);
      d.dwellA = pick(r, info.dwell[0], info.dwell[1]); d.dwellB = pick(r, info.dwell[0], info.dwell[1]);
      d.phase = r.next() * (2 * d.legT + d.dwellA + d.dwellB);
    } else if (e.role === Role.Shuttle && e.v === 0 && station) {
      def = blankDef(i, e.role, Mode.Leg, num, name, faction, climate.faction, r.next() < 0.5 ? 'CREW AND MAIL' : `${2 + Math.floor(r.next() * 9)} PASSENGERS`);
      const d = def, ax = station.axis, up = station.up, side = cross(v3(), ax, up), s = r.next() < 0.5 ? -1 : 1;
      queuePoint(d, station, slot, 28, 8);
      d.nameA = station.name; d.nameB = 'HOLDING POINT';
      const out = pick(r, 8_000, 14_000), lat = s * pick(r, 3_000, 7_000), hi = pick(r, -2_000, 2_000);
      d.B.x = station.pos.x + ax.x * out + side.x * lat + up.x * hi; d.B.y = station.pos.y + ax.y * out + side.y * lat + up.y * hi; d.B.z = station.pos.z + ax.z * out + side.z * lat + up.z * hi;
      unit(d.dB, d.A.x - d.B.x, d.A.y - d.B.y, d.A.z - d.B.z);
      const len = Math.hypot(d.B.x - d.A.x, d.B.y - d.A.y, d.B.z - d.A.z);
      d.kA = Math.min(len * 0.45, 3_000); d.kB = len * 0.3;
      d.legT = len * 1.2 / info.speed;
      d.dwellA = pick(r, info.dwell[0], info.dwell[1]); d.dwellB = pick(r, 45, 60);   // it waits, then flies round a loop to come back (trafficRoam.ts about)
      d.phase = r.next() * (2 * d.legT + d.dwellA + d.dwellB);
    } else if (e.role === Role.Shuttle && station) {
      // holds in front of the bay (M6 J1): a loop across the way out, so a pilot just launched sees it
      def = blankDef(i, e.role, Mode.Orbit, num, name, faction, climate.faction, r.next() < 0.5 ? 'CREW AND MAIL' : `${2 + Math.floor(r.next() * 9)} PASSENGERS`);
      bayLoop(def, station, r, BAY_SHUTTLE, -1, info.speed * 0.8);
    } else if (e.role === Role.Shuttle) {
      // circles a world (no station)
      def = blankDef(i, e.role, Mode.Orbit, num, name, faction, climate.faction, r.next() < 0.5 ? 'CREW AND MAIL' : `${2 + Math.floor(r.next() * 9)} PASSENGERS`);
      const centre = station ? station.pos : anchor.pos, R = station ? pick(r, 3_000, 5_000) : keepOut(anchor) + pick(r, 5_000, 9_000);
      orbit(def, r, centre, R, 0.9, info.speed * 0.8, station ? station.name : bodyName(anchor));
    } else if (e.role === Role.Patrol && e.pair === 1 && station) {
      // the lane patrol: sweeps to and fro between the station's side and the busiest world, off to one side of the lane,
      // so a pilot going that way is passed (both of the pair fly the same lane, the wingman a little behind and beside)
      def = blankDef(i, e.role, Mode.Leg, num, name, faction, climate.faction, 'NONE - PATROL CRAFT');
      const pairR = rngOf(seed, sid, 101, 0x7a5d), d = def, sg = pairR.next() < 0.5 ? -1 : 1, off = sg * pick(pairR, 1_500, 2_600), ph = pairR.next();
      const dir = unit(v3(), patrolBody.pos.x - station.pos.x, patrolBody.pos.y - station.pos.y, patrolBody.pos.z - station.pos.z);
      d.A.x = station.pos.x + dir.x * 6_000; d.A.y = station.pos.y + dir.y * 6_000; d.A.z = station.pos.z + dir.z * 6_000;
      portOf(patrolBody, d.A, d.B, d.dB);
      unit(d.dA, d.B.x - d.A.x, d.B.y - d.A.y, d.B.z - d.A.z);
      const full = Math.hypot(d.B.x - d.A.x, d.B.y - d.A.y, d.B.z - d.A.z);
      if (full > SWEEP_LEN) { d.B.x = d.A.x + d.dA.x * SWEEP_LEN; d.B.y = d.A.y + d.dA.y * SWEEP_LEN; d.B.z = d.A.z + d.dA.z * SWEEP_LEN; unit(d.dB, -d.dA.x, -d.dA.y, -d.dA.z); }
      d.nameA = station.name; d.nameB = bodyName(patrolBody); d.centreName = 'THE ' + bodyName(patrolBody) + ' LANE';
      const len = Math.hypot(d.B.x - d.A.x, d.B.y - d.A.y, d.B.z - d.A.z);
      d.kA = d.kB = Math.min(len * 0.3, 8_000); d.legT = Math.max(60, len * 1.25 / info.speed);
      d.dwellA = d.dwellB = 50; d.phase = ph * 2 * (d.legT + 50);   // each turn is a wide loop
      const f: Form = { lag: 0, side: 0, lift: 0 };
      if (e.v === 1) { wingForm(f); d.lag = f.lag; d.side = off + sg * f.side; } else d.side = off;
    } else if (e.role === Role.Patrol && e.pair === 0 && station) {
      // the station's patrol pair guards the approach (M6 J1): a wide loop across the way out of the bay, the wingman behind
      def = blankDef(i, e.role, Mode.Orbit, num, name, faction, climate.faction, 'NONE - PATROL CRAFT');
      bayLoop(def, station, rngOf(seed, sid, 100, 0x7a5d), BAY_PATROL, 1, info.speed);
      if (e.v === 1) def.lag = BAY_LAG;
    } else if (e.role === Role.Patrol) {
      def = blankDef(i, e.role, Mode.Orbit, num, name, faction, climate.faction, 'NONE - PATROL CRAFT');
      const pairR = rngOf(seed, sid, (e.pair ?? 0) + 100, 0x7a5d);   // both of a pair fly the same loop
      const body = e.pair === 0 && station ? null : patrolBody;
      const centre = body ? body.pos : (station ? station.pos : anchor.pos), R = body ? keepOut(body) + pairR.next() * 8_000 + 9_000 : pairR.next() * 1_500 + 3_500;
      orbit(def, pairR, centre, R, 0.75, info.speed, body ? bodyName(body) : station ? station.name : bodyName(anchor));
      if (e.v === 1) { def.lag = WING_LAG; }
    } else {
      // a drifter: a straight line past a world, a long way
      def = blankDef(i, e.role, Mode.Line, num, name, faction, climate.faction, r.next() < 0.5 ? 'EMPTY' : 'SALVAGE LOAD');
      const b = bodies[Math.floor(r.next() * bodies.length)], d = def;
      const dir = unit(d.dir, r.next() - 0.5, (r.next() - 0.5) * 0.3, r.next() - 0.5), off = v3(); unit(off, r.next() - 0.5, (r.next() - 0.5) * 0.3, r.next() - 0.5);
      // an offset square to the line, 12-45k from the world
      const k = off.x * dir.x + off.y * dir.y + off.z * dir.z, dist = keepOut(b) + pick(r, 12_000, 45_000);
      unit(off, off.x - dir.x * k, off.y - dir.y * k, off.z - dir.z * k);
      d.span = 600_000; d.v = pick(r, info.speed * 0.9, info.speed * 1.3);
      d.p0.x = b.pos.x + off.x * dist - dir.x * d.span / 2; d.p0.y = b.pos.y + off.y * dist - dir.y * d.span / 2; d.p0.z = b.pos.z + off.z * dist - dir.z * d.span / 2;
      d.phase = r.next() * d.span; d.centreName = bodyName(b);
    }
    out.push(def);
  }
  scheduleDocks(out);
  const sites = system.pois ? placeSites({ id: system.id, bodies: system.bodies, pois: system.pois, galaxySeed: system.galaxySeed }) : [];
  roamers(out, total - roster.length, { bodies, sites, station, extent: extentOf({ id: system.id, bodies: system.bodies, pois: system.pois ?? [], galaxySeed: system.galaxySeed }) }, climate, seed, sid);
  return out;
}

/** Sets a leg to dock at the station: it ends at the queue point `qd` out along the bay's axis, waits `qwait` seconds there
 *  and runs `runT` seconds in to the slot. */
const QUEUE_DIST = 2_400;
function queuePoint(d: ShipDef, st: StationDef, slot: number, runT: number, qwait: number): void {
  const a = st.axis, at = slot + QUEUE_DIST;
  d.A.x = st.pos.x + a.x * at; d.A.y = st.pos.y + a.y * at; d.A.z = st.pos.z + a.z * at;
  d.dA.x = a.x; d.dA.y = a.y; d.dA.z = a.z; d.dockA = true; d.qd = QUEUE_DIST; d.runT = runT; d.qwait = qwait;
}

/** The dock timetable: every ship that docks goes round on a common period P (a hauler's, the longest), a shuttle on P / k, the
 *  waits at the far end filling what the legs leave, and the times of going in are placed so that no two are nearer than
 *  DOCK_GAP seconds, a convoy one after another. The first hauler is on its way in at the start and the first shuttle has
 *  just left; a pure function of the plan. */
export function scheduleDocks(defs: ShipDef[]): void {
  const lead = defs.filter(d => d.runT > 0 && d.follow < 0);
  if (lead.length === 0) return;
  const cyc = (d: ShipDef): number => 2 * d.runT + 2 * d.legT + d.qwait + d.dwellA + d.dwellB;
  let P = 240;
  for (const d of lead) if (d.role === Role.Hauler) P = Math.max(P, Math.ceil(cyc(d) / 30) * 30);
  const per: number[] = [];
  const items = lead.map((d, n) => {
    const k = Math.max(1, Math.min(6, Math.floor(P / cyc(d)))), period = P / k;
    d.dwellB += Math.max(0, period - cyc(d)); per.push(period);
    const convoy = defs.some(f => f.follow === d.index && f.role === Role.Hauler);
    const first = n === 0, firstShuttle = d.role === Role.Shuttle && !lead.slice(0, n).some(x => x.role === Role.Shuttle);
    const pref = first ? 75 : firstShuttle ? 8 - d.dwellA : convoy ? 200 : 150 + 90 * n;
    return { pref, offsets: convoy ? [-DOCK_GAP / 2, 0, DOCK_GAP, 2 * DOCK_GAP] : [0], times: k };
  });
  const at = placeDocks(P, items);
  lead.forEach((d, n) => { d.phase = ((-at[n] % per[n]) + per[n]) % per[n]; });
  for (const f of defs) if (f.follow >= 0) { const L = defs[f.follow]; f.legT = L.legT; f.dwellA = L.dwellA; f.dwellB = L.dwellB; f.phase = L.phase; f.qwait = L.qwait; f.runT = L.runT; f.qd = L.qd; }
}

/** The loops in front of a station's bay (M6 J1): how far out past the launch point their centre is, their half widths
 *  across (level) and deep, and how high they stand. From the launch point, facing out, they stay 2-5k away and inside the view. */
export const BAY_PATROL = { out: 3_400, across: 2_300, deep: 1_200, lift: -350 }, BAY_SHUTTLE = { out: 3_700, across: 1_700, deep: 900, lift: 1_000 };
/** The loops lie nearly level, tilted up by this (radians) away from the bay, so the ships never climb straight up (L1). */
export const BAY_TILT = 0.3;
function bayLoop(d: ShipDef, st: StationDef, r: Rng, L: { out: number; across: number; deep: number; lift: number }, sg: number, speed: number): void {
  const a = st.axis, u = st.up, at = LAUNCH_OUT + L.out;
  d.c.x = st.pos.x + a.x * at + u.x * L.lift; d.c.y = st.pos.y + a.y * at + u.y * L.lift; d.c.z = st.pos.z + a.z * at + u.z * L.lift;
  cross(d.e1, a, u); unit(d.e1, d.e1.x, d.e1.y, d.e1.z);
  const ct = Math.cos(BAY_TILT), sn = Math.sin(BAY_TILT);
  d.e2.x = a.x * ct + u.x * sn; d.e2.y = a.y * ct + u.y * sn; d.e2.z = a.z * ct + u.z * sn;
  d.ra = L.across; d.rb = L.deep; d.w = sg * speed / L.across; d.a0 = r.next() * Math.PI * 2; d.centreName = st.name + ' APPROACH';
}

/** Sets an orbit: a tilted ellipse about `c`, going round at `speed`. */
export function orbitDef(d: ShipDef, r: Rng, c: Readonly<Vec3>, R: number, flat: number, speed: number, name: string): void { orbit(d, r, c, R, flat, speed, name); }
function orbit(d: ShipDef, r: Rng, c: Readonly<Vec3>, R: number, flat: number, speed: number, name: string): void {
  const n = unit(v3(), r.next() - 0.5, 0.5 + r.next() * 0.5, r.next() - 0.5);
  planeOf(n, d.e1, d.e2);
  d.c.x = c.x; d.c.y = c.y; d.c.z = c.z; d.ra = R; d.rb = R * flat;
  d.w = (r.next() < 0.5 ? -1 : 1) * speed / R; d.a0 = r.next() * Math.PI * 2; d.centreName = name;
}

// ------------------------------------------------------------------ where a ship is

/** A ship's place and heading at an instant (system coordinates). `state`: 0 gone (inside the station), 1 under way, 2 holding
 *  (or waiting its turn at the queue point). `launch`: seconds since it left the slot while that is under 4, else -1. `fade`: the
 *  share of its size it is drawn at (1, but for the seconds in which it comes or goes); `lane`: 0, up to 1 at the slot on the run in or out. */
export interface Pose { x: number; y: number; z: number; fx: number; fy: number; fz: number; speed: number; state: 0 | 1 | 2; launch: number; fade: number; lane: number }
export const newShipPose = (): Pose => ({ x: 0, y: 0, z: 0, fx: 1, fy: 0, fz: 0, speed: 0, state: 1, launch: -1, fade: 1, lane: 0 });

const smooth = (u: number): number => u * u * (3 - 2 * u);
const dsmooth = (u: number): number => 6 * u * (1 - u);

/** The place of a ship at clock `t`: a pure function of the definition and the clock. False when it is inside the station
 *  (docked), where `out` is left at the slot. Allocates nothing. */
export function poseAt(d: ShipDef, clock: number, out: Pose): boolean {
  out.state = 1; out.launch = -1; out.fade = 1; out.lane = 0;
  if (d.mode === Mode.Pass) { const on = !!d.pass && passPose(d.pass, clock, out); if (!on) out.state = 0; return on; }
  if (d.mode === Mode.Wander) { const on = !!d.roam && wanderPose(d.roam, clock - d.lag, out); if (!on) out.state = 0; return on; }
  const t = clock - d.lag;
  if (d.mode === Mode.Orbit) {
    const a = d.a0 + d.w * t, c = Math.cos(a), s = Math.sin(a), sg = d.w < 0 ? -1 : 1;
    out.x = d.c.x + d.e1.x * d.ra * c + d.e2.x * d.rb * s; out.y = d.c.y + d.e1.y * d.ra * c + d.e2.y * d.rb * s; out.z = d.c.z + d.e1.z * d.ra * c + d.e2.z * d.rb * s;
    const tx = (-d.e1.x * d.ra * s + d.e2.x * d.rb * c) * sg, ty = (-d.e1.y * d.ra * s + d.e2.y * d.rb * c) * sg, tz = (-d.e1.z * d.ra * s + d.e2.z * d.rb * c) * sg, l = Math.hypot(tx, ty, tz) || 1;
    out.fx = tx / l; out.fy = ty / l; out.fz = tz / l; out.speed = Math.abs(d.w) * l;
    return true;
  }
  if (d.mode === Mode.Line) {
    const s = (((d.v * t + d.phase) % d.span) + d.span) % d.span;
    out.x = d.p0.x + d.dir.x * s; out.y = d.p0.y + d.dir.y * s; out.z = d.p0.z + d.dir.z * s;
    out.fx = d.dir.x; out.fy = d.dir.y; out.fz = d.dir.z; out.speed = d.v;
    return true;
  }
  // a leg: wait at A, A to B, wait at B, B to A; a ship that docks adds the run out of the slot first and, last, the wait at the
  // queue point and the run in
  const R = d.runT, period = 2 * d.legT + d.dwellA + d.dwellB + (R > 0 ? 2 * R + d.qwait : 0);
  let u = (((t + d.phase) % period) + period) % period;
  if (R > 0) {
    const qd = d.qd, ax = d.dA.x, ay = d.dA.y, az = d.dA.z, sx = d.A.x - ax * qd, sy = d.A.y - ay * qd, sz = d.A.z - az * qd;
    if (u < d.dwellA) { out.x = sx; out.y = sy; out.z = sz; out.fx = ax; out.fy = ay; out.fz = az; out.speed = 0; out.state = 0; return false; }
    u -= d.dwellA;
    if (u < R) {   // out of the slot along the lane
      const w = u / R, s = smooth(w);
      out.x = sx + ax * qd * s; out.y = sy + ay * qd * s; out.z = sz + az * qd * s; out.fx = ax; out.fy = ay; out.fz = az;
      out.speed = qd * dsmooth(w) / R; out.launch = u < 4 ? u : -1; out.fade = fadeOf(u); out.lane = 1 - s;
      return true;
    }
    u -= R;
    if (u < d.legT) { bezier(d, true, u / d.legT, out); return true; }
    u -= d.legT;
    if (u < d.dwellB) return hold(d, d.B, d.dB, d.dockB, u, d.dwellB, out);
    u -= d.dwellB;
    if (u < d.legT) { bezier(d, false, u / d.legT, out); return true; }
    u -= d.legT;
    if (u < d.qwait) { out.x = d.A.x; out.y = d.A.y; out.z = d.A.z; out.fx = -ax; out.fy = -ay; out.fz = -az; out.speed = 0; out.state = 2; return true; }
    u -= d.qwait;
    const w = Math.min(1, u / R), s = smooth(w);
    out.x = sx + ax * qd * (1 - s); out.y = sy + ay * qd * (1 - s); out.z = sz + az * qd * (1 - s); out.fx = -ax; out.fy = -ay; out.fz = -az;
    out.speed = qd * dsmooth(w) / R; out.fade = fadeOf(R - u); out.lane = s;
    return true;
  }
  if (u < d.dwellA) return hold(d, d.A, d.dA, d.dockA, u, d.dwellA, out);
  u -= d.dwellA;
  if (u < d.legT) { bezier(d, true, u / d.legT, out); return true; }
  u -= d.legT;
  if (u < d.dwellB) return hold(d, d.B, d.dB, d.dockB, u, d.dwellB, out);
  u -= d.dwellB;
  bezier(d, false, u / d.legT, out);
  return true;
}

/** A point of a leg A to B (or back): the cubic out of the port's direction, eased; heading and speed from its derivative; the
 *  lane offset (a convoy's or patrol's side and lift) swelling and fading along the leg. */
function bezier(d: ShipDef, fromA: boolean, v: number, out: Pose): void {
  // a far end where it goes out of sight (dockB) is met and left at speed; it fades out and in there
  ease(v, d.dockB && !fromA ? 1 : 0, d.dockB && fromA ? 1 : 0, EZ);
  if (d.dockB) out.fade = fadeOf((fromA ? 1 - v : v) * d.legT);
  const s = EZ.s, P0 = fromA ? d.A : d.B, P3 = fromA ? d.B : d.A, D0 = fromA ? d.dA : d.dB, D3 = fromA ? d.dB : d.dA, k0 = fromA ? d.kA : d.kB, k3 = fromA ? d.kB : d.kA;
  const x1 = P0.x + D0.x * k0, y1 = P0.y + D0.y * k0, z1 = P0.z + D0.z * k0, x2 = P3.x + D3.x * k3, y2 = P3.y + D3.y * k3, z2 = P3.z + D3.z * k3;
  const q = 1 - s, a = q * q * q, b = 3 * q * q * s, c = 3 * q * s * s, e = s * s * s;
  out.x = a * P0.x + b * x1 + c * x2 + e * P3.x; out.y = a * P0.y + b * y1 + c * y2 + e * P3.y; out.z = a * P0.z + b * z1 + c * z2 + e * P3.z;
  // the derivative with respect to s: its direction is the heading; its length with the ease is the speed
  const p = 3 * q * q, r2 = 6 * q * s, w = 3 * s * s;
  const tx = p * (x1 - P0.x) + r2 * (x2 - x1) + w * (P3.x - x2), ty = p * (y1 - P0.y) + r2 * (y2 - y1) + w * (P3.y - y2), tz = p * (z1 - P0.z) + r2 * (z2 - z1) + w * (P3.z - z2);
  const l = Math.hypot(tx, ty, tz) || 1;
  out.fx = tx / l; out.fy = ty / l; out.fz = tz / l; out.speed = l * EZ.ds / d.legT;
  if (d.side !== 0 || d.lift !== 0) {
    // to the starboard of the heading (level), and up: swelling with the way flown (not with the time: a ship at rest does not slide) and flat at
    // both ends, so the ships meet at the port; the sidestep's own rate, and the turn of the way it is square to, go into the heading
    const sn = Math.sin(Math.PI * s), k = sn * sn, dk = 2 * Math.PI * sn * Math.cos(Math.PI * s), sl = Math.hypot(tx, tz) || 1, nx = -tz / sl, nz = tx / sl;
    const p2 = 6 * q, r3 = 6 * s, ax = p2 * (x2 - 2 * x1 + P0.x) + r3 * (P3.x - 2 * x2 + x1), az = p2 * (z2 - 2 * z1 + P0.z) + r3 * (P3.z - 2 * z2 + z1);
    const w1 = (tx * az - tz * ax) / (sl * sl);   // the way's turn a unit of s
    out.x += nx * d.side * k; out.z += nz * d.side * k; out.y += d.lift * k;
    const ux = tx + d.side * (nx * dk - nz * w1 * k), uy = ty + d.lift * dk, uz = tz + d.side * (nz * dk + nx * w1 * k), ul = Math.hypot(ux, uy, uz) || 1;
    out.fx = ux / ul; out.fy = uy / ul; out.fz = uz / ul; out.speed = ul * EZ.ds / d.legT;
  }
}
const EZ = { s: 0, ds: 1 };

/** At a port, `t` of `T` seconds into the wait: hidden inside a station, else at rest as it came in (nose along -dir) and then once round a wide
 *  loop to leave along dir (never about on the spot, L1). */
function hold(d: ShipDef, P: Readonly<Vec3>, dir: Readonly<Vec3>, docked: boolean, t: number, T: number, out: Pose): boolean {
  out.x = P.x; out.y = P.y; out.z = P.z; out.speed = 0;
  if (docked) { out.fx = dir.x; out.fy = dir.y; out.fz = dir.z; out.state = 0; return false; }
  about(out, dir.x, dir.y, dir.z, 2.2 * hullOf(d), 0.7 * ROLES[d.role].speed, t, T);
  return true;
}

/** Where a ship is bound at clock `t`, in words (a cold path: the scan card). */
export function destAt(d: ShipDef, t: number): string {
  if (d.mode === Mode.Orbit) return d.role === Role.Patrol ? `ON PATROL: ${d.centreName}` : `HOLDING NEAR ${d.centreName}`;
  if (d.mode === Mode.Line) return 'OUTBOUND - NO PORT OF CALL';
  if (d.mode === Mode.Pass) return 'IN TRANSIT - PASSING THROUGH';
  if (d.mode === Mode.Wander) return d.centreName;
  const period = 2 * d.legT + d.dwellA + d.dwellB, u = (((t + d.phase) % period) + period) % period;
  if (u < d.dwellA) return d.dockA ? `DOCKED AT ${d.nameA}` : `LOADING AT ${d.nameA}`;
  if (u < d.dwellA + d.legT) return d.nameB;
  if (u < d.dwellA + d.legT + d.dwellB) return d.dockB ? `DOCKED AT ${d.nameB}` : `LOADING AT ${d.nameB}`;
  return d.nameA;
}

// ------------------------------------------------------------------ a visit's ships

/** The words a scan card shows for a ship at clock `t` and a speed. */
export interface ShipCard { name: string; body: string; lines: string[] }
export function cardOf(d: ShipDef, t: number, speed: number): ShipCard {
  return { name: d.name, body: `${ROLES[d.role].name} - ${factionWord(d.factionName)}`, lines: [`CARGO ${d.cargo}`, d.mode === Mode.Leg ? `BOUND FOR ${destAt(d, t)}` : destAt(d, t), `SPEED ${Math.round(speed)}`, `STANDING ${standingWord(d)}`] };
}

/** The ships of the system flown: those in range have a slot (system and active-body coordinates, heading, name), a
 *  radar blip and can be targeted and scanned. Everything is made in the constructor and `configure`. */
export class Traffic {
  /** The page sets it with the sites: a Voyage in the system of its record. Off, nothing is stepped or shown. */
  enabled = false;
  private defs: readonly ShipDef[] = [];
  private configured = false;
  private readonly defSlot = new Int16Array(MAX_DEFS + SPECIAL_SLOTS).fill(-1);
  /** The fly-bys (trafficPass.ts): the last PASS_SLOTS defs, their seed and registry tag. */
  private passFirst = 0; private passSeed = 0; private passTag = '';
  /** Per slot: its ship (-1: free), visible (not docked, not behind a world), role, state, speed, name. */
  readonly ship = new Int16Array(TRAFFIC_CAP).fill(-1);
  readonly visible = new Uint8Array(TRAFFIC_CAP);
  readonly role = new Uint8Array(TRAFFIC_CAP);
  readonly state = new Uint8Array(TRAFFIC_CAP);
  readonly speed = new Float32Array(TRAFFIC_CAP);
  /** Per slot: its hull's length. */
  readonly len = new Float32Array(TRAFFIC_CAP).fill(ROLES[Role.Hauler].length);
  /** Per slot: the bank (radians, + to port) the ship leans into its turn with, smoothed; seconds since it left the slot (-1 not just launched). */
  readonly bank = new Float32Array(TRAFFIC_CAP);
  readonly launch = new Float32Array(TRAFFIC_CAP).fill(-1);
  /** Per slot: this frame's blow-up of the hull (trafficSize.ts silBoost; 0 the far speck), set by props.ts `sizeTraffic`
   *  before the painter and the props read it. */
  readonly boost = new Float32Array(TRAFFIC_CAP).fill(1);
  /** Per slot: this frame's lean toward the camera (radians, added to the bank; props.ts `sizeTraffic`). */
  readonly roll = new Float32Array(TRAFFIC_CAP);
  /** Each slot's last places in system coordinates (the engine trail), and the active body's origin `look` last saw. */
  readonly trails = new Trails(TRAFFIC_CAP);
  readonly org: Vec3 = v3();
  /** Per slot: the hull's up, carried along with the nose (shipMotion.ts: it never flips), and how much of its size a ship is drawn at (it grows
   *  when taken up in sight and shrinks where it goes out of it). */
  readonly upv: Vec3[] = Array.from({ length: TRAFFIC_CAP }, () => v3(0, 1, 0));
  readonly fade = new Float32Array(TRAFFIC_CAP).fill(1);
  private readonly grow = new Float32Array(TRAFFIC_CAP).fill(1);
  /** Per slot: its velocity as it moves (its way's and its sidestep's). */
  readonly vel: Vec3[] = Array.from({ length: TRAFFIC_CAP }, () => v3());
  private readonly offV: Vec3[] = Array.from({ length: TRAFFIC_CAP }, () => v3()); private readonly push: Vec3[] = Array.from({ length: TRAFFIC_CAP }, () => v3());
  private readonly want = v3();
  /** The next step is the first of a visit, or the pilot has been put somewhere else: the ships are there, they do not grow. */
  private fresh = true; private readonly lastP = v3();
  private readonly prevF: Vec3[] = Array.from({ length: TRAFFIC_CAP }, () => v3());
  readonly name: string[] = Array.from({ length: TRAFFIC_CAP }, () => '');
  /** Per slot: centre in the system's coordinates and in the active body's (`look`), heading, and the steering offset. */
  readonly sys: Vec3[] = Array.from({ length: TRAFFIC_CAP }, () => v3());
  readonly rel: Vec3[] = Array.from({ length: TRAFFIC_CAP }, () => v3());
  readonly fwd: Vec3[] = Array.from({ length: TRAFFIC_CAP }, () => v3());
  private readonly off: Vec3[] = Array.from({ length: TRAFFIC_CAP }, () => v3());
  /** The radar's blips of the visible ships (radarKinds.ts `Neutrals`), filled by `look`. */
  readonly neutrals = new Neutrals();
  /** Slots in use and slots visible, after the last step. */
  used = 0; shown = 0;
  /** Milliseconds the last step took (the harness reads it). */
  lastMs = 0;
  private hide: { pos: Readonly<Vec3>; r: number }[] = [];
  private readonly pose = newShipPose();
  /** The Voyage clock of the last step. */
  clock = 0;
  /** Per plan entry: 1 taken by foes.ts (a patrol fighting, for or against the pilot), 2 destroyed in this visit; such a ship
   *  has no slot here. */
  readonly taken = new Uint8Array(MAX_DEFS + SPECIAL_SLOTS);
  /** The visits round the pilot (trafficRoam.ts): the first of their defs, and what they know of the system to choose a role. */
  private localFirst = 0; private bodies: readonly Body[] = []; private siteList: readonly Site[] = [];
  /** Per slot: the distance to the pilot at the last step (to give the nearest ships the slots). */
  private readonly slotD2 = new Float64Array(TRAFFIC_CAP);
  private crowded = false;

  get isConfigured(): boolean { return this.configured; }
  get count(): number { return this.defs.length; }
  def(slot: number): ShipDef | null { const i = this.ship[slot]; return i >= 0 ? this.defs[i] : null; }
  plan(): readonly ShipDef[] { return this.defs; }

  /** Gives the system's plan, once (the visit's ships keep their number as the pilot's trade moves the wealth). `bodies`:
   *  the system's real bodies, which hide a ship that flies inside one. */
  configure(plan: readonly ShipDef[], bodies: readonly Body[] = [], sites: readonly Site[] = []): void {
    this.dispose();
    const defs = plan.slice(0, MAX_DEFS);
    this.passFirst = defs.length;
    if (defs.length > 0) {
      // the fly-bys: two more ships of the system's faction, their role and line set when each window opens
      const d0 = defs[0];
      let sd = 0x5bd1e995; for (const d of defs) sd = Math.imul(sd ^ d.seed, 0x01000193);
      this.passSeed = sd; this.passTag = d0.name.split('-')[0];
      for (let j = 0; j < PASS_SLOTS; j++) {
        const d = blankDef(defs.length, Role.Shuttle, Mode.Pass, 0, '', d0.faction, d0.factionName, '');
        d.pass = newPass(); defs.push(d);
      }
      this.localFirst = defs.length;
      for (let j = 0; j < LOCAL_SLOTS; j++) {
        const d = blankDef(defs.length, Role.Shuttle, Mode.Wander, 0, '', d0.faction, d0.factionName, '');
        d.roam = newWander(); defs.push(d);
      }
      this.bodies = bodies.filter(b => b.rogue === undefined); this.siteList = sites;
    }
    this.defs = defs; this.configured = true;
    this.hide = bodies.filter(b => b.rogue === undefined).map(b => ({ pos: b.pos, r: b.radius * 1.2 }));
  }

  /** Lets go of every ship (a jump, a new voyage). */
  dispose(): void {
    this.crowded = false; this.fresh = true;
    this.ship.fill(-1); this.defSlot.fill(-1); this.visible.fill(0); this.used = this.shown = 0; this.neutrals.clear(); this.trails.resetAll(); this.bank.fill(0); this.launch.fill(-1);
    for (let k = 0; k < TRAFFIC_CAP; k++) { this.name[k] = ''; this.off[k].x = this.off[k].y = this.off[k].z = 0; }
  }

  /** A new voyage in the same Game. */
  reset(): void { this.configured = false; this.defs = []; this.taken.fill(0); this.dispose(); }

  /** One step at the Voyage clock `t`, `dt` seconds on, the player at `p` (system coordinates). Ships come into range and
   *  go out of it; those within keep their place from the clock and steer aside from the player. Allocates nothing. */
  step(t: number, dt: number, p: Readonly<Vec3>, pilot?: { vel: Readonly<Vec3>; nose: Readonly<Vec3>; up: Readonly<Vec3> } | null): void {
    this.clock = t;
    if (!this.enabled || !this.configured) { if (this.used > 0) this.dispose(); return; }
    const t0 = performance.now(), pose = this.pose, near = TRAFFIC_RANGE * TRAFFIC_RANGE, far = TRAFFIC_LET_GO * TRAFFIC_LET_GO;
    if (pilot) { this.latchPasses(t, p, pilot.vel, pilot.nose, pilot.up); this.latchLocals(t, p, pilot.vel); }
    this.used = 0; this.shown = 0;
    const pv = pilot ? pilot.vel : ZERO, mind = Math.hypot(pv.x, pv.y, pv.z) <= MIND_SPEED;
    if (Math.hypot(p.x - this.lastP.x, p.y - this.lastP.y, p.z - this.lastP.z) > 3_000 && mind) this.fresh = true;
    this.lastP.x = p.x; this.lastP.y = p.y; this.lastP.z = p.z;
    this.givePlanSlots(t, p, near);
    // a crowd round the pilot (a station's lanes: 4 or more of the plan's ships within 25k) is enough: the visits step back until it thins
    let planNear = 0;
    for (let s = 0; s < TRAFFIC_CAP; s++) if (this.ship[s] >= 0 && this.ship[s] < this.passFirst && this.slotD2[s] < SHOW_FAR * SHOW_FAR) planNear++;
    if (planNear >= PLAN_NEAR) this.crowded = true; else if (planNear <= 1) this.crowded = false;
    // the fly-bys and the visits first (they always find a slot); the plan's ships leave SPECIAL_SLOTS slots for them
    const n = this.defs.length, P = n - this.passFirst;
    for (let q = 0; q < n; q++) {
      const i = q < P ? this.passFirst + q : q - P, d = this.defs[i];
      if (this.taken[i]) { const s0 = this.defSlot[i]; if (s0 >= 0) { this.defSlot[i] = -1; this.ship[s0] = -1; this.visible[s0] = 0; this.name[s0] = ''; this.trails.reset(s0); } continue; }
      if (i >= this.localFirst && this.crowded && (this.defSlot[i] < 0 || this.slotD2[this.defSlot[i]] > MESH_FAR * MESH_FAR)) { const s0 = this.defSlot[i]; if (s0 >= 0) this.release(s0); continue; }   // one in sight flies on
      const live = poseAt(d, t, pose), dx = pose.x - p.x, dy = pose.y - p.y, dz = pose.z - p.z, d2 = dx * dx + dy * dy + dz * dz;
      let k = this.defSlot[i];
      if (k < 0) {
        if (d2 >= near || i < this.passFirst || !live) continue;   // the plan's ships are given theirs by `givePlanSlots`
        for (let s = 0; s < TRAFFIC_CAP; s++) if (this.ship[s] < 0) { k = s; break; }
        if (k < 0) continue;   // the cap: no free slot
        this.take(i, k, pose);
      } else if (d2 > far) { this.defSlot[i] = -1; this.ship[k] = -1; this.visible[k] = 0; this.name[k] = ''; this.trails.reset(k); continue; }
      this.used++; this.slotD2[k] = d2;
      const o = this.off[k], sys = this.sys[k], ov = this.offV[k], v = this.vel[k];
      this.aside(k, pose, live, p, pv, mind, dt);
      sys.x = pose.x + o.x; sys.y = pose.y + o.y; sys.z = pose.z + o.z;
      // whatever the sidesteps, no ship is ever well inside the pilot's bubble: one flown right at is carried along at its edge
      if (mind && pose.speed < MIND_SPEED) {
        const rx = sys.x - p.x, ry = sys.y - p.y, rz = sys.z - p.z, rl = Math.hypot(rx, ry, rz);
        if (rl < KEEP_HARD && rl > 1e-6) {
          const nx = rx / rl, ny = ry / rl, nz = rz / rl, more = KEEP_HARD - rl;
          sys.x += nx * more; sys.y += ny * more; sys.z += nz * more; set(o, sys.x - pose.x, sys.y - pose.y, sys.z - pose.z);
          const g = (pv.x - pose.fx * pose.speed - ov.x) * nx + (pv.y - pose.fy * pose.speed - ov.y) * ny + (pv.z - pose.fz * pose.speed - ov.z) * nz;
          if (g > 0) { ov.x += nx * g; ov.y += ny * g; ov.z += nz * g; }
        }
      }
      set(v, pose.fx * pose.speed + ov.x, pose.fy * pose.speed + ov.y, pose.fz * pose.speed + ov.z);
      // the nose along the way it really goes (a slow one keeps its own and slides on its thrusters), turned at a limited rate
      const fw = this.fwd[k], own = Math.max(pose.speed, 60), step = Math.min(dt, 0.25);
      { const hx = pose.fx * own + ov.x, hy = pose.fy * own + ov.y, hz = pose.fz * own + ov.z, hl = Math.hypot(hx, hy, hz); if (hl > 1) turnTo(fw, hx / hl, hy / hl, hz / hl, 6, 0.8, step); }
      carryUp(this.upv[k], fw, 1.2, step);
      this.speed[k] = pose.speed; this.state[k] = pose.state; this.launch[k] = pose.launch;
      if (this.grow[k] < 1) this.grow[k] = Math.min(1, this.grow[k] + dt / GROW_S);
      { const g = this.grow[k]; this.fade[k] = pose.fade * g * g * (3 - 2 * g); }
      // the lean into a turn: the nose's turn rate about the system's up, smoothed
      const pf = this.prevF[k];
      if (dt > 1e-4) {
        const rate = (pf.z * fw.x - pf.x * fw.z) / step, tgt = Math.max(-TRAFFIC_BANK, Math.min(TRAFFIC_BANK, rate * 9));
        this.bank[k] += (tgt - this.bank[k]) * (1 - Math.exp(-1.5 * step));
        set(pf, fw.x, fw.y, fw.z);
      }
      let vis = live ? 1 : 0;
      if (vis) for (let h = 0; h < this.hide.length; h++) {
        const b = this.hide[h], over = Math.hypot(sys.x - b.pos.x, sys.y - b.pos.y, sys.z - b.pos.z) - b.r;
        if (over < 0) { vis = 0; break; }
        if (over < 900) { const g = over / 900; this.fade[k] *= g * g * (3 - 2 * g); }   // it dwindles as it goes in, and grows as it comes out
      }
      this.visible[k] = vis; this.shown += vis;
      if (vis) this.trails.push(k, t, sys.x, sys.y, sys.z); else this.trails.reset(k);
    }
    this.fresh = false;
    this.lastMs = performance.now() - t0;
  }

  /** Steers slot `k` aside from the pilot and from the ships in lower slots (L1): a push that grows and fades softly, a pull back to its way, a
   *  drag; the sidestep is a speed that changes little by little, so a ship never jumps or jerks aside. */
  private aside(k: number, pose: Pose, live: boolean, p: Readonly<Vec3>, pv: Readonly<Vec3>, mind: boolean, dt: number): void {
    const o = this.off[k], ov = this.offV[k], a = this.push[k], w = this.want, n = Math.max(1, Math.ceil(Math.min(dt, 1) / 0.034)), h = Math.min(dt, 1) / n;
    // the side it takes when it would meet something head on: its own starboard, level
    const sl = Math.hypot(pose.fx, pose.fz), sx = sl > 1e-3 ? -pose.fz / sl : 1, sz = sl > 1e-3 ? pose.fx / sl : 0, own = this.len[k];
    for (let q = 0; q < n; q++) {
      const x = pose.x + o.x, y = pose.y + o.y, z = pose.z + o.z, u = pose.fx * pose.speed + ov.x, v = pose.fy * pose.speed + ov.y, e = pose.fz * pose.speed + ov.z;
      set(w, 0, 0, 0);
      if (live) {
        for (let s = 0; s < k; s++) {
          if (this.ship[s] < 0 || !this.visible[s]) continue;
          const b = this.sys[s], c = this.vel[s];
          pushAside(x - b.x, y - b.y, z - b.z, u - c.x, v - c.y, e - c.z, sepOf(own, this.len[s]), sx, 0, sz, w);
        }
        const free = 1 - pose.lane, m = Math.hypot(w.x, w.y, w.z), cut = free * (m > PUSH.most / 2 ? PUSH.most / 2 / m : 1);
        w.x *= cut; w.y *= cut; w.z *= cut;   // in the slot's lane it keeps to the line
        if (mind) pushAside(x - p.x, y - p.y, z - p.z, u - pv.x, v - pv.y, e - pv.z, KEEP_CLEAR, sx, 0, sz, w);
      }
      const m = Math.hypot(w.x, w.y, w.z), cut = m > PUSH.most ? PUSH.most / m : 1, f = 1 - Math.exp(-PUSH.ease * h);
      a.x += (w.x * cut - a.x) * f; a.y += (w.y * cut - a.y) * f; a.z += (w.z * cut - a.z) * f;
      const pull = PUSH.pull + 0.12 * pose.lane, drag = PUSH.drag + 0.4 * pose.lane;
      ov.x += (a.x - pull * o.x - drag * ov.x) * h; ov.y += (a.y - pull * o.y - drag * ov.y) * h; ov.z += (a.z - pull * o.z - drag * ov.z) * h;
      if (live && mind && pose.speed < MIND_SPEED) {   // the bubble's own spring, for what the push could not hold off
        const rx = x - p.x, ry = y - p.y, rz = z - p.z, r = Math.hypot(rx, ry, rz) || 1, deep = KEEP_SOFT - r;
        if (deep > 0) {
          const inward = -((u - pv.x) * rx + (v - pv.y) * ry + (e - pv.z) * rz) / r, g = (1.5 * deep + (inward > 0 ? 3 * inward * Math.min(1, deep / 80) : 0)) * h / r;
          ov.x += rx * g; ov.y += ry * g; ov.z += rz * g;
        }
      }
      o.x += ov.x * h; o.y += ov.y * h; o.z += ov.z * h;
    }
  }

  private take(i: number, k: number, pose: Pose): void {
    const d = this.defs[i];
    this.defSlot[i] = k; this.ship[k] = i; this.name[k] = d.name; this.role[k] = d.role; this.len[k] = hullOf(d);
    set(this.off[k], 0, 0, 0); set(this.offV[k], 0, 0, 0); set(this.push[k], 0, 0, 0); this.trails.reset(k); this.bank[k] = 0;
    set(this.prevF[k], pose.fx, pose.fy, pose.fz); set(this.fwd[k], pose.fx, pose.fy, pose.fz); levelUp(this.upv[k], this.fwd[k]);
    this.grow[k] = this.fresh ? 1 : 0; this.fade[k] = 0;
  }
  /** A ship of the plan that flew elsewhere (foes.ts: a patrol that fought) comes back at (x, y, z) with its nose along `f`: it is taken up there
   *  and eases onto its route from where it is. False when it cannot be (no slot, or its route is too far off). */
  handBack(i: number, x: number, y: number, z: number, f: Readonly<Vec3>, up: Readonly<Vec3>): boolean {
    this.taken[i] = 0;
    const d = this.defs[i], pose = this.pose2;
    if (!d || !this.enabled || this.defSlot[i] >= 0 || !poseAt(d, this.clock, pose) || Math.hypot(x - pose.x, y - pose.y, z - pose.z) > 3_000) return false;
    let k = -1; for (let s = 0; s < TRAFFIC_CAP; s++) if (this.ship[s] < 0) { k = s; break; }
    if (k < 0) return false;
    this.take(i, k, pose);
    set(this.off[k], x - pose.x, y - pose.y, z - pose.z); set(this.fwd[k], f.x, f.y, f.z); set(this.prevF[k], f.x, f.y, f.z); set(this.upv[k], up.x, up.y, up.z);
    this.grow[k] = 1; this.slotD2[k] = (x - this.lastP.x) ** 2 + (y - this.lastP.y) ** 2 + (z - this.lastP.z) ** 2;
    return true;
  }

  private release(k: number): void {
    const i = this.ship[k]; if (i >= 0) this.defSlot[i] = -1;
    this.ship[k] = -1; this.visible[k] = 0; this.name[k] = ''; this.trails.reset(k);
  }

  /** The plan's ships take the slots the specials leave, the nearest to the pilot first; when they are full a ship nearer than the
   *  farthest held one (by half as far again, and the held one beyond SHOW_FAR) takes its place. A few moves a step. */
  private givePlanSlots(t: number, p: Readonly<Vec3>, near: number): void {
    const room = TRAFFIC_CAP - SPECIAL_SLOTS, pose = this.pose2;
    for (let round = 0; round < 6; round++) {
      let held = 0, far = -1, fd = -1;
      for (let s = 0; s < TRAFFIC_CAP; s++) { const i = this.ship[s]; if (i >= 0 && i < this.passFirst) { held++; if (this.slotD2[s] > fd) { fd = this.slotD2[s]; far = s; } } }
      let best = -1, bd = near;
      for (let i = 0; i < this.passFirst; i++) {
        if (this.taken[i] || this.defSlot[i] >= 0) continue;
        if (!poseAt(this.defs[i], t, pose)) continue;   // docked or out of the system: no slot yet
        const dx = pose.x - p.x, dy = pose.y - p.y, dz = pose.z - p.z, d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < bd) { bd = d2; best = i; }
      }
      if (best < 0) return;
      // at most PLAN_NEAR of the plan's ships within 25k of the pilot (a station's lanes are not the whole sky)
      if (bd < SHOW_FAR * SHOW_FAR) { let nh = 0; for (let s = 0; s < TRAFFIC_CAP; s++) if (this.ship[s] >= 0 && this.ship[s] < this.passFirst && this.slotD2[s] < SHOW_FAR * SHOW_FAR) nh++; if (nh >= PLAN_NEAR) return; }
      let k = -1;
      if (held < room) { for (let s = 0; s < TRAFFIC_CAP; s++) if (this.ship[s] < 0) { k = s; break; } }
      else if (far >= 0 && fd > MESH_FAR * MESH_FAR && bd * 2.25 < fd) { k = far; this.release(far); }
      if (k < 0) return;
      poseAt(this.defs[best], t, pose);
      this.take(best, k, pose); this.slotD2[k] = bd;
    }
  }
  private readonly pose2 = newShipPose();

  /** Opens each fly-by's window as the clock reaches it: its line fixed from the pilot now (place `p`, velocity, nose, up,
   *  system frame), a new role, registry name and cargo; its slot let go so it is taken up afresh. */
  private latchPasses(t: number, p: Readonly<Vec3>, vel: Readonly<Vec3>, nose: Readonly<Vec3>, up: Readonly<Vec3>): void {
    for (let j = 0; j < PASS_SLOTS && this.passFirst + j < this.defs.length; j++) {
      const i = this.passFirst + j, d = this.defs[i], ps = d.pass!, n = passWindow(t, this.passSeed, j);
      if (n < 0 || n === ps.n || this.taken[i] === 1) continue;
      const role = passRole(n, this.passSeed) as Role, num = 1000 + Math.floor(hp(this.passSeed, n, 9) * 9000);
      latchPass(n, this.passSeed, t, p, vel, nose, up, ROLES[role].speed, ps);
      const w = d as { role: Role; seed: number; name: string; cargo: string; prompt: string; promptHeld: string };
      w.role = role; w.seed = num; w.name = `${this.passTag}-${ROLES[role].letter}${num}`;
      w.cargo = role === Role.Patrol ? 'NONE - PATROL CRAFT' : role === Role.Shuttle ? 'CREW AND MAIL' : `${8 + Math.floor(hp(this.passSeed, n, 10) * 33)} UNITS ${COMMODITIES[Math.floor(hp(this.passSeed, n, 11) * COMMODITIES.length)]}`;
      w.prompt = ('Q SCAN ' + w.name).slice(0, 26); w.promptHeld = ('SCANNING ' + w.name).slice(0, 26);
      this.taken[i] = 0;
      const k = this.defSlot[i];
      if (k >= 0) { this.defSlot[i] = -1; this.ship[k] = -1; this.visible[k] = 0; this.name[k] = ''; this.trails.reset(k); }
    }
  }

  /** Opens each visit's window (trafficRoam.ts) as the clock reaches it: its route laid round the pilot's place, its role from what
   *  the pilot is near (a belt draws prospectors, a ringed world haulers, a gas giant tankers, a moon ferries, a derelict patrols),
   *  speed and name; its slot let go so it is taken up afresh. */
  private latchLocals(t: number, p: Readonly<Vec3>, vel: Readonly<Vec3>): void {
    for (let j = 0; j < LOCAL_SLOTS && this.localFirst + j < this.defs.length; j++) {
      const i = this.localFirst + j, d = this.defs[i], w = d.roam!, n = localWindow(t, this.passSeed, j);
      if (n === w.id || this.taken[i] === 1) continue;
      const seed = this.passSeed, h = (k: number): number => hash(seed, n * 8 + j, 40 + k);
      // what the pilot is near
      let kind = 6, best = Infinity;
      for (const b of this.bodies) {
        const dd = Math.hypot(p.x - b.pos.x, p.y - b.pos.y, p.z - b.pos.z) - keepOut(b), lim = 90_000;
        const kd = b.kind === 'gas' ? 1 : b.ring ? 2 : b.moon ? 3 : -1;
        if (kd >= 0 && dd < lim && dd < best) { best = dd; kind = kd; }
      }
      for (const s of this.siteList) {
        const dd = Math.hypot(p.x - s.pos.x, p.y - s.pos.y, p.z - s.pos.z), kd = s.kind === Poi.OreBelt ? 0 : s.kind === Poi.Wormhole ? 5 : s.kind === Poi.Derelict || s.kind === Poi.Beacon ? 4 : -1;
        if (kd >= 0 && dd < 70_000 && dd < best + 20_000) { best = dd; kind = kd; }
      }
      let role: Role, speed: number, words: string;
      const r1 = h(1), r2 = h(2);
      switch (kind) {
        case 0: if (r1 < 0.7) { role = Role.Drifter; speed = 35 + 25 * r2; words = 'PROSPECTING THE ORE BELT'; } else { role = Role.Hauler; speed = 80 + 30 * r2; words = 'HAULING ORE'; } break;
        case 1: if (r1 < 0.6) { role = Role.Hauler; speed = 60 + 30 * r2; words = 'TANKER SCOOPING NEAR THE GAS GIANT'; } else { role = Role.Shuttle; speed = 110 + 40 * r2; words = 'BOUND FOR THE GAS GIANT'; } break;
        case 2: if (r1 < 0.65) { role = Role.Hauler; speed = 70 + 35 * r2; words = 'HAULING NEAR A RINGED WORLD'; } else { role = Role.Shuttle; speed = 110 + 40 * r2; words = 'BOUND FOR THE RINGWORLD'; } break;
        case 3: if (r1 < 0.6) { role = Role.Shuttle; speed = 100 + 40 * r2; words = 'FERRYING TO A MOON'; } else { role = Role.Patrol; speed = 130 + 40 * r2; words = 'ON PATROL ROUND A MOON'; } break;
        case 4: if (r1 < 0.4) { role = Role.Patrol; speed = 120 + 40 * r2; words = 'INSPECTING A SITE'; } else if (r1 < 0.75) { role = Role.Drifter; speed = 40 + 30 * r2; words = 'SALVAGING AT A SITE'; } else { role = Role.Shuttle; speed = 110 + 40 * r2; words = 'PASSING A SITE'; } break;
        case 5: role = Role.Shuttle; speed = 120 + 50 * r2; words = 'ARRIVING VIA THE WORMHOLE'; break;
        default: if (r1 < 0.3) { role = Role.Hauler; speed = 80 + 30 * r2; } else if (r1 < 0.6) { role = Role.Shuttle; speed = 130 + 60 * r2; } else if (r1 < 0.8) { role = Role.Patrol; speed = 140 + 40 * r2; } else { role = Role.Drifter; speed = 90 + 40 * r2; } words = 'CROSSING THE SYSTEM';
      }
      latchLocal(w, n, seed, localStart(n, j, seed), t, p, vel, speed, 3 + Math.floor(h(3) * 3));
      const num = 1000 + Math.floor(h(4) * 9000), nm = `${this.passTag}-${ROLES[role].letter}${num}`, wd = d as { role: Role; seed: number; name: string; cargo: string; prompt: string; promptHeld: string; centreName: string };
      wd.role = role; wd.seed = num; wd.name = nm; wd.centreName = words;
      wd.cargo = role === Role.Patrol ? 'NONE - PATROL CRAFT' : role === Role.Shuttle ? 'CREW AND MAIL' : role === Role.Drifter ? 'EMPTY' : `${8 + Math.floor(h(5) * 33)} UNITS ${COMMODITIES[Math.floor(h(6) * COMMODITIES.length)]}`;
      wd.prompt = ('Q SCAN ' + nm).slice(0, 26); wd.promptHeld = ('SCANNING ' + nm).slice(0, 26);
      this.taken[i] = 0;
      const k = this.defSlot[i];
      if (k >= 0) this.release(k);
    }
  }

  /** The ships seen from the active body at `origin`; the radar's blips. Allocates nothing. */
  look(origin: Readonly<Vec3>): void {
    const nu = this.neutrals; nu.clear();
    this.org.x = origin.x; this.org.y = origin.y; this.org.z = origin.z;
    let n = 0;
    for (let k = 0; k < TRAFFIC_CAP; k++) {
      const r = this.rel[k], s = this.sys[k];
      r.x = s.x - origin.x; r.y = s.y - origin.y; r.z = s.z - origin.z;
      if (this.ship[k] >= 0 && this.visible[k] && this.enabled) nu.set(n++, r.x, r.y, r.z);
    }
  }

  /** Whether a slot holds a ship to be seen, targeted and scanned. */
  isShown(k: number): boolean { return this.enabled && k >= 0 && k < TRAFFIC_CAP && this.ship[k] >= 0 && this.visible[k] === 1; }

  /** The ship a scan would take for a player at `pos` (active body's coordinates): the one targeted (slot `target`, -1:
   *  none) within SHIP_SCAN_RANGE, else the nearest within SHIP_NEAR_SCAN; -1 for none. `targeted` is set. */
  candidate(pos: Readonly<Vec3>, target: number): number {
    if (!this.enabled) return -1;
    if (target >= 0 && this.isShown(target)) {
      const r = this.rel[target];
      if (Math.hypot(r.x - pos.x, r.y - pos.y, r.z - pos.z) < SHIP_SCAN_RANGE) return target;
    }
    let best = -1, bd = SHIP_NEAR_SCAN;
    for (let k = 0; k < TRAFFIC_CAP; k++) {
      if (!this.isShown(k)) continue;
      const r = this.rel[k], d = Math.hypot(r.x - pos.x, r.y - pos.y, r.z - pos.z);
      if (d < bd) { bd = d; best = k; }
    }
    return best;
  }

  /** The prompt of a slot's ship while idle and while held. */
  prompt(k: number, held: boolean): string { const d = this.def(k); return d ? (held ? d.promptHeld : d.prompt) : ''; }

  /** The card of a slot's ship now (a cold path). */
  card(k: number): ShipCard | null { const d = this.def(k); return d ? cardOf(d, this.clock, this.speed[k]) : null; }
}

const ZERO: Readonly<Vec3> = { x: 0, y: 0, z: 0 };
const set = (o: Vec3, x: number, y: number, z: number): void => { o.x = x; o.y = y; o.z = z; };

/** A scan of a ship: held on one ship it fills in SHIP_SCAN_TIME / rate seconds, and falls back at 2 a second when let go
 *  (the body scan's rules, scan.ts). */
export class ShipScan {
  progress = 0;
  slot = -1;
  /** One step: `held` the scan key, `cand` the slot offered (-1: none), `rate` the scan rate. Returns the slot a scan has
   *  just finished on, else -1. */
  step(dt: number, held: boolean, cand: number, rate: number): number {
    if (cand >= 0 && held) {
      if (cand !== this.slot) { this.slot = cand; this.progress = 0; }
      this.progress += dt * rate / SHIP_SCAN_TIME;
      if (this.progress >= 1) { const s = this.slot; this.progress = 0; this.slot = -1; return s; }
      return -1;
    }
    this.progress = Math.max(0, this.progress - dt * 2);
    if (this.progress === 0) this.slot = -1;
    return -1;
  }
  reset(): void { this.progress = 0; this.slot = -1; }
}

/** How many ships of a plan are out in the open within `r` of the point `c` at the Voyage clock `t` (docked ones are hidden,
 *  so not counted). Pure; the test and the harness measure the station's traffic with it. */
export function countNear(plan: readonly ShipDef[], c: Readonly<Vec3>, t: number, r: number): number {
  const q = newShipPose(); let n = 0;
  for (const d of plan) if (poseAt(d, t, q) && Math.hypot(q.x - c.x, q.y - c.y, q.z - c.z) <= r) n++;
  return n;
}
