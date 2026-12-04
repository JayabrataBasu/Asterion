/** Travel timing without a browser (M5b F1): a bot flies the real flight rules (SystemFlight, the station's approach
 *  rules) from far out to the dock, and across a hop between two bodies. For the tests and the timing printout. */
import { Approach, aimAt } from './approach';
import { Controls } from './controls';
import type { Input } from './flight';
import { type Vec3, cross, len, norm, qFromBasis, sub, v3 } from './math';
import { PACE, TRAVEL_PACE } from './shipMods';
import { placeAtStart } from './session';
import { DOCK_TIME, Station, stationOf } from './stations';
import { makeSystem } from './system';
import { type FlightHooks, SystemFlight } from './systemFlight';

const STEP = 1 / 60;
export interface ApproachResult {
  /** Seconds until the dock prompt allowed E (plus the glide, DOCK_TIME, when `docked`). */
  seconds: number; docked: boolean;
  /** Seconds at which cruise ended (0: never on) and the distance from the station then. */
  cruiseEnd: number; dropDistance: number;
  /** Speed at the end, and the nearest the ship came to the station's centre. */
  speed: number; nearest: number;
  /** The assist's last state (when flown with it). */
  state: string;
}

export interface ApproachOpts {
  from: number; cruise: boolean;
  /** The start is this side of the station: 1 in front of the bay (default), -1 behind it. */
  side?: 1 | -1;
  /** Fly with the approach assist (X held from the start). */
  assist?: boolean; boost?: boolean; limit?: number;
  /** The pace the flight runs at (default: the game's travel pace; 1: as before M5b). */
  pace?: number;
  /** Called each step with the live input, before the step (a test's own pilot, e.g. the assist). Returning true: it flew. */
  pilot?(input: Input, ctx: { station: Station; ship: SystemFlight['session']['ship']; t: number }): boolean;
}

/** The nearest body's index to a system position. */
function nearestIndex(bodies: readonly { pos: Readonly<Vec3> }[], pos: Vec3): number {
  let best = 0, bd = Infinity;
  bodies.forEach((b, i) => { const d = len(sub(v3(), b.pos, pos)); if (d < bd) { bd = d; best = i; } });
  return best;
}

/** A bot flies from `from` units out, in front of the station's bay, nose to it, at rest, to where E docks. */
export function approachStation(opts: ApproachOpts): ApproachResult {
  const was = PACE.k;
  PACE.k = opts.pace ?? TRAVEL_PACE;
  try { return approach(opts); } finally { PACE.k = was; }
}

function approach(opts: ApproachOpts): ApproachResult {
  const system = makeSystem(), def = stationOf(system)!;
  const st = new Station(def); st.enabled = true;
  const side = opts.side ?? 1, assist = new Approach();
  const start = v3(def.pos.x + def.axis.x * opts.from * side, def.pos.y + def.axis.y * opts.from * side, def.pos.z + def.axis.z * opts.from * side);
  const hooks: FlightHooks = { afterStep: () => st.afterStep(flight.session.ship) };
  const flight = new SystemFlight(system, nearestIndex(system.bodies, start), undefined, hooks);
  const controls = new Controls(); controls.resume();
  const ship = flight.session.ship;
  const o = flight.origin;
  ship.pos.x = start.x - o.x; ship.pos.y = start.y - o.y; ship.pos.z = start.z - o.z;
  Object.assign(ship.prevPos, ship.pos);
  st.look(o);
  const back = norm(v3(), sub(v3(), ship.pos, st.rel)), up = Math.abs(back.y) < 0.9 ? v3(0, 1, 0) : v3(1, 0, 0);
  const right = norm(v3(), cross(v3(), up, back));
  Object.assign(ship.q, qFromBasis(right, cross(v3(), back, right), back)); Object.assign(ship.prevQ, ship.q);
  flight.session.moved();

  const limit = opts.limit ?? 900;
  const r: ApproachResult = { seconds: 0, docked: false, cruiseEnd: 0, dropDistance: 0, speed: 0, nearest: Infinity, state: '' };
  let t = 0, wasCruising = false, first = true;
  // the bot's own input is written in the step's hook: Controls holds no keys
  hooks.beforeStep = (_s, i) => {
    st.look(flight.origin);
    st.update(ship.pos, ship.vel, ship.cruising, false);
    i.cruise = false; i.thrust = false; i.brake = false; i.boost = false; i.roll = 0; i.strafeX = 0; i.strafeY = 0;
    if (opts.pilot?.(i, { station: st, ship, t })) return;
    if (opts.assist && assist.step(true, false, ship, st.rel, def.axis, i)) return;
    const toSt = sub(v3(), st.rel, ship.pos);
    const cos = aimAt(i, ship.q, toSt);
    if (first && opts.cruise) { i.cruise = true; first = false; }
    const d = st.distance, speed = len(ship.vel);
    if (ship.cruising) return;
    const want = d > 12_000 ? 1e9 : Math.max(60, Math.min(150, (d - 3_600) * 0.12 + 60));
    if (cos > 0.9 && speed < want) { i.thrust = true; i.boost = !!opts.boost && d > 15_000; }
    else if (speed > want * 1.05) i.brake = true;
  };
  while (t < limit) {
    flight.session.advance(STEP, controls);
    t += STEP;
    st.look(flight.origin);
    st.update(ship.pos, ship.vel, ship.cruising, false);
    if (wasCruising && !ship.cruising && !r.cruiseEnd) { r.cruiseEnd = t; r.dropDistance = st.distance; }
    wasCruising = ship.cruising;
    r.nearest = Math.min(r.nearest, st.distance); r.state = assist.state;
    if (st.canDock) { r.docked = true; break; }
  }
  r.seconds = t + (r.docked ? DOCK_TIME : 0); r.speed = len(ship.vel);
  return r;
}


export interface HopResult {
  /** Seconds until cruise ended, and the height over body `to`'s mean radius then (units, and in its radii). */
  cruiseEnd: number; dropAlt: number; dropRadii: number;
  /** Seconds until the ship is 2 000 units over it (flown on at the pace of a W press, boosting), and the speed there. */
  arrive: number; speed: number;
}

/** Cruise from the start altitude over body `a` straight at body `b`, then straight on with W and boost to `stop` over it. */
export function hopBodies(a: number, b: number, stop = 2_000, limit = 900, pace = TRAVEL_PACE): HopResult {
  const was = PACE.k;
  PACE.k = pace;
  try { return hop(a, b, stop, limit); } finally { PACE.k = was; }
}

function hop(a: number, b: number, stop: number, limit: number): HopResult {
  const system = makeSystem(), hooks: FlightHooks = {}, flight = new SystemFlight(system, a, undefined, hooks);
  const controls = new Controls(); controls.resume();
  const ship = flight.session.ship, to = system.bodies[b], R = to.radius;
  const dir = norm(v3(), sub(v3(), to.pos, system.bodies[a].pos));
  placeAtStart(ship, flight.session.planet, dir);
  const back = v3(-dir.x, -dir.y, -dir.z), up = Math.abs(dir.y) < 0.9 ? v3(0, 1, 0) : v3(1, 0, 0);
  const right = norm(v3(), cross(v3(), up, back));
  Object.assign(ship.q, qFromBasis(right, cross(v3(), back, right), back)); Object.assign(ship.prevQ, ship.q);
  flight.session.moved();
  const r: HopResult = { cruiseEnd: 0, dropAlt: 0, dropRadii: 0, arrive: 0, speed: 0 };
  let t = 0, started = false;
  const at = v3();
  const height = (): number => Math.hypot(ship.pos.x + flight.origin.x - to.pos.x, ship.pos.y + flight.origin.y - to.pos.y, ship.pos.z + flight.origin.z - to.pos.z) - R;
  hooks.beforeStep = (_s, i) => {
    i.cruise = false; i.thrust = false; i.boost = false; i.brake = false;
    sub(at, to.pos, v3(ship.pos.x + flight.origin.x, ship.pos.y + flight.origin.y, ship.pos.z + flight.origin.z));
    aimAt(i, ship.q, at);
    if (!started) { i.cruise = true; started = true; return; }
    if (!ship.cruising) { i.thrust = true; i.boost = true; }
  };
  while (t < limit) {
    flight.session.advance(STEP, controls);
    t += STEP;
    const h = height();
    if (started && !ship.cruising && !r.cruiseEnd) { r.cruiseEnd = t; r.dropAlt = h; r.dropRadii = h / R; }
    if (r.cruiseEnd && h <= stop) { r.arrive = t; break; }
  }
  r.speed = len(ship.vel);
  return r;
}
