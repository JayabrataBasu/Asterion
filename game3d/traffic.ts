/** Ambient traffic (blueprint A11, M5b F5; its flying laid anew in P2): neutral ships that live in a system so space is not empty. About the station
 *  (trafficStation.ts) haulers and shuttles come and go or go by on their lane, one is towed past, patrols keep their beats; the rest
 *  (trafficRoamPlan.ts) turn up at the worlds and sites where they have something to do. Every ship's pose is a pure function of the Voyage clock and
 *  its definition (npcPose.ts: smooth ways, eased speeds, the bank from the turn), which comes from the galaxy seed, the system and the system's
 *  wealth and piracy: Continue and a reload agree and nothing is saved. Only ships within TRAFFIC_RANGE of the player are given a slot, stepped and
 *  drawn (at most TRAFFIC_CAP); the rest are not touched, and a jump drops them all.
 *
 *  Standing: every ship here is NEUTRAL and never fires. `Standing.Hostile` and `isHostile` are the hook M6 uses to turn some of them against the
 *  pilot (foes.ts takes a patrol out of here to fight).
 *
 *  Pure: no DOM, no graphics (trafficDraw.ts paints). Nothing is made per frame once the plan is. */
import { Rng } from '../src/core/util';
import { COMMODITIES, Poi } from '../src/sim/galaxy';
import { CEIL } from './terrain/sample';
import { type Vec3, v3 } from './math';
import { Neutrals } from './radarKinds';
import { type Body, type LocalSystem } from './system';
import { type Site, keepOut, extentOf, placeSites } from './sites';
import { BANK_G, End, Kin, LIMITS, type Limits, type Pose, type Route, bankOf, legAt, makeLeg, makeRoute, newShipPose, routePose } from './npcPose';
import { type Visit, LOCAL_LIFE, LOCAL_SLOTS, hash, localStart, localWindow, newVisit } from './trafficRoam';
import { roamers } from './trafficRoamPlan';
import { type DockTurn, at, beatRoute, dockRoute, frameOf, laneRoute, scheduleSlot, slowRoute, sweepRoute } from './trafficStation';
import { type StationDef, SPINDLE_HALF } from './stations';
import { DENSITY, LANDER_REACH, LANDER_SHARE, Place, type PlaceCtx, clearWay, landerRoute, newWhere, placeAt } from './trafficPlace';
import { REACT, fearOf, flee, keepOf, spring } from './npcSteer';
import { MESH_FAR, SHOW_FAR } from './trafficSize';
import { PUSH, carryUp, levelUp, pushAside, turnTo } from './shipMotion';
import { variantOf } from './shipShapes';
import { BULK_K, ROLE_K } from './trafficSize';
import { PASS_HALF, PASS_SLOTS, type Pass, hp, latchPass, newPass, passPose, passRole, passWindow } from './trafficPass';
import { type Form, CONVOY_GAP, Trails, convoyForm, escortForm, tugForm, wingForm } from './trafficLife';

export { type Pose, newShipPose };
export const enum Role { Hauler = 0, Shuttle = 1, Patrol = 2, Drifter = 3 }
export const enum Mode { /** a journey of its own, round and round (npcPose.ts) */ Route = 0, /** a fly-by (trafficPass.ts) */ Pass = 1, /** a visit round the pilot (trafficRoam.ts) */ Visit = 2 }
export const enum Standing { Neutral = 0, Hostile = 1 }

/** A ship making room flies off at this thrust, up to this much extra speed, for at most this many seconds. */
const DEPART_A = 300, DEPART_V = 1_000, DEPART_S = 3.2, DEPART_FADE = 1.6, DEPART_AWAY = 25;
/** At most this many ships have a slot (are simulated, drawn, on the radar); the plan itself holds at most MAX_DEFS. */
export const TRAFFIC_CAP = 12, MAX_DEFS = 44;
/** Slots kept for the fly-bys and the visits round the pilot (they always find one). */
export const SPECIAL_SLOTS = PASS_SLOTS + LOCAL_SLOTS;
/** The station's own ships (the roster); the rest of every plan roams the system (M6 J2). */
export const MIN_DEFS = 14, MIN_ROAM = 22, MAX_ROAM = 30;
/** A ship is taken up within TRAFFIC_RANGE of the player and let go beyond TRAFFIC_LET_GO (so one on the edge does not flicker). */
export const TRAFFIC_RANGE = 150_000, TRAFFIC_LET_GO = 180_000;
/** The lane patrol's length (units). */
export const SWEEP_LEN = 24_000;
/** The widest keep-clear bubble round the player (a hauler's; npcSteer.ts keepOf by length): a ship that would come inside steers aside in good time. */
export const KEEP_CLEAR = keepOf(420);
/** Under this share of it the bubble is hard (a ship the pilot flies right at is carried along at its edge), under the second it springs. */
export const KEEP_HARD = 0.76, KEEP_SOFT = 0.95;
/** Fights are fled within this; a patrol comes to have a look at a pilot within PEEK (it does so for PEEK_S of every PEEK_EVERY seconds), as near as PEEK_AT. */
export const FEAR_REACH = 6_000, PEEK = 4_500, PEEK_S = 24, PEEK_EVERY = 70, PEEK_AT = 750;
/** At most this many dangers are minded. */
export const DANGERS = 14;
/** Seconds in which a ship taken up in plain sight grows from nothing to its size (it is never there at once), and the pilot's speed over which
 *  (cruising) no ship minds them. */
export const GROW_S = 1.5, MIND_SPEED = 600;
/** A place nearer than this to the pilot is where they are: a ship going by is bound for another. */
export const HERE = 20_000;
/** Two ships stand at least this many times their mean hull length apart (M6 J2). */
export const SEP_K = 1.2, SEP_MIN = 120;
/** The least distance two hulls of these lengths keep. */
export const sepOf = (a: number, b: number): number => SEP_MIN + SEP_K * (a + b) / 2;
/** At most this many of the plan's ships have a slot within 25k of the pilot, and with this many there the visits step back. */
export const PLAN_NEAR = 8, CROWD = 4;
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

/** What a ship of the station's roster does (trafficStation.ts); `follow`: flies the route of that roster entry in formation, `n` its place in a convoy. */
export const enum Job { Dock, Lane, Slow, Beat, Sweep, Convoy, Escort, Wing, Tug }
export interface Entry { readonly role: Role; readonly job: Job; readonly follow?: number; readonly n?: number }
export const ROSTER: readonly Entry[] = [
  { role: Role.Hauler, job: Job.Dock }, { role: Role.Shuttle, job: Job.Dock }, { role: Role.Patrol, job: Job.Beat }, { role: Role.Patrol, job: Job.Wing, follow: 2 },
  { role: Role.Hauler, job: Job.Lane }, { role: Role.Hauler, job: Job.Convoy }, { role: Role.Hauler, job: Job.Convoy, follow: 5, n: 1 }, { role: Role.Hauler, job: Job.Convoy, follow: 5, n: 2 },
  { role: Role.Patrol, job: Job.Escort, follow: 5 }, { role: Role.Patrol, job: Job.Sweep }, { role: Role.Patrol, job: Job.Wing, follow: 9 }, { role: Role.Shuttle, job: Job.Lane },
  { role: Role.Hauler, job: Job.Slow }, { role: Role.Shuttle, job: Job.Tug, follow: 12 },
];

/** How many ships a system has: richer systems have more, pirate-heavy ones fewer (wealth and piracy 0..1, the galaxy's). */
export function trafficCount(wealth: number, piracy: number): number {
  const n = Math.round(MIN_ROAM + 9 * wealth - 7 * piracy);
  return MIN_DEFS + Math.max(MIN_ROAM, Math.min(MAX_ROAM, n));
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
  /** What it can do (npcPose.ts LIMITS), its place in a formation (seconds behind, units to starboard and up; `follow` the leader's index, -1 none). */
  readonly kin: Kin; follow: number; lag: number; side: number; lift: number;
  /** What it is about, in words; the station it docks at ('' none); whether its route uses the slot. */
  centreName: string; port: string; docks: boolean;
  /** Its journey (Mode.Route), or the one laid round the pilot when its window opened (Mode.Visit). */
  route?: Route; visit?: Visit;
  /** A visit that is a lander on its way between a world's ground and the station. */
  lander?: boolean;
  /** A fly-by's line (Mode.Pass), fixed when its window opens. */
  pass?: Pass;
}

export const blankDef = (index: number, role: Role, seed: number, name: string, faction: number, factionName: string, cargo: string, mode: Mode = Mode.Route): ShipDef => ({
  index, role, mode, seed, standing: Standing.Neutral, name, faction, factionName, cargo, prompt: ('Q SCAN ' + name).slice(0, 26), promptHeld: ('SCANNING ' + name).slice(0, 26),
  kin: role as number as Kin, follow: -1, lag: 0, side: 0, lift: 0, centreName: '', port: '', docks: false,
});
/** What a ship can do. */
export const limitsOf = (d: Pick<ShipDef, 'kin'>): Limits => LIMITS[d.kin];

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

/** The ships of a system, the station's roster first, for its climate. The same for the same inputs; made once per visit. */
export function buildPlan(system: PlanSystem, station: StationDef | null, climate: Climate): ShipDef[] {
  const bodies = real(system), total = trafficCount(climate.wealth, climate.piracy), out: ShipDef[] = [];
  if (bodies.length === 0) return out;
  const tag = factionWord(climate.faction).slice(0, 3), seed = system.galaxySeed, sid = system.id, R0 = rngOf(seed, sid, 100, 0x7a5d);
  const anchor = station ? bodies.find(b => b.index === station.anchor) ?? bodies[0] : bodies[0];
  // the busiest other world: a ring or a moon, else the biggest
  const busy = [...bodies].sort((a, b) => (Number(b.ring) + Number(b.moon)) - (Number(a.ring) + Number(a.moon)) || b.radius - a.radius)[0];
  const far = busy.index === anchor.index && bodies.length > 1 ? bodies.find(b => b.index !== anchor.index)! : busy;
  // the frame the station's ships fly in; without a station, an anchorage over the first world, looking along its orbit
  let F;
  if (station) F = frameOf(station.pos, station.axis, station.up, SPINDLE_HALF, R0.next() < 0.5 ? -1 : 1);
  else { const c = v3(), o = v3(); portOf(anchor, far.index === anchor.index ? v3(anchor.pos.x * 2 + 1, 0, anchor.pos.z * 2) : far.pos, c, o); c.x += o.x * 4_000; c.y += o.y * 4_000; c.z += o.z * 4_000; const l = Math.hypot(o.x, o.z) || 1; F = frameOf(c, v3(-o.z / l, 0, o.x / l), v3(0, 1, 0), NaN, 1); }
  const place = station ? station.name : bodyName(anchor), wing: Form = { lag: 0, side: 0, lift: 0 }, wf = wingForm({ lag: 0, side: 0, lift: 0 }), docks: DockTurn[] = [];
  for (let i = 0; i < MIN_DEFS; i++) {
    const e = ROSTER[i], info = ROLES[e.role], r = rngOf(seed, sid, i, 0x7a5c), roll = (): number => r.next(), kin = e.role as number as Kin;
    let num = 1000 + Math.floor(r.next() * 9000);
    if (e.job === Job.Tug) while (variantOf(num, Role.Shuttle) !== 1) num = 1000 + (num - 999) % 9000;   // the tug's own hull
    const good = `${8 + Math.floor(r.next() * 33)} UNITS ${COMMODITIES[Math.floor(r.next() * COMMODITIES.length)]}`, people = r.next() < 0.5 ? 'CREW AND MAIL' : `${2 + Math.floor(r.next() * 9)} PASSENGERS`;
    const cargo = e.job === Job.Escort ? 'NONE - CONVOY ESCORT' : e.job === Job.Tug ? 'TUG CREW' : e.role === Role.Patrol ? 'NONE - PATROL CRAFT' : e.role === Role.Hauler ? good : people;
    const d = blankDef(i, e.role, num, `${tag}-${info.letter}${num}`, climate.factionIndex, climate.faction, cargo), dwell = pick(r, info.dwell[0], info.dwell[1]);
    d.port = station ? station.name : '';
    if (e.follow !== undefined && out[e.follow]) {
      const L = out[e.follow]; d.follow = e.follow; d.route = L.route; d.centreName = e.job === Job.Tug ? 'TOWING ' + L.name : L.centreName; d.docks = L.docks;
      if (e.job === Job.Convoy) convoyForm(e.n ?? 1, wing); else if (e.job === Job.Escort) escortForm(wing); else if (e.job === Job.Tug) tugForm(wing); else wingForm(wing);
      d.lag = wing.lag; d.side = wing.side; d.lift = wing.lift;
    } else if (e.job === Job.Dock || e.job === Job.Convoy) {
      const to = e.job === Job.Convoy ? far : e.role === Role.Shuttle ? null : anchor, conv = e.job === Job.Convoy;
      d.route = dockRoute(F, kin, roll, { out: `BOUND FOR ${to ? bodyName(to) : 'A RELAY'}`, home: `BOUND FOR ${place}` }, 0, dwell); d.docks = station !== null;
      docks.push({ route: d.route, lags: conv ? [0, CONVOY_GAP, 2 * CONVOY_GAP, 3 * CONVOY_GAP] : [0], times: conv ? 1 : e.role === Role.Shuttle ? 4 : 2, pref: conv ? 400 : e.role === Role.Shuttle ? 9 : 48, leave: e.role === Role.Shuttle });
      d.centreName = `${place} LANE`;
    } else if (e.job === Job.Lane) { d.route = laneRoute(F, kin, e.role === Role.Hauler ? 0 : 1, { on: `${bodyName(anchor)} TO ${bodyName(far)}, BY ${place}`, back: `${bodyName(far)} TO ${bodyName(anchor)}, BY ${place}` }); d.centreName = `THE ${bodyName(far)} LANE`; }
    else if (e.job === Job.Slow) { d.route = slowRoute(F, kin, `UNDER TOW PAST ${place}`); d.centreName = `UNDER TOW PAST ${place}`; }
    else if (e.job === Job.Beat) { d.route = beatRoute(F, wf.side, `ON PATROL: ${place} APPROACH`); d.centreName = `${place} APPROACH`; }
    else { d.route = sweepRoute(F, far.pos, SWEEP_LEN, (R0.next() < 0.5 ? -1 : 1) * pick(R0, 1_500, 2_600), wf.side, `ON PATROL: THE ${bodyName(far)} LANE`); d.centreName = `THE ${bodyName(far)} LANE`; }
    if (d.follow < 0 && !d.docks && e.job !== Job.Dock && e.job !== Job.Convoy) d.route!.phase = r.next() * d.route!.cycle;
    out.push(d);
  }
  scheduleSlot(docks, 1_800);
  const sites = system.pois ? placeSites({ id: system.id, bodies: system.bodies, pois: system.pois, galaxySeed: system.galaxySeed }) : [];
  roamers(out, total - MIN_DEFS, { bodies, sites, station: station ? { pos: station.pos, name: station.name } : null, extent: extentOf({ id: system.id, bodies: system.bodies, pois: system.pois ?? [], galaxySeed: system.galaxySeed }) }, climate, seed, sid);
  if (rngOf(seed, sid, 55, 0x7a5e).next() < BULK_SHARE) out[out.length - 1] = bulkFreighter(out[out.length - 1], F, rngOf(seed, sid, 56, 0x7a5e), place);
  return out;
}

/** The rare bulk freighter, in place of the plan's last ship: a landmark that goes by the station, far out and slow, now and then. */
export const BULK_SHARE = 0.22;
function bulkFreighter(old: ShipDef, F: ReturnType<typeof frameOf>, r: Rng, place: string): ShipDef {
  const num = old.seed, d: ShipDef = { ...blankDef(old.index, Role.Hauler, num, `${old.name.split('-')[0]}-H${num}`, old.faction, old.factionName, `${200 + Math.floor(r.next() * 300)} UNITS ORE`), bulk: true, kin: Kin.Bulk };
  const words = `BULK FREIGHTER PASSING ${place}`, h = -2_600 - 900 * r.next();
  const g = makeLeg({ pts: [at(F, -9_000, -15_500, h), at(F, 5_500, -7_800, h), at(F, 9_500, 7_000, h - 300), at(F, 1_000, 18_000, h)], v: BULK_SPEED, from: End.Warp, to: End.Warp, words, hid: 200 + 300 * r.next(), wide: 3 }, LIMITS[Kin.Bulk]);
  d.route = makeRoute([g]); d.route.phase = r.next() * d.route.cycle; d.centreName = words;
  return d;
}

// ------------------------------------------------------------------ where a ship is

/** The pose of a ship at clock `t`: a pure function of the definition and the clock. False when it is out of sight (docked, or away at cruise). Allocates nothing. */
export function poseAt(d: ShipDef, clock: number, out: Pose): boolean {
  if (d.mode === Mode.Pass) { if (d.pass) return passPose(d.pass, clock, out); out.state = 0; return false; }
  const r = d.mode === Mode.Visit ? d.visit!.route : d.route!;
  if (r.legs.length === 0) { out.state = 0; out.speed = 0; return false; }
  return routePose(r, d, LIMITS[d.kin], clock, out);
}

/** Where a ship is bound at clock `t`, or what it is about, in words (a cold path: the scan card). */
export function destAt(d: ShipDef, t: number): string {
  if (d.mode === Mode.Pass) return 'IN TRANSIT - PASSING THROUGH';
  if (d.mode === Mode.Visit || !d.route) return d.centreName;
  if (d.follow >= 0 && !d.docks) return d.centreName;
  const g = legAt(d.route, d.lag, t);
  return g.hidden && g.leg.to === End.Slot ? `DOCKED AT ${d.port}` : g.leg.words;
}

// ------------------------------------------------------------------ a visit's ships

/** The words a scan card shows for a ship at clock `t` and a speed. */
export interface ShipCard { name: string; body: string; lines: string[] }
export function cardOf(d: ShipDef, t: number, speed: number): ShipCard {
  return { name: d.name, body: `${ROLES[d.role].name} - ${factionWord(d.factionName)}`, lines: [`CARGO ${d.cargo}`, destAt(d, t), `SPEED ${Math.round(speed)}`, `STANDING ${standingWord(d)}`] };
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
  /** Per slot: the thrust it is making along its nose (+ speeding up, - braking), its turn rate (radians a second, + to port), what it is about (npcPose.ts
   *  Act) and its streak out of (or into) cruise, 1 to 0. */
  readonly acc = new Float32Array(TRAFFIC_CAP); readonly turn = new Float32Array(TRAFFIC_CAP); readonly act = new Uint8Array(TRAFFIC_CAP); readonly warp = new Float32Array(TRAFFIC_CAP);
  /** Per slot: the bank (radians, + to port) the ship leans into its turn with; seconds since it left the slot (-1 not just launched). */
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
  /** Dangers to the ships (a fight's hostiles: foes.ts sets them each step), system coordinates, and seconds a slot's ship still flees the pilot who shot it. */
  readonly dangers = new Float64Array(3 * DANGERS); dangerN = 0;
  readonly shot = new Float32Array(TRAFFIC_CAP);
  /** Per slot: 0..1, giving way to the pilot or fleeing (its lights flash); and what drives them, eased: fear, and a patrol's interest. */
  readonly alert = new Float32Array(TRAFFIC_CAP); private readonly fear = new Float32Array(TRAFFIC_CAP); private readonly peek = new Float32Array(TRAFFIC_CAP);
  private readonly goal = v3(); private readonly goalV = v3();
  /** Per slot: the sidestep's push to starboard, eased (the lean follows it). */
  private readonly lean = new Float32Array(TRAFFIC_CAP);
  /** The next step is the first of a visit, or the pilot has been put somewhere else: the ships are there, they do not grow. */
  private fresh = true; private readonly lastP = v3();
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
  /** Per ship: the clock before which one that flew off for room is not given a slot again (P3). */
  private readonly away = new Float64Array(MAX_DEFS + SPECIAL_SLOTS);
  /** The visits round the pilot (trafficRoam.ts): the first of their defs, and what they know of the system to choose a role. */
  private localFirst = 0; private bodies: readonly Body[] = []; private siteList: readonly Site[] = [];
  /** Where the pilot is (trafficPlace.ts): how many ships belong there, and how much of the orbit's traffic is in sight, eased. */
  private ctx: PlaceCtx = { bodies: [], sites: [], station: null, piracy: 0 }; private portName = '';
  readonly where = newWhere(); veil = 1;
  /** The active world's moon (system coordinates; r 0: none): the page sets it each frame. */
  readonly moon = { x: 0, y: 0, z: 0, r: 0 };
  /** Per slot: the distance to the pilot at the last step (to give the nearest ships the slots). */
  private readonly slotD2 = new Float64Array(TRAFFIC_CAP);
  /** Per slot: seconds since the ship began to fly off to make room (P3; -1 none). It is let go once it is far off or DEPART_S have passed: it never just vanishes in sight. */
  readonly leaveT = new Float32Array(TRAFFIC_CAP).fill(-1);
  private crowded = false;

  get isConfigured(): boolean { return this.configured; }
  get count(): number { return this.defs.length; }
  def(slot: number): ShipDef | null { const i = this.ship[slot]; return i >= 0 ? this.defs[i] : null; }
  plan(): readonly ShipDef[] { return this.defs; }

  /** Gives the system's plan, once (the visit's ships keep their number as the pilot's trade moves the wealth). `bodies`:
   *  the system's real bodies, which hide a ship that flies inside one. */
  configure(plan: readonly ShipDef[], bodies: readonly Body[] = [], sites: readonly Site[] = [], station: Readonly<{ pos: Readonly<Vec3>; name: string }> | null = null, piracy = 0): void {
    this.dispose();
    this.ctx = { bodies, sites, station: station ? station.pos : null, piracy }; this.portName = station ? station.name : '';
    const defs = plan.slice(0, MAX_DEFS);
    this.passFirst = defs.length;
    if (defs.length > 0) {
      // the fly-bys: two more ships of the system's faction, their role and line set when each window opens
      const d0 = defs[0];
      let sd = 0x5bd1e995; for (const d of defs) sd = Math.imul(sd ^ d.seed, 0x01000193);
      this.passSeed = sd; this.passTag = d0.name.split('-')[0];
      for (let j = 0; j < PASS_SLOTS; j++) {
        const d = blankDef(defs.length, Role.Shuttle, 0, '', d0.faction, d0.factionName, '', Mode.Pass);
        d.pass = newPass(); defs.push(d);
      }
      this.localFirst = defs.length;
      for (let j = 0; j < LOCAL_SLOTS; j++) {
        const d = blankDef(defs.length, Role.Shuttle, 0, '', d0.faction, d0.factionName, '', Mode.Visit);
        d.visit = newVisit(); defs.push(d);
      }
      this.bodies = bodies.filter(b => b.rogue === undefined); this.siteList = sites;
    }
    this.defs = defs; this.configured = true;
    this.hide = bodies.map(b => ({ pos: b.pos, r: b.radius * 1.2 }));
  }

  /** Lets go of every ship (a jump, a new voyage). */
  dispose(): void {
    this.crowded = false; this.fresh = true;
    this.ship.fill(-1); this.leaveT.fill(-1); this.defSlot.fill(-1); this.visible.fill(0); this.used = this.shown = 0; this.neutrals.clear(); this.trails.resetAll(); this.bank.fill(0); this.launch.fill(-1);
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
    placeAt(p, this.ctx, this.moon, this.where);
    if (pilot) { this.latchPasses(t, p, pilot.vel, pilot.nose, pilot.up); this.latchLocals(t, p, pilot.vel); }
    this.used = 0; this.shown = 0;
    const pv = pilot ? pilot.vel : ZERO, mind = Math.hypot(pv.x, pv.y, pv.z) <= MIND_SPEED;
    if (Math.hypot(p.x - this.lastP.x, p.y - this.lastP.y, p.z - this.lastP.z) > 3_000 && mind) this.fresh = true;
    this.lastP.x = p.x; this.lastP.y = p.y; this.lastP.z = p.z;
    this.veil = this.fresh ? this.where.veil : this.veil + (this.where.veil - this.veil) * (1 - Math.exp(-1.5 * dt));
    this.givePlanSlots(t, p, near, pilot ? pilot.nose : null);
    // a crowd round the pilot (a station's lanes: 4 or more of the plan's ships within 25k) is enough: the visits step back until it thins
    let planNear = 0;
    for (let s = 0; s < TRAFFIC_CAP; s++) if (this.ship[s] >= 0 && this.ship[s] < this.passFirst && this.slotD2[s] < SHOW_FAR * SHOW_FAR) planNear++;
    if (planNear >= CROWD) this.crowded = true; else if (planNear <= 1) this.crowded = false;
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
        if (i >= this.localFirst) { let free = 0, due = 0; for (let s = 0; s < TRAFFIC_CAP; s++) if (this.ship[s] < 0) free++; for (let j = 0; j < PASS_SLOTS; j++) if (this.defSlot[this.passFirst + j] < 0) due++; if (free <= due) continue; }   // the fly-bys' slots are kept for them
        for (let s = 0; s < TRAFFIC_CAP; s++) if (this.ship[s] < 0) { k = s; break; }
        if (k < 0) continue;   // the cap: no free slot
        this.take(i, k, pose);
      } else if (d2 > far) { this.defSlot[i] = -1; this.ship[k] = -1; this.visible[k] = 0; this.name[k] = ''; this.trails.reset(k); continue; }
      this.used++; this.slotD2[k] = d2;
      const o = this.off[k], sys = this.sys[k], ov = this.offV[k], v = this.vel[k];
      this.aside(k, pose, live, p, pv, mind, dt);
      if (!live && this.leaveT[k] < 0) { set(o, 0, 0, 0); set(ov, 0, 0, 0); set(this.push[k], 0, 0, 0); }   // out of sight: it comes back on its way, not sliding onto it
      sys.x = pose.x + o.x; sys.y = pose.y + o.y; sys.z = pose.z + o.z;
      // whatever the sidesteps, no ship is ever well inside the pilot's bubble: one flown right at is carried along at its edge
      if (mind && !d.bulk) {
        const hard = KEEP_HARD * keepOf(this.len[k]), rx = sys.x - p.x, ry = sys.y - p.y, rz = sys.z - p.z, rl = Math.hypot(rx, ry, rz);
        if (rl < hard && rl > 1e-6) {
          const nx = rx / rl, ny = ry / rl, nz = rz / rl, more = hard - rl;
          sys.x += nx * more; sys.y += ny * more; sys.z += nz * more; set(o, sys.x - pose.x, sys.y - pose.y, sys.z - pose.z);
          const g = (pv.x - pose.fx * pose.speed - ov.x) * nx + (pv.y - pose.fy * pose.speed - ov.y) * ny + (pv.z - pose.fz * pose.speed - ov.z) * nz;
          if (g > 0) { ov.x += nx * g; ov.y += ny * g; ov.z += nz * g; }
        }
      }
      set(v, pose.fx * pose.speed + ov.x, pose.fy * pose.speed + ov.y, pose.fz * pose.speed + ov.z);
      // the nose along the way it really goes: its way's velocity and the sidestep's together (one at rest keeps its own and slides on its thrusters)
      const fw = this.fwd[k], step = Math.min(dt, 0.25), still = Math.max(0, 60 - Math.hypot(v.x, v.y, v.z)), hx = v.x + pose.fx * still, hy = v.y + pose.fy * still, hz = v.z + pose.fz * still, hl = Math.hypot(hx, hy, hz);
      if (this.visible[k] === 0) set(fw, pose.fx, pose.fy, pose.fz);   // out of sight (docked, at cruise): it comes back as its way lies
      else if (hl > 20) turnTo(fw, hx / hl, hy / hl, hz / hl, 1e3, NOSE_MOST, step);
      carryUp(this.upv[k], fw, 1.2, step);
      this.speed[k] = pose.speed; this.state[k] = pose.state; this.launch[k] = pose.launch; this.act[k] = pose.act; this.warp[k] = pose.warp;
      if (this.grow[k] < 1) this.grow[k] = Math.min(1, this.grow[k] + dt / GROW_S);
      { const g = this.grow[k]; this.fade[k] = pose.fade * g * g * (3 - 2 * g); }
      if (this.leaveT[k] >= 0) { const u = Math.min(1, Math.max(0, (DEPART_S - this.leaveT[k]) / DEPART_FADE)); this.fade[k] *= u * u * (3 - 2 * u); }   // it dwindles as it goes
      // the lean: the way's own (npcPose.ts, begun before the turn) and the sidestep's, from the sideways push it is making
      const po = this.push[k], fh = Math.hypot(fw.x, fw.z) || 1, side = this.lean[k] += ((-fw.z * po.x + fw.x * po.z) / fh - this.lean[k]) * (1 - Math.exp(-2.5 * step));
      this.bank[k] = bankOf(-side + BANK_G * Math.tan(pose.bank)); this.acc[k] = pose.acc + po.x * fw.x + po.y * fw.y + po.z * fw.z; this.turn[k] = pose.turn - side / Math.max(60, hl);
      // low over a world the orbit's traffic is out of sight; far off, a ship whose light would not move against the sky is lost in the distance
      if (d.lander) { if (this.warp[k] > 0) for (let h = 0; h < this.hide.length; h++) { const b = this.hide[h]; if (Math.hypot(sys.x - b.pos.x, sys.y - b.pos.y, sys.z - b.pos.z) < 1.17 * b.r) this.warp[k] = 0; } }   // (no streak at the low end)
      else this.fade[k] *= this.veil;
      this.fade[k] *= movesAt(sys.x - p.x, sys.y - p.y, sys.z - p.z, v, d.bulk ? BULK_K : ROLE_K[d.role]);
      let vis = live && (d.lander || this.veil > 0.02) ? 1 : 0;
      if (vis && !d.lander) for (let h = 0; h < this.hide.length; h++) {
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

  /** A ship giving up its slot flies off (P3): it speeds up along its heading, bent a little away from the pilot, for DEPART_S seconds or until it is a speck, then the slot is let go. */
  private depart(k: number, pose: Pose, p: Readonly<Vec3>, dt: number): void {
    const o = this.off[k], ov = this.offV[k], a = this.push[k], t = this.leaveT[k] += dt;
    let rx = pose.x + o.x - p.x, ry = pose.y + o.y - p.y, rz = pose.z + o.z - p.z; const rl = Math.hypot(rx, ry, rz) || 1; rx /= rl; ry /= rl; rz /= rl;
    let dx = pose.fx + 0.2 * rx, dy = pose.fy + 0.2 * ry, dz = pose.fz + 0.2 * rz; const dl = Math.hypot(dx, dy, dz) || 1; dx /= dl; dy /= dl; dz /= dl;
    const sp = Math.hypot(ov.x, ov.y, ov.z), g = sp < DEPART_V ? DEPART_A * dt : 0;
    ov.x += dx * g; ov.y += dy * g; ov.z += dz * g;
    o.x += ov.x * dt; o.y += ov.y * dt; o.z += ov.z * dt; set(a, 0, 0, 0);
    this.fear[k] = 0; this.alert[k] = Math.min(1, t * 2);   // its lights flash as it goes
  }

  /** The reaction layer (P2; npcSteer.ts): steers slot `k` off its way and back. It gives way to the pilot and to the ships in lower slots by a push
   *  that begins well before they meet; flees a fight (a patrol goes toward it instead) and a pilot who shot it; a patrol now and then comes over for a
   *  look at the pilot; a formation's ships follow their leader's sidestep. The sidestep is a velocity that changes little by little, never more than
   *  the kind can do, and a spring brings the ship back onto its way. */
  private aside(k: number, pose: Pose, live: boolean, p: Readonly<Vec3>, pv: Readonly<Vec3>, mind: boolean, dt: number): void {
    const d = this.defs[this.ship[k]], react = REACT[d.kin];
    if (this.leaveT[k] >= 0) { this.depart(k, pose, p, dt); return; }
    if (react === 0) return;   // a bulk freighter holds its course; the rest keep out of its way
    const o = this.off[k], ov = this.offV[k], a = this.push[k], w = this.want, G = this.goal, GV = this.goalV, span = Math.min(dt, 1), n = Math.max(1, Math.ceil(span / 0.034)), h = span / n;
    // the side it takes when it would meet something head on: its own starboard, level
    const sl = Math.hypot(pose.fx, pose.fz), sx = sl > 1e-3 ? -pose.fz / sl : 1, sz = sl > 1e-3 ? pose.fx / sl : 0, own = this.len[k], keep = keepOf(own), free = 1 - pose.lane;
    // the nearest danger, and how much it minds it
    const patrol = d.role === Role.Patrol;
    let dx = 0, dy = 0, dz = 0, dd = Infinity;
    if (live) {
      for (let q = 0; q < this.dangerN; q++) { const x = pose.x + o.x - this.dangers[3 * q], y = pose.y + o.y - this.dangers[3 * q + 1], z = pose.z + o.z - this.dangers[3 * q + 2], r = Math.sqrt(x * x + y * y + z * z); if (r < dd) { dd = r; dx = x; dy = y; dz = z; } }
      if (this.shot[k] > 0) { this.shot[k] -= dt; dx = pose.x + o.x - p.x; dy = pose.y + o.y - p.y; dz = pose.z + o.z - p.z; dd = Math.min(1_500, Math.sqrt(dx * dx + dy * dy + dz * dz)); }
    }
    const scare = dd < FEAR_REACH ? fearOf(dd, FEAR_REACH) * free : 0; this.fear[k] += (scare - this.fear[k]) * (1 - Math.exp(-1.2 * span));
    // where the spring brings it: its way; for a formation's ship its leader's sidestep; for a patrol with an eye on somebody, over toward them
    set(G, 0, 0, 0); set(GV, 0, 0, 0);
    const ls = d.follow >= 0 ? this.defSlot[d.follow] : -1, led = ls >= 0 && this.visible[ls] === 1 && this.leaveT[ls] < 0;
    let kp = 0.09, kd = 0.6, most = 1.5 * react;
    if (led) { const lo = this.off[ls], lv = this.offV[ls]; set(G, lo.x, lo.y, lo.z); set(GV, lv.x, lv.y, lv.z); kp = 0.64; kd = 1.6; most = 1.4 * react; }
    else if (patrol && live) {
      const px = p.x - pose.x, py = p.y - pose.y, pz = p.z - pose.z, pd = Math.hypot(px, py, pz) || 1, fight = scare > 0;
      const on = fight || (mind && pd < PEEK && (this.clock + (d.seed % 97) * 0.72) % PEEK_EVERY < PEEK_S) ? 1 : 0;
      this.peek[k] += (on - this.peek[k]) * (1 - Math.exp(-0.5 * span));
      if (this.peek[k] > 0.01) {
        const x = fight ? -dx : px, y = fight ? -dy : py, z = fight ? -dz : pz, r = Math.hypot(x, y, z) || 1, go = Math.min(1_600, Math.max(0, r - PEEK_AT)) * this.peek[k] / r;
        set(G, x * go, y * go, z * go); most = 0.45 * react;
      }
    }
    let give = 0;
    for (let q = 0; q < n; q++) {
      const x = pose.x + o.x, y = pose.y + o.y, z = pose.z + o.z, u = pose.fx * pose.speed + ov.x, v = pose.fy * pose.speed + ov.y, e = pose.fz * pose.speed + ov.z;
      set(w, 0, 0, 0);
      if (live) {
        for (let s = 0; s < k; s++) {
          const j = this.ship[s];
          if (j < 0 || !this.visible[s] || this.leaveT[s] >= 0 || (d.route !== undefined && this.defs[j].route === d.route)) continue;   // (its own formation keeps its places)
          const b = this.sys[s], c = this.vel[s];
          pushAside(x - b.x, y - b.y, z - b.z, u - c.x, v - c.y, e - c.z, sepOf(own, this.len[s]), sx, 0, sz, w);
        }
        const m = Math.hypot(w.x, w.y, w.z), cut = free * (m > react / 2 ? react / 2 / m : 1);
        w.x *= cut; w.y *= cut; w.z *= cut;   // in the slot's lane it keeps to the line
        if (mind) {
          const m0 = Math.hypot(w.x, w.y, w.z), wx = w.x, wy = w.y, wz = w.z;
          pushAside(x - p.x, y - p.y, z - p.z, u - pv.x, v - pv.y, e - pv.z, keep, sx, 0, sz, w, 1.8);
          give = Math.max(give, Math.min(1, (Math.hypot(w.x, w.y, w.z) - m0) / (0.25 * react)));
          // round the pilot, not stopping short of them: what would hold it back goes into the side it takes
          const hold = (w.x - wx) * pose.fx + (w.y - wy) * pose.fy + (w.z - wz) * pose.fz;
          if (hold < 0) { const g = -0.85 * hold, rx = x - p.x, rz = z - p.z, sd = rx * sx + rz * sz < -0.1 * keep ? -g : g; w.x += pose.fx * g + sx * sd; w.y += pose.fy * g; w.z += pose.fz * g + sz * sd; }
        }
        if (!patrol && this.fear[k] > 0.01) flee(dx, dy, dz, Math.hypot(dx, dy, dz), 0.7 * react * this.fear[k], w);
      }
      const m = Math.hypot(w.x, w.y, w.z), cut = m > react ? react / m : 1, f = 1 - Math.exp(-PUSH.ease * h);
      a.x += (w.x * cut - a.x) * f; a.y += (w.y * cut - a.y) * f; a.z += (w.z * cut - a.z) * f;
      // the spring back lets go while it flees or gives way
      set(w, a.x, a.y, a.z);
      spring(o.x - G.x, o.y - G.y, o.z - G.z, ov.x - GV.x, ov.y - GV.y, ov.z - GV.z, (kp + 0.12 * pose.lane) * (1 - 0.85 * Math.max(patrol ? 0 : this.fear[k], this.alert[k])), kd * (led ? 1 : 1 - 0.6 * this.alert[k]) + 0.4 * pose.lane, most, w);
      ov.x += w.x * h; ov.y += w.y * h; ov.z += w.z * h;
      if (live && mind) {   // the bubble's own spring, for what the push could not hold off
        const rx = x - p.x, ry = y - p.y, rz = z - p.z, r = Math.hypot(rx, ry, rz) || 1, deep = KEEP_SOFT * keep - r;
        if (deep > 0) {
          const inward = -((u - pv.x) * rx + (v - pv.y) * ry + (e - pv.z) * rz) / r, g = (1.5 * deep + (inward > 0 ? 3 * inward * Math.min(1, deep / 80) : 0)) * h / r;
          ov.x += rx * g; ov.y += ry * g; ov.z += rz * g; give = 1;
        }
      }
      o.x += ov.x * h; o.y += ov.y * h; o.z += ov.z * h;
    }
    const want = Math.max(give, patrol ? 0 : Math.min(1, 2 * this.fear[k]));
    this.alert[k] += (want - this.alert[k]) * (1 - Math.exp(-(want > this.alert[k] ? 4 : 0.8) * span));
  }

  private take(i: number, k: number, pose: Pose): void {
    const d = this.defs[i];
    this.defSlot[i] = k; this.ship[k] = i; this.leaveT[k] = -1; this.name[k] = d.name; this.role[k] = d.role; this.len[k] = hullOf(d);
    set(this.off[k], 0, 0, 0); set(this.offV[k], 0, 0, 0); set(this.push[k], 0, 0, 0); this.trails.reset(k); this.bank[k] = this.lean[k] = 0; this.alert[k] = this.fear[k] = this.peek[k] = this.shot[k] = 0;
    set(this.fwd[k], pose.fx, pose.fy, pose.fz); levelUp(this.upv[k], this.fwd[k]);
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
    set(this.off[k], x - pose.x, y - pose.y, z - pose.z); set(this.fwd[k], f.x, f.y, f.z); set(this.upv[k], up.x, up.y, up.z);
    this.grow[k] = 1; this.slotD2[k] = (x - this.lastP.x) ** 2 + (y - this.lastP.y) ** 2 + (z - this.lastP.z) ** 2;
    return true;
  }

  private release(k: number): void {
    const i = this.ship[k]; if (i >= 0) this.defSlot[i] = -1;
    this.ship[k] = -1; this.leaveT[k] = -1; this.visible[k] = 0; this.name[k] = ''; this.trails.reset(k);
  }

  /** The plan's ships take the slots the specials leave, the nearest to the pilot first; when they are full a ship nearer than the
   *  farthest held one (by half as far again, and the held one beyond SHOW_FAR) takes its place. A few moves a step. */
  private givePlanSlots(t: number, p: Readonly<Vec3>, near: number, nose: Readonly<Vec3> | null): void {
    // in a crowd the visits step back, and their slots are the plan's
    for (let s = 0; s < TRAFFIC_CAP; s++) if (this.leaveT[s] >= 0 && this.ship[s] >= 0 && this.leaveT[s] > DEPART_S) { this.away[this.ship[s]] = t + DEPART_AWAY; this.release(s); }   // it has flown off
    const room = TRAFFIC_CAP - (this.crowded ? PASS_SLOTS : SPECIAL_SLOTS), dens = DENSITY[this.where.place].near, most = this.where.place === Place.Station && this.crowded ? dens + LOCAL_SLOTS : dens, pose = this.pose2;
    if (most === 0) return;   // low over a world: none
    for (let round = 0; round < 6; round++) {
      let held = 0, far = -1, fd = -1, back = -1, bk = -1;
      for (let s = 0; s < TRAFFIC_CAP; s++) { const i = this.ship[s]; if (i >= 0 && i < this.passFirst) { held++; if (this.slotD2[s] > fd) { fd = this.slotD2[s]; far = s; }
        // the farthest of those well behind the pilot's back: it can go unseen
        if (nose && this.leaveT[s] < 0 && this.slotD2[s] > bk && this.slotD2[s] < SHOW_FAR * SHOW_FAR) { const q = this.sys[s]; if ((q.x - p.x) * nose.x + (q.y - p.y) * nose.y + (q.z - p.z) * nose.z < -0.2 * Math.sqrt(this.slotD2[s])) { bk = this.slotD2[s]; back = s; } } } }
      if (held > room && fd > MESH_FAR * MESH_FAR) { this.release(far); continue; }   // the crowd has thinned: the visits' slots go back
      let best = -1, bd = near;
      for (let i = 0; i < this.passFirst; i++) {
        if (this.taken[i] || this.defSlot[i] >= 0 || this.away[i] > t) continue;
        if (!poseAt(this.defs[i], t, pose)) continue;   // docked or out of the system: no slot yet
        const dx = pose.x - p.x, dy = pose.y - p.y, dz = pose.z - p.z, d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < bd) { bd = d2; best = i; }
      }
      if (best < 0) return;
      // at most PLAN_NEAR of the plan's ships within 25k of the pilot (a station's lanes are not the whole sky)
      if (bd < SHOW_FAR * SHOW_FAR) { let nh = 0; for (let s = 0; s < TRAFFIC_CAP; s++) if (this.ship[s] >= 0 && this.ship[s] < this.passFirst && this.slotD2[s] < SHOW_FAR * SHOW_FAR && this.leaveT[s] < 0) nh++; if (nh >= most) { if (back < 0 || bd * 1.5 > bk) return; this.leaveT[back] = 0; continue; } }
      let k = -1;
      if (held < room) { for (let s = 0; s < TRAFFIC_CAP; s++) if (this.ship[s] < 0) { k = s; break; } }
      else if (far >= 0 && fd > MESH_FAR * MESH_FAR && bd * 2.25 < fd) { k = far; this.release(far); }
      else if (back >= 0 && bd * 1.5 < bk) { this.leaveT[back] = 0; continue; }   // the one behind the pilot's back flies off; the nearer one takes its slot when it is gone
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
      if (ps.on && (hp(this.passSeed, n, 12) >= DENSITY[this.where.place].pass || !this.clear(ps.c, ps.dir, ps.v * PASS_HALF))) ps.on = false;   // as many as belong here, and none through a world or the station
      const w = d as { role: Role; kin: Kin; seed: number; name: string; cargo: string; prompt: string; promptHeld: string };
      w.role = role; w.kin = role as number as Kin; w.seed = num; w.name = `${this.passTag}-${ROLES[role].letter}${num}`;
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
      const i = this.localFirst + j, d = this.defs[i], w = d.visit!, n = localWindow(t, this.passSeed, j);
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
      let role: Role, speed: number;
      const r1 = h(1), r2 = h(2), wh = this.where, st = this.ctx.station, wd = d as { role: Role; kin: Kin; seed: number; name: string; cargo: string; prompt: string; promptHeld: string; centreName: string; lander?: boolean };
      w.id = n; w.route.t0 = localStart(n, j, seed); w.route.legs = []; wd.lander = false;
      const b0 = wh.low >= 0 ? this.ctx.bodies[wh.low] : null;
      let words = '';
      if (wh.place === Place.Surface) {   // low over a world: now and then a lander between its ground and the station over it, nothing else
        if (j !== 0 || !b0 || b0.kind === 'gas' || b0.rogue !== undefined || !st || h(6) >= LANDER_SHARE || Math.hypot(st.x - b0.pos.x, st.y - b0.pos.y, st.z - b0.pos.z) > LANDER_REACH || t - w.route.t0 > 10) { this.dropVisit(i); continue; }
        role = Role.Shuttle; const up = r1 < 0.5, l = LIMITS[Kin.Shuttle];
        words = up ? `LANDER, CLIMBING TO ${this.portName}` : `LANDER, DOWN FROM ${this.portName}`;
        w.route.legs = [landerRoute(b0, CEIL, p, st, up, r2 < 0.5 ? -1 : 1, 900 + 900 * h(3), 0.85 * l.vMax, l, words)]; wd.lander = true;
      } else {
        if (h(6) >= DENSITY[wh.place].visit) { this.dropVisit(i); continue; }
        switch (kind) {
          case 0: if (r1 < 0.7) { role = Role.Drifter; speed = 0.45; } else { role = Role.Hauler; speed = 0.7; } break;
          case 1: case 2: if (r1 < 0.6) { role = Role.Hauler; speed = 0.72; } else { role = Role.Shuttle; speed = 0.8; } break;
          case 3: if (r1 < 0.6) { role = Role.Shuttle; speed = 0.8; } else { role = Role.Patrol; speed = 0.7; } break;
          case 4: if (r1 < 0.4) { role = Role.Patrol; speed = 0.6; } else if (r1 < 0.75) { role = Role.Drifter; speed = 0.5; } else { role = Role.Shuttle; speed = 0.8; } break;
          case 5: role = Role.Shuttle; speed = 0.85; break;
          default: role = r1 < 0.3 ? Role.Hauler : r1 < 0.6 ? Role.Shuttle : r1 < 0.8 ? Role.Patrol : Role.Drifter; speed = 0.8;
        }
        const top = LIMITS[role as number as Kin].vMax;
        words = this.layLane(w, h, t, p, vel, Math.min(top, speed * (0.9 + 0.25 * r2) * top), LIMITS[role as number as Kin]);
        if (words === '') { this.dropVisit(i); continue; }
      }
      const num = 1000 + Math.floor(h(4) * 9000), nm = `${this.passTag}-${ROLES[role].letter}${num}`;
      wd.role = role; wd.kin = role as number as Kin; wd.seed = num; wd.name = nm; wd.centreName = words;
      wd.cargo = role === Role.Patrol ? 'NONE - PATROL CRAFT' : role === Role.Shuttle ? 'CREW AND MAIL' : role === Role.Drifter ? 'EMPTY' : `${8 + Math.floor(h(5) * 33)} UNITS ${COMMODITIES[Math.floor(h(6) * COMMODITIES.length)]}`;
      wd.prompt = ('Q SCAN ' + nm).slice(0, 26); wd.promptHeld = ('SCANNING ' + nm).slice(0, 26);
      this.taken[i] = 0;
      const k = this.defSlot[i];
      if (k >= 0) this.release(k);
    }
  }

  private dropVisit(i: number): void { this.taken[i] = 0; const k = this.defSlot[i]; if (k >= 0) this.release(k); }

  /** Lays a visit's way (P2b): a ship on its way from one place to another, that happens to go by the pilot. It flies along the line to the nearest place there is
   *  (the station, a gate or site, a world's approaches), or, where the pilot is at that place, on toward another; one long gentle curve, 1.8 to 4.5k off to the
   *  side. Gives what it is about, in words; '' when there is no clear way or the pilot is cruising. */
  private layLane(w: Visit, h: (k: number) => number, t: number, p: Readonly<Vec3>, vel: Readonly<Vec3>, speed: number, l: Limits): string {
    const vp = Math.hypot(vel.x, vel.y, vel.z); if (vp > MIND_SPEED) return '';
    let best = Infinity, tx = 0, ty = 0, tz = 0, name = '';
    const offer = (q: Readonly<Vec3>, out: number, say: string): void => { const d = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z) - out; if (d > HERE && d < best) { best = d; tx = q.x; ty = q.y; tz = q.z; name = say; } };
    if (this.ctx.station) offer(this.ctx.station, 0, this.portName);
    for (const s of this.siteList) if (s.kind === Poi.Wormhole) offer(s.pos, 0, 'THE WORMHOLE'); else if (s.kind === Poi.OreBelt) offer(s.pos, 0, 'THE ORE BELT');
    for (const b of this.bodies) offer(b.pos, keepOut(b), bodyName(b));
    if (name === '') return '';
    const m = vp > 40 ? Math.max(0, w.route.t0 + LOCAL_LIFE / 2 - t) : 0, cx = p.x + vel.x * m, cy = p.y + vel.y * m, cz = p.z + vel.z * m;
    const to = h(7) < 0.5 ? 1 : -1, dl = Math.hypot(tx - cx, ty - cy, tz - cz) || 1, dx = (tx - cx) / dl * to, dy = (ty - cy) / dl * to, dz = (tz - cz) / dl * to, hl = Math.hypot(dx, dz) || 1;
    const half = Math.min(9_500, 0.43 * speed * LOCAL_LIFE), first = h(8) < 0.5 ? -1 : 1, aside = 1_800 + 2_700 * h(9), lift = (h(10) - 0.5) * 1_600;
    const at = (a: number, o: number, y: number): Vec3 => v3(cx + dx * a - dz / hl * o, cy + dy * a + y, cz + dz * a + dx / hl * o);
    for (let q = 0; q < 2; q++) {
      const g = q === 0 ? first : -first, pts = [at(-half, g * (aside + 1_500), lift + 300), at(0, g * aside, lift), at(half, g * (aside + 1_500), lift + 200)];
      if (!clearWay(pts[0], pts[1], this.ctx, this.moon) || !clearWay(pts[1], pts[2], this.ctx, this.moon)) continue;
      const words = to > 0 ? `BOUND FOR ${name}` : `OUTBOUND FROM ${name}`;
      w.route.legs = [makeLeg({ pts, v: speed, from: End.Warp, to: End.Warp, words, wide: 6 }, l)];
      return words;
    }
    return '';
  }
  /** Whether the fly-by's line, `half` either way of `c` along `d`, keeps clear of the worlds and the station. */
  private clear(c: Readonly<Vec3>, d: Readonly<Vec3>, half: number): boolean {
    return clearWay({ x: c.x - d.x * half, y: c.y - d.y * half, z: c.z - d.z * half }, { x: c.x + d.x * half, y: c.y + d.y * half, z: c.z + d.z * half }, this.ctx, this.moon);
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

/** About how wide a ship of size factor 1 is drawn between 5 and 15k (radians): how fast it grows or shrinks as it comes or goes counts as moving too. */
const SEEN_WIDE = 0.04;
/** 0..1: how much a ship at (x, y, z) from the pilot moves across the view with its velocity `v`, or grows in it (`k`: its role's size factor): from 5k out one that comes nearly straight on or goes
 *  straight away (under a cell in some ten seconds) is left out, little by little, and shows again as its way turns. */
export const FAR_FROM = 5_000, FAR_FULL = 7_000, MOVE_NONE = 9e-4, MOVE_FULL = 1.5e-3;
export function movesAt(x: number, y: number, z: number, v: Readonly<Vec3>, k: number): number {
  const d = Math.sqrt(x * x + y * y + z * z); if (d <= FAR_FROM) return 1;
  const r = (v.x * x + v.y * y + v.z * z) / d, w = Math.max(Math.sqrt(Math.max(0, v.x * v.x + v.y * v.y + v.z * v.z - r * r)), Math.abs(r) * SEEN_WIDE * k) / d;
  const a = Math.min(1, (d - FAR_FROM) / (FAR_FULL - FAR_FROM)), u = Math.min(1, Math.max(0, (w - MOVE_NONE) / (MOVE_FULL - MOVE_NONE)));
  return 1 - a * (1 - u * u * (3 - 2 * u));
}
/** The fastest a nose comes round (radians a second), whatever pushed the ship. */
const NOSE_MOST = 0.9;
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
