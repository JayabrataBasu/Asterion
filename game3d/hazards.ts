/** Hazard sites (blueprint A9, M4 D5): the pulsar, the ion storm, the comet and the ore-rich belt, given their effects.
 *  Pure: no DOM, no graphics; the page feeds `Hazards.step` the Voyage's clock and the ship, and applies what it finds
 *  (hazardDraw.ts paints the staging). Everything here is deterministic from the site's seed and the clock, so a
 *  Continue or a reload shows the same sky; nothing is made per frame (a site's data is made when the ship comes into
 *  its range and let go when it leaves, and all of it goes with the Game on a jump).
 *
 *  Numbers: the 2D rules (src/sim/sim.ts updateExplore, updateComet, triggerPoi) read at HK 3D units a 2D unit. The
 *  bodies' own scale is 150 (SCALE.radiusK), but a Wren flies 118 u/s (boost 224) outside cruise, so ranges of that
 *  size could not be left on foot: HK is 40, a pulsar's reach 12 800 (a minute at boost), a storm's 16 800.
 *    pulsar   radiation 12/s x (1 - d/320), here only in the beam, times (1 - EM resist)   (2D: all round)
 *    storm    shields off within 420 (full at 300 and in), the scan at half speed
 *    comet    25 damage on touching the head, 3 s between touches (2D); here 40, "heavy"
 *    belt     26 rocks within 120 (2D); here 120 rocks of 60-140 units within 1 500 (a line through it meets one every
 *             1 400 units or so), scrap from a gentle touch */
import { Rng } from '../src/core/util';
import { Poi } from '../src/sim/galaxy';
import { WREN } from '../src/sim/ships';
import { type Vec3, norm, v3 } from './math';
import type { Sites } from './sites';
import { CONTACT_BASE, CONTACT_K, CONTACT_MAX } from './voyageHull';

/** 3D units per 2D unit of a hazard's range. */
export const HK = 40;

// ---- pulsar
export const PULSAR_RANGE = 320 * HK;
/** Radiation a second at the pulsar itself, in the beam (2D 12). */
export const PULSAR_RATE = 12;
/** A jet is as long as this on the screen (and past the damage range). */
export const PULSAR_JET = 4 * PULSAR_RANGE;
/** Seconds a jet takes to come round. */
export const PULSAR_PERIOD = 8;
/** The beam is full strength within this angle of a jet's axis and gone from the second (radians). */
export const BEAM_FULL = 0.25, BEAM_GONE = 0.45;
/** The ship's EM resist (ships.ts: the Wren's 0): radiation is times one minus it. */
export const EM_RESIST = WREN.resist.em;

// ---- ion storm
export const STORM_RANGE = 420 * HK, STORM_FULL = 300 * HK;
/** Above this level the shields are out and the scan is slowed (2D 0.3). */
export const STORM_LEVEL = 0.3;
/** The share of its recharge the boost keeps in a storm. */
export const STORM_BOOST_K = 0.25;
export const STORM_POINTS = 220;

// ---- comet
/** The orbit: a long ellipse that passes through the site's centre; its semi-axes. */
export const COMET_LONG = 24_000, COMET_SHORT = 9_000;
export const COMET_HEAD = 300;
/** Heavy damage on touching the head, and the pause before it can touch again (2D 25 and 3 s). */
export const COMET_DAMAGE = 40, COMET_PAUSE = 3;
export const COMET_TAIL = 30_000;

// ---- belt
export const BELT_RADIUS = 1_500, BELT_ROCKS = 120, BELT_ROCK_MIN = 60, BELT_ROCK_MAX = 140;
/** A rock touched at or under this speed (flight.ts's 22 u/s) is chipped for scrap; faster, it hurts. */
export const CHIP_SPEED = 22;
/** Scrap a chip gives: 2 or 3, by the rock's size (2D asteroid sizes 2 and 3); at most this much a visit. */
export const CHIP_SCRAP_MAX = 80;
/** Seconds between two rock damages. */
export const ROCK_PAUSE = 1;
/** Seconds of grace after the clock has jumped (a pause, a first step). */
export const GRACE = 1.5;
/** The Wren's radius (ships.ts). */
export const SHIP_RADIUS = WREN.radius;

/** Each effect is made and drawn within this range of its site, and let go beyond 1.25 times it. */
export const LIVE_RANGE: Readonly<Record<number, number>> = { [Poi.Pulsar]: 150_000, [Poi.IonStorm]: 120_000, [Poi.Comet]: 160_000, [Poi.OreBelt]: 60_000 };

export const isHazard = (kind: number): boolean => kind === Poi.Pulsar || kind === Poi.IonStorm || kind === Poi.Comet || kind === Poi.OreBelt;

const rngOf = (seed: number, salt: number): Rng => new Rng(((Math.imul(Math.floor(seed * 0x7fffffff) | 0, 0x9e3779b1) ^ Math.imul(salt, 0x85ebca6b)) >>> 0) || 1);
const TAU = Math.PI * 2;

/** What a site's seed gives, kept once made so that a frame makes no generator: two orthonormal axes by salt, and a
 *  number in [0, 1) by salt. */
/** The most entries the seed caches hold before they start over (they are pure functions of the seed). */
const CACHE_CAP = 512;
const axesMade = new Map<number, readonly [Vec3, Vec3]>(), drawsMade = new Map<number, number>();
const keyOf = (seed: number, salt: number): number => Math.floor(seed * 0x7fffffff) * 16 + salt;
/** Two orthonormal axes from a site's seed (`e1`, `e2` are set). */
export function axes(seed: number, salt: number, e1: Vec3, e2: Vec3): void {
  let a = axesMade.get(keyOf(seed, salt));
  if (!a) {
    const r = rngOf(seed, salt), p = v3(), q = v3();
    const rand = (o: Vec3): Vec3 => { o.x = r.next() * 2 - 1; o.y = r.next() * 2 - 1; o.z = r.next() * 2 - 1; return o; };
    norm(p, rand(p));
    rand(q);
    const d = p.x * q.x + p.y * q.y + p.z * q.z;
    q.x -= p.x * d; q.y -= p.y * d; q.z -= p.z * d;
    norm(q, q);
    if (axesMade.size >= CACHE_CAP) axesMade.clear();   // bounded; the axes are a pure function of the seed
    axesMade.set(keyOf(seed, salt), a = [p, q]);
  }
  e1.x = a[0].x; e1.y = a[0].y; e1.z = a[0].z; e2.x = a[1].x; e2.y = a[1].y; e2.z = a[1].z;
}
/** The first draw of the generator seeded by (seed, salt). */
export function draw(seed: number, salt: number): number {
  let d = drawsMade.get(keyOf(seed, salt));
  if (d === undefined) { if (drawsMade.size >= CACHE_CAP) drawsMade.clear(); drawsMade.set(keyOf(seed, salt), d = rngOf(seed, salt).next()); }
  return d;
}

// ================================================================== pulsar
const tmpA = v3(), tmpB = v3();
/** The pulsar's jet axis at clock `t` (a unit vector, into `out`); the other jet is its opposite. The axis comes round
 *  in a plane fixed by the site's seed, once every PULSAR_PERIOD. */
export function jetAt(seed: number, t: number, out: Vec3): Vec3 {
  axes(seed, 1, tmpA, tmpB);
  const a = TAU * (t / PULSAR_PERIOD + draw(seed, 2)), c = Math.cos(a), s = Math.sin(a);
  out.x = tmpA.x * c + tmpB.x * s; out.y = tmpA.y * c + tmpB.y * s; out.z = tmpA.z * c + tmpB.z * s;
  return out;
}

/** Share of the beam's strength at an angle off a jet's axis, given the absolute cosine (both jets). */
export function beamGain(absCos: number): number {
  const c0 = Math.cos(BEAM_FULL), c1 = Math.cos(BEAM_GONE);
  return absCos >= c0 ? 1 : absCos <= c1 ? 0 : (absCos - c1) / (c0 - c1);
}

/** Radiation a second at distance `d` from a pulsar, `absCos` off its jet axis: 2D's 12 x (1 - d / 320) in the beam,
 *  times what the ship's EM resist lets through. 0 beyond PULSAR_RANGE and out of the beam. */
export function pulsarDps(d: number, absCos: number, em = EM_RESIST): number {
  if (!(d < PULSAR_RANGE)) return 0;
  return PULSAR_RATE * (1 - d / PULSAR_RANGE) * beamGain(absCos) * (1 - em);
}

// ================================================================== ion storm
/** Storm level 0..1 at distance `d` from its centre: full within STORM_FULL, falling to 0 at STORM_RANGE (2D). */
export function stormLevel(d: number): number {
  return d >= STORM_RANGE ? 0 : d <= STORM_FULL ? 1 : (STORM_RANGE - d) / (STORM_RANGE - STORM_FULL);
}

/** The cloud's points (x, y, z from its centre), `STORM_POINTS` of them, into `out`; denser in the middle. */
export function stormPoints(seed: number, out: Float32Array): number {
  const r = rngOf(seed, 3), n = Math.min(STORM_POINTS, Math.floor(out.length / 3));
  for (let i = 0; i < n; i++) {
    const z = r.next() * 2 - 1, a = r.next() * TAU, s = Math.sqrt(1 - z * z), d = STORM_RANGE * Math.pow(r.next(), 0.6);
    out[i * 3] = Math.cos(a) * s * d; out[i * 3 + 1] = z * d * 0.8; out[i * 3 + 2] = Math.sin(a) * s * d;
  }
  return n;
}

// ================================================================== comet
const ca = v3(), cb = v3();
/** The comet's head from its site's centre at clock `t`: round a long ellipse that passes through the centre (angle 0),
 *  once in `cometPeriod(seed)` seconds. A function of the clock and the seed alone. */
export function cometOffset(seed: number, t: number, out: Vec3): Vec3 {
  axes(seed, 4, ca, cb);
  const th = TAU * (t / cometPeriod(seed) + draw(seed, 5)), c = Math.cos(th) - 1, s = Math.sin(th);
  const A = COMET_LONG, B = COMET_SHORT;
  out.x = ca.x * A * c + cb.x * B * s; out.y = ca.y * A * c + cb.y * B * s; out.z = ca.z * A * c + cb.z * B * s;
  return out;
}
/** Seconds a comet takes to come round: 120 to 200. */
export function cometPeriod(seed: number): number { return 120 + 80 * draw(seed, 6); }

// ================================================================== belt
/** The belt's rocks into `out` (x, y, z from its centre, radius, four floats each): `BELT_ROCKS` of them, in a flattened
 *  ball, none touching another. Returns how many. */
export function beltRocks(seed: number, out: Float32Array): number {
  const r = rngOf(seed, 7), max = Math.min(BELT_ROCKS, Math.floor(out.length / 4));
  let n = 0;
  for (let tries = 0; n < max && tries < max * 20; tries++) {
    const z = r.next() * 2 - 1, a = r.next() * TAU, s = Math.sqrt(1 - z * z), d = BELT_RADIUS * Math.cbrt(r.next());
    const x = Math.cos(a) * s * d, y = z * d * 0.4, w = Math.sin(a) * s * d;
    const rad = BELT_ROCK_MIN + (BELT_ROCK_MAX - BELT_ROCK_MIN) * r.next() * r.next();
    let ok = true;
    for (let k = 0; k < n && ok; k++) {
      const dx = out[k * 4] - x, dy = out[k * 4 + 1] - y, dz = out[k * 4 + 2] - w, m = out[k * 4 + 3] + rad + 20;
      if (dx * dx + dy * dy + dz * dz < m * m) ok = false;
    }
    if (!ok) continue;
    out[n * 4] = x; out[n * 4 + 1] = y; out[n * 4 + 2] = w; out[n * 4 + 3] = rad; n++;
  }
  return n;
}
/** A rock's size class by radius (2D asteroid sizes 2 and 3): the scrap a chip gives. */
export const rockSize = (r: number): number => (r > (BELT_ROCK_MIN + BELT_ROCK_MAX) * 0.5 ? 3 : 2);
/** Hit points of a rock by size class (2D: 2.5 a size at 1 damage a bolt; here 10 a size at GUN.damage 10). */
export const rockHp = (size: number): number => size * 10;
/** Damage from striking a rock at `speed` (voyageHull.ts's contact rule); 0 at a chip's speed or under. */
export function rockDamage(speed: number): number {
  return speed <= CHIP_SPEED ? 0 : Math.min(CONTACT_MAX, CONTACT_BASE + (speed - CHIP_SPEED) * CONTACT_K);
}

// ================================================================== geometry
/** Squared distance from point (px, py, pz) to the segment a-b (a to b, six numbers); the nearest point goes to `near`. */
export function segment(ax: number, ay: number, az: number, bx: number, by: number, bz: number, px: number, py: number, pz: number, near: Vec3): number {
  const dx = bx - ax, dy = by - ay, dz = bz - az, l2 = dx * dx + dy * dy + dz * dz;
  let t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy + (pz - az) * dz) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  near.x = ax + dx * t; near.y = ay + dy * t; near.z = az + dz * t;
  const ex = near.x - px, ey = near.y - py, ez = near.z - pz;
  return ex * ex + ey * ey + ez * ez;
}

// ================================================================== the system's hazards in a flight
export type AlertLevel = 'low' | 'critical';
/** The warning lines (text first): fixed strings, none made per frame. */
export const ALERT = {
  pulsarNear: 'PULSAR AHEAD - STAY OUT OF ITS BEAM',
  pulsarIn: 'PULSAR BEAM SWEEPS HERE - LEAVE',
  pulsarHit: 'RADIATION - GET OUT OF THE BEAM',
  stormNear: 'ION STORM AHEAD - SHIELDS FAIL INSIDE',
  stormIn: 'ION STORM - SHIELDS OFFLINE - LEAVE',
  cometNear: 'COMET ORBIT - WATCH ITS TAIL',
  cometIn: 'COMET INBOUND - STEER CLEAR',
  beltNear: 'ROCK FIELD AHEAD - SLOW DOWN',
  beltIn: 'ROCK FIELD - FLY SLOW, TOUCH GENTLY FOR SCRAP',
} as const;
const PRIORITY: Record<string, number> = {
  [ALERT.pulsarNear]: 1, [ALERT.stormNear]: 1, [ALERT.cometNear]: 1, [ALERT.beltNear]: 1,
  [ALERT.pulsarIn]: 2, [ALERT.beltIn]: 2, [ALERT.stormIn]: 3, [ALERT.cometIn]: 4, [ALERT.pulsarHit]: 5,
};

export class Hazards {
  /** What the last step found. */
  radiation = 0;
  storm = 0;
  /** Damage to take: comet touches and rock strikes. */
  contact = 0;
  /** A rock stopped the ship: put it at `push` and take its speed down. */
  bounced = false;
  readonly push = v3();
  /** Where the scrap of this step's chip flies off from (the active body's coordinates; valid when `scrap` > 0). */
  readonly chip = v3();
  /** Scrap chipped this step. */
  scrap = 0;
  alert = ''; alertLevel: AlertLevel = 'low';
  /** The comets' heads from the active body, by site index (drawn from these). */
  readonly heads: readonly Vec3[];
  /** The way each comet's tail points: away from the star, as a unit vector (the star is the system's origin). */
  readonly tails: readonly Vec3[];
  /** The storms' points, the belts' rocks, by site index: made in range, let go beyond it. */
  readonly points: (Float32Array | null)[];
  readonly rocks: (Float32Array | null)[];
  readonly rockCount: Int32Array;
  /** Per site: in range (made and drawn). */
  readonly live: Uint8Array;
  private readonly chipped: (Uint8Array | null)[];
  /** Per belt site: the rocks' hit points (made with its rocks) and which rocks have been destroyed (kept for the Game's life, so
   *  a belt left and met again does not give its rocks back; a destroyed rock's radius is 0). */
  readonly hp: (Float32Array | null)[];
  private readonly broke: (Uint8Array | null)[];
  /** Per belt site: scrap it has given for good (the Voyage's record, loaded once a visit; at most CHIP_SCRAP_MAX ever). */
  readonly gathered: Int32Array;
  private loaded = false;
  /** False in a dogfight (dogHazards.ts): belt rocks are the fight's own rocks there, so none is struck, bounced or chipped here. */
  collide = true;
  private readonly prev = v3(); private havePrev = false;
  private readonly near = v3(); private readonly scratch = v3();
  private cometCool = 0; private rockCool = 0; private lastT = -1e9;

  constructor(readonly sites: Sites, readonly em = EM_RESIST) {
    const n = sites.count;
    this.heads = sites.list.map(() => v3());
    this.tails = sites.list.map(() => v3());
    this.points = sites.list.map(() => null);
    this.rocks = sites.list.map(() => null);
    this.chipped = sites.list.map(() => null);
    this.hp = sites.list.map(() => null);
    this.broke = sites.list.map(() => null);
    this.rockCount = new Int32Array(n);
    this.gathered = new Int32Array(n);
    this.live = new Uint8Array(n);
  }

  /** Nothing happens this step (a pause, a fight, a menu): the outputs are clear. */
  idle(): void { this.radiation = 0; this.storm = 0; this.contact = 0; this.bounced = false; this.scrap = 0; this.alert = ''; this.alertLevel = 'low'; this.havePrev = false; }

  /** Takes up what the belts have given in earlier visits (once a visit; `saved(site)` is the Voyage's record). */
  load(saved: (site: number) => number): void {
    if (this.loaded) return;
    this.loaded = true;
    for (let i = 0; i < this.gathered.length; i++) if (this.sites.list[i].kind === Poi.OreBelt) this.gathered[i] = Math.max(this.gathered[i], Math.min(CHIP_SCRAP_MAX, saved(i)));
  }

  /** Lets go of every site's data (the Game ends: a jump). */
  dispose(): void {
    this.loaded = false;
    for (let i = 0; i < this.points.length; i++) { this.points[i] = null; this.rocks[i] = null; this.chipped[i] = null; this.hp[i] = null; this.broke[i] = null; this.live[i] = 0; }
  }

  /** `dmg` to rock `k` of belt site `i` (its hit points then are returned: 0 or less means destroyed, and the rock is gone: its
   *  radius 0, for the ship, the picture and the next visit). 1 for a rock that is not there. */
  damageRock(i: number, k: number, dmg: number): number {
    const a = this.rocks[i], hp = this.hp[i];
    if (!a || !hp || a[k * 4 + 3] <= 0) return 1;
    hp[k] -= dmg;
    if (hp[k] <= 0) { a[k * 4 + 3] = 0; (this.broke[i] ??= new Uint8Array(BELT_ROCKS))[k] = 1; }
    return hp[k];
  }

  private offer(text: string, level: AlertLevel): void {
    if ((PRIORITY[text] ?? 0) > (PRIORITY[this.alert] ?? 0)) { this.alert = text; this.alertLevel = level; }
  }

  /** One step of `dt` seconds at the Voyage clock `t`, the ship at `pos` (the active body's coordinates) moving at `speed`.
   *  Allocates nothing once a site's data is made. */
  step(t: number, dt: number, pos: Readonly<Vec3>, speed: number): void {
    this.radiation = 0; this.storm = 0; this.contact = 0; this.bounced = false; this.scrap = 0; this.alert = ''; this.alertLevel = 'low';
    this.cometCool -= dt; this.rockCool -= dt;
    // the clock ran on while the game stood (a menu): the sky has moved, so give the pilot a moment before it can hurt
    if (t - this.lastT > 0.5) { this.cometCool = Math.max(this.cometCool, GRACE); this.rockCool = Math.max(this.rockCool, GRACE); }
    this.lastT = t;
    const sites = this.sites;
    if (!sites.enabled) { this.dispose(); this.havePrev = false; return; }
    // a jump of the picture (a change of body, a harness move) is not a stretch of flight
    const jx = pos.x - this.prev.x, jy = pos.y - this.prev.y, jz = pos.z - this.prev.z;
    const far = 30_000 * dt + 50;
    if (!this.havePrev || jx * jx + jy * jy + jz * jz > far * far) { this.prev.x = pos.x; this.prev.y = pos.y; this.prev.z = pos.z; this.havePrev = true; }
    for (let i = 0; i < sites.count; i++) {
      const kind = sites.list[i].kind;
      if (!isHazard(kind)) continue;
      const d = sites.distance(i, pos), seed = sites.list[i].seed, range = LIVE_RANGE[kind];
      if (d < range) this.live[i] = 1;
      else if (d > range * 1.25) { this.live[i] = 0; this.points[i] = null; this.rocks[i] = null; this.chipped[i] = null; this.hp[i] = null; }
      if (kind === Poi.Pulsar) this.pulsar(i, seed, t, d, pos);
      else if (kind === Poi.IonStorm) this.stormAt(i, seed, d);
      else if (kind === Poi.Comet) this.comet(i, seed, t, d, pos);
      else this.belt(i, seed, d, pos, speed);
    }
    this.prev.x = pos.x; this.prev.y = pos.y; this.prev.z = pos.z;
  }

  private pulsar(i: number, seed: number, t: number, d: number, pos: Readonly<Vec3>): void {
    if (d > PULSAR_RANGE * 1.6) return;
    if (d >= PULSAR_RANGE) { this.offer(ALERT.pulsarNear, 'low'); return; }
    const r = this.sites.rel[i], j = jetAt(seed, t, this.scratch);
    const c = Math.abs(((pos.x - r.x) * j.x + (pos.y - r.y) * j.y + (pos.z - r.z) * j.z) / (d || 1));
    const dps = pulsarDps(d, c, this.em);
    if (dps > 0) { this.radiation = Math.max(this.radiation, dps); this.offer(ALERT.pulsarHit, 'critical'); }
    else this.offer(ALERT.pulsarIn, 'low');
  }

  private stormAt(i: number, seed: number, d: number): void {
    if (this.live[i] && !this.points[i]) { const p = new Float32Array(STORM_POINTS * 3); stormPoints(seed, p); this.points[i] = p; }
    if (d > STORM_RANGE * 1.4) return;
    const level = stormLevel(d);
    if (level > this.storm) this.storm = level;
    if (level > STORM_LEVEL) this.offer(ALERT.stormIn, 'critical');
    else this.offer(ALERT.stormNear, 'low');
  }

  private comet(i: number, seed: number, t: number, d: number, pos: Readonly<Vec3>): void {
    if (d > COMET_LONG * 3) return;
    const h = this.heads[i], r = this.sites.rel[i];
    const o = cometOffset(seed, t, this.scratch);
    h.x = r.x + o.x; h.y = r.y + o.y; h.z = r.z + o.z;
    const sp = this.sites.list[i].pos, tl = this.tails[i], ax = sp.x + o.x, ay = sp.y + o.y, az = sp.z + o.z, al = Math.sqrt(ax * ax + ay * ay + az * az) || 1;
    tl.x = ax / al; tl.y = ay / al; tl.z = az / al;
    const dh = Math.sqrt((h.x - pos.x) ** 2 + (h.y - pos.y) ** 2 + (h.z - pos.z) ** 2);
    if (dh < 12_000) this.offer(ALERT.cometIn, dh < 4_000 ? 'critical' : 'low');
    else this.offer(ALERT.cometNear, 'low');
    // the head and the ship both move: the ship's step is tested against the head where it is now (a cruise step is
    // longer than the head's width)
    const reach = COMET_HEAD + SHIP_RADIUS;
    if (this.cometCool <= 0 && segment(this.prev.x, this.prev.y, this.prev.z, pos.x, pos.y, pos.z, h.x, h.y, h.z, this.near) < reach * reach) {
      this.contact += COMET_DAMAGE; this.cometCool = COMET_PAUSE;
    }
  }

  private belt(i: number, seed: number, d: number, pos: Readonly<Vec3>, speed: number): void {
    if (this.live[i] && !this.rocks[i]) {
      const a = new Float32Array(BELT_ROCKS * 4);
      this.rockCount[i] = beltRocks(seed, a); this.rocks[i] = a; this.chipped[i] = new Uint8Array(BELT_ROCKS);
      const hp = new Float32Array(BELT_ROCKS), gone = this.broke[i];
      for (let k = 0; k < this.rockCount[i]; k++) { hp[k] = rockHp(rockSize(a[k * 4 + 3])); if (gone && gone[k]) a[k * 4 + 3] = 0; }
      this.hp[i] = hp;
    }
    if (d < BELT_RADIUS * 3) this.offer(d < BELT_RADIUS * 1.2 ? ALERT.beltIn : ALERT.beltNear, 'low');
    const a = this.rocks[i];
    if (!a || !this.collide || d > BELT_RADIUS + BELT_ROCK_MAX + 400) return;
    const r = this.sites.rel[i], chipped = this.chipped[i]!, reach = SHIP_RADIUS;
    for (let k = 0; k < this.rockCount[i]; k++) {
      if (a[k * 4 + 3] <= 0) continue;   // shot to pieces
      const x = r.x + a[k * 4], y = r.y + a[k * 4 + 1], z = r.z + a[k * 4 + 2], rad = a[k * 4 + 3] + reach;
      if (segment(this.prev.x, this.prev.y, this.prev.z, pos.x, pos.y, pos.z, x, y, z, this.near) >= rad * rad) continue;
      // out to the rock's surface, along the line from its centre to where the ship came nearest
      let nx = this.near.x - x, ny = this.near.y - y, nz = this.near.z - z, l = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (l < 1e-6) { nx = pos.x - x; ny = pos.y - y; nz = pos.z - z; l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1; }
      this.push.x = x + nx / l * (rad + 1); this.push.y = y + ny / l * (rad + 1); this.push.z = z + nz / l * (rad + 1);
      this.bounced = true;
      if (speed <= CHIP_SPEED) {
        if (!chipped[k] && this.gathered[i] < CHIP_SCRAP_MAX) {
          chipped[k] = 1;
          const got = Math.min(rockSize(a[k * 4 + 3]), CHIP_SCRAP_MAX - this.gathered[i]);
          this.gathered[i] += got; this.scrap += got;
          // where the chip flies off: out from the rock, along the ship's side of it
          this.chip.x = this.push.x + nx / l * 200; this.chip.y = this.push.y + ny / l * 200; this.chip.z = this.push.z + nz / l * 200;
        }
      } else if (this.rockCool <= 0) { this.contact += rockDamage(speed); this.rockCool = ROCK_PAUSE; }
      return;   // one rock a step
    }
  }
}
