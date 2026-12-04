/** Bolts against rocks (M6 I1): the belts' rocks (hazards.ts) and the fragments they break into. A rock has hit points by
 *  size (10 a size: large 30, medium 20, small 10; a bolt does GUN.damage 10); destroyed, a rock breaks into two or three
 *  rocks of the next size down (the 2D rule, src/sim/sim.ts killEnt: sizes 3, 2, 1, so two generations of fragments) and
 *  drops ore and a little scrap as pickups, from the system's finite richness (richness.ts). Once the pool is spent the
 *  rocks still break but give nothing. Fragments are capped (FRAG_CAP) and fade after FRAG_LIFE seconds.
 *
 *  Only rocks are struck here: stations, traffic, wrecks and beacons are never tested, and `Weapon.hostile` is the hook for
 *  enemies (I4). Pure; fixed pools, nothing is allocated in a step. */
import { Poi } from '../src/sim/galaxy';
import { BELT_RADIUS, BELT_ROCK_MAX, type Hazards, rockHp, rockSize, segment } from './hazards';
import { type Vec3, v3 } from './math';
import { oreOf, scrapOf } from './richness';
import { GUN, type Weapon } from './weapon';

export const FRAG_CAP = 60, FRAG_SCALE = 0.55, FRAG_MIN = 14, FRAG_LIFE = 150;
export const DROP_CAP = 96, FLASH_CAP = 8, FLASH_S = 0.14;
/** A belt is tested only by bolts that pass within its bounding sphere (its own cell). */
const BELT_REACH = BELT_RADIUS + BELT_ROCK_MAX + 20;

export class Shatter {
  /** Live fragments 0..count-1: centre, drift, radius, hit points, size class 1..2, seconds alive. */
  count = 0;
  readonly x = new Float64Array(FRAG_CAP); readonly y = new Float64Array(FRAG_CAP); readonly z = new Float64Array(FRAG_CAP);
  private readonly vx = new Float32Array(FRAG_CAP); private readonly vy = new Float32Array(FRAG_CAP); private readonly vz = new Float32Array(FRAG_CAP);
  readonly r = new Float32Array(FRAG_CAP); readonly hp = new Float32Array(FRAG_CAP); readonly size = new Uint8Array(FRAG_CAP); readonly age = new Float32Array(FRAG_CAP);
  /** The ore the current system's rocks still hold (the page sets it each frame from the Voyage), the ore given since the page
   *  last took `spent`, and whether the pool ran out in this step. */
  pool = 0; spent = 0; ranOut = false;
  /** Drops this step, for the page to spawn as pickups: position, ore and scrap. */
  dropN = 0;
  readonly dropX = new Float64Array(DROP_CAP); readonly dropY = new Float64Array(DROP_CAP); readonly dropZ = new Float64Array(DROP_CAP);
  readonly dropOre = new Uint8Array(DROP_CAP); readonly dropScrap = new Uint8Array(DROP_CAP);
  /** Rocks destroyed in all (a counter that only rises). */
  destroyed = 0;
  /** The last few rocks hit, as flashes: centre, radius, seconds left. */
  readonly fx = new Float64Array(FLASH_CAP); readonly fy = new Float64Array(FLASH_CAP); readonly fz = new Float64Array(FLASH_CAP);
  readonly fr = new Float32Array(FLASH_CAP); readonly ft = new Float32Array(FLASH_CAP);
  private flashAt = 0; private seed = 0x1d872b41;
  private readonly near = v3();

  private rnd(): number { let s = this.seed; s ^= s << 13; s ^= s >>> 17; s ^= s << 5; this.seed = s >>> 0 || 1; return (this.seed >>> 8) / 16777216; }

  /** Lets go of every fragment and drop (a change of body, a new flight). */
  clear(): void { this.count = 0; this.dropN = 0; this.ft.fill(0); this.ranOut = false; }

  /** The page took the drops. */
  takeDrops(): void { this.dropN = 0; }

  private flash(x: number, y: number, z: number, r: number): void {
    const i = this.flashAt; this.flashAt = (i + 1) % FLASH_CAP;
    this.fx[i] = x; this.fy[i] = y; this.fz[i] = z; this.fr[i] = r; this.ft[i] = FLASH_S;
  }

  private removeFrag(i: number): void {
    const l = --this.count;
    if (i === l) return;
    this.x[i] = this.x[l]; this.y[i] = this.y[l]; this.z[i] = this.z[l]; this.vx[i] = this.vx[l]; this.vy[i] = this.vy[l]; this.vz[i] = this.vz[l];
    this.r[i] = this.r[l]; this.hp[i] = this.hp[l]; this.size[i] = this.size[l]; this.age[i] = this.age[l];
  }

  /** A rock of `size` (1..3) and radius `r` broke at (x, y, z): its drop, from the pool, and its fragments. */
  private breakAt(x: number, y: number, z: number, r: number, size: number): void {
    this.destroyed++;
    if (this.pool > 0 && this.dropN < DROP_CAP) {
      const want = oreOf(size, this.rnd()), scrap = scrapOf(size, this.rnd()), ore = Math.min(want, this.pool);
      if (ore > 0 || scrap > 0) {
        this.pool -= ore; this.spent += ore;
        if (this.pool <= 0) this.ranOut = true;
        const d = this.dropN++;
        this.dropX[d] = x; this.dropY[d] = y; this.dropZ[d] = z; this.dropOre[d] = ore; this.dropScrap[d] = scrap;
      }
    }
    if (size <= 1) return;
    const n = 2 + (this.rnd() < 0.45 ? 1 : 0), rr = Math.max(FRAG_MIN, r * FRAG_SCALE);
    for (let k = 0; k < n && this.count < FRAG_CAP; k++) {
      const a = this.rnd() * 6.2832, u = this.rnd() * 2 - 1, s = Math.sqrt(1 - u * u), nx = Math.cos(a) * s, ny = u, nz = Math.sin(a) * s, sp = 12 + this.rnd() * 24;
      const j = this.count++;
      this.x[j] = x + nx * r * 0.5; this.y[j] = y + ny * r * 0.5; this.z[j] = z + nz * r * 0.5;
      this.vx[j] = nx * sp; this.vy[j] = ny * sp; this.vz[j] = nz * sp;
      this.r[j] = rr; this.size[j] = size - 1; this.hp[j] = rockHp(size - 1); this.age[j] = 0;
    }
  }

  /** One step of `dt` seconds: the fragments drift, then every bolt's step (from where it was to where it is) is tested. A bolt
   *  that strikes ends there, with its sparks. */
  step(dt: number, w: Weapon, hz: Hazards): void {
    this.ranOut = false;
    for (let i = 0; i < FLASH_CAP; i++) if (this.ft[i] > 0) this.ft[i] -= dt;
    for (let i = this.count - 1; i >= 0; i--) {
      this.age[i] += dt;
      if (this.age[i] > FRAG_LIFE) { this.removeFrag(i); continue; }
      this.x[i] += this.vx[i] * dt; this.y[i] += this.vy[i] * dt; this.z[i] += this.vz[i] * dt;
    }
    const near = this.near, sites = hz.sites, hostile = w.hostile;
    for (let b = w.count - 1; b >= 0; b--) {
      const ax = w.px[b], ay = w.py[b], az = w.pz[b], bx = w.x[b], by = w.y[b], bz = w.z[b];
      if (hostile && hostile.strike(ax, ay, az, bx, by, bz, GUN.damage)) { w.remove(b); continue; }
      // the step's bounding sphere (midpoint and half length): most rocks are turned away by plain arithmetic, with no call
      const mx = (ax + bx) * 0.5, my = (ay + by) * 0.5, mz = (az + bz) * 0.5, hl = Math.sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay) + (bz - az) * (bz - az)) * 0.5;
      let best = Infinity, kind = 0, bi = -1, bk = -1, brad = 0, bd2 = 0;   // kind 1 a belt's rock, 2 a fragment
      if (sites.enabled) {
        for (let i = 0; i < sites.count; i++) {
          const rocks = hz.rocks[i];
          if (!rocks || !hz.live[i] || sites.list[i].kind !== Poi.OreBelt) continue;
          const r = sites.rel[i], reach = BELT_REACH + hl, cx0 = r.x - mx, cy0 = r.y - my, cz0 = r.z - mz;
          if (cx0 * cx0 + cy0 * cy0 + cz0 * cz0 > reach * reach) continue;
          for (let k = 0, n = hz.rockCount[i]; k < n; k++) {
            const rad = rocks[k * 4 + 3];
            if (rad <= 0) continue;
            const ex = r.x + rocks[k * 4], ey = r.y + rocks[k * 4 + 1], ez = r.z + rocks[k * 4 + 2], fx = ex - mx, fy = ey - my, fz = ez - mz, lim = rad + hl;
            if (fx * fx + fy * fy + fz * fz > lim * lim) continue;
            const d2 = segment(ax, ay, az, bx, by, bz, ex, ey, ez, near);
            if (d2 >= rad * rad) continue;
            const t = (near.x - ax) * (near.x - ax) + (near.y - ay) * (near.y - ay) + (near.z - az) * (near.z - az);
            if (t < best) { best = t; kind = 1; bi = i; bk = k; brad = rad; bd2 = d2; }
          }
        }
      }
      for (let f = 0; f < this.count; f++) {
        const rad = this.r[f], fx = this.x[f] - mx, fy = this.y[f] - my, fz = this.z[f] - mz, lim = rad + hl;
        if (fx * fx + fy * fy + fz * fz > lim * lim) continue;
        const d2 = segment(ax, ay, az, bx, by, bz, this.x[f], this.y[f], this.z[f], near);
        if (d2 >= rad * rad) continue;
        const t = (near.x - ax) * (near.x - ax) + (near.y - ay) * (near.y - ay) + (near.z - az) * (near.z - az);
        if (t < best) { best = t; kind = 2; bk = f; brad = rad; bd2 = d2; }
      }
      if (!kind) continue;
      // the surface point: back from the nearest approach along the bolt by the half chord
      const dx = bx - ax, dy = by - ay, dz = bz - az, l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      const along = Math.max(0, Math.sqrt(best) - Math.sqrt(Math.max(0, brad * brad - bd2))), ix = ax + dx / l * along, iy = ay + dy / l * along, iz = az + dz / l * along;
      let cx: number, cy: number, cz: number, size: number, dead: boolean;
      if (kind === 1) {
        const rocks = hz.rocks[bi]!, r = sites.rel[bi];
        cx = r.x + rocks[bk * 4]; cy = r.y + rocks[bk * 4 + 1]; cz = r.z + rocks[bk * 4 + 2]; size = rockSize(brad);
        dead = hz.damageRock(bi, bk, GUN.damage) <= 0;
      } else {
        cx = this.x[bk]; cy = this.y[bk]; cz = this.z[bk]; size = this.size[bk];
        this.hp[bk] -= GUN.damage; dead = this.hp[bk] <= 0;
        if (dead) this.removeFrag(bk);
      }
      w.impact(ix, iy, iz, dx, dy, dz, dead);
      this.flash(cx, cy, cz, brad);
      if (dead) this.breakAt(cx, cy, cz, brad, size);
      w.remove(b);
    }
  }

  /** Where a drop of this step is, into `out`. */
  dropAt(i: number, out: Vec3): Vec3 { out.x = this.dropX[i]; out.y = this.dropY[i]; out.z = this.dropZ[i]; return out; }
}
