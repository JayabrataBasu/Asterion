/** The dogfight's sound (D 5 "Sound"): gunfire, your hits, enemy shots left or right, being hit, explosions, a charge
 *  warning and an engine hum that follows the throttle; effects only, made in code (no files, no music). Its own small
 *  synthesiser in the style of src/audio/audio.ts. The context is made only by unlock() (the first fly click), so
 *  ?sound=0, stills and report runs never make one. Events are read from the view by cursor under the contract's
 *  rules: a Restart drops what came before it, time going back drops everything unread, lapped readers jump. At most
 *  one voice per event kind per frame (the nearest), at most AUDIO.voices at once. While not active (paused, Esc,
 *  hidden tab) the context is suspended and events are passed over, so nothing plays late. Per frame no objects are
 *  made; each new voice makes its few audio nodes, as WebAudio requires. */
import { sharedBus } from './audioBus';
import type { Projector } from './dogCells';
import { DogEv, type DogView, ROOM, evSlot } from './dogTypes';

export const AUDIO = Object.freeze({
  /** Voices sounding at once, at most. */ voices: 24,
  /** Master volume, and its ease when muting (s). */ volume: 0.6, muteEase: 0.03,
  /** Loudness falls to half at this distance from the ship. */ near: 350,
  /** Pan = the camera-right part of Projector.toward times this. */ panWidth: 0.85,
  /** Engine: gain at idle and per unit of burn (0 coast, 1 thrust, 2 boost); pitch at rest, per burn, per unit of
   *  speed; its ease (s). */
  engineIdle: 0.025, enginePerBurn: 0.03, engineHz: 42, engineHzPerBurn: 13, engineHzPerSpeed: 0.04, engineEase: 0.08,
});

/** Makes the audio context; null when the browser has none. Tests pass a fake. */
export type AudioOpen = () => AudioContext | null;
/** The page's one context (audioBus.ts): made there by the first click, shared so the guns go through its limiter and its SFX volume. */
const browserOpen: AudioOpen = () => { sharedBus.unlock(); return sharedBus.ctx; };

const KINDS = 10; // DogEv members
const tT = { x: 0, y: 0, behind: false };
const tP = { x: 0, y: 0, z: 0 };

export class DogAudio {
  protected ctx: AudioContext | null = null;
  private master!: GainNode;
  /** Every effect goes through this bus; a Restart swaps it so nothing of the old life rings on. */
  private bus!: GainNode;
  private noise!: AudioBuffer;
  private engGain!: GainNode; private engOsc!: OscillatorNode; private engFilt!: BiquadFilterNode;
  private muted = false;
  private wasActive = true;
  private cursor = 0; private lastTime = -Infinity; private noiseAt = 0;
  /** The chosen event of each kind this frame (slot, -1 none) and its distance. */
  private readonly pick = new Int32Array(KINDS);
  private readonly pickD = new Float64Array(KINDS);
  /** Voices sounding now. */
  voices = 0;
  /** Voices started, per DogEv kind, and the pan of the last one: for tests and probes. */
  readonly started = new Uint32Array(KINDS);
  readonly pan = new Float32Array(KINDS);
  /** The engine gain asked for last. */
  engineLevel = 0;
  protected readonly ended = (): void => { this.voices--; };

  constructor(private readonly proj: Projector, private readonly open: AudioOpen = browserOpen) {}

  /** True once the context exists. */
  get live(): boolean { return this.ctx !== null; }

  /** From a click or key handler (autoplay rules). Makes the context once; later calls do nothing. */
  unlock(): void {
    if (this.ctx) return;
    const ctx = this.open();
    if (!ctx) return;
    this.ctx = ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 6;
    comp.connect(ctx === sharedBus.ctx ? sharedBus.sfx : ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.setValueAtTime(this.muted ? 0 : AUDIO.volume, ctx.currentTime);
    this.master.connect(comp);
    this.bus = ctx.createGain(); this.bus.connect(this.master);
    const n = Math.floor(ctx.sampleRate * 1.5);
    this.noise = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    let s = 1;
    for (let i = 0; i < n; i++) { s = (s * 1664525 + 1013904223) >>> 0; d[i] = (s / 4294967296) * 2 - 1; }
    this.engGain = ctx.createGain(); this.engGain.gain.value = 0;
    this.engFilt = ctx.createBiquadFilter(); this.engFilt.type = 'lowpass'; this.engFilt.frequency.value = 220;
    this.engOsc = ctx.createOscillator(); this.engOsc.type = 'sawtooth'; this.engOsc.frequency.value = AUDIO.engineHz;
    this.engOsc.connect(this.engFilt); this.engFilt.connect(this.engGain); this.engGain.connect(this.master);
    this.engOsc.start();
  }

  /** The fight is over: everything stops and the context is closed. unlock() would make a new one. */
  close(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    this.ctx = null; this.engineLevel = 0; this.voices = 0; this.wasActive = true;
    this.engOsc.stop(); this.master.disconnect();
    if (ctx !== sharedBus.ctx) void ctx.close?.();   // the shared context lives with the page
  }

  /** M: sound off or on again. Returns true when now muted. */
  mute(): boolean {
    this.muted = !this.muted;
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : AUDIO.volume, this.ctx.currentTime, AUDIO.muteEase);
    return this.muted;
  }

  /** Each frame after the view is drawn: `burn` the engine's (view.burn), `active` false while paused or hidden. */
  update(view: Readonly<DogView>, burn: number, active: boolean, _dt: number): void {
    const ev = view.events, ctx = this.ctx;
    if (view.time < this.lastTime || ev.total < this.cursor) this.cursor = ev.total; // time back, or a new fight
    this.lastTime = view.time;
    if (!ctx || !active) {
      this.cursor = ev.total; // nothing heard now plays later
      this.engineLevel = 0;
      if (ctx) {
        this.engGain.gain.setTargetAtTime(0, ctx.currentTime, AUDIO.engineEase);
        if (this.wasActive && ctx.state === 'running' && ctx !== sharedBus.ctx) void ctx.suspend();
      }
      this.wasActive = active;
      return;
    }
    if ((!this.wasActive || ctx.state === 'suspended') && ctx !== sharedBus.ctx) void ctx.resume();
    this.wasActive = true;
    const t = ctx.currentTime;

    const v = view.shipVel, speed = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
    this.engineLevel = view.player.alive ? AUDIO.engineIdle + AUDIO.enginePerBurn * burn : 0;
    this.engGain.gain.setTargetAtTime(this.engineLevel, t, AUDIO.engineEase);
    this.engOsc.frequency.setTargetAtTime(AUDIO.engineHz + AUDIO.engineHzPerBurn * burn + AUDIO.engineHzPerSpeed * speed, t, AUDIO.engineEase);
    this.engFilt.frequency.setTargetAtTime(160 + 260 * burn, t, AUDIO.engineEase);

    if (ev.total - this.cursor > ROOM.events) this.cursor = ev.total - ROOM.events;
    this.pick.fill(-1);
    const sp = view.shipPos;
    for (; this.cursor < ev.total; this.cursor++) {
      const s = evSlot(this.cursor), k = ev.kind[s];
      if (k === DogEv.Restart) { this.pick.fill(-1); this.freshBus(); continue; }
      if (k >= KINDS) continue;
      const dx = ev.pos[s * 3] - sp.x, dy = ev.pos[s * 3 + 1] - sp.y, dz = ev.pos[s * 3 + 2] - sp.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (this.pick[k] < 0 || d < this.pickD[k]) { this.pick[k] = s; this.pickD[k] = d; }
    }
    for (let k = 0; k < KINDS; k++) if (this.pick[k] >= 0) this.play(k as DogEv, view, this.pick[k], this.pickD[k]);
  }

  private freshBus(): void {
    const ctx = this.ctx!;
    this.bus.disconnect();
    this.bus = ctx.createGain(); this.bus.connect(this.master);
  }

  /** The voice of one event. */
  private play(k: DogEv, view: Readonly<DogView>, s: number, d: number): void {
    if (this.voices >= AUDIO.voices) return;
    const ev = view.events, att = 1 / (1 + (d / AUDIO.near) * (d / AUDIO.near));
    let pan = 0;
    if (k === DogEv.PlayerHit) { // toward the shooter
      const who = ev.who[s];
      if (who >= 0 && who < view.foes) pan = this.panAt(view.enemies[who].pos.x, view.enemies[who].pos.y, view.enemies[who].pos.z);
    } else if (k !== DogEv.PlayerShot && k !== DogEv.PlayerDown) pan = this.panAt(ev.pos[s * 3], ev.pos[s * 3 + 1], ev.pos[s * 3 + 2]);
    this.started[k]++; this.pan[k] = pan; this.voices++;
    switch (k) {
      case DogEv.PlayerShot: this.tone(1250, 280, 0.09, 'sawtooth', 0.05, 0, true); break;
      case DogEv.EnemyShot: this.tone(520, 160, 0.14, 'square', 0.045 * att + 0.01, pan, true); break;
      case DogEv.EnemyCharge: this.tone(300, 900, 0.5, 'sine', 0.05 * att + 0.015, pan, true); break;
      case DogEv.EnemyHit: this.burst(2400, 0.06, 0.07 * att + 0.02, 'bandpass', pan, true); this.tone(1500, 1100, 0.05, 'triangle', 0.03, pan, false); break;
      case DogEv.EnemyKill: this.boom(0.8 * (0.3 + 0.7 * att), pan); break;
      case DogEv.EnemySpawn: this.tone(180, 260, 0.3, 'sine', 0.015 * att, pan, true); break;
      case DogEv.PlayerHit:
        if (view.player.shieldHit) { this.tone(700, 300, 0.16, 'triangle', 0.07, pan, true); this.burst(3000, 0.1, 0.05, 'highpass', pan, false); }
        else { this.tone(150, 55, 0.25, 'sawtooth', 0.11, pan, true); this.burst(900, 0.18, 0.1, 'lowpass', pan, false); }
        break;
      case DogEv.PlayerDown: this.boom(1.4, 0); break;
      case DogEv.RockHit: this.burst(3200, 0.04, 0.04 * att + 0.005, 'highpass', pan, true); break;
      default: this.voices--; this.started[k]--; // Restart: no sound of its own
    }
  }

  private panAt(x: number, y: number, z: number): number {
    tP.x = x; tP.y = y; tP.z = z;
    this.proj.toward(tP, tT);
    const p = tT.x * AUDIO.panWidth;
    return p > 1 ? 1 : p < -1 ? -1 : p;
  }

  /** Into the bus, through a panner when off centre. `counted`: this node's end frees the voice. */
  private out(node: AudioNode, pan: number): void {
    const ctx = this.ctx!;
    if (pan !== 0 && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = pan; node.connect(p); p.connect(this.bus); }
    else node.connect(this.bus);
  }

  protected tone(f0: number, f1: number, dur: number, type: OscillatorType, vol: number, pan: number, counted: boolean): void {
    const ctx = this.ctx!, t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); this.out(g, pan);
    if (counted) o.onended = this.ended;
    o.start(t); o.stop(t + dur + 0.02);
  }

  protected burst(freq: number, dur: number, vol: number, type: BiquadFilterType, pan: number, counted: boolean): void {
    const ctx = this.ctx!, t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); this.out(g, pan);
    if (counted) src.onended = this.ended;
    this.noiseAt = (this.noiseAt + 0.37) % 1.2; // a different stretch of noise each time, no Math.random
    src.start(t, this.noiseAt); src.stop(t + dur + 0.02);
  }

  /** An explosion: low noise and a falling thump; `power` about 1 for a raider. */
  protected boom(power: number, pan: number): void {
    this.burst(500 + 500 / (1 + power), 0.3 + power * 0.25, 0.2 * Math.min(1, power), 'lowpass', pan, true);
    this.tone(90, 34, 0.3 + power * 0.15, 'sine', 0.24 * Math.min(1, power), pan, false);
  }
}
