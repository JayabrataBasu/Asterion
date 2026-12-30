/** The new one-shot effects (P10 P13 list) on the audio bus: hostile fire, hits, explosions, passing ships, dock clamps,
 *  jump charge and jump, UI ticks, the low-hull alarm, scan ping, pickups. Synthesised, as the guns are (dogAudio.ts). Each
 *  voice is a few nodes made when it starts and let go when it ends; at most BUS.voices at once. `count` records starts. */
import { type AudioBus, sharedBus } from './audioBus';

export const enum Fx {
  HostileShot, HostileHeavy, HitHull, HitShield, Explosion, Passing, ClampDock, ClampUndock, ChargeStart, ChargeAbort, Jump,
  UiTick, UiConfirm, UiDeny, HullAlarm, ScanPing, Pickup, Arrive, N,
}

export class Sfx {
  readonly count = new Uint32Array(Fx.N);
  private noiseAt = 0;
  constructor(private readonly bus: AudioBus = sharedBus) {}

  /** Plays effect `k`, `gain` 0..1 and `pan` -1..1 from where it is. False when not started (no context, or the cap). */
  play(k: Fx, gain = 1, pan = 0): boolean {
    if (gain <= 0.003 || !this.bus.voice()) return false;
    this.count[k]++;
    const g = gain;
    switch (k) {
      case Fx.HostileShot: this.tone(560, 170, 0.15, 'square', 0.05 * g, pan, true); this.tone(1100, 340, 0.08, 'sawtooth', 0.02 * g, pan, false); break;
      case Fx.HostileHeavy: this.tone(240, 70, 0.4, 'sawtooth', 0.08 * g, pan, true); this.burst(700, 0.3, 0.05 * g, 'lowpass', pan, false); break;
      case Fx.HitHull: this.tone(140, 52, 0.28, 'sawtooth', 0.12 * g, pan, true); this.burst(850, 0.2, 0.1 * g, 'lowpass', pan, false); break;
      case Fx.HitShield: this.tone(760, 320, 0.17, 'triangle', 0.07 * g, pan, true); this.burst(3200, 0.1, 0.05 * g, 'highpass', pan, false); break;
      case Fx.Explosion: this.burst(480, 0.7, 0.26 * g, 'lowpass', pan, true); this.tone(88, 32, 0.6, 'sine', 0.26 * g, pan, false); break;
      case Fx.Passing: this.burst(900, 1.1, 0.09 * g, 'bandpass', pan, true, 300, 1500); break;
      case Fx.ClampDock: this.tone(70, 55, 0.12, 'square', 0.09 * g, pan, true); this.burst(1200, 0.07, 0.07 * g, 'bandpass', pan, false); this.tone(520, 520, 0.06, 'triangle', 0.025 * g, pan, false, 0.16); break;
      case Fx.ClampUndock: this.tone(520, 520, 0.05, 'triangle', 0.025 * g, pan, true); this.tone(80, 50, 0.14, 'square', 0.09 * g, pan, false, 0.1); this.burst(900, 0.08, 0.06 * g, 'bandpass', pan, false, 0, 0, 0.1); break;
      case Fx.ChargeStart: this.tone(180, 640, 1.2, 'sawtooth', 0.04 * g, pan, true); this.tone(90, 320, 1.2, 'sine', 0.08 * g, pan, false); break;
      case Fx.ChargeAbort: this.tone(500, 90, 0.3, 'sawtooth', 0.05 * g, pan, true); break;
      case Fx.Jump: this.burst(300, 1.6, 0.2 * g, 'lowpass', pan, true, 200, 5000); this.tone(60, 900, 0.9, 'sawtooth', 0.09 * g, pan, false); this.tone(1800, 120, 1.4, 'sine', 0.05 * g, pan, false, 0.2); break;
      case Fx.UiTick: this.tone(1700, 1500, 0.025, 'square', 0.014 * g, 0, true); break;
      case Fx.UiConfirm: this.tone(880, 880, 0.07, 'triangle', 0.04 * g, 0, true); this.tone(1320, 1320, 0.1, 'triangle', 0.035 * g, 0, false, 0.06); break;
      case Fx.UiDeny: this.tone(180, 140, 0.16, 'square', 0.04 * g, 0, true); this.tone(150, 110, 0.16, 'square', 0.04 * g, 0, false, 0.12); break;
      case Fx.HullAlarm: this.tone(880, 880, 0.12, 'square', 0.035 * g, 0, true); this.tone(660, 660, 0.12, 'square', 0.035 * g, 0, false, 0.16); break;
      case Fx.ScanPing: this.tone(1568, 1560, 0.5, 'sine', 0.05 * g, pan, true); this.tone(2352, 2340, 0.35, 'sine', 0.02 * g, pan, false, 0.02); break;
      case Fx.Pickup: this.tone(988, 988, 0.06, 'triangle', 0.035 * g, pan, true); this.tone(1480, 1480, 0.1, 'triangle', 0.035 * g, pan, false, 0.05); break;
      case Fx.Arrive: this.burst(400, 1.2, 0.12 * g, 'lowpass', pan, true, 4000, 200); this.tone(110, 55, 1.0, 'sine', 0.1 * g, pan, false); break;
      default: this.count[k]--; this.bus.freed(); return false;
    }
    return true;
  }

  /** `counted`: this node's end frees the voice. `delay`: seconds from now. */
  private tone(f0: number, f1: number, dur: number, type: OscillatorType, vol: number, pan: number, counted: boolean, delay = 0): void {
    const ctx = this.bus.ctx!, t = ctx.currentTime + delay;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + Math.min(0.008, dur / 4)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); this.out(g, pan);
    if (counted) o.onended = this.bus.freed;
    this.bus.made += 3;
    o.start(t); o.stop(t + dur + 0.02);
  }

  /** Noise through a filter; `f0`/`f1` (both > 0): the filter sweeps from one to the other. */
  private burst(freq: number, dur: number, vol: number, type: BiquadFilterType, pan: number, counted: boolean, f0 = 0, f1 = 0, delay = 0): void {
    const ctx = this.bus.ctx!, t = ctx.currentTime + delay;
    const src = ctx.createBufferSource(); src.buffer = this.bus.noise;
    const f = ctx.createBiquadFilter(); f.type = type;
    if (f0 > 0 && f1 > 0) { f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur); } else f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + Math.min(0.01, dur / 4)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); this.out(g, pan);
    if (counted) src.onended = this.bus.freed;
    this.bus.made += 4;
    this.noiseAt = (this.noiseAt + 0.37) % 1.2;
    src.start(t, this.noiseAt); src.stop(t + dur + 0.02);
  }

  private out(node: AudioNode, pan: number): void {
    const ctx = this.bus.ctx!;
    if (pan !== 0 && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = pan; node.connect(p); p.connect(this.bus.sfx); this.bus.made++; }
    else node.connect(this.bus.sfx);
  }
}
