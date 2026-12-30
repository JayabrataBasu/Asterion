/** The generative music (P10): ambient pads that follow the place (title, docked, space by star class), a tension layer
 *  (a low drone and a pulse that rises in combat and falls after), sparse arpeggios and a jump swell. The score is
 *  musicPlan.ts's, a pure function of the seed. The graph is built once and its parameters glide with setTargetAtTime,
 *  so a change of place is a crossfade, never a click or a loop; per frame nothing is allocated, and the notes are
 *  scheduled a little ahead on the audio clock. About fourteen oscillators run; the rest is gains and one filter. */
import { type AudioBus, sharedBus } from './audioBus';
import { type Mood, Place, arpNote, chordNotes, hzOf, moodOf } from './musicPlan';

export const MUSIC = Object.freeze({
  /** Glide of the pad's notes at a chord change, of the level at a change of place (s). */ glide: 2.6, fade: 3,
  /** Tension eases up in this time constant and down in that (s). */ rise: 1.2, fall: 7,
  /** Notes are scheduled this far ahead of the clock (s). */ ahead: 0.15,
  /** Arpeggio steps per beat. */ perBeat: 2,
});

export interface MusicIn {
  place: Place; /** The system's seed and star type (the title and docked use fixed ones). */ seed: number; star: number;
  /** 0..1 how hot the fight is. */ tension: number;
}
export const newMusicIn = (): MusicIn => ({ place: Place.Title, seed: 1, star: 0, tension: 0 });

export class Music {
  /** What was scheduled, for the tests: chords begun, arpeggio notes, pulses; the smoothed tension; the current mood. */
  chords = 0; notes = 0; pulses = 0; tension = 0;
  readonly mood: Mood = moodOf(Place.Title, 1, 0);
  /** A log of what was scheduled (kept only when `log` is set by a test). */
  log: number[] | null = null;
  private built = false; private place: Place = Place.Title; private seed = -1; private star = -1;
  private chordN = -1; private nextChord = 0; private arpStep = 0; private nextArp = 0; private nextPulse = 0; private pulseI = 0;
  private readonly cn: number[] = [0, 0, 0, 0];
  private out!: GainNode; private lp!: BiquadFilterNode;
  private pad: OscillatorNode[] = []; private padG: GainNode[] = [];
  private arp: OscillatorNode[] = []; private arpG: GainNode[] = []; private arpI = 0;
  private drone!: GainNode; private droneO: OscillatorNode[] = []; private pulseO!: OscillatorNode; private pulseG!: GainNode;
  private riser!: OscillatorNode; private riseG!: GainNode;
  constructor(private readonly bus: AudioBus = sharedBus) {}

  private build(): void {
    const ctx = this.bus.ctx!;
    this.out = ctx.createGain(); this.out.gain.value = 0;
    this.lp = ctx.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 600; this.lp.Q.value = 0.5;
    // a feedback delay for space: wet only
    const dl = ctx.createDelay(1), fb = ctx.createGain(), wet = ctx.createGain(), tone = ctx.createBiquadFilter();
    dl.delayTime.value = 0.47; fb.gain.value = 0.42; wet.gain.value = 0.4; tone.type = 'lowpass'; tone.frequency.value = 1600;
    this.lp.connect(this.out); this.lp.connect(dl); dl.connect(tone); tone.connect(fb); fb.connect(dl); tone.connect(wet); wet.connect(this.out);
    this.out.connect(this.bus.music);
    const osc = (type: OscillatorType, det = 0): OscillatorNode => { const o = ctx.createOscillator(); o.type = type; o.frequency.value = 110; o.detune.value = det; return o; };
    const gain = (v = 0): GainNode => { const g = ctx.createGain(); g.gain.value = v; return g; };
    for (let v = 0; v < 4; v++) {   // each pad voice: a triangle and a slightly detuned saw
      const a = osc('triangle', -5), b = osc('sawtooth', 6), g = gain(0.05), gb = gain(0.012);
      a.connect(g); b.connect(gb); gb.connect(g); g.connect(this.lp); a.start(); b.start();
      this.pad.push(a, b); this.padG.push(g);
    }
    for (let v = 0; v < 3; v++) { const o = osc('triangle'), g = gain(0); o.connect(g); g.connect(this.lp); o.start(); this.arp.push(o); this.arpG.push(g); }
    // tension: a drone (two detuned saws, low) and a pulse (low square)
    this.drone = gain(0); const df = ctx.createBiquadFilter(); df.type = 'lowpass'; df.frequency.value = 220;
    for (const d of [-9, 8]) { const o = osc('sawtooth', d); o.connect(df); o.start(); this.droneO.push(o); }
    df.connect(this.drone); this.drone.connect(this.out);
    this.pulseO = osc('square'); this.pulseG = gain(0); const pf = ctx.createBiquadFilter(); pf.type = 'lowpass'; pf.frequency.value = 180;
    this.pulseO.connect(pf); pf.connect(this.pulseG); this.pulseG.connect(this.out); this.pulseO.start();
    this.riser = osc('sawtooth'); this.riseG = gain(0); const rf = ctx.createBiquadFilter(); rf.type = 'bandpass'; rf.frequency.value = 900; rf.Q.value = 0.7;
    this.riser.connect(rf); rf.connect(this.riseG); this.riseG.connect(this.out); this.riser.start();
    this.bus.made += 22 + 4 * 4 + 3 * 2 + 2 * 1 + 14; this.built = true;
  }

  /** A swell of `s` seconds: the filter opens, a rising tone comes and goes (a jump's charge, or its moment). */
  swell(s: number): void {
    const ctx = this.bus.ctx;
    if (!ctx || !this.built) return;
    const t = ctx.currentTime;
    this.riser.frequency.cancelScheduledValues(t); this.riseG.gain.cancelScheduledValues(t); this.lp.frequency.cancelScheduledValues(t);
    this.riser.frequency.setValueAtTime(this.mood.root > 0 ? hzOf(this.mood.root + 12) : 110, t); this.riser.frequency.exponentialRampToValueAtTime(hzOf(this.mood.root + 48), t + s);
    this.riseG.gain.setValueAtTime(0, t); this.riseG.gain.linearRampToValueAtTime(0.045, t + s * 0.85); this.riseG.gain.linearRampToValueAtTime(0, t + s * 1.25);
    this.lp.frequency.setValueAtTime(this.cut(), t); this.lp.frequency.exponentialRampToValueAtTime(5200, t + s * 0.85); this.lp.frequency.setTargetAtTime(this.cut(), t + s * 0.9, 1.2);
    if (this.log) this.log.push(-2, s);
  }
  private cut(): number { return 380 + 1900 * this.mood.bright * (1 - 0.5 * this.tension); }

  /** Each frame, `dt` seconds. Allocates nothing once built. */
  update(i: Readonly<MusicIn>, dt: number): void {
    const ctx = this.bus.ctx;
    if (!ctx) return;
    if (!this.built) this.build();
    const now = ctx.currentTime;
    // tension: quick up, slow down
    const k = i.tension > this.tension ? MUSIC.rise : MUSIC.fall;
    this.tension += (i.tension - this.tension) * (1 - Math.exp(-dt / k));
    if (this.tension < 0.002 && i.tension === 0) this.tension = 0;
    // a new place or seed: a new mood, a new chord now (the glide is the crossfade)
    if (i.place !== this.place || i.seed !== this.seed || i.star !== this.star || this.chordN < 0) {
      const m = moodOf(i.place, i.seed, i.star);
      Object.assign(this.mood, { scale: m.scale, root: m.root, bpm: m.bpm, bright: m.bright, arp: m.arp, chord: m.chord, level: m.level });
      this.place = i.place; this.seed = i.seed; this.star = i.star; this.chordN = -1; this.nextChord = now;
      this.out.gain.setTargetAtTime(m.level * 0.55, now, MUSIC.fade);
    }
    if (now >= this.nextChord) {
      this.chordN++; this.chords++;
      const c = chordNotes(this.mood, this.seed, this.chordN, this.cn) as number[];
      for (let v = 0; v < 4; v++) {
        const f = hzOf(c[v]), a = this.pad[v * 2], b = this.pad[v * 2 + 1];
        a.frequency.setTargetAtTime(f, now, MUSIC.glide); b.frequency.setTargetAtTime(f, now, MUSIC.glide);
      }
      const root = hzOf(c[0] - 12);
      this.droneO[0].frequency.setTargetAtTime(root, now, MUSIC.glide); this.droneO[1].frequency.setTargetAtTime(root * 1.5, now, MUSIC.glide);
      this.pulseO.frequency.setTargetAtTime(root, now, MUSIC.glide);
      this.nextChord = now + this.mood.chord; this.arpStep = 0; this.nextArp = Math.max(this.nextArp, now);
      if (this.log) this.log.push(-1, this.chordN, c[0], c[1], c[2], c[3]);
    }
    this.lp.frequency.setTargetAtTime(this.cut(), now, 1.5);
    this.drone.gain.setTargetAtTime(0.07 * this.tension, now, 0.6);
    // arpeggio: sparse, a few notes each chord, off while the fight is hot
    const step = 60 / this.mood.bpm / MUSIC.perBeat;
    if (this.nextArp < now - 1) this.nextArp = now;   // a long pause (a hidden tab): no catching up
    while (this.nextArp < now + MUSIC.ahead) {
      const n = arpNote(this.mood, this.seed, this.chordN, this.arpStep);
      if (n >= 0 && this.tension < 0.6) {
        const o = this.arp[this.arpI], g = this.arpG[this.arpI], t = Math.max(this.nextArp, now);
        this.arpI = (this.arpI + 1) % this.arp.length;
        o.frequency.setValueAtTime(hzOf(n), t);
        g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.035 * (1 - this.tension), t + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
        this.notes++; if (this.log) this.log.push(n, this.arpStep);
      }
      this.arpStep++; this.nextArp += step;
    }
    // the pulse: a low thump on every beat, faster as the fight heats
    if (this.tension > 0.04) {
      const beat = 60 / (this.mood.bpm + 36 * this.tension);
      if (this.nextPulse < now - 1) this.nextPulse = now;
      while (this.nextPulse < now + MUSIC.ahead) {
        const t = this.nextPulse, g = this.pulseG.gain, acc = this.pulseI % 4 === 0 ? 1 : 0.6;
        g.cancelScheduledValues(t); g.setValueAtTime(0.0001, t); g.linearRampToValueAtTime(0.06 * this.tension * acc, t + 0.01); g.exponentialRampToValueAtTime(0.0001, t + beat * 0.7);
        this.pulses++; this.pulseI++; this.nextPulse += beat;
      }
    } else this.nextPulse = now;
  }
}
