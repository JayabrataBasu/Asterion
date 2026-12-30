/** The ship's engine and cabin (P10): a layered hum whose pitch follows the throttle and speed, a boost whoosh and an
 *  afterburner roar, and the ambience: in vacuum a low cabin rumble with no air noise; inside an atmosphere a roar that
 *  grows with the speed through the air. All persistent nodes (made once, parameters moved with setTargetAtTime), so a
 *  frame allocates nothing. `target` is plain data the tests read. */
import { type AudioBus, sharedBus } from './audioBus';

export const ENGINE = Object.freeze({
  /** Hum pitch: at rest, per unit of throttle, per boost step, per unit of speed (Hz, units/s), and its cap. */
  hz: 38, hzThrottle: 22, hzBoost: 14, hzSpeed: 0.012, hzMax: 140,
  /** Gains: idle, per throttle, boost whoosh, afterburner, cabin rumble, atmosphere roar. */
  idle: 0.02, perThrottle: 0.035, whoosh: 0.09, after: 0.05, rumble: 0.05, roar: 0.16,
  /** Speed (units/s) at which the air roar is full, and the ease of every layer (s). */
  roarSpeed: 1800, ease: 0.12,
});

export interface EngineIn {
  /** 0 coast, 1 thrust, 2 boost or cruise (ShipState.burn). */ burn: number;
  /** 0..1 the thrust asked for. */ throttle: number;
  /** Units per second. */ speed: number;
  /** 0 vacuum .. 1 sea level (atmoDensity). */ air: number;
  /** False when docked, paused, dead or in a menu: the engine falls silent. */ on: boolean;
}
export const newEngineIn = (): EngineIn => ({ burn: 0, throttle: 0, speed: 0, air: 0, on: false });

/** The pure mapping from the state to the layer levels (the tests and the nodes share it). */
export interface EngineTarget { hz: number; hum: number; whoosh: number; after: number; rumble: number; roar: number; roarHz: number }
export const newEngineTarget = (): EngineTarget => ({ hz: ENGINE.hz, hum: 0, whoosh: 0, after: 0, rumble: 0, roar: 0, roarHz: 300 });
export function engineTarget(i: Readonly<EngineIn>, o: EngineTarget): EngineTarget {
  if (!i.on) { o.hz = ENGINE.hz; o.hum = o.whoosh = o.after = o.rumble = o.roar = 0; return o; }
  const th = i.burn > 0 ? Math.max(i.throttle, 1) : i.throttle, boost = i.burn >= 2 ? 1 : 0;
  const hz = ENGINE.hz + ENGINE.hzThrottle * Math.min(1, th) + ENGINE.hzBoost * i.burn + ENGINE.hzSpeed * i.speed;
  o.hz = hz > ENGINE.hzMax ? ENGINE.hzMax : hz;
  o.hum = ENGINE.idle + ENGINE.perThrottle * Math.min(1, th) * (1 - 0.35 * i.air);   // air muffles the hull-borne hum
  o.whoosh = ENGINE.whoosh * boost * (0.5 + 0.5 * i.air);
  o.after = ENGINE.after * (i.burn >= 1 ? 0.5 + 0.5 * boost : 0);
  o.rumble = ENGINE.rumble * (1 - i.air) * (0.4 + 0.6 * Math.min(1, th));   // vacuum: the cabin's low rumble, and it drops when there is air
  const v = Math.min(1, i.speed / ENGINE.roarSpeed);
  o.roar = ENGINE.roar * i.air * (0.15 + 0.85 * v * v);
  o.roarHz = 250 + 1400 * v;
  return o;
}

export class EngineSound {
  readonly target = newEngineTarget();
  private built = false;
  private hum!: OscillatorNode; private humG!: GainNode; private sub!: OscillatorNode;
  private nz!: AudioBufferSourceNode; private whooshG!: GainNode; private afterG!: GainNode; private rumbleG!: GainNode; private roarG!: GainNode;
  private whooshF!: BiquadFilterNode; private afterF!: BiquadFilterNode; private roarF!: BiquadFilterNode;
  private rumbleO!: OscillatorNode;
  constructor(private readonly bus: AudioBus = sharedBus) {}

  private build(): void {
    const ctx = this.bus.ctx!, out = this.bus.sfx;
    const mk = (type: OscillatorType, f: number): OscillatorNode => { const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; return o; };
    const gain = (): GainNode => { const g = ctx.createGain(); g.gain.value = 0; return g; };
    const filt = (type: BiquadFilterType, f: number, q = 0.7): BiquadFilterNode => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };
    // hum: a saw and a detuned sub through a lowpass
    this.hum = mk('sawtooth', ENGINE.hz); this.sub = mk('sine', ENGINE.hz / 2); this.humG = gain();
    const hf = filt('lowpass', 260); this.hum.connect(hf); this.sub.connect(hf); hf.connect(this.humG); this.humG.connect(out);
    // cabin rumble: a very low sine with slow wobble
    this.rumbleO = mk('sine', 31); this.rumbleG = gain(); this.rumbleO.connect(this.rumbleG); this.rumbleG.connect(out);
    // three noise layers from one looping source: whoosh (band sweep), afterburner (low band), roar (air)
    this.nz = ctx.createBufferSource(); this.nz.buffer = this.bus.noise; this.nz.loop = true;
    this.whooshF = filt('bandpass', 700, 0.8); this.whooshG = gain(); this.nz.connect(this.whooshF); this.whooshF.connect(this.whooshG); this.whooshG.connect(out);
    this.afterF = filt('lowpass', 420); this.afterG = gain(); this.nz.connect(this.afterF); this.afterF.connect(this.afterG); this.afterG.connect(out);
    this.roarF = filt('bandpass', 300, 0.6); this.roarG = gain(); this.nz.connect(this.roarF); this.roarF.connect(this.roarG); this.roarG.connect(out);
    this.hum.start(); this.sub.start(); this.rumbleO.start(); this.nz.start();
    this.bus.made += 17; this.built = true;
  }

  /** Each frame. Allocates nothing once built. */
  update(i: Readonly<EngineIn>): void {
    const ctx = this.bus.ctx;
    if (!ctx) return;
    if (!this.built) this.build();
    const t = engineTarget(i, this.target), now = ctx.currentTime, e = ENGINE.ease;
    this.hum.frequency.setTargetAtTime(t.hz, now, e); this.sub.frequency.setTargetAtTime(t.hz * 0.5, now, e);
    this.humG.gain.setTargetAtTime(t.hum, now, e);
    this.whooshG.gain.setTargetAtTime(t.whoosh, now, 0.25);
    this.whooshF.frequency.setTargetAtTime(500 + 900 * (i.burn >= 2 ? 1 : 0), now, 0.4);
    this.afterG.gain.setTargetAtTime(t.after, now, 0.2);
    this.rumbleG.gain.setTargetAtTime(t.rumble, now, 0.4);
    this.roarG.gain.setTargetAtTime(t.roar, now, 0.3); this.roarF.frequency.setTargetAtTime(t.roarHz, now, 0.3);
  }
}

/** The station's hum (P10): a low two-oscillator drone that comes up as the ship nears the station and sits to its side.
 *  Persistent nodes; `level` and `pan` are what the last update asked for. */
export class StationHum {
  level = 0; pan = 0;
  private built = false; private g!: GainNode; private p!: StereoPannerNode | null;
  constructor(private readonly bus: AudioBus = sharedBus) {}
  /** `gain` 0..1 from audioSpace.place for a hum heard from far (falls quickly), `pan` -1..1; `on` false to silence. */
  update(gain: number, pan: number, on: boolean): void {
    const ctx = this.bus.ctx;
    if (!ctx) return;
    if (!this.built) {
      this.g = ctx.createGain(); this.g.gain.value = 0;
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 240;
      for (const [hz, d] of [[55, -4], [82.4, 5], [110.5, 0]] as const) { const o = ctx.createOscillator(); o.type = hz > 100 ? 'sine' : 'triangle'; o.frequency.value = hz; o.detune.value = d; o.connect(f); o.start(); }
      f.connect(this.g);
      this.p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
      if (this.p) { this.g.connect(this.p); this.p.connect(this.bus.sfx); } else this.g.connect(this.bus.sfx);
      this.bus.made += 8; this.built = true;
    }
    this.level = on ? 0.06 * gain : 0; this.pan = pan;
    this.g.gain.setTargetAtTime(this.level, ctx.currentTime, 0.4);
    if (this.p) this.p.pan.setTargetAtTime(pan, ctx.currentTime, 0.3);
  }
}
