/** The docking approach assist (M5b F1): hold X within ASSIST_RANGE of the station and the ship turns its nose to the
 *  bay's lane and flies the last leg at a safe speed, ending at the dock prompt. Any manual input (thrust, brake, roll,
 *  strafe, boost, cruise, a mouse movement) cancels it until X is let go; Esc pauses, which lets go. The rules are pure
 *  (no browser); game.ts feeds it each flight step. Allocates nothing per step. */
import type { Input } from './flight';
import { type Quat, type Vec3, qRotate, v3 } from './math';
import { DOCK_RANGE, DOCK_SPEED, KEEP_OUT } from './stations';

/** The assist works this near the station's centre; a key held farther says so and does nothing. */
export const ASSIST_RANGE = 6_000;
/** The safe speed of the last leg (the dock allows DOCK_SPEED), and how far out along the bay's axis the lane point is. */
export const ASSIST_SPEED = 140, LANE = 3_000;
/** A ship behind the station (its bearing from the bay's axis past this cosine) swings round it, at this distance. */
const SWING_COS = 0.3, SWING_BACK = 0.45, SWING_AT = KEEP_OUT + 700;
/** The nose may thrust only this near the course (cosine). */
const ALIGNED = 0.9;
/** Done: this near the centre and this slow the dock prompt is open with a margin. */
const READY_RANGE = DOCK_RANGE - 100, READY_SPEED = DOCK_SPEED - 15;
/** Mouse travel (pixels) in one step that counts as taking the controls. */
export const MOUSE_TAKE = 12;

export type AssistState = 'off' | 'far' | 'swing' | 'turn' | 'fly' | 'ready' | 'cancelled';

/** The one-line state for the warnings area. */
export const ASSIST_LINES: Readonly<Record<AssistState, string>> = {
  off: '', far: 'AUTO-APPROACH WORKS WITHIN 6 KM: FLY CLOSER FIRST', swing: 'AUTO-APPROACH: SWINGING ROUND THE STATION',
  turn: 'AUTO-APPROACH: TURNING TO THE BAY', fly: 'AUTO-APPROACH: ON THE LANE', ready: 'AUTO-APPROACH: DONE, E TO DOCK',
  cancelled: 'AUTO-APPROACH CANCELLED: LET GO OF X',
};

/** What the assist needs of the ship and the station (flight.ts ShipState, stations.ts Station). */
export interface AssistShip { pos: Readonly<Vec3>; vel: Readonly<Vec3>; q: Readonly<Quat>; cruising: boolean }

const conj: Quat = { x: 0, y: 0, z: 0, w: 1 }, local = v3(), toAim = v3();

/** Writes into `input` the reticle that turns the nose toward `to` (a vector from the ship); returns the cosine of the
 *  angle between the nose and `to` (nose is -z of the ship). */
export function aimAt(input: { mx: number; my: number }, q: Readonly<Quat>, to: Readonly<Vec3>): number {
  const l = Math.hypot(to.x, to.y, to.z) || 1;
  conj.x = -q.x; conj.y = -q.y; conj.z = -q.z; conj.w = q.w;
  qRotate(local, conj, to);
  const x = local.x / l, y = local.y / l, z = local.z / l;
  input.mx = Math.max(-1, Math.min(1, x * 4)); input.my = Math.max(-1, Math.min(1, y * 4));
  return -z;
}

/** The speed the assist wants at `distance` from the station's centre: the safe speed, easing off to a crawl by the
 *  time it is done. */
export function assistSpeed(distance: number): number {
  return Math.max(40, Math.min(ASSIST_SPEED, (distance - READY_RANGE) * 0.5 + 40));
}

/** Whether `input` has a manual control in it (the page reads it before the assist writes). `motion`: mouse travel. */
export function manualInput(i: Readonly<Input>, motionX: number, motionY: number): boolean {
  return i.thrust || i.brake || i.boost || i.cruise || i.roll !== 0 || i.strafeX !== 0 || i.strafeY !== 0 ||
    Math.abs(motionX) + Math.abs(motionY) > MOUSE_TAKE;
}

export class Approach {
  state: AssistState = 'off';
  /** The line for the warnings area: '' when nothing to say. */
  get line(): string { return ASSIST_LINES[this.state]; }
  private latched = false;
  private swinging = false;

  /** Firing the gun ends the assist as any manual control does: it stays off until X is let go. */
  cancel(): void { if (this.state !== 'off') { this.latched = true; this.state = 'cancelled'; } }

  /** Back to off (docking, a new place, a fight). */
  reset(): void { this.state = 'off'; this.latched = false; this.swinging = false; }

  /** One flight step. `held`: X is down. `manual`: a manual control was used this step. `rel`, `axis`: the station's centre
   *  from the active body and its bay axis. `input` is written (reticle, thrust, brake) when the assist flies. Returns
   *  whether it did. */
  step(held: boolean, manual: boolean, ship: AssistShip, rel: Readonly<Vec3>, axis: Readonly<Vec3>, input: Input): boolean {
    if (!held) { this.reset(); return false; }
    if (this.latched) { this.state = 'cancelled'; return false; }
    if (manual) { this.latched = true; this.state = 'cancelled'; return false; }
    const px = ship.pos.x - rel.x, py = ship.pos.y - rel.y, pz = ship.pos.z - rel.z, d = Math.hypot(px, py, pz) || 1;
    if (d > ASSIST_RANGE) { this.state = 'far'; this.swinging = false; return false; }
    if (ship.cruising) { this.state = 'off'; return false; }
    const speed = Math.hypot(ship.vel.x, ship.vel.y, ship.vel.z);
    // bearing from the bay's axis: 1 square in front of the bay, -1 behind the station
    const along = (px * axis.x + py * axis.y + pz * axis.z) / d;
    if (along < SWING_COS) this.swinging = true; else if (along >= SWING_BACK) this.swinging = false;
    if (this.swinging && d > READY_RANGE) {
      // a point round the station on the ship's own side, forward of the middle, outside the keep-out
      const sx = px - axis.x * along * d, sy = py - axis.y * along * d, sz = pz - axis.z * along * d, sl = Math.hypot(sx, sy, sz);
      const k = sl > 1e-6 ? SWING_AT / sl : 0, fx = sl > 1e-6 ? sx * k : 0, fy = sl > 1e-6 ? sy * k : 0, fz = sl > 1e-6 ? sz * k : 0;
      toAim.x = rel.x + fx + axis.x * SWING_AT * 0.4 - ship.pos.x; toAim.y = rel.y + fy + axis.y * SWING_AT * 0.4 - ship.pos.y; toAim.z = rel.z + fz + axis.z * SWING_AT * 0.4 - ship.pos.z;
    } else {
      toAim.x = rel.x + axis.x * LANE - ship.pos.x; toAim.y = rel.y + axis.y * LANE - ship.pos.y; toAim.z = rel.z + axis.z * LANE - ship.pos.z;
    }
    const ready = d <= READY_RANGE && speed <= READY_SPEED;
    // the nose goes to the lane point (or round the station); in range of the dock, to the station
    const cos = aimAt(input, ship.q, d <= READY_RANGE ? negate(toAim, px, py, pz) : toAim);
    input.thrust = false; input.brake = false; input.boost = false; input.roll = 0; input.strafeX = 0; input.strafeY = 0; input.cruise = false;
    if (d <= READY_RANGE) {
      this.state = ready ? 'ready' : 'fly';
      if (speed > 8) input.brake = true;
      return true;
    }
    const want = assistSpeed(d);
    if (cos < ALIGNED) { this.state = this.swinging ? 'swing' : 'turn'; if (speed > want) input.brake = true; return true; }
    this.state = this.swinging ? 'swing' : 'fly';
    if (speed < want) input.thrust = true; else if (speed > want * 1.1) input.brake = true;
    return true;
  }
}

/** `out` = the vector from the ship to the station's centre (the reverse of p, the ship from the centre). */
function negate(out: Vec3, px: number, py: number, pz: number): Vec3 { out.x = -px; out.y = -py; out.z = -pz; return out; }
