/** The chase camera: behind and above the ship, its orientation easing toward the ship's. The offset turns with the
 *  eased orientation, so it is eased relative to the ship (cruise speed cannot leave the camera behind) and keeps its
 *  length (no zoom). The dogfight's switches give it another offset (?cam=far) and a most angle it may trail the ship
 *  by (?lag=); without them it is today's camera. */
import { qSlerpS } from './dogMath';
import { type Quat, type Vec3, add, addScaled, norm, qAxisAngle, qIdentity, qMul, qRotate, qSlerp, sub, v3 } from './math';
import { type Planet, altitude } from './planet';
import type { Ring } from './ring';

/** In the camera's frame: up and back. */
export const CHASE = v3(0, 10, 40);
export const EASE = 8;
export const MIN_ALT = 6;
/** How far off a ring rock the camera stays. */
const ROCK_PAD = 3;

/** In a narrow valley (the wanted place is this far or more inside the ground) the camera moves toward the ship
 *  instead of rising over the wall; between PULL_FROM and PULL_FULL it blends, so nothing jumps. */
const PULL_FROM = 4, PULL_FULL = 16;
/** The nearest the camera comes to the ship when pulled in, as a share of its offset. */
const PULL_LEAST = 0.3;

const radial = v3(), pulled = v3();

/** The point a share `f` of the way from the ship to `from`, into `pulled`; returns its height over the planet. A
 *  module function, so pulling in allocates nothing. */
function pullAt(ship: Vec3, from: Vec3, f: number, planet: Planet): number {
  pulled.x = ship.x + (from.x - ship.x) * f; pulled.y = ship.y + (from.y - ship.y) * f;
  pulled.z = ship.z + (from.z - ship.z) * f;
  return altitude(planet, pulled);
}

export class ChaseCamera {
  readonly pos = v3();
  readonly q = qIdentity();

  /** `offset`: up and back in the camera's frame (CHASE when absent). `lag`: the most angle (radians) the camera may
   *  trail the ship's orientation by, null or absent: no limit. */
  constructor(private offset: Vec3 = CHASE, private lag: number | null = null) {}

  /** Another offset and lag limit from the next update on (a dogfight starting or ending): no jump of the view's
   *  turn. Without arguments, today's camera. */
  configure(offset: Vec3 = CHASE, lag: number | null = null): void { this.offset = offset; this.lag = lag; }

  /** Puts the camera straight behind the ship. `moon`: another body to stay above; `ring`: rocks to stay out of. */
  snap(ship: Vec3, shipQ: Quat, planet: Planet, moon?: Planet, ring?: Ring): void {
    Object.assign(this.q, shipQ);
    this.place(ship, planet, moon, ring);
  }

  /** The coordinates moved by `by` (the active body changed): the camera goes with them. */
  shift(by: Readonly<Vec3>): void { add(this.pos, this.pos, by); }

  /** `dt` is the time the ship has moved by; 0 leaves the camera where it is. */
  update(ship: Vec3, shipQ: Quat, planet: Planet, dt: number, moon?: Planet, ring?: Ring): void {
    if (!(dt > 0)) return;
    qSlerp(this.q, this.q, shipQ, 1 - Math.exp(-EASE * dt));
    if (this.lag !== null) {
      const q = this.q, d = Math.min(1, Math.abs(q.x * shipQ.x + q.y * shipQ.y + q.z * shipQ.z + q.w * shipQ.w));
      const angle = 2 * Math.acos(d);
      if (angle > this.lag) qSlerpS(this.q, this.q, shipQ, 1 - this.lag / angle);
    }
    this.place(ship, planet, moon, ring);
  }

  private place(ship: Vec3, planet: Planet, moon?: Planet, ring?: Ring): void {
    add(this.pos, ship, qRotate(this.pos, this.q, this.offset));
    this.pullIn(ship, planet);
    this.lift(planet);
    if (moon) this.lift(moon);
    ring?.eject(this.pos, ROCK_PAD);
  }

  /** Moves the camera along the line to the ship, to the farthest point of it that stands clear of the ground, when
   *  the wanted place is deep inside a wall. */
  private pullIn(ship: Vec3, planet: Planet): void {
    const deep = MIN_ALT - altitude(planet, this.pos);
    if (deep <= PULL_FROM) return;
    let f = 1;
    while (f > PULL_LEAST && pullAt(ship, this.pos, f, planet) < MIN_ALT) f -= 0.05;
    if (f <= PULL_LEAST) return; // nothing clear on the line: rise as before
    let hi = Math.min(1, f + 0.05);
    for (let i = 0; i < 5; i++) { const m = (f + hi) / 2; if (pullAt(ship, this.pos, m, planet) >= MIN_ALT) f = m; else hi = m; }
    pullAt(ship, this.pos, f, planet);
    const w = Math.min(1, (deep - PULL_FROM) / (PULL_FULL - PULL_FROM)), k = w * w * (3 - 2 * w);
    this.pos.x += (pulled.x - this.pos.x) * k; this.pos.y += (pulled.y - this.pos.y) * k;
    this.pos.z += (pulled.z - this.pos.z) * k;
  }

  private lift(body: Planet): void {
    const low = MIN_ALT - altitude(body, this.pos);
    if (low > 0) addScaled(this.pos, this.pos, norm(radial, sub(radial, this.pos, body.center)), low);
  }
}

/** The view behind the title screen: `angle` radians to either side, once there and back in `period` seconds. */
export const SWAY = { angle: 0.45, period: 36 } as const;
const swayY = v3(0, 1, 0), swayUp = v3(), swayArm = v3(), swayTurn = qIdentity();

/** The camera (`camPos`, `camQ`) swung round `pivot` about its own up axis, as it is `t` seconds into the title: the
 *  ship at the pivot keeps its place in the picture, and the world turns behind it. */
export function swayCamera(outPos: Vec3, outQ: Quat, camPos: Vec3, camQ: Quat, pivot: Vec3, t: number): void {
  qRotate(swayUp, camQ, swayY);
  qAxisAngle(swayTurn, swayUp, SWAY.angle * Math.sin(t * 2 * Math.PI / SWAY.period));
  qRotate(swayArm, swayTurn, sub(swayArm, camPos, pivot));
  add(outPos, pivot, swayArm);
  qMul(outQ, swayTurn, camQ);
}
