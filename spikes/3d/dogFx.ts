/** The dogfight's effects, first form (D 5 "Feedback"): sparks where a bolt strikes, a short burst on a struck hull,
 *  a simple explosion with debris when an enemy or the player dies, and each enemy's fading engine trail (the last
 *  0.8 s, a ring of 48 samples). Read from the view's events by cursor under the contract's rules; the staged
 *  explosion, the respawn ring and damage smoke are T12's. Deterministic: everything random is a hash of the seed
 *  and the event's number. Nothing allocates per frame. */
import { DT } from '../../src/sim/sim';
import { COLOUR, CRISP, type CellCanvas, Pri, type Projector, type Rgb, Role } from './dogCells';
import { DOG } from './dogConfig';
import { DogEv, type DogView, EState, ROOM, evSlot } from './dogTypes';
import { type Vec3, v3 } from './math';
import { RAIDER } from './meshes';

export const FX = Object.freeze({
  /** Effects alive at once; the oldest is dropped. */
  slots: 64,
  /** Spark core (3 frames), thrown sparks, hull burst, explosion: lifetimes. */
  sparkCore: 3 * DT, sparkLife: 0.25, burstLife: 0.1, blastLife: 0.9,
  /** Thrown sparks per hit and their speed. */
  sparks: 3, sparkSpeed: 60,
  /** Explosion: world radius growing from blastR0 to blastR1; on screen at least blastMinCols x blastMinRows half
   *  sizes, at most blastMaxCols; white core for blastWhite; debris pieces at debrisMin..debrisMax a second. The wreck
   *  drifts on at blastDrift of the enemy's velocity. */
  blastR0: 10, blastR1: 30, blastMinCols: 4, blastMinRows: 2, blastMaxCols: 20, blastWhite: 3 * DT,
  debris: 16, debrisMin: 40, debrisMax: 120, blastDrift: 0.5,
  /** Trail: samples per enemy over DOG.enemyTrail seconds; most cells one segment may take; a jump this long
   *  between samples starts a new trail. */
  trailSamples: 48, trailSegCells: 30, trailJump: 300,
});
export const BLAST_RAMP = '@%#*+=-:.';

const enum Kind { Spark, Blast }

/** Integer hash -> [0, 1). */
function hash(n: number): number {
  let h = Math.imul(n ^ 0x5bd1e995, 0x27d4eb2d);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

const pa = { x: 0, y: 0, depth: 0 }, pb = { x: 0, y: 0, depth: 0 };
const wa = v3();

export class DogFx {
  private cursor = 0; private lastTime = -Infinity;
  // effects: a ring
  private readonly kind = new Uint8Array(FX.slots);
  private readonly t = new Float64Array(FX.slots);
  private readonly pos = new Float64Array(FX.slots * 3);
  private readonly vel = new Float64Array(FX.slots * 3);
  private readonly num = new Int32Array(FX.slots);
  private readonly who = new Int8Array(FX.slots);
  private head = 0; private live = 0;
  // trails: per enemy a ring of samples
  private readonly tPos = new Float64Array(ROOM.enemies * FX.trailSamples * 3);
  private readonly tTime = new Float64Array(ROOM.enemies * FX.trailSamples);
  private readonly tHead = new Int32Array(ROOM.enemies);
  private readonly tCount = new Int32Array(ROOM.enemies);

  constructor(readonly seed: number) {}

  /** Effects alive now (for tests). */
  get effects(): number { return this.live; }
  /** Samples in enemy i's trail (for tests). */
  trailLength(i: number): number { return this.tCount[i]; }

  /** Drops every effect and trail. */
  clear(): void { this.live = 0; this.tCount.fill(0); }

  paint(canvas: CellCanvas, proj: Projector, view: DogView): void {
    this.read(view);
    this.sample(view);
    this.paintTrails(canvas, proj, view);
    this.paintEffects(canvas, proj, view);
  }

  // ---------------------------------------------------------------- events

  private read(view: DogView): void {
    const ev = view.events;
    if (view.time < this.lastTime || ev.total < this.cursor) { this.clear(); this.cursor = ev.total; }
    this.lastTime = view.time;
    if (ev.total - this.cursor > ROOM.events) this.cursor = ev.total - ROOM.events;
    for (; this.cursor < ev.total; this.cursor++) {
      const s = evSlot(this.cursor), k = ev.kind[s], who = ev.who[s];
      if (k === DogEv.Restart) { this.clear(); continue; }
      if (k === DogEv.EnemyHit || k === DogEv.RockHit) this.add(Kind.Spark, ev, s, this.cursor, who);
      else if (k === DogEv.PlayerDown) this.add(Kind.Blast, ev, s, this.cursor, -1); // D 4.1: at 0 hull, an explosion
      else if (k === DogEv.EnemyKill) { this.add(Kind.Blast, ev, s, this.cursor, who); if (who >= 0 && who < ROOM.enemies) this.tCount[who] = 0; }
      else if (k === DogEv.EnemySpawn && who >= 0 && who < ROOM.enemies) this.tCount[who] = 0;
    }
    // forget what has run its course (oldest first)
    while (this.live > 0) {
      const o = (this.head - this.live + FX.slots) % FX.slots;
      if (view.time - this.t[o] < (this.kind[o] === Kind.Blast ? FX.blastLife : FX.sparkLife)) break;
      this.live--;
    }
  }

  private add(kind: Kind, ev: DogView['events'], s: number, n: number, who: number): void {
    const o = this.head;
    this.head = (this.head + 1) % FX.slots;
    if (this.live < FX.slots) this.live++;
    this.kind[o] = kind; this.num[o] = n; this.who[o] = who; this.t[o] = ev.t[s];
    for (let k = 0; k < 3; k++) { this.pos[o * 3 + k] = ev.pos[s * 3 + k]; this.vel[o * 3 + k] = ev.vel[s * 3 + k]; }
  }

  // ---------------------------------------------------------------- trails

  private sample(view: DogView): void {
    const every = DOG.enemyTrail / FX.trailSamples, n = FX.trailSamples;
    for (let i = 0; i < ROOM.enemies; i++) {
      const e = view.enemies[i];
      if (i >= view.foes || e.state === EState.Dead) { this.tCount[i] = 0; continue; }
      engine(wa, e.pos, e.q);
      const c = this.tCount[i], h = this.tHead[i];
      if (c > 0) {
        const last = (h - 1 + n) % n, b = (i * n + last) * 3;
        if (view.time - this.tTime[i * n + last] < every - 1e-9) continue;
        const dx = wa.x - this.tPos[b], dy = wa.y - this.tPos[b + 1], dz = wa.z - this.tPos[b + 2];
        if (dx * dx + dy * dy + dz * dz > FX.trailJump * FX.trailJump) this.tCount[i] = 0;
      }
      const slot = this.tCount[i] === 0 ? 0 : h, b = (i * n + slot) * 3;
      this.tPos[b] = wa.x; this.tPos[b + 1] = wa.y; this.tPos[b + 2] = wa.z; this.tTime[i * n + slot] = view.time;
      this.tHead[i] = (slot + 1) % n;
      this.tCount[i] = Math.min(n, this.tCount[i] + 1);
    }
  }

  private paintTrails(canvas: CellCanvas, proj: Projector, view: DogView): void {
    const n = FX.trailSamples;
    for (let i = 0; i < ROOM.enemies; i++) {
      const c = this.tCount[i];
      if (c === 0) continue;
      const e = view.enemies[i];
      engine(wa, e.pos, e.q);
      let haveA = proj.project(wa, pa), ageA = 0;
      for (let k = 0; k < c; k++) {
        const s = (this.tHead[i] - 1 - k + 2 * n) % n, b = (i * n + s) * 3;
        const age = view.time - this.tTime[i * n + s];
        if (age > DOG.enemyTrail) break;
        wa.x = this.tPos[b]; wa.y = this.tPos[b + 1]; wa.z = this.tPos[b + 2];
        const haveB = proj.project(wa, pb);
        if (haveA && haveB) segment(canvas, pa, pb, ageA, age);
        pa.x = pb.x; pa.y = pb.y; pa.depth = pb.depth; haveA = haveB; ageA = age;
      }
    }
  }

  // ---------------------------------------------------------------- sparks and explosions

  private paintEffects(canvas: CellCanvas, proj: Projector, view: DogView): void {
    for (let j = 0; j < this.live; j++) {
      const o = (this.head - this.live + j + FX.slots) % FX.slots;
      const age = Math.max(0, view.time - this.t[o]);
      if (this.kind[o] === Kind.Spark) this.spark(canvas, proj, o, age);
      else this.blast(canvas, proj, o, age);
    }
  }

  private spark(canvas: CellCanvas, proj: Projector, o: number, age: number): void {
    if (age >= FX.sparkLife) return;
    const px = this.pos[o * 3], py = this.pos[o * 3 + 1], pz = this.pos[o * 3 + 2];
    wa.x = px; wa.y = py; wa.z = pz;
    if (proj.project(wa, pa)) {
      const d = pa.depth - (this.who[o] >= 0 ? RAIDER.radius : 0);
      if (age < FX.sparkCore) canvas.put(pa.x, pa.y, '✦', Pri.Blast, Role.Hit, COLOUR.hit, 1, d, CRISP);
      if (age < FX.burstLife && this.who[o] >= 0) {
        const k = 1 - age / FX.burstLife;
        canvas.put(pa.x - 1, pa.y, '×', Pri.Blast, Role.Hit, COLOUR.hit, k, d, 0);
        canvas.put(pa.x + 1, pa.y, '×', Pri.Blast, Role.Hit, COLOUR.hit, k, d, 0);
        canvas.put(pa.x, pa.y + 1, '·', Pri.Blast, Role.Hit, COLOUR.hit, k, d, 0);
        canvas.put(pa.x, pa.y - 1, '·', Pri.Blast, Role.Hit, COLOUR.hit, k, d, 0);
      }
    }
    // thrown sparks: back along the bolt, scattered
    const vx = this.vel[o * 3], vy = this.vel[o * 3 + 1], vz = this.vel[o * 3 + 2];
    const vl = Math.sqrt(vx * vx + vy * vy + vz * vz) || 1, k = 1 - age / FX.sparkLife, n = this.num[o];
    for (let s = 0; s < FX.sparks; s++) {
      const h = this.seed * 7919 + n * 31 + s * 3;
      const sx = -vx / vl + (hash(h) - 0.5) * 1.6, sy = -vy / vl + (hash(h + 1) - 0.5) * 1.6, sz = -vz / vl + (hash(h + 2) - 0.5) * 1.6;
      const sl = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1, r = FX.sparkSpeed * age / sl;
      wa.x = px + sx * r; wa.y = py + sy * r; wa.z = pz + sz * r;
      if (proj.project(wa, pb)) canvas.put(pb.x, pb.y, '·', Pri.Blast, Role.Hit, COLOUR.hit, k, pb.depth, 0);
    }
  }

  private blast(canvas: CellCanvas, proj: Projector, o: number, age: number): void {
    if (age >= FX.blastLife) return;
    const u = age / FX.blastLife, drift = FX.blastDrift * age;
    const cx = this.pos[o * 3] + this.vel[o * 3] * drift, cy = this.pos[o * 3 + 1] + this.vel[o * 3 + 1] * drift;
    const cz = this.pos[o * 3 + 2] + this.vel[o * 3 + 2] * drift;
    wa.x = cx; wa.y = cy; wa.z = cz;
    const R = FX.blastR0 + (FX.blastR1 - FX.blastR0) * Math.sqrt(u);
    if (proj.project(wa, pa)) {
      const rc = Math.min(FX.blastMaxCols, Math.max(FX.blastMinCols, R * proj.rows / (proj.tanY * pa.depth)));
      const rr = Math.max(FX.blastMinRows, rc / 2), d = pa.depth - R;
      const rgb: Rgb = age < FX.blastWhite ? COLOUR.blastCore : u < 0.25 ? COLOUR.blast1 : u < 0.55 ? COLOUR.blast2 : COLOUR.blast3;
      const k = age < FX.blastWhite ? 1 : 1 - 0.6 * u;
      const x0 = Math.floor(pa.x), y0 = Math.floor(pa.y), hw = Math.ceil(rc), hh = Math.ceil(rr);
      for (let y = -hh; y <= hh; y++) for (let x = -hw; x <= hw; x++) {
        const q = (x / rc) ** 2 + (y / rr) ** 2;
        if (q > 1) continue;
        // denser in the middle and early; ragged by a hash so the edge is not a clean ellipse
        const g = Math.sqrt(q) * 0.55 + u * 0.55 + (hash(this.num[o] * 131 + (x + 64) * 977 + y) - 0.5) * 0.2;
        const gi = Math.min(BLAST_RAMP.length - 1, Math.max(0, Math.floor(g * BLAST_RAMP.length)));
        canvas.put(x0 + x + 0.5, y0 + y + 0.5, BLAST_RAMP[gi], Pri.Blast, Role.Blast, rgb, k, d, age < FX.blastWhite ? CRISP : 0);
      }
    }
    // debris
    const n = this.num[o], kd = 1 - u;
    for (let s = 0; s < FX.debris; s++) {
      const h = this.seed * 104729 + n * 61 + s * 5;
      const theta = hash(h) * 2 * Math.PI, z = hash(h + 1) * 2 - 1, rxy = Math.sqrt(1 - z * z);
      const sp = (FX.debrisMin + (FX.debrisMax - FX.debrisMin) * hash(h + 2)) * age;
      wa.x = cx + Math.cos(theta) * rxy * sp; wa.y = cy + Math.sin(theta) * rxy * sp; wa.z = cz + z * sp;
      if (proj.project(wa, pb)) canvas.put(pb.x, pb.y, s & 1 ? '×' : '·', Pri.Blast, Role.Blast, COLOUR.blast1, kd, pb.depth, 0);
    }
  }
}

/** The engine light of a pose into `o` (RAIDER.engine on it). */
function engine(o: Vec3, pos: Vec3, q: { x: number; y: number; z: number; w: number }): Vec3 {
  const x = RAIDER.engine[0], y = RAIDER.engine[1], z = RAIDER.engine[2];
  const tx = 2 * (q.y * z - q.z * y), ty = 2 * (q.z * x - q.x * z), tz = 2 * (q.x * y - q.y * x);
  o.x = pos.x + x + q.w * tx + (q.y * tz - q.z * ty);
  o.y = pos.y + y + q.w * ty + (q.z * tx - q.x * tz);
  o.z = pos.z + z + q.w * tz + (q.x * ty - q.y * tx);
  return o;
}

/** Trail cells from a to b (screen), fading with age. */
function segment(canvas: CellCanvas, a: { x: number; y: number; depth: number }, b: { x: number; y: number; depth: number },
  ageA: number, ageB: number): void {
  const dx = b.x - a.x, dy = b.y - a.y, n = Math.min(FX.trailSegCells, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))));
  for (let j = 0; j < n || j === 0; j++) {
    const s = n > 0 ? j / n : 0, age = ageA + (ageB - ageA) * s;
    const k = 1 - age / DOG.enemyTrail;
    if (k <= 0) return;
    canvas.put(a.x + dx * s, a.y + dy * s, age < 0.15 ? '•' : '·', Pri.Trail, Role.Trail, COLOUR.enemyTrail, k, a.depth + (b.depth - a.depth) * s, 0);
  }
}
