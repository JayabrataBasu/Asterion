/** The ship's gun in Voyage and Free flight (M6 I1): one bolt at a time from a heat-limited gun, a fixed pool of bolts,
 *  and the effects' state (muzzle flash, impact sparks, hit marker, counters for the sound). Pure: no DOM, no graphics;
 *  weaponDraw.ts paints it and weaponSound.ts plays it. Fixed pools, nothing is allocated in a step.
 *
 *  What a bolt can hit is decided in shatter.ts (rocks) and, from I4 on, by `Weapon.hostile`: stations, traffic, wrecks
 *  and beacons are not hostile and are never tested, so a shot passes through them. */
import { FLASH_LIFE } from './boltLook';
import { type Quat, type Vec3, v3 } from './math';
import { noseOf, rightOf, upOf } from './dogMath';
import { Lock } from './missile';
import { type Loadout, MISSILE, Primary, SPREAD_GUN, loadoutFor, nextPrimary, pelletOffset } from './weaponTable';

export const GUN = Object.freeze({
  /** Bolt speed relative to the ship, and its life: about 1 400 units of reach. */
  speed: 1100, life: 1.25,
  /** Seconds between shots while held; heat added by a shot (1 is full); heat lost a second; the heat a locked gun (the
   *  spread's: the pulse never locks, see SOFT) must cool to before it fires again. K2: the pulse fires as long as the trigger
   *  is held: it heats 0.23 a second against 0.17 of cooling while firing, so it reaches SOFT.from after about 10 s at the full
   *  rate, then slows and settles near 75% of the rate (heat about 0.67); it never stops. */
  every: 0.14, perShot: 0.032, cool: 0.34, resume: 0.45,
  /** Damage of a bolt (rock hit points are 10 a size). */
  damage: 10,
  /** Where a bolt starts from the ship's centre: ahead, to alternate sides, below. */
  ahead: 20, side: 7, down: 2,
  /** The tracer's length as a share of the bolt's speed (seconds), and the trail behind it. */
  tracer: 0.075,
  /** Seconds the muzzle flash and the hit marker last; the warning line stays. */
  flash: FLASH_LIFE, marker: 0.18, warn: 1.4,
});
export const MAX_BOLTS = 48, MAX_SPARKS = 160, MAX_MISSILES = 8, MAX_SMOKE = 128, MAX_BOOMS = 6;
/** The line for a missile fired with an empty magazine. */
export const WARN_DRY = 'NO MISSILES';
/** Seconds a boom's flash lasts. */
/** P6: an explosion lives 1.3 s: flash 0-0.1, fireball to 0.55, debris and a smoke ring to 1.1, embers to the end (weaponDraw.ts). */
export const BOOM_T = 1.3;
/** Station dock range (stations.ts DOCK_RANGE): no firing inside it. */
export const SAFE_RANGE = 4_000;
export const WARN_SAFE = 'WEAPONS SAFE NEAR STATION', WARN_HOT = 'GUN OVERHEATED';
/** The pulse's soft limit (K2, owner: a held trigger fires on): above `from` the time between shots stretches, up to `slow` times
 *  longer at full heat, instead of a lockout; while it fires it still cools at `heldCool` of the rate. */
export const SOFT = Object.freeze({ from: 0.6, slow: 2, heldCool: 0.5 });

/** Whether a ship at `distance` from a station's centre is in its safe zone (Infinity: no station). */
export const inSafeZone = (distance: number): boolean => distance <= SAFE_RANGE;

/** The gun's heat and fire timing. */
export class Gun {
  heat = 0;
  /** The selected weapon's numbers (weapon.ts sets them from the loadout; the plain gun's by default). */
  every: number = GUN.every; perShot: number = GUN.perShot; cool: number = GUN.cool; resume: number = GUN.resume;
  /** Overheated: no firing until the heat is down to GUN.resume (never for a soft gun). */
  locked = false;
  /** The pulse (weapon.ts tune): no lockout; heat slows the fire instead (SOFT). */
  soft = true;
  private cd = 0;
  /** What the trigger was refused for this step: '' fired or not pulled, else a warning line. */
  refused = '';

  /** One step: `held` the trigger, `safe` in a station's range. Returns the shots to fire now (0 to 3). */
  step(dt: number, held: boolean, safe: boolean): number {
    this.refused = '';
    if (this.cd > 0) this.cd -= dt;
    let shots = 0;
    if (held && safe) this.refused = WARN_SAFE;
    else if (held && this.locked) this.refused = WARN_HOT;
    else if (held) {
      while (this.cd <= 0 && shots < 3 && !this.locked) {
        shots++; this.cd += this.every * this.stretch(); this.heat += this.perShot;
        if (this.heat >= 1) { this.heat = 1; if (!this.soft) this.locked = true; }
      }
      if (shots === 0 && this.cd < 0) this.cd = 0;
    }
    if (this.cd < 0) this.cd = 0;
    // a held trigger that can fire does not cool (a soft gun cools at SOFT.heldCool); anything else does
    const firing = held && !safe && !this.locked;
    if (!firing || this.soft) { this.heat = Math.max(0, this.heat - this.cool * (firing ? SOFT.heldCool : 1) * dt); if (this.locked && this.heat <= this.resume) this.locked = false; }
    return shots;
  }

  /** The beam: while held it burns `rate` heat a second; the same limits and refusals. Returns whether it fires this step. */
  beam(dt: number, held: boolean, safe: boolean, rate: number): boolean {
    this.refused = '';
    let on = false;
    if (held && safe) this.refused = WARN_SAFE;
    else if (held && this.locked) this.refused = WARN_HOT;
    else if (held) { on = true; this.heat += rate * dt; if (this.heat >= 1) { this.heat = 1; this.locked = true; } }
    this.cd = 0;
    if (!on) { this.heat = Math.max(0, this.heat - this.cool * dt); if (this.locked && this.heat <= this.resume) this.locked = false; }
    return on;
  }
  /** The soft gun's stretch of the time between shots: 1 up to SOFT.from, SOFT.slow at full heat. */
  stretch(): number { return this.soft && this.heat > SOFT.from ? 1 + (SOFT.slow - 1) * (this.heat - SOFT.from) / (1 - SOFT.from) : 1; }

  reset(): void { this.heat = 0; this.locked = false; this.cd = 0; this.refused = ''; }
}

/** The weapon: gun, bolts, missiles, effects. Positions are in the active body's frame (as the ship's). */
export class Weapon {
  readonly gun = new Gun();
  /** What the module levels give (weaponTable.ts); the plain ship's (level 0: pulse only) until the page sets it. */
  loadout: Loadout = loadoutFor([]);
  /** The selected primary (Primary.Pulse, Spread, Beam) and the missiles in the magazine (the page keeps the Voyage's in step;
   *  Free flight refills them, `free`). */
  sel = 0; ammo = 0; free = false; private refill = 0;
  /** Live bolts and pellets 0..count-1: position now and a step ago, velocity, age, damage, life, kind (0 pulse, 1 pellet). */
  count = 0;
  readonly x = new Float64Array(MAX_BOLTS); readonly y = new Float64Array(MAX_BOLTS); readonly z = new Float64Array(MAX_BOLTS);
  readonly px = new Float64Array(MAX_BOLTS); readonly py = new Float64Array(MAX_BOLTS); readonly pz = new Float64Array(MAX_BOLTS);
  readonly vx = new Float64Array(MAX_BOLTS); readonly vy = new Float64Array(MAX_BOLTS); readonly vz = new Float64Array(MAX_BOLTS);
  readonly age = new Float32Array(MAX_BOLTS); readonly dmg = new Float32Array(MAX_BOLTS); readonly life = new Float32Array(MAX_BOLTS); readonly kind = new Uint8Array(MAX_BOLTS);
  /** The beam: on this step, where it ends, whether it ends on something, and the time to the next hit sparks. */
  beamOn = false; readonly beamEnd = v3(); beamHit = false; beamT = 0;
  /** Homing missiles 0..mc-1: position, velocity, age, the rock locked (site, rock; -1 none), the smoke's carry. */
  mc = 0;
  readonly mx = new Float64Array(MAX_MISSILES); readonly my = new Float64Array(MAX_MISSILES); readonly mz = new Float64Array(MAX_MISSILES);
  readonly mvx = new Float64Array(MAX_MISSILES); readonly mvy = new Float64Array(MAX_MISSILES); readonly mvz = new Float64Array(MAX_MISSILES);
  readonly mage = new Float32Array(MAX_MISSILES); readonly msite = new Int16Array(MAX_MISSILES); readonly mrock = new Int16Array(MAX_MISSILES); readonly mpuff = new Float32Array(MAX_MISSILES);
  /** Smoke puffs: position, life left (0 free), life at birth. */
  readonly smx = new Float64Array(MAX_SMOKE); readonly smy = new Float64Array(MAX_SMOKE); readonly smz = new Float64Array(MAX_SMOKE);
  readonly smt = new Float32Array(MAX_SMOKE); readonly smt0 = new Float32Array(MAX_SMOKE);
  /** Explosions: centre, radius, seconds left (0 free). */
  readonly bx = new Float64Array(MAX_BOOMS); readonly by = new Float64Array(MAX_BOOMS); readonly bz = new Float64Array(MAX_BOOMS);
  readonly br = new Float32Array(MAX_BOOMS); readonly bt = new Float32Array(MAX_BOOMS);
  private boomAt = 0;
  /** The lock on a rock (missile.ts). */
  readonly lock = new Lock();
  /** The missile key was pressed (the page sets it; a step takes it). */
  wantMissile = false;
  /** Sparks: position, velocity, life left (0 free), heat colour 0 to 1. */
  readonly sx = new Float64Array(MAX_SPARKS); readonly sy = new Float64Array(MAX_SPARKS); readonly sz = new Float64Array(MAX_SPARKS);
  private readonly svx = new Float32Array(MAX_SPARKS); private readonly svy = new Float32Array(MAX_SPARKS); private readonly svz = new Float32Array(MAX_SPARKS);
  readonly slife = new Float32Array(MAX_SPARKS); readonly shot = new Float32Array(MAX_SPARKS);
  sparks = 0;
  /** The muzzle flash: seconds left, and where (the last shot's start), its direction and which weapon it was. */
  flashT = 0; flashKind = 0; readonly muzzle = v3(); readonly dir = v3();
  /** The hit marker on the crosshair: seconds left, and whether the last hit destroyed something. */
  markT = 0; markKill = false;
  /** Counters that only rise (the sound reads the differences): shots fired, hits, kills, spread shots, beam ticks, missiles
   *  launched, explosions, dry clicks. */
  shots = 0; hits = 0; kills = 0; spreads = 0; beamTicks = 0; launches = 0; booms = 0; dry = 0;
  private beamAcc = 0;
  /** The line to show (a refusal), and seconds left of it. */
  warning = ''; warnT = 0;
  /** Set by I4: a hostile target a bolt may strike. None: nothing but rocks is struck. */
  hostile: HostileHook | null = null;
  private side = 1; private seed = 0x2f6e2b1; private cdMissile = 0;
  private readonly nose = v3(); private readonly right = v3(); private readonly up = v3(); private readonly off = { x: 0, y: 0 };

  constructor() { this.dmg.fill(GUN.damage); this.life.fill(GUN.life); }

  private rnd(): number { let s = this.seed; s ^= s << 13; s ^= s >>> 17; s ^= s << 5; this.seed = s >>> 0 || 1; return (this.seed >>> 8) / 16777216; }

  /** Sets what the module levels give. A selection that is no longer open goes back to the pulse; the magazine is cut to its size. */
  setLoadout(l: Loadout): void {
    this.loadout = l;
    if (!l.has[this.sel]) this.sel = Primary.Pulse;
    if (this.ammo > l.missile.cap) this.ammo = l.missile.cap;
    this.tune();
  }

  /** The next open primary weapon (V in the page). Returns whether it changed. */
  cycle(): boolean {
    const n = nextPrimary(this.loadout, this.sel);
    if (n === this.sel) return false;
    this.sel = n; this.beamOn = false; this.tune();
    return true;
  }

  /** The gun's heat numbers for the selected weapon. */
  private tune(): void {
    const l = this.loadout, g = this.gun;
    g.cool = l.cool; g.soft = this.sel === Primary.Pulse;
    if (this.sel === Primary.Spread) { g.every = l.spread.every; g.perShot = l.spread.heat; }
    else { g.every = l.pulse.every; g.perShot = l.pulse.heat; }
    if (g.soft) g.locked = false;
  }

  private slot(): number {
    let i = this.count;
    if (i >= MAX_BOLTS) { i = 0; for (let k = 1; k < MAX_BOLTS; k++) if (this.age[k] > this.age[i]) i = k; } else this.count++;
    return i;
  }

  /** Where shots leave the ship: ahead, to alternate sides, below (into `muzzle`); the nose, right and up are kept. */
  private origin(pos: Readonly<Vec3>, q: Readonly<Quat>, alternate: boolean): void {
    if (alternate) this.side = -this.side;
    this.gunSide = alternate ? this.side : 0;
    this.atGun(pos, q);
  }
  /** The muzzle now, on the side the last shot left by. */
  private gunSide = 0;
  private atGun(pos: Readonly<Vec3>, q: Readonly<Quat>): void {
    const n = noseOf(this.nose, q), r = rightOf(this.right, q), u = upOf(this.up, q), sd = this.gunSide;
    this.muzzle.x = pos.x + n.x * GUN.ahead + r.x * GUN.side * sd - u.x * GUN.down;
    this.muzzle.y = pos.y + n.y * GUN.ahead + r.y * GUN.side * sd - u.y * GUN.down;
    this.muzzle.z = pos.z + n.z * GUN.ahead + r.z * GUN.side * sd - u.z * GUN.down;
    this.dir.x = n.x; this.dir.y = n.y; this.dir.z = n.z;
  }

  /** Fires one bolt from the ship at `pos` (pose `q`, velocity `vel`). */
  fire(pos: Readonly<Vec3>, q: Readonly<Quat>, vel: Readonly<Vec3>): void {
    this.origin(pos, q, true);
    const n = this.nose, i = this.slot(), m = this.muzzle;
    this.x[i] = this.px[i] = m.x; this.y[i] = this.py[i] = m.y; this.z[i] = this.pz[i] = m.z;
    this.vx[i] = vel.x + n.x * GUN.speed; this.vy[i] = vel.y + n.y * GUN.speed; this.vz[i] = vel.z + n.z * GUN.speed; this.age[i] = 0;
    this.dmg[i] = this.loadout.pulse.dmg; this.life[i] = GUN.life; this.kind[i] = 0;
    this.flashT = GUN.flash; this.flashKind = 0; this.shots++;
  }

  /** Fires the spread gun: the pellets in their cone, all from the middle. */
  fireSpread(pos: Readonly<Vec3>, q: Readonly<Quat>, vel: Readonly<Vec3>): void {
    this.origin(pos, q, false);
    const n = this.nose, r = this.right, u = this.up, m = this.muzzle, pel = this.loadout.spread, o = this.off;
    for (let k = 0; k < pel.n; k++) {
      pelletOffset(k, pel.n, SPREAD_GUN.half, o);
      let dx = n.x + r.x * o.x + u.x * o.y, dy = n.y + r.y * o.x + u.y * o.y, dz = n.z + r.z * o.x + u.z * o.y;
      const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1; dx /= l; dy /= l; dz /= l;
      const i = this.slot();
      this.x[i] = this.px[i] = m.x; this.y[i] = this.py[i] = m.y; this.z[i] = this.pz[i] = m.z;
      this.vx[i] = vel.x + dx * SPREAD_GUN.speed; this.vy[i] = vel.y + dy * SPREAD_GUN.speed; this.vz[i] = vel.z + dz * SPREAD_GUN.speed;
      this.age[i] = 0; this.dmg[i] = pel.dmg; this.life[i] = SPREAD_GUN.life; this.kind[i] = 1;
    }
    this.flashT = GUN.flash * 1.5; this.flashKind = 1; this.shots++; this.spreads++;
  }

  /** Launches a missile from the ship, on the rock the lock holds (none: straight ahead). */
  fireMissile(pos: Readonly<Vec3>, q: Readonly<Quat>): void {
    if (this.mc >= MAX_MISSILES) return;
    this.origin(pos, q, true);
    const n = this.nose, m = this.muzzle, i = this.mc++;
    this.mx[i] = m.x; this.my[i] = m.y; this.mz[i] = m.z;
    this.mvx[i] = n.x * MISSILE.v0; this.mvy[i] = n.y * MISSILE.v0; this.mvz[i] = n.z * MISSILE.v0;
    this.mage[i] = 0; this.mpuff[i] = 0;
    const l = this.lock;
    this.msite[i] = l.state === 2 ? l.site : -1; this.mrock[i] = l.state === 2 ? l.rock : -1;
    this.ammo--; this.launches++; this.flashT = GUN.flash * 2; this.flashKind = 2;
    if (this.ammo <= 0) this.lock.reset();
  }

  /** One step of `dt` seconds. `held`: trigger, `armed`: the game lets the gun work (not paused, docked, in a menu, a
   *  dogfight), `safe`: inside a station's range. Returns the shots fired. */
  step(dt: number, pos: Readonly<Vec3>, q: Readonly<Quat>, vel: Readonly<Vec3>, held: boolean, armed: boolean, safe: boolean): number {
    // bolts first: one fired this step starts where it is born and flies from the next
    for (let i = this.count - 1; i >= 0; i--) {
      this.px[i] = this.x[i]; this.py[i] = this.y[i]; this.pz[i] = this.z[i];
      this.x[i] += this.vx[i] * dt; this.y[i] += this.vy[i] * dt; this.z[i] += this.vz[i] * dt;
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) this.remove(i);
    }
    this.stepFx(dt);
    if (this.free && armed) {   // Free flight: the magazine fills itself, one missile every 2.5 s
      if (this.ammo < this.loadout.missile.cap) { this.refill += dt; if (this.refill >= 2.5) { this.refill = 0; this.ammo++; } } else this.refill = 0;
    }
    if (this.cdMissile > 0) this.cdMissile -= dt;
    let shots = 0, refused = '';
    if (this.sel === Primary.Beam) {
      const on = this.gun.beam(dt, armed && held, safe, this.loadout.beam.heat);
      this.beamOn = on;
      if (on) {
        this.origin(pos, q, false);
        this.beamAcc += dt; if (this.beamAcc >= 0.12) { this.beamAcc = 0; this.beamTicks++; }
      }
    } else {
      this.beamOn = false;
      shots = this.gun.step(dt, armed && held, safe);
      for (let s = 0; s < shots; s++) { if (this.sel === Primary.Spread) this.fireSpread(pos, q, vel); else this.fire(pos, q, vel); }
    }
    if (shots === 0 && this.flashT > 0) this.atGun(pos, q);   // the flash goes with the ship: left where the shot was made, it fell back through it
    refused = this.gun.refused;
    if (this.wantMissile) {
      this.wantMissile = false;
      if (armed && this.loadout.missiles) {
        if (safe) refused = WARN_SAFE;
        else if (this.ammo <= 0) { refused = WARN_DRY; this.dry++; }
        else if (this.cdMissile <= 0) { this.fireMissile(pos, q); this.cdMissile = MISSILE.every; shots++; }
      }
    }
    if (refused && refused !== this.warning) { this.warning = refused; this.warnT = GUN.warn; }
    else if (refused) this.warnT = GUN.warn;
    return shots;
  }

  /** Removes bolt i (it hit something or ended). */
  remove(i: number): void {
    const l = --this.count;
    if (i === l) return;
    this.x[i] = this.x[l]; this.y[i] = this.y[l]; this.z[i] = this.z[l]; this.px[i] = this.px[l]; this.py[i] = this.py[l]; this.pz[i] = this.pz[l];
    this.vx[i] = this.vx[l]; this.vy[i] = this.vy[l]; this.vz[i] = this.vz[l]; this.age[i] = this.age[l];
    this.dmg[i] = this.dmg[l]; this.life[i] = this.life[l]; this.kind[i] = this.kind[l];
  }

  /** Removes missile i (it blew up or ran out). */
  removeMissile(i: number): void {
    const l = --this.mc;
    if (i === l) return;
    this.mx[i] = this.mx[l]; this.my[i] = this.my[l]; this.mz[i] = this.mz[l]; this.mvx[i] = this.mvx[l]; this.mvy[i] = this.mvy[l]; this.mvz[i] = this.mvz[l];
    this.mage[i] = this.mage[l]; this.msite[i] = this.msite[l]; this.mrock[i] = this.mrock[l]; this.mpuff[i] = this.mpuff[l];
  }

  /** A puff of smoke at `pf` (set by the caller; no numbers are passed), living 0.9 s. */
  readonly pf = v3();
  puff(): void {
    for (let i = 0; i < MAX_SMOKE; i++) if (this.smt[i] <= 0) { this.smx[i] = this.pf.x; this.smy[i] = this.pf.y; this.smz[i] = this.pf.z; this.smt[i] = this.smt0[i] = 0.9; return; }
  }

  /** An explosion of radius `r` at a point: its flash, its sparks, a mark if it struck something; `hit`, `kill`: it struck or destroyed a rock. */
  boom(x: number, y: number, z: number, r: number, hit: boolean, kill: boolean): void {
    const i = this.boomAt; this.boomAt = (i + 1) % MAX_BOOMS;
    this.bx[i] = x; this.by[i] = y; this.bz[i] = z; this.br[i] = r; this.bt[i] = BOOM_T;
    this.booms++;
    if (hit) { this.hits++; if (kill) this.kills++; this.markT = GUN.marker * (kill ? 1.8 : 1); this.markKill = kill; }
    this.impact(x, y, z, 0, 0, 0, true, 30, false);
  }

  /** A bolt struck at (x, y, z) travelling along (dx, dy, dz) (not unit): sparks fly back and out; `kill` marks a
   *  destroyed target. `n` sparks (-1: 9, or 22 for a kill); `count`: it counts as a hit for the marker and the sound. */
  impact(x: number, y: number, z: number, dx: number, dy: number, dz: number, kill: boolean, n = -1, count = true): void {
    if (count) { this.hits++; if (kill) this.kills++; this.markT = GUN.marker * (kill ? 1.8 : 1); this.markKill = kill; }
    const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    if (n < 0) n = kill ? 22 : 9;
    for (let k = 0; k < n; k++) {
      let j = -1;
      if (this.sparks < MAX_SPARKS) { for (let m = 0; m < MAX_SPARKS; m++) if (this.slife[m] <= 0) { j = m; break; } }
      if (j < 0) return;
      const a = this.rnd() * 6.2832, u = this.rnd() * 2 - 1, s = Math.sqrt(1 - u * u), sp = 60 + this.rnd() * (kill ? 340 : 220);
      // mostly back along the bolt's way, spread round it
      const bx = -dx / l * 0.6 + Math.cos(a) * s, by = -dy / l * 0.6 + u, bz = -dz / l * 0.6 + Math.sin(a) * s;
      this.sx[j] = x; this.sy[j] = y; this.sz[j] = z;
      this.svx[j] = bx * sp; this.svy[j] = by * sp; this.svz[j] = bz * sp;
      this.slife[j] = 0.25 + this.rnd() * (kill ? 0.55 : 0.3); this.shot[j] = this.rnd(); this.sparks++;
    }
  }

  private stepFx(dt: number): void {
    if (this.flashT > 0) this.flashT -= dt;
    if (this.markT > 0) this.markT -= dt;
    if (this.warnT > 0) { this.warnT -= dt; if (this.warnT <= 0) this.warning = ''; }
    if (this.beamT > 0) this.beamT -= dt;
    for (let i = 0; i < MAX_BOOMS; i++) if (this.bt[i] > 0) this.bt[i] -= dt;
    for (let i = 0; i < MAX_SMOKE; i++) if (this.smt[i] > 0) this.smt[i] -= dt;
    if (this.sparks > 0) {
      const k = Math.exp(-2.2 * dt);
      for (let i = 0; i < MAX_SPARKS; i++) {
        if (this.slife[i] <= 0) continue;
        this.slife[i] -= dt;
        if (this.slife[i] <= 0) { this.sparks--; continue; }
        this.svx[i] *= k; this.svy[i] *= k; this.svz[i] *= k;
        this.sx[i] += this.svx[i] * dt; this.sy[i] += this.svy[i] * dt; this.sz[i] += this.svz[i] * dt;
      }
    }
  }

  /** Everything out is let go (a change of body: the coordinates change with it; a new flight). The gun cools. */
  clear(): void {
    this.count = 0; this.mc = 0; this.slife.fill(0); this.smt.fill(0); this.bt.fill(0); this.sparks = 0; this.flashT = 0; this.markT = 0; this.warning = ''; this.warnT = 0;
    this.beamOn = false; this.wantMissile = false; this.lock.reset(); this.gun.reset();
  }
}

/** I4's hook: a hostile target the bolts may strike. `strike` tests the bolt's step from (ax, ay, az) to (bx, by, bz) and, on a
 *  hit, applies `damage` and returns true (the bolt ends). Nothing implements it in I1. */
export interface HostileHook {
  strike(ax: number, ay: number, az: number, bx: number, by: number, bz: number, damage: number, kind?: number): boolean;
  /** As strike, from `g` = ax ay az bx by bz damage (filled in place by the hot caller). Optional. */
  strikeSeg?(g: Float64Array, kind?: number): boolean;
  /** A missile's blast (I3): radius, kinetic and EM damage at the centre; EM and kinetic ignore shields. Optional. */
  blast?(x: number, y: number, z: number, radius: number, kinetic: number, em: number): boolean;
  /** I4: where the last strike that returned true hit (the beam ends there). */
  readonly hit?: Vec3;
  /** I4: the best hostile in the lock cone (its id, -1 none), and where a locked one is now (false: gone). */
  scan?(px: number, py: number, pz: number, nx: number, ny: number, nz: number, half: number, reach: number): number;
  where?(id: number, out: Vec3): boolean;
  radiusOf?(id: number): number;
}
