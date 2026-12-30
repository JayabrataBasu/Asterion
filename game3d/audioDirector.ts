/** The audio director (P10): reads the game each frame and drives everything the new audio does: one-shot effects from the
 *  game's events, the engine and station hum, positional pan and loudness, the adaptive music. One for the page. The page
 *  and the Game call `feed` (once per frame) and `fx` (for a few events they know); all else is derived by watching counters
 *  and flags change. Allocation-free in a steady frame. The dogfight (a Game with `dog`) keeps its own voices (dogAudio.ts):
 *  here it only gets music and the UI sounds. */
import { type AudioBus, sharedBus } from './audioBus';
import { type Placed, axesOf, newPlaced, place } from './audioSpace';
import { EngineSound, StationHum, newEngineIn } from './engineSound';
import { Music, newMusicIn } from './music';
import { Place } from './musicPlan';
import { Fx, Sfx } from './sfx';
import { atmoDensity } from './planet';
import type { Vec3 } from './math';
import { TRAFFIC_CAP } from './traffic';

/** What the page knows that the Game does not; set before `feed`. */
export interface PageFlags { docked: boolean; docking: boolean; launching: boolean; charging: boolean; hyper: boolean; dead: boolean }
export const newFlags = (): PageFlags => ({ docked: false, docking: false, launching: false, charging: false, hyper: false, dead: false });

/** The part of the Game the director reads (the Game satisfies it structurally). */
export interface AudioGame {
  readonly title: boolean; readonly holding: boolean; readonly panel: unknown; readonly dog: unknown;
  readonly session: { readonly ship: { readonly pos: Vec3; readonly vel: Vec3; burn: number; readonly cruising: boolean } };
  readonly flight: { readonly world: { readonly planet: Parameters<typeof atmoDensity>[0] }; readonly origin: Readonly<Vec3> };
  readonly frame: { camQ: Readonly<{ x: number; y: number; z: number; w: number }> };
  readonly foes: { enabled: boolean; fired: number; hostiles: number; nearest: number; bc: number; kills: number;
    readonly bx: Float64Array; readonly by: Float64Array; readonly bz: Float64Array; readonly bage: Float32Array; readonly bside: Uint8Array; readonly bheavy: Uint8Array;
    readonly killX: Float64Array; readonly killY: Float64Array; readonly killZ: Float64Array; readonly killSide: Uint8Array; readonly hitFrom: Readonly<Vec3>;
    hits: number };
  readonly foeHud: { nHurt: number; nDown: number; warn: number; low: number };
  readonly station: { readonly shown: boolean; readonly rel: Readonly<Vec3> };
  readonly traffic: { readonly enabled: boolean; isShown(k: number): boolean; readonly rel: readonly Vec3[]; readonly speed: Float32Array };
  readonly system: { readonly star: number; readonly skySeed: number };
}

const ENGINE_DT = 1 / 20, MUSIC_DT = 1 / 30, KILL_RING = 32, PASS_NEAR = 450, PASS_MIN = 150, ALARM_GAP = 1.7;
const HUM_NEAR = 2500;

export class AudioDirector {
  readonly sfx: Sfx; readonly engine: EngineSound; readonly music: Music; readonly hum: StationHum;
  readonly flags: PageFlags = newFlags();
  private readonly ein = newEngineIn(); private readonly min = newMusicIn();
  private readonly axes = new Float64Array(6); private readonly pl: Placed = newPlaced();
  private fired = 0; private kills = 0;
  private wasDocked = false; private wasLaunching = false; private wasCharging = false; private wasHyper = false;
  private eAcc = 0; private mAcc = 0; private alarm = 0;
  private readonly near = new Uint8Array(TRAFFIC_CAP);
  private spent = 0;
  /** Milliseconds `feed` took (the harness reads the worst and the sum). */
  worstMs = 0; sumMs = 0; frames = 0;
  private readonly ring = new Float32Array(2048); private ringAt = 0; private readonly sorted = new Float32Array(2048);

  constructor(readonly bus: AudioBus = sharedBus) {
    this.sfx = new Sfx(bus); this.engine = new EngineSound(bus); this.music = new Music(bus); this.hum = new StationHum(bus);
  }

  /** From a click or key (autoplay rules). */
  unlock(): void { this.bus.unlock(); }

  /** A sound the page or the Game knows about; `pan`/`gain` from `where` or given. */
  fx(k: Fx, gain = 1, pan = 0): void { if (this.bus.ctx) this.sfx.play(k, gain, pan); }

  /** The pan and gain of a point `(x, y, z)` in the ship's frame, relative to the ship at `p`, for this frame's camera. */
  private at(x: number, y: number, z: number, p: Readonly<Vec3>, near?: number): Placed { return place(x - p.x, y - p.y, z - p.z, this.axes, this.pl, near); }

  /** Each frame. `seconds` of game time; `paused` the game is paused. */
  feed(g: AudioGame, seconds: number, paused: boolean): void {
    const bus = this.bus, ctx = bus.ctx;
    if (!ctx) return;
    const t0 = performance.now();
    bus.sync();
    const f = this.flags, ship = g.session.ship, p = ship.pos, dog = !!g.dog, fs = g.foes, live = !paused && !g.title && !g.holding && !g.panel && !f.dead;
    axesOf(g.frame.camQ, this.axes);
    // ---- counters the events come from: always followed, so nothing plays late
    const dFired = fs.fired - this.fired, dKills = fs.kills - this.kills;
    this.fired = fs.fired; this.kills = fs.kills;
    if (live && !dog) {
      if (dFired > 0 && dFired < 6) {   // the newest hostile bolt: the youngest of the first `bc`
        let b = -1, age = 1e9;
        for (let i = 0; i < fs.bc; i++) if (fs.bside[i] === 0 && fs.bage[i] < age) { age = fs.bage[i]; b = i; }
        if (b >= 0) { const q = this.at(fs.bx[b], fs.by[b], fs.bz[b], p); this.sfx.play(fs.bheavy[b] ? Fx.HostileHeavy : Fx.HostileShot, q.gain, q.pan); }
      }
      if (dKills > 0 && dKills < 4) {
        const r = (fs.kills - 1) % KILL_RING;
        if (fs.killSide[r] === 0) { const o = g.flight.origin, q = this.at(fs.killX[r] - o.x, fs.killY[r] - o.y, fs.killZ[r] - o.z, p, 1600); this.sfx.play(Fx.Explosion, 0.4 + 0.6 * q.gain, q.pan); }
      }
      // ships passing close by, and the station's hum
      if (g.traffic.enabled) for (let k = 0; k < TRAFFIC_CAP; k++) {
        if (!g.traffic.isShown(k)) { this.near[k] = 0; continue; }
        const c = g.traffic.rel[k], dx = c.x - p.x, dy = c.y - p.y, dz = c.z - p.z, d2 = dx * dx + dy * dy + dz * dz, n = d2 < PASS_NEAR * PASS_NEAR ? 1 : 0;
        if (n === 1 && this.near[k] === 0 && d2 > PASS_MIN * PASS_MIN && g.traffic.speed[k] > 40) { const q = place(dx, dy, dz, this.axes, this.pl, 600); this.sfx.play(Fx.Passing, 0.5 + 0.5 * q.gain, q.pan); }
        this.near[k] = n;
      }
    }
    // ---- the page's flags: edges
    if (f.docked && !this.wasDocked) this.sfx.play(Fx.ClampDock);
    if (f.launching && !this.wasLaunching) this.sfx.play(Fx.ClampUndock);
    if (f.charging && !this.wasCharging) { this.sfx.play(Fx.ChargeStart); this.music.swell(3.2); }
    if (!f.charging && this.wasCharging && !f.hyper) this.sfx.play(Fx.ChargeAbort);
    if (f.hyper && !this.wasHyper) { this.sfx.play(Fx.Jump); this.music.swell(2.5); }
    if (!f.hyper && this.wasHyper) this.sfx.play(Fx.Arrive);
    this.wasDocked = f.docked; this.wasLaunching = f.launching; this.wasCharging = f.charging; this.wasHyper = f.hyper;
    // ---- low hull: a two-beep alarm every ALARM_GAP seconds
    if (live && g.foeHud.low > 0 && !dog) { this.alarm -= seconds; if (this.alarm <= 0) { this.alarm = ALARM_GAP; this.sfx.play(Fx.HullAlarm, 0.5 + 0.5 * g.foeHud.low); } } else this.alarm = 0;
    // ---- engine and the station's hum, at 20 Hz
    this.eAcc += seconds;
    if (this.eAcc >= ENGINE_DT) {
      this.eAcc = 0;
      const e = this.ein, v = ship.vel;
      e.on = live && !dog && !f.docked && !f.docking; e.burn = ship.cruising ? 2 : ship.burn; e.throttle = ship.burn > 0 ? 1 : 0;
      e.speed = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z); e.air = atmoDensity(g.flight.world.planet, p);
      this.engine.update(e);
      const s = g.station;
      if (s.shown && !dog && !g.title) { const q = place(s.rel.x - p.x, s.rel.y - p.y, s.rel.z - p.z, this.axes, this.pl, HUM_NEAR); this.hum.update(q.gain, q.pan, !paused); }
      else this.hum.update(0, 0, false);
    }
    // ---- the music, at 30 Hz: the place, the system's seed and star, the tension
    this.mAcc += seconds;
    if (this.mAcc >= MUSIC_DT) {
      const m = this.min, dt = this.mAcc; this.mAcc = 0;
      m.place = g.title ? Place.Title : f.docked || (g.panel && !dog && !f.dead) ? Place.Docked : Place.Space;
      m.seed = g.title ? 1 : g.system.skySeed; m.star = g.system.star;
      let t = 0;
      if (dog) t = 0.85;
      else if (fs.enabled && fs.hostiles > 0 && !f.docked) t = Math.min(1, 0.3 + 0.5 * Math.max(0, 1 - fs.nearest / 6000) + 0.2 * Math.min(1, g.foeHud.warn * 3) + 0.25 * g.foeHud.low);
      m.tension = paused ? this.music.tension : t;
      this.music.update(m, dt);
    }
    const ms = performance.now() - t0; this.sumMs += ms; this.frames++; this.ring[this.ringAt++ & 2047] = ms; if (ms > this.worstMs) this.worstMs = ms; this.spent = ms;
  }

  /** UI sounds from the menu (the page's key and click handlers): a move, a confirm, a refusal. */
  ui(kind: 'tick' | 'confirm' | 'deny'): void { this.fx(kind === 'tick' ? Fx.UiTick : kind === 'confirm' ? Fx.UiConfirm : Fx.UiDeny); }

  /** The 95th percentile of the last 2048 `feed` times (ms); the harness reads it (sorts a copy: not for the frame loop). */
  p95(): number { const n = Math.min(this.frames, 2048); if (n === 0) return 0; this.sorted.set(this.ring); const a = this.sorted.subarray(0, n).sort(); return a[Math.floor(n * 0.95)]; }

  /** Test hook. */
  get lastMs(): number { return this.spent; }
}

/** The page's director. */
export const director = new AudioDirector();
