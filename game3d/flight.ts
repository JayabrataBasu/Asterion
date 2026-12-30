/** Arcade flight: the Wren's 2D handling (Sim.updateShip) in 3D, with cruise and ground contact. */
import { clamp } from '../src/core/util';
import { FLIGHT, WREN } from '../src/sim/ships';

import { DT } from '../src/sim/sim';
import { CRUSH_TICK, crushRadius, cloudAltitude, cruiseDatum } from './gas';
import type { Burn } from './flare';
import {
  type Quat, type Vec3, addScaled, copy, dot, len, norm, qAxisAngle, qIdentity, qMul, qNorm, qRotate, scale, sub, v3,
} from './math';
import type { Moon } from './moon';
import type { Ring } from './ring';
import { type Planet, altitude, atmoDensity, isDry } from './planet';
import { SCALE } from './scale';
import { slopeKOf, surfaceAt } from './terrain/surface';
import { MODS, PACE, SHIP, TRAVEL_REGEN, turnLag } from './shipMods';

export const SHIP_R = 5;
/** Over the default planet the nose (the hull reaches 16 forward) is a second sphere, NOSE_R round, NOSE_AT ahead. */
export const NOSE_AT = 12, NOSE_R = 4;

const WREN_TURN = WREN.turnRate;
const ROLL_RATE = 3.5, DEAD_ZONE = 0.05, GRAVITY = 9.5, LEVEL_RATE = 1.5;
const LEVEL_LIMIT = Math.cos(10 * Math.PI / 180); // nose closer than this to straight up or down: no auto-level
const CRUISE_EXIT = 1.5; // times the atmosphere height
const AIRLESS_EXIT = 0.25; // of the radius: without an atmosphere, cruise ends no lower than this (was 0.5)
const WALK_BELOW = 500, WALK_STEP = 4;
/** Over the default planet's steep land: the least piece of movement near the ground. Below a height of SLOPE_K
 *  (about 7.3) a piece may reach into the ground by at most this, and contact then pushes the ship out. */
const LAND_STEP = 1;
const BOUNCE = 1.6, HIT_SPEED = 22;
/** The speed over which a contact hurts, at the current pace (PACE): the same relative speed as at pace 1. */
export function hitSpeed(): number { return HIT_SPEED * PACE.k; }
/** Closing on a ring rock faster than this chips the hull. */
const CHIP_SPEED = 5;
const chipSpeed = (): number => CHIP_SPEED * PACE.k;
/** Rocks one stretch of movement may strike; past this the ship stays where it is for the rest of it. */
const MOST_STRIKES = 8;

export interface Input {
  /** Reticle, -1..1: right and nose up are positive. */
  mx: number; my: number;
  thrust: boolean; brake: boolean;
  /** -1..1: right wing down is positive. */
  roll: number;
  /** -1..1: right and up are positive. */
  strafeX: number; strafeY: number;
  boost: boolean;
  /** True only on the tick that toggles cruise. */
  cruise: boolean;
}

export interface ShipState {
  pos: Vec3; prevPos: Vec3; q: Quat; prevQ: Quat; vel: Vec3;
  boostE: number; cruising: boolean; level: boolean; hits: number;
  /** The speed over the hit speed (at pace 1: divided by the pace), summed over the hits (what a Voyage's hull takes damage by). */
  hitExcess: number;
  /** Seconds spent below a gas giant's crush depth, and the hull damage counted for them. */
  crushTime: number; crushDamage: number;
  /** Hull chips from ring rocks. */
  chips: number;
  /** Height above the surface after the last step. */
  alt: number;
  /** How hard the engines burned in the last step: what the flare shows. */
  burn: Burn;
  /** The turn rate now about the ship's own axes (x pitch, y yaw, z roll), rad/s: a heavy hull (P7a, `turnLag`) reaches the
   *  stick's rate over a moment; the Wren's own is at once. */
  spin: Vec3;
}


/** A ship at rest at the origin: the caller places it before the first step. */
export function newShip(): ShipState {
  return {
    pos: v3(), prevPos: v3(), q: qIdentity(), prevQ: qIdentity(), vel: v3(),
    boostE: MODS.boostCap, cruising: false, level: true, hits: 0, hitExcess: 0, crushTime: 0, crushDamage: 0, chips: 0, alt: 0, burn: 0, spin: v3(),
  };
}

/** What else there is to fly among, in a world scene. */
export interface Surroundings { moon?: Moon; ring?: Ring }

/** Cruise ends below this height over a body. */
export function cruiseExit(body: Planet): number {
  const exit = CRUISE_EXIT * body.atmo;
  return body.atmo > 0 ? exit : Math.max(exit, AIRLESS_EXIT * body.radius);
}

// temporaries, so that stepping allocates nothing
const fwd = v3(), side = v3(), up = v3(), radial = v3(), axis = v3(), rockAt = v3(), turnQ = qIdentity();
const NOSE = v3(0, 0, -1), RIGHT = v3(1, 0, 0), UP = v3(0, 1, 0);

/** Turns the ship by `rad` about an axis given in its own frame. */
function turn(s: ShipState, about: Vec3, rad: number): void {
  qNorm(s.q, qMul(s.q, s.q, qAxisAngle(turnQ, about, rad)));
}

function steer(s: ShipState, input: Input, planet: Planet, dt: number): void {
  const live = Math.hypot(input.mx, input.my) >= DEAD_ZONE ? SHIP.turnRate : 0;
  axis.x = input.my * live; axis.y = -input.mx * live; axis.z = -input.roll * ROLL_RATE * (SHIP.turnRate / WREN_TURN);
  const lag = turnLag(SHIP.mass);
  if (lag > 0) {   // a heavy hull follows the stick over a moment
    const k = 1 - Math.exp(-dt / lag), sp = s.spin;
    sp.x += (axis.x - sp.x) * k; sp.y += (axis.y - sp.y) * k; sp.z += (axis.z - sp.z) * k;
    axis.x = sp.x; axis.y = sp.y; axis.z = sp.z;
  } else { s.spin.x = axis.x; s.spin.y = axis.y; s.spin.z = axis.z; }
  const rate = len(axis);
  if (rate > 0) turn(s, axis, rate * dt);
  if (!s.level || input.roll !== 0) return;
  const most = LEVEL_RATE * atmoDensity(planet, s.pos) * dt;
  if (most <= 0) return;
  norm(radial, sub(radial, s.pos, planet.center));
  if (Math.abs(dot(radial, qRotate(fwd, s.q, NOSE))) > LEVEL_LIMIT) return;
  // the roll that would bring planet-up into the ship's up half-plane
  const off = Math.atan2(dot(radial, qRotate(side, s.q, RIGHT)), dot(radial, qRotate(up, s.q, UP)));
  turn(s, NOSE, clamp(off, -most, most));
}

/** Everything that changes velocity outside cruise, in the order of the 2D rules. `fwd` holds the nose direction. */
function accelerate(s: ShipState, input: Input, planet: Planet, boosting: boolean, dt: number): void {
  const vel = s.vel;
  if (input.thrust) addScaled(vel, vel, fwd, SHIP.thrustFwd * MODS.accel * PACE.k / SHIP.mass * (boosting ? SHIP.boostMult : 1) * dt);
  const strafe = SHIP.thrustLat / SHIP.mass * dt;
  if (input.strafeX !== 0) addScaled(vel, vel, qRotate(side, s.q, RIGHT), input.strafeX * strafe);
  if (input.strafeY !== 0) addScaled(vel, vel, qRotate(up, s.q, UP), input.strafeY * strafe);

  // grip: bleed sideways velocity (both axes) and hand part of it to the nose, so turns bend the path
  const along = dot(vel, fwd);
  addScaled(side, vel, fwd, -along);
  const keep = Math.exp(-(input.thrust ? SHIP.grip : SHIP.grip * FLIGHT.GRIP_COAST_K) * dt);
  scale(vel, fwd, along + len(side) * (1 - keep) * FLIGHT.GRIP_FWD);
  addScaled(vel, vel, side, keep);

  if (!input.thrust) scale(vel, vel, Math.exp(-SHIP.assist * dt));
  if (input.brake) {
    scale(vel, vel, Math.exp(-SHIP.brake * dt));
    if (SHIP.thrustRev > 0 && dot(vel, vel) < 16) addScaled(vel, vel, fwd, -SHIP.thrustRev / SHIP.mass * dt);
  }
  scale(vel, vel, Math.exp(-FLIGHT.DRAG * dt));

  const pull = GRAVITY * atmoDensity(planet, s.pos);
  if (pull > 0) addScaled(vel, vel, norm(radial, sub(radial, planet.center, s.pos)), pull * dt);

  const speed = len(vel), cap = SHIP.maxSpeed * MODS.top * PACE.k, top = boosting ? cap * FLIGHT.BOOST_TOP_K : cap;
  // the min only matters for steps over 0.4 s, where the 2D formula would overshoot the cap
  if (speed > top) scale(vel, vel, 1 - Math.min(1, FLIGHT.SPEED_CAP_K * dt) * (1 - top / speed));
}

/** The heights over the planet and over the moon (if there is one) at the ship's place; `alt` is the lower. Over the
 *  default planet `ground` is the outward normal of the mesh triangle under the ship, `clear` the ship's distance
 *  square to that triangle's plane (height x normal.up: on a wall of slope 7 a height of 5 is 0.7 from the rock),
 *  and `noseClear` / `noseGround` the same for the nose sphere's centre. */
/** overDatum: the height cruise goes by; over a desert's dry sea floors it is the height over sea level. */
let overPlanet = 0, overDatum = 0, overMoon = Infinity, clear = Infinity, overNose = Infinity, noseClear = Infinity;
const ground = v3(), noseGround = v3(), nosePt = v3(), noseUp = v3();
function sense(s: ShipState, planet: Planet, near?: Surroundings): void {
  if (planet.kind) { overPlanet = overDatum = altitude(planet, s.pos); clear = overPlanet; overNose = noseClear = Infinity; }
  else {
    const d = len(sub(radial, s.pos, planet.center));
    overPlanet = d > 0 ? d - surfaceAt(planet, scale(radial, radial, 1 / d), ground) : -planet.radius;
    overDatum = isDry(planet) ? Math.min(overPlanet, d - planet.radius) : overPlanet;
    clear = overPlanet * dot(ground, radial);
    addScaled(nosePt, s.pos, qRotate(noseUp, s.q, NOSE), NOSE_AT);
    const e = len(sub(noseUp, nosePt, planet.center));
    overNose = e > 0 ? e - surfaceAt(planet, scale(noseUp, noseUp, 1 / e), noseGround) : -planet.radius;
    noseClear = overNose * dot(noseGround, noseUp);
  }
  overMoon = near?.moon ? altitude(near.moon.body, s.pos) : Infinity;
  s.alt = Math.min(overPlanet, overMoon);
}

/** How far the ship may move before it looks again. Nothing stands higher than WALK_BELOW over a body's surface
 *  from far off; over the default planet's land the distance to the ground is at least the height over it divided
 *  by SLOPE_K (the mesh's slope bound), so walls and crests cannot be passed between looks. */
function reach(planet: Planet): number {
  const moon = overMoon === Infinity ? Infinity : Math.max(WALK_STEP, overMoon - WALK_BELOW);
  const land = planet.kind
    ? Math.max(WALK_STEP, overPlanet - WALK_BELOW)
    : Math.max(LAND_STEP, overPlanet - WALK_BELOW, Math.min(overPlanet, overNose) / slopeKOf(planet));
  return Math.min(land, moon);
}

/** Moves for `dt`, near the ground in short pieces so that no speed or step length can pass through it. */
function move(s: ShipState, planet: Planet, dt: number, near?: Surroundings): void {
  let left = dt, strikes = 0;
  while (left > 0) {
    const most = reach(planet), speed = len(s.vel);
    let t = speed * left > most ? most / speed : left;
    const rock = near?.ring ? near.ring.hit(s.pos, s.vel, t, SHIP_R) : Infinity;
    if (rock <= t) t = rock;
    addScaled(s.pos, s.pos, s.vel, t);
    left -= t;
    if (rock !== Infinity) {
      strike(s, near!.ring!);
      if (++strikes === MOST_STRIKES) left = 0;
    }
    sense(s, planet, near);
    dropOutOfCruise(s, planet, near); // checked on the way: a long step may dip below the limit and bounce back out
    if (planet.kind ? overPlanet < SHIP_R : clear < SHIP_R || noseClear < NOSE_R) {
      if (planet.kind) contact(s, planet, overPlanet); else slide(s, planet, near);
    } else if (overMoon < SHIP_R) contact(s, near!.moon!.body, overMoon);
  }
}

/** Pushes the ship, `alt` over the body's ground, out along the body's radius and bounces it (moon, gas floor). */
function contact(s: ShipState, body: Planet, alt: number): void {
  norm(radial, sub(radial, s.pos, body.center));
  addScaled(s.pos, s.pos, radial, SHIP_R - alt);
  s.alt = SHIP_R;
  const closing = -dot(s.vel, radial);
  if (closing <= 0) return;
  addScaled(s.vel, s.vel, radial, BOUNCE * closing);
  if (closing > hitSpeed()) { s.hits++; s.hitExcess += (closing - hitSpeed()) / PACE.k; }
}

const touched = v3(), noseTouched = v3();
/** The default planet's contact: the ship slides. It is pushed out along the normal of the triangle it touched, to
 *  SHIP_R from its plane (and the nose to NOSE_R from the plane of the triangle under the nose), loses the speed going
 *  into it and keeps the speed along it; a hit counts above HIT_SPEED. No bounce, so a wall cannot throw it up. */
function slide(s: ShipState, planet: Planet, near?: Surroundings): void {
  const body = clear < SHIP_R, nose = noseClear < NOSE_R;
  copy(touched, ground); copy(noseTouched, noseGround);
  // out along the normal: a few tries (it may meet the next triangle), then radially for the body
  for (let k = 0; k < 4 && (clear < SHIP_R || noseClear < NOSE_R); k++) {
    if (clear < SHIP_R) addScaled(s.pos, s.pos, ground, SHIP_R - clear + 1e-6);
    else addScaled(s.pos, s.pos, noseGround, NOSE_R - noseClear + 1e-6);
    sense(s, planet, near);
  }
  if (clear < SHIP_R) {
    const up = Math.max(dot(ground, norm(axis, sub(axis, s.pos, planet.center))), 0.05);
    addScaled(s.pos, s.pos, axis, (SHIP_R - clear) / up + 1e-6);
    sense(s, planet, near);
  }
  let closing = 0;
  if (body) {
    const c = -dot(s.vel, touched);
    if (c > 0) { addScaled(s.vel, s.vel, touched, c); closing = c; }
  }
  if (nose) {
    const c = -dot(s.vel, noseTouched);
    if (c > 0) { addScaled(s.vel, s.vel, noseTouched, c); closing = Math.max(closing, c); }
  }
  if (closing > hitSpeed()) { s.hits++; s.hitExcess += (closing - hitSpeed()) / PACE.k; }
}

/** Pushes the ship out of the rock the ring last found it meeting, bounces it, and counts a chip. Ends cruise,
 *  leaving no more than the top speed. */
function strike(s: ShipState, ring: Ring): void {
  const rock = ring.met;
  ring.toWorld(rockAt, rock.u, rock.v, rock.h);
  norm(radial, sub(radial, s.pos, rockAt));
  addScaled(s.pos, rockAt, radial, rock.r + SHIP_R + 1e-6);
  const closing = -dot(s.vel, radial);
  if (closing <= 0) return;
  addScaled(s.vel, s.vel, radial, BOUNCE * closing);
  if (closing > chipSpeed()) s.chips++;
  if (!s.cruising) return;
  s.cruising = false;
  const speed = len(s.vel);
  const top = SHIP.maxSpeed * MODS.top * PACE.k;
  if (speed > top) scale(s.vel, s.vel, top / speed);
}

function dropOutOfCruise(s: ShipState, planet: Planet, near?: Surroundings): void {
  if (overDatum - cruiseDatum(planet) < cruiseExit(planet)) s.cruising = false;
  if (near?.moon && overMoon < cruiseExit(near.moon.body)) s.cruising = false;
}

/** Counts the time spent below a gas giant's crush depth. */
function crush(s: ShipState, planet: Planet, dt: number): void {
  if (planet.kind !== 'gas' || cloudAltitude(planet, s.pos) >= crushRadius(planet) - planet.radius) return;
  s.crushTime += dt;
  s.crushDamage = Math.floor(s.crushTime / CRUSH_TICK + 1e-6);
}

export function stepShip(s: ShipState, input: Input, planet: Planet, dt = DT, near?: Surroundings): void {
  copy(s.prevPos, s.pos);
  Object.assign(s.prevQ, s.q);
  near?.moon?.step(s.pos, dt); // first: from here the ship moves against the moon where it now is
  sense(s, planet, near);
  if (input.cruise) s.cruising = !s.cruising;
  dropOutOfCruise(s, planet, near);

  steer(s, input, planet, dt);
  qRotate(fwd, s.q, NOSE);

  const boosting = input.thrust && input.boost && !s.cruising && s.boostE > 1;
  if (boosting) s.boostE -= SHIP.boostDrain * dt;
  else s.boostE = Math.min(MODS.boostCap, s.boostE + SHIP.boostRegen * (PACE.k > 1 ? TRAVEL_REGEN : 1) * dt);
  s.burn = s.cruising || boosting ? 2 : input.thrust ? 1 : 0;

  if (s.cruising) {
    // the nearer body sets the pace
    const above = Math.min(overDatum - cruiseDatum(planet) - planet.atmo, overMoon - (near?.moon?.body.atmo ?? 0));
    scale(s.vel, fwd, clamp(above * SCALE.cruiseGain, SHIP.maxSpeed * PACE.k, SCALE.cruiseMax));
  } else accelerate(s, input, planet, boosting, dt);

  move(s, planet, dt, near);
  crush(s, planet, dt);
}
