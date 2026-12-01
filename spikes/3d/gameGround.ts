/** What is solid in a world, for the dogfight: enemies fly over it, bolts end on it, and the fight's own rocks keep
 *  out of it. The planet's land and water (a gas giant's crush depth for flying, its floor for bolts), the moon and
 *  the ring's rocks. Nothing here allocates. */
import { DOG } from './dogConfig';
import { crushRadius } from './gas';
import { type Vec3, v3 } from './math';
import { surfaceRadius } from './planet';
import { LAYER } from './ring';
import type { World } from './world';

/** Higher than this over a body's highest ground, the height is a lower bound and nothing is sampled. */
export const FAR_ABOVE = 600;
/** The largest radius a body may be pushed out of a ring rock with (ring.ts). */
const ROCK_PAD = 5;

export interface Ground {
  /** Height of `p` over the nearest ground an enemy must stay above (the planet's land and water, a gas giant's
   *  crush depth, the moon), and into `up` the way out of it. Far from all of it: a lower bound over FAR_ABOVE. */
  clearance(p: Vec3, up: Vec3): number;
  /** The share 0..1 of the way from `a` to `b` at which something solid is met (ground, floor, ring rock); -1 if
   *  nothing is. */
  blocks(a: Vec3, b: Vec3): number;
  /** True when a body at `pos` would meet a ring rock within `t` seconds at `vel`; the way off it into `away`. */
  rockAhead(pos: Vec3, vel: Vec3, t: number, away: Vec3): boolean;
  /** Moves `pos` out of a ring rock it is in. */
  eject(pos: Vec3): void;
  /** True where no rock of the dogfight's own field of radius `r` may be: in the moon or in the ring. */
  keepsOut(x: number, y: number, z: number, r: number): boolean;
}

const up2 = v3(), way = v3(), at = v3(), local = v3();

/** The ground of `world`. */
export function makeGround(world: Pick<World, 'planet' | 'moon' | 'ring'>): Ground {
  const { planet, moon, ring } = world;

  /** Height over one body at `p`, `datum` its least radius that counts (gas: the crush depth), into `up`. */
  function over(body: typeof planet, p: Vec3, up: Vec3, solid: boolean): number {
    const x = p.x - body.center.x, y = p.y - body.center.y, z = p.z - body.center.z;
    const r = Math.sqrt(x * x + y * y + z * z);
    if (r > 0) { up.x = x / r; up.y = y / r; up.z = z / r; } else { up.x = 0; up.y = 1; up.z = 0; }
    if (body.kind === 'gas') return r - (solid ? surfaceRadius(body, up) : crushRadius(body));
    const high = r - body.radius - body.relief;
    if (high > FAR_ABOVE) return high;
    return r - surfaceRadius(body, up);
  }

  /** The lower of the planet and the moon. */
  function lowest(p: Vec3, up: Vec3, solid: boolean): number {
    const a = over(planet, p, up, solid);
    if (!moon) return a;
    const b = over(moon.body, p, up2, solid);
    if (b >= a) return a;
    up.x = up2.x; up.y = up2.y; up.z = up2.z;
    return b;
  }

  return {
    clearance: (p, up) => lowest(p, up, false),

    blocks(a, b) {
      let share = -1;
      const to = lowest(b, way, true);
      if (to < 0) {
        const from = lowest(a, way, true);
        share = from <= 0 ? 0 : from / (from - to);
      }
      if (ring) {
        way.x = b.x - a.x; way.y = b.y - a.y; way.z = b.z - a.z;
        const s = ring.hit(a, way, 1, 0);
        if (s <= 1 && (share < 0 || s < share)) share = s;
      }
      return share;
    },

    rockAhead(pos, vel, t, away) {
      if (!ring || ring.hit(pos, vel, t, ROCK_PAD) === Infinity) return false;
      const rock = ring.met;
      ring.toWorld(at, rock.u, rock.v, rock.h);
      // the part of the line from the rock to the body that is square to its movement
      const x = pos.x - at.x, y = pos.y - at.y, z = pos.z - at.z, v2 = vel.x * vel.x + vel.y * vel.y + vel.z * vel.z;
      const k = v2 > 0 ? (x * vel.x + y * vel.y + z * vel.z) / v2 : 0;
      away.x = x - vel.x * k; away.y = y - vel.y * k; away.z = z - vel.z * k;
      // dead ahead: off the ring's plane, on the body's side of it
      if (away.x * away.x + away.y * away.y + away.z * away.z < 1) {
        const side = ring.toLocal(local, pos).z < 0 ? -1 : 1;
        away.x = ring.n.x * side; away.y = ring.n.y * side; away.z = ring.n.z * side;
      }
      return true;
    },

    eject(pos) { ring?.eject(pos, ROCK_PAD); },

    keepsOut(x, y, z, r) {
      if (moon) {
        const c = moon.body.center, keep = moon.body.radius + moon.body.relief + Math.max(r, DOG.rockMax);
        if ((x - c.x) ** 2 + (y - c.y) ** 2 + (z - c.z) ** 2 < keep * keep) return true;
      }
      if (ring) {
        at.x = x; at.y = y; at.z = z;
        const l = ring.toLocal(local, at), rho = Math.hypot(l.x, l.y);
        if (Math.abs(l.z) < LAYER + r && rho > ring.inner - r && rho < ring.outer + r) return true;
      }
      return false;
    },
  };
}
