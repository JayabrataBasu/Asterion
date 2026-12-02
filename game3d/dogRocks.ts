/** The dogfight's rocks (D 4.4): a sparse, seeded field that repeats every DOG.rockPeriod cells, so the same cell
 *  always holds the same rock. Each step the rocks near the player are listed, those nearer than rockFull at full
 *  size and growing in from nothing at rockGone. Allocates nothing. */
import { DOG } from './dogConfig';
import { ROOM, type Rocks } from './dogTypes';
import type { Vec3 } from './math';
import type { Planet } from './planet';

/** Hash of a cell and a channel -> [0, 1). */
function hashCell(x: number, y: number, z: number, seed: number, ch: number): number {
  let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791) ^ Math.imul(seed + 1, 0x27d4eb2d) ^ Math.imul(ch + 1, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
const wrap = (i: number): number => ((i % DOG.rockPeriod) + DOG.rockPeriod) % DOG.rockPeriod;

/** The rock of cell (i, j, k), if it has one: its centre into `p` and its full radius returned; 0 when none. */
export function rockOfCell(i: number, j: number, k: number, seed: number, p: Vec3): number {
  const a = wrap(i), b = wrap(j), c = wrap(k);
  if (hashCell(a, b, c, seed, 0) >= DOG.rockChance) return 0;
  const S = DOG.rockCell;
  p.x = (i + hashCell(a, b, c, seed, 1)) * S; p.y = (j + hashCell(a, b, c, seed, 2)) * S; p.z = (k + hashCell(a, b, c, seed, 3)) * S;
  return DOG.rockMin + (DOG.rockMax - DOG.rockMin) * hashCell(a, b, c, seed, 4);
}

/** Size share at a distance: 1 inside rockFull, 0 from rockGone, linear between. */
export function rockGrowth(d: number): number {
  return d <= DOG.rockFull ? 1 : d >= DOG.rockGone ? 0 : (DOG.rockGone - d) / (DOG.rockGone - DOG.rockFull);
}

const at = { x: 0, y: 0, z: 0 };
const REACH = Math.ceil(DOG.rockGone / DOG.rockCell) + 1, SIDE = 2 * REACH + 1;

/** The rocks of the cells around one cell (whole size, before growth), in a fixed order, kept until the centre
 *  moves to another cell: a step then only sizes them. */
export class RockCache {
  private ci = NaN; private cj = NaN; private ck = NaN; private n = 0;
  private readonly pos = new Float64Array(SIDE ** 3 * 3); private readonly full = new Float32Array(SIDE ** 3);
  private readonly kind = new Uint8Array(SIDE ** 3); private readonly q = new Float32Array(SIDE ** 3 * 4);

  /** `clear`: no rock within DOG.rockClear of it (null: none); none in the planet's air (or within rockMax of the
   *  ground of an airless one). `keepsOut` (gameGround.ts): none either where it says. */
  constructor(readonly seed: number, private readonly clear: Vec3 | null, private readonly planet: Planet | null,
    private readonly keepsOut?: (x: number, y: number, z: number, r: number) => boolean) {}

  /** Lists into `out` the rocks within rockGone of `centre`, sized by their distance. When there are more than
   *  ROOM.rocks, the nearest are kept. */
  fill(out: Rocks, centre: Vec3): void {
    const S = DOG.rockCell, ci = Math.floor(centre.x / S), cj = Math.floor(centre.y / S), ck = Math.floor(centre.z / S);
    if (ci !== this.ci || cj !== this.cj || ck !== this.ck) this.gather(ci, cj, ck);
    let n = 0;
    for (let c = 0; c < this.n; c++) {
      const x = this.pos[c * 3], y = this.pos[c * 3 + 1], z = this.pos[c * 3 + 2];
      const dx = x - centre.x, dy = y - centre.y, dz = z - centre.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const g = rockGrowth(d);
      if (g <= 0) continue;
      let slot = n;
      if (n === ROOM.rocks) { // full: put it in place of the farthest, if it is nearer
        let far = -1, farD = d;
        for (let m = 0; m < n; m++) {
          const qx = out.pos[m * 3] - centre.x, qy = out.pos[m * 3 + 1] - centre.y, qz = out.pos[m * 3 + 2] - centre.z;
          const dm = Math.sqrt(qx * qx + qy * qy + qz * qz);
          if (dm > farD) { farD = dm; far = m; }
        }
        if (far < 0) continue;
        slot = far;
      } else n++;
      out.pos[slot * 3] = x; out.pos[slot * 3 + 1] = y; out.pos[slot * 3 + 2] = z;
      out.r[slot] = this.full[c] * g; out.kind[slot] = this.kind[c];
      for (let k = 0; k < 4; k++) out.q[slot * 4 + k] = this.q[c * 4 + k];
    }
    out.count = n;
  }

  private gather(ci: number, cj: number, ck: number): void {
    this.ci = ci; this.cj = cj; this.ck = ck;
    const { seed, clear, planet } = this;
    const keep = planet ? planet.radius + Math.max(planet.atmo, planet.relief) + DOG.rockMax : 0;
    let n = 0;
    for (let i = ci - REACH; i <= ci + REACH; i++) for (let j = cj - REACH; j <= cj + REACH; j++) for (let k = ck - REACH; k <= ck + REACH; k++) {
      const full = rockOfCell(i, j, k, seed, at);
      if (full === 0) continue;
      if (clear) {
        const ex = at.x - clear.x, ey = at.y - clear.y, ez = at.z - clear.z;
        if (ex * ex + ey * ey + ez * ez < DOG.rockClear * DOG.rockClear) continue;
      }
      if (planet) {
        const px = at.x - planet.center.x, py = at.y - planet.center.y, pz = at.z - planet.center.z;
        if (px * px + py * py + pz * pz < keep * keep) continue;
      }
      if (this.keepsOut?.(at.x, at.y, at.z, full)) continue;
      this.pos[n * 3] = at.x; this.pos[n * 3 + 1] = at.y; this.pos[n * 3 + 2] = at.z; this.full[n] = full;
      const a = wrap(i), b = wrap(j), c = wrap(k);
      this.kind[n] = Math.floor(hashCell(a, b, c, seed, 5) * 256);
      // a random orientation: a unit quaternion from four hashes
      let qx = hashCell(a, b, c, seed, 6) - 0.5, qy = hashCell(a, b, c, seed, 7) - 0.5, qz = hashCell(a, b, c, seed, 8) - 0.5, qw = hashCell(a, b, c, seed, 9) - 0.5;
      const ql = Math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw) || 1;
      qx /= ql; qy /= ql; qz /= ql; qw /= ql;
      this.q[n * 4] = qx; this.q[n * 4 + 1] = qy; this.q[n * 4 + 2] = qz; this.q[n * 4 + 3] = qw;
      n++;
    }
    this.n = n;
  }
}

/** RockCache.fill without keeping anything (makes a cache each call: for tests and one-off use). */
export function fillRocks(out: Rocks, centre: Vec3, seed: number, clear: Vec3 | null, planet: Planet | null): void {
  new RockCache(seed, clear, planet).fill(out, centre);
}
