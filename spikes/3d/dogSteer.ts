/** "Point where the nose should go" (D 4.5, ?steer=aim): the mouse moves an aim direction held in the world, at most
 *  DOG.aimMaxOff off the nose, and each step the reticle input is whatever turns the nose to it through the unchanged
 *  flight code. Roll is not touched. Nothing here allocates. */
import { WREN } from '../../src/sim/ships';
import { RETICLE_PX } from './controls';
import { DOG } from './dogConfig';
import { angleS, noseOf, normS, rightOf, turnTowardS, upOf } from './dogMath';
import type { ShipState } from './flight';
import { type Quat, type Vec3, copy, cross, dot, v3 } from './math';

export const AIM = Object.freeze({
  /** Radians the aim moves for one unit of mouse travel: centre to limit takes the travel that takes the reticle from
   *  its centre to its rim. */
  perUnit: DOG.aimMaxOff / RETICLE_PX,
  /** The nose turns at gain x error (rad/s for each radian), plus the rate the aim itself is moving at. */
  gain: 6,
  /** The reticle's dead zone in flight.ts: a shorter stick turns nothing. */
  stickDead: 0.05,
});

export interface AimSteer {
  /** The aim: a unit direction in the world. */
  readonly aim: Vec3;
  /** No aim yet: the next step puts it on the nose. */
  fresh: boolean;
}

export function newAimSteer(): AimSteer { return { aim: v3(0, 0, -1), fresh: true }; }

/** For a restart: the next step puts the aim back on the nose. */
export function resetAimSteer(state: AimSteer): void { state.fresh = true; }

/** The aim as a unit world direction (the state's own vector). Before the first step it means nothing. */
export function aimDirection(state: AimSteer): Vec3 { return state.aim; }

const nose = v3(), right = v3(), up = v3(), side = v3(), before = v3();

/** Moves the aim by the mouse travel (right and up positive), in the plane square to it, then holds it near the nose. */
function point(aim: Vec3, motion: Readonly<{ x: number; y: number }>, q: Quat): void {
  const travel = Math.sqrt(motion.x * motion.x + motion.y * motion.y);
  if (travel > 0 && travel < Infinity) {
    // `side`: ship right made square to the aim (never along it: the aim is near the nose); `up`: square to both
    rightOf(right, q);
    const d = dot(right, aim);
    side.x = right.x - aim.x * d; side.y = right.y - aim.y * d; side.z = right.z - aim.z * d;
    normS(side, side);
    cross(up, side, aim);
    const turn = travel * AIM.perUnit, c = Math.cos(turn), s = Math.sin(turn) / travel;
    aim.x = aim.x * c + (side.x * motion.x + up.x * motion.y) * s;
    aim.y = aim.y * c + (side.y * motion.x + up.y * motion.y) * s;
    aim.z = aim.z * c + (side.z * motion.x + up.z * motion.y) * s;
    normS(aim, aim);
  }
  noseOf(nose, q);
  if (angleS(nose, aim) > DOG.aimMaxOff) turnTowardS(aim, nose, aim, DOG.aimMaxOff);
}

/** One step, before stepShip: takes the mouse travel and writes the reticle input into `out`. The nose is asked to
 *  turn at min(DOG.aimTurnMax, gain x error + aim rate), never further than the error in one step. */
export function aimSteer(
  state: AimSteer, motion: Readonly<{ x: number; y: number }>, ship: Readonly<ShipState>, dt: number,
  out: { mx: number; my: number },
): void {
  out.mx = 0; out.my = 0;
  if (state.fresh) { noseOf(state.aim, ship.q); state.fresh = false; }
  if (!(dt > 0)) return;
  copy(before, state.aim);
  point(state.aim, motion, ship.q);
  const aimRate = angleS(before, state.aim) / dt;

  const x = dot(state.aim, rightOf(right, ship.q)), y = dot(state.aim, upOf(up, ship.q));
  const across = Math.sqrt(x * x + y * y);
  if (across < 1e-9) return;
  const error = Math.atan2(across, dot(state.aim, noseOf(nose, ship.q)));
  const rate = Math.min(DOG.aimTurnMax, WREN.turnRate, AIM.gain * error + aimRate, error / dt);
  // flight.ts turns at stick x WREN.turnRate, but not at all inside the dead zone: a rate below the smallest turn
  // becomes that turn while it still brings the nose nearer (error over half a step of it), and nothing otherwise
  let stick = rate / WREN.turnRate;
  if (stick < AIM.stickDead) {
    if (error <= AIM.stickDead * WREN.turnRate * dt / 2) return;
    stick = AIM.stickDead * (1 + 1e-9); // flight.ts must not measure it as just under
  }
  out.mx = x / across * stick; out.my = y / across * stick;
}
