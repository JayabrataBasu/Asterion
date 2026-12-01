/** A free flight without a browser: the start in space, fixed 60 Hz stepping and the state to draw between steps. */
import { DT } from '../../src/sim/sim';
import type { Controls } from './controls';
import { type Input, type ShipState, type Surroundings, newShip, stepShip } from './flight';
import { type Vec3, add, addScaled, copy, cross, dot, norm, qFromBasis, qIdentity, qSlerp, v3 } from './math';
import { WREN } from '../../src/sim/ships';
import { type Planet, altitude, layoutOf, surfaceRadius } from './planet';
import { startPlaces } from './terrain/layout';

export const START_ALT = 20000;
/** Most steps one frame may run; time beyond that is dropped, so a stall cannot become a leap. */
export const MAX_STEPS = 5;
/** Slack for frame times that add up to a hair less than a step. */
const SLACK = 1e-9;

/** Places `ship` at rest START_ALT over the ground toward the unit direction `dir`, nose to the planet's centre. */
export function placeAtStart(ship: ShipState, planet: Planet, dir: Vec3): void {
  addScaled(ship.pos, planet.center, dir, surfaceRadius(planet, dir) + START_ALT);
  // up: the planet's axis seen square to the line of sight (any other axis where that vanishes)
  const axis = Math.abs(dir.y) < 0.9 ? v3(0, 1, 0) : v3(1, 0, 0);
  const up = norm(v3(), addScaled(v3(), axis, dir, -dot(axis, dir)));
  const back = norm(v3(), dir); // the nose is -Z, so +Z points away from the planet
  Object.assign(ship.q, qFromBasis(cross(v3(), up, back), up, back));
  copy(ship.prevPos, ship.pos);
  Object.assign(ship.prevQ, ship.q);
  ship.alt = START_ALT;
}

/** The default planet's start choices (URL start=, the start menu); absent: in space over the scene's focus. */
export const START_NAMES = ['orbit', 'chain', 'valley', 'coast'] as const;
export type StartName = typeof START_NAMES[number];
export function parseStart(v: string | null): StartName | null {
  return (START_NAMES as readonly string[]).includes(v ?? '') ? v as StartName : null;
}
/** The least height over the surface a low start keeps. */
export const START_CLEAR = 30;

/** Places `ship` at a start of the default planet (terrain/layout.ts startPlaces): 'orbit' in space over the
 *  chain start, nose to the centre, at rest; the others at their place, nose level along their heading, flying at
 *  the top speed. */
export function placeStart(ship: ShipState, planet: Planet, name: StartName): void {
  const st = startPlaces(layoutOf(planet));
  if (name === 'orbit') { placeAtStart(ship, planet, st.chain.dir); return; }
  const { dir, heading, alt } = st[name];
  const r = Math.max(planet.radius + alt, surfaceRadius(planet, dir) + START_CLEAR);
  addScaled(ship.pos, planet.center, dir, r);
  const right = norm(v3(), cross(v3(), heading, dir)), back = v3(-heading.x, -heading.y, -heading.z);
  Object.assign(ship.q, qFromBasis(right, cross(v3(), back, right), back));
  scaleTo(ship.vel, heading, WREN.maxSpeed);
  copy(ship.prevPos, ship.pos);
  Object.assign(ship.prevQ, ship.q);
  ship.alt = r - surfaceRadius(planet, dir);
}
function scaleTo(out: Vec3, d: Vec3, k: number): void { out.x = d.x * k; out.y = d.y * k; out.z = d.z * k; }

/** A world scene's part in a flight: what else there is to fly among, and where the flight starts. */
export interface Setup {
  near?: Surroundings;
  /** Places a new ship; absent: in space over the start direction. */
  start?(ship: ShipState): void;
  /** Each step, after the controls are read and before the ship moves (the dogfight vetoes cruise, zeroes the input
   *  while dead, and steers by the aim). */
  beforeStep?(ship: ShipState, input: Input): void;
  /** Each step, after the ship moved by `dt` (the dogfight steps its fight). */
  afterStep?(ship: ShipState, input: Readonly<Input>, dt: number): void;
  /** Each step, last, with the step counted: where the flight may be moved among other bodies (rebase). */
  between?(ship: ShipState): void;
}

export class FlightSession {
  ship = newShip();
  /** The ship as drawn: between the last two steps, by the share of a step not yet simulated. */
  readonly pos = v3(); readonly q = qIdentity();
  /** Simulated seconds at the drawn state. It never goes back. */
  time = 0;
  private acc = 0;
  private steps = 0;
  private readonly input: Input = {
    mx: 0, my: 0, thrust: false, brake: false, roll: 0, strafeX: 0, strafeY: 0, boost: false, cruise: false,
  };

  /** The other bodies there are to fly among now. */
  private near?: Surroundings;

  /** `dir`: the ground direction the start is over. */
  constructor(public planet: Planet, private readonly dir: Vec3, private readonly setup: Setup = {}) {
    this.near = setup.near;
    this.syncMoon();
    this.place();
    this.blend();
  }

  /** Back to the start in space. The level-horizon setting stays; the reticle is centred. */
  restart(controls: Controls): void {
    const level = this.ship.level;
    this.ship = newShip();
    this.ship.level = level;
    this.place();
    controls.neutral();
    this.blend();
  }

  /** Takes in `seconds` of frame time and returns the number of steps run. Paused, nothing moves. */
  advance(seconds: number, controls: Controls): number {
    if (controls.paused || !(seconds > 0)) return 0;
    this.acc += Math.min(seconds, MAX_STEPS * DT);
    let n = 0;
    while (n < MAX_STEPS && this.acc >= DT - SLACK) {
      controls.read(this.input);
      this.setup.beforeStep?.(this.ship, this.input);
      stepShip(this.ship, this.input, this.planet, DT, this.near);
      this.setup.afterStep?.(this.ship, this.input, DT);
      this.acc = Math.max(0, this.acc - DT);
      this.steps++;
      n++;
      this.setup.between?.(this.ship);
    }
    if (this.acc >= DT) this.acc %= DT;
    this.blend();
    return n;
  }

  /** The share of a step the drawn state is past the last step: 0..1. */
  get alpha(): number { return Math.min(1, this.acc / DT); }

  /** The ship was moved from outside (the dogfight's restart): draw it where it is now. */
  moved(): void { this.blend(); }

  /** The flight goes on among other bodies, in coordinates where every position is moved by `by`: nothing restarts,
   *  and velocity, turn and time stay. */
  rebase(planet: Planet, near: Surroundings | undefined, by: Readonly<Vec3>): void {
    const s = this.ship;
    this.planet = planet;
    this.near = near;
    add(s.pos, s.pos, by); add(s.prevPos, s.prevPos, by); add(this.pos, this.pos, by);
    this.syncMoon();
    const moon = near?.moon;
    moon?.place(moon.time);
    s.alt = moon ? Math.min(altitude(planet, s.pos), altitude(moon.body, s.pos)) : altitude(planet, s.pos);
  }

  /** A moon's clock is the flight's: its orbit has gone on while the flight was elsewhere, and the picture places it
   *  by the flight's time. */
  private syncMoon(): void { if (this.near?.moon) this.near.moon.time = this.steps * DT; }

  private place(): void {
    if (this.setup.start) this.setup.start(this.ship);
    else placeAtStart(this.ship, this.planet, this.dir);
  }

  private blend(): void {
    const s = this.ship, a = Math.min(1, this.acc / DT);
    this.pos.x = s.prevPos.x + (s.pos.x - s.prevPos.x) * a;
    this.pos.y = s.prevPos.y + (s.pos.y - s.prevPos.y) * a;
    this.pos.z = s.prevPos.z + (s.pos.z - s.prevPos.z) * a;
    qSlerp(this.q, s.prevQ, s.q, a);
    this.time = (this.steps - 1) * DT + this.acc;
    this.near?.moon?.place(this.time); // where the picture and the camera are to find it
  }
}
