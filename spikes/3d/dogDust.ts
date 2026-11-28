/** Speed dust (D 5): DOG.dustMotes world-fixed motes in a cube that wraps round the ship, each drawn as a short
 *  streak from where it is to where it was, seen from the ship, a few frames ago (so at rest they are single dots,
 *  in flight they streak away from the flight-path point). Pure painter; no allocation per frame. */
import { type CellCanvas, COLOUR, Pri, type Projector, Role } from './dogCells';
import { DOG } from './dogConfig';
import type { DogView } from './dogTypes';
import { type Vec3, v3 } from './math';

export const DUST = Object.freeze({
  /** The wrapping cube's side; motes fade out toward its faces. */
  cube: 240,
  /** The streak spans this much of the ship's motion. */
  streak: 0.05,
  /** No mote nearer the camera than this; at most this many cells a streak. */
  near: 8, maxCells: 5,
});

/** Integer hash -> [0, 1). */
function hash(n: number): number {
  let h = Math.imul(n ^ 0x5bd1e995, 0x27d4eb2d);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

const BASE = new Float64Array(DOG.dustMotes * 3);
for (let i = 0; i < BASE.length; i++) BASE[i] = hash(i * 7 + 13) * DUST.cube;

const wrap = (b: number, s: number): number => {
  const c = DUST.cube, d = (((b - s) % c) + c * 1.5) % c - c / 2; // -c/2 .. c/2
  return s + d;
};

/** Mote i's place near `ship` into `o`. */
export function motePos(i: number, ship: Vec3, o: Vec3): Vec3 {
  o.x = wrap(BASE[i * 3], ship.x); o.y = wrap(BASE[i * 3 + 1], ship.y); o.z = wrap(BASE[i * 3 + 2], ship.z);
  return o;
}

const pa = { x: 0, y: 0, depth: 0 }, pb = { x: 0, y: 0, depth: 0 };
const wa = v3(), wb = v3();

/** Paints the dust; returns how many motes were drawn. */
export function paintDust(canvas: CellCanvas, proj: Projector, view: DogView): number {
  const s = view.shipPos, v = view.shipVel, cam = proj.camPos, half = DUST.cube / 2;
  let drawn = 0;
  for (let i = 0; i < DOG.dustMotes; i++) {
    motePos(i, s, wa);
    const cx = wa.x - cam.x, cy = wa.y - cam.y, cz = wa.z - cam.z;
    if (cx * cx + cy * cy + cz * cz < DUST.near * DUST.near) continue;
    if (!proj.project(wa, pa)) continue;
    const f = Math.max(Math.abs(wa.x - s.x), Math.abs(wa.y - s.y), Math.abs(wa.z - s.z)) / half;
    const k = 1 - f * f;
    if (!(k > 0)) continue;
    wb.x = wa.x + v.x * DUST.streak; wb.y = wa.y + v.y * DUST.streak; wb.z = wa.z + v.z * DUST.streak;
    let dx = 0, dy = 0, n = 0;
    if (proj.project(wb, pb)) {
      dx = pb.x - pa.x; dy = pb.y - pa.y;
      const big = Math.max(Math.abs(dx), Math.abs(dy));
      n = Math.min(DUST.maxCells - 1, Math.floor(big));
      if (big > 0) { dx *= n / big; dy *= n / big; } // one cell a step
    }
    if (pa.x < 0 || pa.x >= proj.cols || pa.y < 0 || pa.y >= proj.rows) continue;
    drawn++;
    for (let j = 0; j <= n; j++) {
      const t = n > 0 ? j / n : 0;
      canvas.put(pa.x + dx * t, pa.y + dy * t, '·', Pri.Dust, Role.Dust, COLOUR.dust, k * (1 - 0.5 * t), pa.depth, 0);
    }
  }
  return drawn;
}
