/** The ship's gun in Voyage and Free flight (M6 I1): one bolt at a time from a heat-limited gun, a fixed pool of bolts,
 *  and the effects' state (muzzle flash, impact sparks, hit marker, counters for the sound). Pure: no DOM, no graphics;
 *  weaponDraw.ts paints it and weaponSound.ts plays it. Fixed pools, nothing is allocated in a step.
 *
 *  What a bolt can hit is decided in shatter.ts (rocks) and, from I4 on, by `Weapon.hostile`: stations, traffic, wrecks
 *  and beacons are not hostile and are never tested, so a shot passes through them. */
import { type Quat, type Vec3, v3 } from './math';
import { noseOf, rightOf, upOf } from './dogMath';

export const GUN = Object.freeze({
  /** Bolt speed relative to the ship, and its life: about 1 400 units of reach. */
  speed: 1100, life: 1.25,
  /** Seconds between shots while held; heat added by a shot (1 is overheated); heat lost a second; the heat a locked gun
   *  must cool to before it fires again. A held trigger overheats in about 2.5 s and waits about 1.5 s. */
  every: 0.14, perShot: 0.055, cool: 0.34, resume: 0.45,
  /** Damage of a bolt (rock hit points are 10 a size). */
  damage: 10,
  /** Where a bolt starts from the ship's centre: ahead, to alternate sides, below. */
  ahead: 20, side: 7, down: 2,
  /** The tracer's length as a share of the bolt's speed (seconds), and the trail behind it. */
  tracer: 0.075,
  /** Seconds the muzzle flash and the hit marker last; the warning line stays. */
  flash: 0.07, marker: 0.18, warn: 1.4,
});
export const MAX_BOLTS = 48, MAX_SPARKS = 160;
/** Station dock range (stations.ts DOCK_RANGE): no firing inside it. */
export const SAFE_RANGE = 4_000;
export const WARN_SAFE = 'WEAPONS SAFE NEAR STATION', WARN_HOT = 'GUN OVERHEATED';

/** Whether a ship at `distance` from a station's centre is in its safe zone (Infinity: no station). */
export const inSafeZone = (distance: number): boolean => distance <= SAFE_RANGE;

/** The gun's heat and fire timing. */
export class Gun {
  heat = 0;
  /** Overheated: no firing until the heat is down to GUN.resume. */
  locked = false;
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
        shots++; this.cd += GUN.every; this.heat += GUN.perShot;
        if (this.heat >= 1) { this.heat = 1; this.locked = true; }
      }
      if (shots === 0 && this.cd < 0) this.cd = 0;
    }
    if (this.cd < 0) this.cd = 0;
    // a held trigger that can fire does not cool; anything else does
    if (!(held && !safe && !this.locked)) { this.heat = Math.max(0, this.heat - GUN.cool * dt); if (this.locked && this.heat <= GUN.resume) this.locked = false; }
    return shots;
  }
  reset(): void { this.heat = 0; this.locked = false; this.cd = 0; this.refused = ''; }
}

/** The weapon: gun, bolts, effects. Positions are in the active body's frame (as the ship's). */
export class Weapon {
  readonly gun = new Gun();
  /** Live bolts 0..count-1: position now and a step ago, velocity, age. */
  count = 0;
  readonly x = new Float64Array(MAX_BOLTS); readonly y = new Float64Array(MAX_BOLTS); readonly z = new Float64Array(MAX_BOLTS);
  readonly px = new Float64Array(MAX_BOLTS); readonly py = new Float64Array(MAX_BOLTS); readonly pz = new Float64Array(MAX_BOLTS);
  readonly vx = new Float64Array(MAX_BOLTS); readonly vy = new Float64Array(MAX_BOLTS); readonly vz = new Float64Array(MAX_BOLTS);
  readonly age = new Float32Array(MAX_BOLTS);
  /** Sparks: position, velocity, life left (0 free), heat colour 0 to 1. */
  readonly sx = new Float64Array(MAX_SPARKS); readonly sy = new Float64Array(MAX_SPARKS); readonly sz = new Float64Array(MAX_SPARKS);
  private readonly svx = new Float32Array(MAX_SPARKS); private readonly svy = new Float32Array(MAX_SPARKS); private readonly svz = new Float32Array(MAX_SPARKS);
  readonly slife = new Float32Array(MAX_SPARKS); readonly shot = new Float32Array(MAX_SPARKS);
  sparks = 0;
  /** The muzzle flash: seconds left, and where (the last shot's start). */
  flashT = 0; readonly muzzle = v3(); readonly dir = v3();
  /** The hit marker on the crosshair: seconds left, and whether the last hit destroyed something. */
  markT = 0; markKill = false;
  /** Counters that only rise (the sound reads the differences): shots fired, hits, kills. */
  shots = 0; hits = 0; kills = 0;
  /** The line to show (a refusal), and seconds left of it. */
  warning = ''; warnT = 0;
  /** Set by I4: a hostile target a bolt may strike. None: nothing but rocks is struck. */
  hostile: HostileHook | null = null;
  private side = 1; private seed = 0x2f6e2b1;
  private readonly nose = v3(); private readonly right = v3(); private readonly up = v3();

  private rnd(): number { let s = this.seed; s ^= s << 13; s ^= s >>> 17; s ^= s << 5; this.seed = s >>> 0 || 1; return (this.seed >>> 8) / 16777216; }

  /** Fires one bolt from the ship at `pos` (pose `q`, velocity `vel`). */
  fire(pos: Readonly<Vec3>, q: Readonly<Quat>, vel: Readonly<Vec3>): void {
    const n = noseOf(this.nose, q), r = rightOf(this.right, q), u = upOf(this.up, q);
    this.side = -this.side;
    const ox = pos.x + n.x * GUN.ahead + r.x * GUN.side * this.side - u.x * GUN.down,
      oy = pos.y + n.y * GUN.ahead + r.y * GUN.side * this.side - u.y * GUN.down,
      oz = pos.z + n.z * GUN.ahead + r.z * GUN.side * this.side - u.z * GUN.down;
    let i = this.count;
    if (i >= MAX_BOLTS) { i = 0; for (let k = 1; k < MAX_BOLTS; k++) if (this.age[k] > this.age[i]) i = k; } else this.count++;
    this.x[i] = this.px[i] = ox; this.y[i] = this.py[i] = oy; this.z[i] = this.pz[i] = oz;
    this.vx[i] = vel.x + n.x * GUN.speed; this.vy[i] = vel.y + n.y * GUN.speed; this.vz[i] = vel.z + n.z * GUN.speed; this.age[i] = 0;
    this.muzzle.x = ox; this.muzzle.y = oy; this.muzzle.z = oz; this.dir.x = n.x; this.dir.y = n.y; this.dir.z = n.z;
    this.flashT = GUN.flash; this.shots++;
  }

  /** One step of `dt` seconds. `held`: trigger, `armed`: the game lets the gun work (not paused, docked, in a menu, a
   *  dogfight), `safe`: inside a station's range. Returns the shots fired. */
  step(dt: number, pos: Readonly<Vec3>, q: Readonly<Quat>, vel: Readonly<Vec3>, held: boolean, armed: boolean, safe: boolean): number {
    // bolts first: one fired this step starts where it is born and flies from the next
    for (let i = this.count - 1; i >= 0; i--) {
      this.px[i] = this.x[i]; this.py[i] = this.y[i]; this.pz[i] = this.z[i];
      this.x[i] += this.vx[i] * dt; this.y[i] += this.vy[i] * dt; this.z[i] += this.vz[i] * dt;
      this.age[i] += dt;
      if (this.age[i] >= GUN.life) this.remove(i);
    }
    this.stepFx(dt);
    const shots = this.gun.step(dt, armed && held, safe);
    for (let s = 0; s < shots; s++) this.fire(pos, q, vel);
    if (this.gun.refused && this.gun.refused !== this.warning) { this.warning = this.gun.refused; this.warnT = GUN.warn; }
    else if (this.gun.refused) this.warnT = GUN.warn;
    return shots;
  }

  /** Removes bolt i (it hit something or ended). */
  remove(i: number): void {
    const l = --this.count;
    if (i === l) return;
    this.x[i] = this.x[l]; this.y[i] = this.y[l]; this.z[i] = this.z[l]; this.px[i] = this.px[l]; this.py[i] = this.py[l]; this.pz[i] = this.pz[l];
    this.vx[i] = this.vx[l]; this.vy[i] = this.vy[l]; this.vz[i] = this.vz[l]; this.age[i] = this.age[l];
  }

  /** A bolt struck at (x, y, z) travelling along (dx, dy, dz) (not unit): sparks fly back and out; `kill` marks a
   *  destroyed target. */
  impact(x: number, y: number, z: number, dx: number, dy: number, dz: number, kill: boolean): void {
    this.hits++; if (kill) this.kills++;
    this.markT = GUN.marker * (kill ? 1.8 : 1); this.markKill = kill;
    const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1, n = kill ? 22 : 9;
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
    this.count = 0; this.slife.fill(0); this.sparks = 0; this.flashT = 0; this.markT = 0; this.warning = ''; this.warnT = 0; this.gun.reset();
  }
}

/** I4's hook: a hostile target the bolts may strike. `strike` tests the bolt's step from (ax, ay, az) to (bx, by, bz) and, on a
 *  hit, applies `damage` and returns true (the bolt ends). Nothing implements it in I1. */
export interface HostileHook { strike(ax: number, ay: number, az: number, bx: number, by: number, bz: number, damage: number): boolean }
