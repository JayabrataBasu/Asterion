/** Where the dogfight starts (D 4.3): out in open space, the planet's edge filling the lower left of the view. */
import { DOG } from './dogConfig';
import { normS, qFromBasisS } from './dogMath';
import type { ShipState } from './flight';
import { type Vec3, v3 } from './math';
import type { Planet } from './planet';

const c = v3(), a = v3(), b = v3(), rx = v3(), ry = v3(), rz = v3();

/** Puts the ship DOG.startRadii planet radii from the planet's centre toward the unit `dir`, at rest except for
 *  DOG.startSpeed along the nose, turned so that the planet's centre is DOG.startBelow below and DOG.startLeft left of
 *  the nose (elevation and azimuth in the ship's frame). Of the turns that do that (any turn about the line to the
 *  centre), the one used is fixed by world up (world x when dir is near world up), so the same dir always gives the
 *  same pose. prevPos and prevQ are set to the same pose. */
export function placeDogStart(ship: ShipState, planet: Planet, dir: Vec3): void {
  normS(c, dir); // from the centre out
  const R = planet.radius * DOG.startRadii;
  ship.pos.x = planet.center.x + c.x * R; ship.pos.y = planet.center.y + c.y * R; ship.pos.z = planet.center.z + c.z * R;
  // the planet centre's direction in the ship's frame
  const el = -DOG.startBelow, az = DOG.startLeft;
  const lx = -Math.cos(el) * Math.sin(az), ly = Math.sin(el), lz = -Math.cos(el) * Math.cos(az);
  // a second local axis: ship up made square to it, and a third
  const d = ly; // (0, 1, 0) . l
  let ax = -lx * d, ay = 1 - ly * d, az2 = -lz * d;
  const al = Math.sqrt(ax * ax + ay * ay + az2 * az2); ax /= al; ay /= al; az2 /= al;
  const bx = ly * az2 - lz * ay, by = lz * ax - lx * az2, bz = lx * ay - ly * ax;
  // the same three in the world: toward the centre, a tangent, and their cross product
  c.x = -c.x; c.y = -c.y; c.z = -c.z;
  if (Math.abs(c.y) < 0.95) { a.x = c.z; a.y = 0; a.z = -c.x; } else { a.x = 0; a.y = -c.z; a.z = c.y; } // up x c, x x c
  normS(a, a);
  b.x = c.y * a.z - c.z * a.y; b.y = c.z * a.x - c.x * a.z; b.z = c.x * a.y - c.y * a.x;
  // world image of each local axis e: c (l.e) + a (a.e) + b (b.e)
  const col = (o: Vec3, le: number, ae: number, be: number): Vec3 => {
    o.x = c.x * le + a.x * ae + b.x * be; o.y = c.y * le + a.y * ae + b.y * be; o.z = c.z * le + a.z * ae + b.z * be;
    return o;
  };
  col(rx, lx, ax, bx); col(ry, ly, ay, by); col(rz, lz, az2, bz);
  qFromBasisS(ship.q, rx, ry, rz);
  ship.prevPos.x = ship.pos.x; ship.prevPos.y = ship.pos.y; ship.prevPos.z = ship.pos.z;
  ship.prevQ.x = ship.q.x; ship.prevQ.y = ship.q.y; ship.prevQ.z = ship.q.z; ship.prevQ.w = ship.q.w;
  // nose = -rz
  ship.vel.x = -rz.x * DOG.startSpeed; ship.vel.y = -rz.y * DOG.startSpeed; ship.vel.z = -rz.z * DOG.startSpeed;
  ship.cruising = false; ship.alt = R - planet.radius;
}
