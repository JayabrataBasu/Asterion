/** Bolts against rocks (M6 I1): the belts' rocks (hazards.ts) and the fragments they break into. A rock has hit points by
 *  size (10 a size: large 30, medium 20, small 10; a bolt does GUN.damage 10); destroyed, a rock breaks into two or three
 *  rocks of the next size down (the 2D rule, src/sim/sim.ts killEnt: sizes 3, 2, 1, so two generations of fragments) and
 *  drops ore and a little scrap as pickups, from the system's finite richness (richness.ts). Once the pool is spent the
 *  rocks still break but give nothing. Fragments are capped (FRAG_CAP) and fade after FRAG_LIFE seconds.
 *
 *  Only rocks are struck here: stations, traffic, wrecks and beacons are never tested, and `Weapon.hostile` is the hook for
 *  enemies (I4). Pure; fixed pools, nothing is allocated in a step. */
import { Poi } from '../src/sim/galaxy';
import { BELT_RADIUS, BELT_ROCK_MAX, type Hazards, rockHp, rockSize } from './hazards';
import { type Vec3, v3 } from './math';
import { oreOf, scrapOf } from './richness';
import { coneScore, blastDamage, missileSpeed, steer } from './missile';
import { type Weapon } from './weapon';
import { BEAM, Dmg, MISSILE } from './weaponTable';

/** A lock's `site` for a hostile ship (its `rock` is then the ship's id, foes.ts idOf). */
export const HOSTILE_SITE = -2;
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
  private readonly near = v3(); private readonly sv = v3(); private readonly st = v3();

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
  private breakAt(x: number, y: number, z: number, r: number, size: number, mine = false): void {
    this.destroyed++;
    if (this.pool > 0 && this.dropN < DROP_CAP) {
      // the beam mines: a clean cut gives half as much again, no scrap and no fragments
      const w0 = oreOf(size, this.rnd()), want = mine ? w0 + (w0 > 0 ? Math.ceil(w0 * 0.5) : 0) : w0, scrap = mine ? 0 : scrapOf(size, this.rnd()), ore = Math.min(want, this.pool);
      if (ore > 0 || scrap > 0) {
        this.pool -= ore; this.spent += ore;
        if (this.pool <= 0) this.ranOut = true;
        const d = this.dropN++;
        this.dropX[d] = x; this.dropY[d] = y; this.dropZ[d] = z; this.dropOre[d] = ore; this.dropScrap[d] = scrap;
      }
    }
    if (size <= 1 || mine) return;
    const n = 2 + (this.rnd() < 0.45 ? 1 : 0), rr = Math.max(FRAG_MIN, r * FRAG_SCALE);
    for (let k = 0; k < n && this.count < FRAG_CAP; k++) {
      const a = this.rnd() * 6.2832, u = this.rnd() * 2 - 1, s = Math.sqrt(1 - u * u), nx = Math.cos(a) * s, ny = u, nz = Math.sin(a) * s, sp = 12 + this.rnd() * 24;
      const j = this.count++;
      this.x[j] = x + nx * r * 0.5; this.y[j] = y + ny * r * 0.5; this.z[j] = z + nz * r * 0.5;
      this.vx[j] = nx * sp; this.vy[j] = ny * sp; this.vz[j] = nz * sp;
      this.r[j] = rr; this.size[j] = size - 1; this.hp[j] = rockHp(size - 1); this.age[j] = 0;
    }
  }

  // ---- what a segment strikes: the result of `probe`
  /** The segment `probe` tests, in a typed array (no boxed numbers): a, b, and the skin's extra thickness. */
  private readonly sg = new Float64Array(7);
  private hKind = 0; private hSite = -1; private hRock = -1; private hRad = 0; private hD2 = 0; private hBest = 0;

  /** The nearest rock or fragment the segment a-b touches, its skin `inflate` units thicker: into the h* fields; false if none. Most
   *  rocks are turned away by plain arithmetic on the segment's bounding sphere. Kind 1 a belt's rock, 2 a fragment. */
  private probe(hz: Hazards): boolean {
    const g = this.sg, ax = g[0], ay = g[1], az = g[2], bx = g[3], by = g[4], bz = g[5], inflate = g[6];
    const sites = hz.sites, dx = bx - ax, dy = by - ay, dz = bz - az, l2 = dx * dx + dy * dy + dz * dz;
    const mx = ax + dx * 0.5, my = ay + dy * 0.5, mz = az + dz * 0.5, hl = Math.sqrt(l2) * 0.5;
    let best = Infinity, kind = 0, bi = -1, bk = -1, brad = 0, bd2 = 0;
    if (sites.enabled) {
      for (let i = 0; i < sites.count; i++) {
        const rocks = hz.rocks[i];
        if (!rocks || !hz.live[i] || sites.list[i].kind !== Poi.OreBelt) continue;
        const r = sites.rel[i], reach = BELT_REACH + hl + inflate, cx0 = r.x - mx, cy0 = r.y - my, cz0 = r.z - mz;
        if (cx0 * cx0 + cy0 * cy0 + cz0 * cz0 > reach * reach) continue;
        for (let k = 0, n = hz.rockCount[i]; k < n; k++) {
          const rad = rocks[k * 4 + 3];
          if (rad <= 0) continue;
          const ex = r.x + rocks[k * 4], ey = r.y + rocks[k * 4 + 1], ez = r.z + rocks[k * 4 + 2], fx = ex - mx, fy = ey - my, fz = ez - mz, lim = rad + inflate + hl;
          if (fx * fx + fy * fy + fz * fz > lim * lim) continue;
          let t = l2 > 0 ? ((ex - ax) * dx + (ey - ay) * dy + (ez - az) * dz) / l2 : 0;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const qx = ax + dx * t - ex, qy = ay + dy * t - ey, qz = az + dz * t - ez, d2 = qx * qx + qy * qy + qz * qz, sk = rad + inflate;
          if (d2 >= sk * sk) continue;
          const td = t * t * l2;
          if (td < best) { best = td; kind = 1; bi = i; bk = k; brad = rad; bd2 = d2; }
        }
      }
    }
    for (let f = 0; f < this.count; f++) {
      const rad = this.r[f], ex = this.x[f], ey = this.y[f], ez = this.z[f], fx = ex - mx, fy = ey - my, fz = ez - mz, lim = rad + inflate + hl;
      if (fx * fx + fy * fy + fz * fz > lim * lim) continue;
      let t = l2 > 0 ? ((ex - ax) * dx + (ey - ay) * dy + (ez - az) * dz) / l2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const qx = ax + dx * t - ex, qy = ay + dy * t - ey, qz = az + dz * t - ez, d2 = qx * qx + qy * qy + qz * qz, sk = rad + inflate;
      if (d2 >= sk * sk) continue;
      const td = t * t * l2;
      if (td < best) { best = td; kind = 2; bk = f; brad = rad; bd2 = d2; }
    }
    this.hKind = kind; this.hSite = bi; this.hRock = bk; this.hRad = brad; this.hD2 = bd2; this.hBest = best;
    return kind !== 0;
  }

  /** Applies `damage` to what `probe` found; true if it was destroyed (it broke, with its drops and fragments). `mine`: the beam's. Where
   *  the struck rock's centre is goes to cx, cy, cz. */
  private cx = 0; private cy = 0; private cz = 0;
  private strike(damage: number, hz: Hazards, mine: boolean): boolean {
    const sites = hz.sites, bi = this.hSite, bk = this.hRock, brad = this.hRad;
    let size: number, dead: boolean;
    if (this.hKind === 1) {
      const rocks = hz.rocks[bi]!, r = sites.rel[bi];
      this.cx = r.x + rocks[bk * 4]; this.cy = r.y + rocks[bk * 4 + 1]; this.cz = r.z + rocks[bk * 4 + 2]; size = rockSize(brad);
      dead = hz.damageRock(bi, bk, damage) <= 0;
    } else {
      this.cx = this.x[bk]; this.cy = this.y[bk]; this.cz = this.z[bk]; size = this.size[bk];
      this.hp[bk] -= damage; dead = this.hp[bk] <= 0;
      if (dead) this.removeFrag(bk);
    }
    this.flash(this.cx, this.cy, this.cz, brad);
    if (dead) this.breakAt(this.cx, this.cy, this.cz, brad, size, mine);
    return dead;
  }

  /** One step of `dt` seconds: the fragments drift, then every bolt's step (from where it was to where it is) is tested, the beam
   *  cuts, the missiles fly and blow up. A bolt that strikes ends there, with its sparks. */
  step(dt: number, w: Weapon, hz: Hazards): void {
    this.ranOut = false;
    for (let i = 0; i < FLASH_CAP; i++) if (this.ft[i] > 0) this.ft[i] -= dt;
    for (let i = this.count - 1; i >= 0; i--) {
      this.age[i] += dt;
      if (this.age[i] > FRAG_LIFE) { this.removeFrag(i); continue; }
      this.x[i] += this.vx[i] * dt; this.y[i] += this.vy[i] * dt; this.z[i] += this.vz[i] * dt;
    }
    const hostile = w.hostile;
    for (let b = w.count - 1; b >= 0; b--) {
      const ax = w.px[b], ay = w.py[b], az = w.pz[b], bx = w.x[b], by = w.y[b], bz = w.z[b], dmg = w.dmg[b];
      const g = this.sg; g[0] = ax; g[1] = ay; g[2] = az; g[3] = bx; g[4] = by; g[5] = bz; g[6] = dmg;
      if (hostile && (hostile.strikeSeg ? hostile.strikeSeg(g, Dmg.Kinetic) : hostile.strike(ax, ay, az, bx, by, bz, dmg, Dmg.Kinetic))) { w.remove(b); continue; }
      g[6] = 0;
      if (!this.probe(hz)) continue;
      // the surface point: back from the nearest approach along the bolt by the half chord
      const dx = bx - ax, dy = by - ay, dz = bz - az, l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      const along = Math.max(0, Math.sqrt(this.hBest) - Math.sqrt(Math.max(0, this.hRad * this.hRad - this.hD2))), ix = ax + dx / l * along, iy = ay + dy / l * along, iz = az + dz / l * along;
      const dead = this.strike(dmg, hz, false);
      w.impact(ix, iy, iz, dx, dy, dz, dead);
      w.remove(b);
    }
    if (w.beamOn) this.cut(dt, w, hz); else w.beamHit = false;
    this.fly(dt, w, hz);
  }

  /** The beam this step: from the muzzle along the nose for its range, cutting the nearest rock it meets at its damage a second. */
  private cut(dt: number, w: Weapon, hz: Hazards): void {
    const m = w.muzzle, d = w.dir, e = w.beamEnd, range = w.loadout.beam.range || BEAM.range;
    let ex = m.x + d.x * range, ey = m.y + d.y * range, ez = m.z + d.z * range;
    w.beamHit = false;
    const ho = w.hostile;
    if (ho?.strike(m.x, m.y, m.z, ex, ey, ez, w.loadout.beam.dps * dt, Dmg.Thermal)) {
      w.beamHit = true;
      if (ho.hit) { ex = ho.hit.x; ey = ho.hit.y; ez = ho.hit.z; }
    }
    const g = this.sg; g[0] = m.x; g[1] = m.y; g[2] = m.z; g[3] = ex; g[4] = ey; g[5] = ez; g[6] = 0;
    if (!w.beamHit && this.probe(hz)) {
      const along = Math.max(0, Math.sqrt(this.hBest) - Math.sqrt(Math.max(0, this.hRad * this.hRad - this.hD2)));
      ex = m.x + d.x * along; ey = m.y + d.y * along; ez = m.z + d.z * along; w.beamHit = true;
      const dead = this.strike(w.loadout.beam.dps * dt, hz, true);
      if (dead) w.impact(ex, ey, ez, d.x, d.y, d.z, true, 16);
      else if (w.beamT <= 0) { w.beamT = 0.07; w.impact(ex, ey, ez, d.x, d.y, d.z, false, 4, false); }
    }
    e.x = ex; e.y = ey; e.z = ez;
  }

  /** The missiles: guided to their rock (while it stands), flown, and blown up on touching anything or at the end of their life. */
  private fly(dt: number, w: Weapon, hz: Hazards): void {
    const out = this.near, sites = hz.sites;
    for (let i = w.mc - 1; i >= 0; i--) {
      const ax = w.mx[i], ay = w.my[i], az = w.mz[i];
      w.mage[i] += dt;
      const site = w.msite[i], rk = w.mrock[i];
      if ((site >= 0 && this.rockPos(hz, site, rk, out)) || (site === HOSTILE_SITE && !!w.hostile?.where?.(rk, out))) {
        const sv = this.sv, st = this.st;
        sv.x = w.mvx[i]; sv.y = w.mvy[i]; sv.z = w.mvz[i]; st.x = out.x - ax; st.y = out.y - ay; st.z = out.z - az;
        steer(sv, st, MISSILE.turn * dt, missileSpeed(w.mage[i]), out);
        w.mvx[i] = out.x; w.mvy[i] = out.y; w.mvz[i] = out.z;
      } else {
        if (site !== -1) w.msite[i] = -1;   // its rock (or ship) is gone: it flies on straight
        const v = missileSpeed(w.mage[i]), l = Math.sqrt(w.mvx[i] * w.mvx[i] + w.mvy[i] * w.mvy[i] + w.mvz[i] * w.mvz[i]) || 1;
        w.mvx[i] *= v / l; w.mvy[i] *= v / l; w.mvz[i] *= v / l;
      }
      const bx = ax + w.mvx[i] * dt, by = ay + w.mvy[i] * dt, bz = az + w.mvz[i] * dt;
      w.mx[i] = bx; w.my[i] = by; w.mz[i] = bz;
      w.mpuff[i] += dt;
      while (w.mpuff[i] >= 0.035) { w.mpuff[i] -= 0.035; const pf = w.pf; pf.x = bx - w.mvx[i] * w.mpuff[i]; pf.y = by - w.mvy[i] * w.mpuff[i]; pf.z = bz - w.mvz[i] * w.mpuff[i]; w.puff(); }
      let bang = w.mage[i] >= MISSILE.life, hx = bx, hy = by, hz2 = bz;
      const g = this.sg; g[0] = ax; g[1] = ay; g[2] = az; g[3] = bx; g[4] = by; g[5] = bz; g[6] = MISSILE.fuse;
      if (this.probe(hz)) {
        bang = true;
        const dx = bx - ax, dy = by - ay, dz = bz - az, l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1, t = Math.sqrt(this.hBest) / l;
        hx = ax + dx * t; hy = ay + dy * t; hz2 = az + dz * t;
      } else if (w.hostile?.strike(ax, ay, az, bx, by, bz, 0, Dmg.Em)) { bang = true; const h = w.hostile.hit; if (h) { hx = h.x; hy = h.y; hz2 = h.z; } }   // the touch is the fuse; the blast does the damage
      if (!bang) continue;
      w.removeMissile(i);
      this.blast(hx, hy, hz2, w, hz);
    }
    void sites;
  }

  /** Where rock `k` of belt site `i` is, into `out`; false if it is gone. */
  rockPos(hz: Hazards, i: number, k: number, out: Vec3): boolean {
    const rocks = hz.rocks[i];
    if (!rocks || !hz.live[i] || k < 0 || k >= hz.rockCount[i] || rocks[k * 4 + 3] <= 0) return false;
    const r = hz.sites.rel[i];
    out.x = r.x + rocks[k * 4]; out.y = r.y + rocks[k * 4 + 1]; out.z = r.z + rocks[k * 4 + 2];
    return true;
  }

  /** A missile's explosion at (x, y, z): every rock and fragment inside the radius takes damage that falls with distance; a rock that
   *  breaks splits as any does, and its fragments are not hit by the same blast. */
  blast(x: number, y: number, z: number, w: Weapon, hz: Hazards): void {
    const R = MISSILE.radius, total = MISSILE.kinetic + MISSILE.em, sites = hz.sites, n0 = this.count;
    let hit = false, kill = false;
    if (w.hostile?.blast?.(x, y, z, R, MISSILE.kinetic, MISSILE.em)) hit = true;
    if (sites.enabled) {
      for (let i = 0; i < sites.count; i++) {
        const rocks = hz.rocks[i];
        if (!rocks || !hz.live[i] || sites.list[i].kind !== Poi.OreBelt) continue;
        const r = sites.rel[i], reach = BELT_REACH + R, cx0 = r.x - x, cy0 = r.y - y, cz0 = r.z - z;
        if (cx0 * cx0 + cy0 * cy0 + cz0 * cz0 > reach * reach) continue;
        for (let k = 0, n = hz.rockCount[i]; k < n; k++) {
          const rad = rocks[k * 4 + 3];
          if (rad <= 0) continue;
          const ex = r.x + rocks[k * 4], ey = r.y + rocks[k * 4 + 1], ez = r.z + rocks[k * 4 + 2], fx = ex - x, fy = ey - y, fz = ez - z, lim = R + rad;
          const d2 = fx * fx + fy * fy + fz * fz;
          if (d2 >= lim * lim) continue;
          const dmg = blastDamage(total, Math.sqrt(d2), R, rad);
          if (dmg <= 0) continue;
          hit = true;
          this.flash(ex, ey, ez, rad);
          if (hz.damageRock(i, k, dmg) <= 0) { kill = true; this.breakAt(ex, ey, ez, rad, rockSize(rad)); }
        }
      }
    }
    for (let f = Math.min(n0, this.count) - 1; f >= 0; f--) {
      const rad = this.r[f], fx = this.x[f] - x, fy = this.y[f] - y, fz = this.z[f] - z, d2 = fx * fx + fy * fy + fz * fz, lim = R + rad;
      if (d2 >= lim * lim) continue;
      const dmg = blastDamage(total, Math.sqrt(d2), R, rad);
      if (dmg <= 0) continue;
      hit = true; this.flash(this.x[f], this.y[f], this.z[f], rad);
      this.hp[f] -= dmg;
      if (this.hp[f] <= 0) { kill = true; const cx = this.x[f], cy = this.y[f], cz = this.z[f], sz = this.size[f]; this.removeFrag(f); this.breakAt(cx, cy, cz, rad, sz); }
    }
    w.boom(x, y, z, R, hit, kill);
  }

  /** The best rock in the lock cone of the ship at (px, py, pz) looking along the unit (nx, ny, nz): its site and rock into `lockSite`,
   *  `lockRock` and the position into `near`; false if none. Belt rocks only (fragments move and are renumbered). */
  lockSite = -1; lockRock = -1;
  scanLock(hz: Hazards, px: number, py: number, pz: number, nx: number, ny: number, nz: number, half: number, reach: number): boolean {
    const sites = hz.sites;
    let best = -2;
    if (!sites.enabled) return false;
    for (let i = 0; i < sites.count; i++) {
      const rocks = hz.rocks[i];
      if (!rocks || !hz.live[i] || sites.list[i].kind !== Poi.OreBelt) continue;
      const r = sites.rel[i], br = BELT_REACH + reach, cx0 = r.x - px, cy0 = r.y - py, cz0 = r.z - pz;
      if (cx0 * cx0 + cy0 * cy0 + cz0 * cz0 > br * br) continue;
      for (let k = 0, n = hz.rockCount[i]; k < n; k++) {
        const rad = rocks[k * 4 + 3];
        if (rad <= 0) continue;
        const ex = r.x + rocks[k * 4] - px, ey = r.y + rocks[k * 4 + 1] - py, ez = r.z + rocks[k * 4 + 2] - pz;
        const c = coneScore(nx, ny, nz, ex, ey, ez, rad, half, reach);
        if (c > best) { best = c; this.lockSite = i; this.lockRock = k; this.near.x = ex + px; this.near.y = ey + py; this.near.z = ez + pz; }
      }
    }
    return best > -2;
  }

  /** The lock's step for this frame (the page calls it before the weapon's): looks for a rock in the cone while the selected missile
   *  is open and loaded, and feeds the lock. */
  seek(dt: number, w: Weapon, hz: Hazards, px: number, py: number, pz: number, nx: number, ny: number, nz: number, on: boolean): void {
    const L = w.lock;
    if (!on || !w.loadout.missiles || w.ammo <= 0) { if (L.state !== 0) L.reset(); return; }
    // a hostile ship comes first (I4): one held stays while in the cone, else the best in it
    const ho = w.hostile;
    if (ho?.scan && ho.where) {
      let id = -1;
      if (L.site === HOSTILE_SITE && ho.where(L.rock, this.near) &&
        coneScore(nx, ny, nz, this.near.x - px, this.near.y - py, this.near.z - pz, ho.radiusOf?.(L.rock) ?? 0, MISSILE.cone, MISSILE.reach) > -2) id = L.rock;
      if (id < 0) { id = ho.scan(px, py, pz, nx, ny, nz, MISSILE.cone, MISSILE.reach); if (id >= 0) ho.where(id, this.near); }
      if (id >= 0) { L.step(dt, true, HOSTILE_SITE, id, this.near.x, this.near.y, this.near.z, w.loadout.missile.lock); return; }
    }
    // a target already held stays while it is in the cone (no flicker between two rocks)
    let found = false;
    if (L.site >= 0 && this.rockPos(hz, L.site, L.rock, this.near)) {
      const rad = hz.rocks[L.site]![L.rock * 4 + 3];
      if (coneScore(nx, ny, nz, this.near.x - px, this.near.y - py, this.near.z - pz, rad, MISSILE.cone, MISSILE.reach) > -2) { found = true; this.lockSite = L.site; this.lockRock = L.rock; }
    }
    if (!found) found = this.scanLock(hz, px, py, pz, nx, ny, nz, MISSILE.cone, MISSILE.reach);
    L.step(dt, found, this.lockSite, this.lockRock, this.near.x, this.near.y, this.near.z, w.loadout.missile.lock);
    if (found && L.site === this.lockSite && L.rock === this.lockRock) { L.x = this.near.x; L.y = this.near.y; L.z = this.near.z; }
  }

  /** Where a drop of this step is, into `out`. */
  dropAt(i: number, out: Vec3): Vec3 { out.x = this.dropX[i]; out.y = this.dropY[i]; out.z = this.dropZ[i]; return out; }
}
