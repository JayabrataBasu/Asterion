/** The chase camera: behind and above the ship, its orientation easing toward the ship's. The offset turns with the
 *  eased orientation, so it is eased relative to the ship (cruise speed cannot leave the camera behind) and keeps its
 *  length (no zoom). The dogfight's switches give it another offset (?cam=far) and a most angle it may trail the ship
 *  by (?lag=); without them it is today's camera. */
import { qSlerpS } from './dogMath';
import { type Quat, type Vec3, add, addScaled, norm, qIdentity, qRotate, qSlerp, sub, v3 } from './math';
import { type Planet, altitude } from './planet';
import type { Ring } from './ring';

/** In the camera's frame: up and back. */
export const CHASE = v3(0, 10, 40);
export const EASE = 8;
export const MIN_ALT = 6;
/** How far off a ring rock the camera stays. */
const ROCK_PAD = 3;

const radial = v3();

export class ChaseCamera {
  readonly pos = v3();
  readonly q = qIdentity();

  /** `offset`: up and back in the camera's frame (CHASE when absent). `lag`: the most angle (radians) the camera may
   *  trail the ship's orientation by, null or absent: no limit. */
  constructor(private readonly offset: Vec3 = CHASE, private readonly lag: number | null = null) {}

  /** Puts the camera straight behind the ship. `moon`: another body to stay above; `ring`: rocks to stay out of. */
  snap(ship: Vec3, shipQ: Quat, planet: Planet, moon?: Planet, ring?: Ring): void {
    Object.assign(this.q, shipQ);
    this.place(ship, planet, moon, ring);
  }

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
    this.lift(planet);
    if (moon) this.lift(moon);
    ring?.eject(this.pos, ROCK_PAD);
  }

  private lift(body: Planet): void {
    const low = MIN_ALT - altitude(body, this.pos);
    if (low > 0) addScaled(this.pos, this.pos, norm(radial, sub(radial, this.pos, body.center)), low);
  }
}
