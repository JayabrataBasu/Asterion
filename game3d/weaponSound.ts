/** The gun's sound in Voyage and Free flight (M6 I1): the dogfight's own voices (dogAudio.ts: the gun's saw, the hit's click,
 *  the explosion's thump) played from the weapon's counters, so there is one sound design. Its context is made by `unlock()`
 *  on the first fly click, as the fight's is, and suspended while paused. No engine hum. At most a few voices at once. */
import { sharedBus } from './audioBus';
import { DogAudio } from './dogAudio';
import { Projector } from './dogCells';
import type { Weapon } from './weapon';

/** What the fight's interface counted (foeDraw.ts FoeHud): rising counters of warnings, hull hits, shield collapses and kills of the pilot's. */
export interface FightCues { readonly nWarn: number; readonly nHurt: number; readonly nDown: number; readonly nKill: number }

const MAX_VOICES = 8;

export class WeaponSound extends DogAudio {
  private shots = 0; private hits = 0; private kills = 0; private warned = false; private awake = true;
  private spreads = 0; private ticks = 0; private launches = 0; private booms = 0; private locks = 0; private dry = 0;
  /** Voices started, by kind, for the tests and the harness: shot, hit, kill, refusal, spread, beam, launch, explosion, lock, dry click. */
  readonly played = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  private cw = 0; private ch = 0; private cd = 0; private ck = 0;

  constructor(open?: ConstructorParameters<typeof DogAudio>[1]) { super(new Projector(), open); }

  /** Each frame: what the weapon did since the last. `active`: flying (not paused, in a menu or a fight). Counters that went
   *  back (a new weapon) are taken as they are. */
  hear(w: Weapon, active: boolean): void {
    const ctx = this.ctx;
    const ds = w.shots - this.shots, dh = w.hits - this.hits, dk = w.kills - this.kills, warn = w.warning !== '';
    const dsp = w.spreads - this.spreads, dt = w.beamTicks - this.ticks, dl = w.launches - this.launches, db = w.booms - this.booms, dk2 = w.lock.gained - this.locks, dd = w.dry - this.dry;
    this.spreads = w.spreads; this.ticks = w.beamTicks; this.launches = w.launches; this.booms = w.booms; this.locks = w.lock.gained; this.dry = w.dry;
    this.shots = w.shots; this.hits = w.hits; this.kills = w.kills;
    const newWarn = warn && !this.warned; this.warned = warn;
    if (!ctx) return;
    const own = ctx !== sharedBus.ctx;   // the page's shared context also carries the music: only the bus suspends it
    if (!active) { if (own && this.awake && ctx.state === 'running') void ctx.suspend(); this.awake = false; return; }
    if (own && (!this.awake || ctx.state === 'suspended')) void ctx.resume();
    this.awake = true;
    if (this.voices >= MAX_VOICES) return;
    // a shot's voice by weapon: the pulse's saw; the spread a low blast with a hiss; a missile's launch a rising whoosh and a thump
    if (dsp > 0) { this.voices++; this.played[4]++; this.tone(420, 90, 0.16, 'sawtooth', 0.07, 0, true); this.burst(1400, 0.12, 0.06, 'lowpass', 0, true); }
    else if (dl > 0) { this.voices++; this.played[6]++; this.tone(90, 60, 0.3, 'sine', 0.1, 0, true); this.burst(700, 0.4, 0.05, 'bandpass', 0, true); }
    else if (ds > 0 && dt <= 0) { this.voices++; this.played[0]++; this.tone(1250, 280, 0.09, 'sawtooth', 0.045, 0, true); }
    if (dt > 0) { this.voices++; this.played[5]++; this.tone(880, 840, 0.14, 'sine', 0.035, 0, true); this.tone(1320, 1300, 0.14, 'triangle', 0.015, 0, false); }
    if (db > 0) { this.voices++; this.played[7]++; this.boom(0.9, 0); }
    if (dk2 > 0) { this.voices++; this.played[8]++; this.tone(1500, 1500, 0.07, 'square', 0.03, 0, true); this.tone(2100, 2100, 0.1, 'square', 0.03, 0.09, false); }
    if (dd > 0) { this.voices++; this.played[9]++; this.tone(240, 200, 0.06, 'square', 0.03, 0, true); }
    if (db > 0) { /* the explosion's own thump above; its rock hits count in the next lines only for pulse hits */ }
    else if (dk > 0) { this.voices++; this.played[2]++; this.boom(0.55, 0); }
    else if (dh > 0) { this.voices++; this.played[1]++; this.burst(2400, 0.06, 0.07, 'bandpass', 0, true); this.tone(1500, 1100, 0.05, 'triangle', 0.03, 0, false); }
    if (newWarn) { this.voices++; this.played[3]++; this.tone(190, 120, 0.1, 'square', 0.035, 0, true); }
  }

  /** The fight's own cues (P3), from the interface's counters: a rising two-tone before a big shot (11), a dull thump when the hull is hit (12), a falling
   *  sweep when the shield collapses (also 12), and a short bright tick for a kill of the pilot's (10; the boom is the weapon's). */
  fight(c: FightCues, active: boolean, pan = 0): void {
    const w = c.nWarn - this.cw, h = c.nHurt - this.ch, d = c.nDown - this.cd, k = c.nKill - this.ck;
    this.cw = c.nWarn; this.ch = c.nHurt; this.cd = c.nDown; this.ck = c.nKill;
    if (!this.ctx || !active || this.voices >= MAX_VOICES) return;
    if (w > 0) { this.voices++; this.played[11]++; this.tone(520, 880, 0.22, 'square', 0.04, 0, true); this.tone(520, 880, 0.22, 'square', 0.04, 0.26, false); }
    if (d > 0) { this.voices++; this.played[12]++; this.tone(900, 160, 0.4, 'sawtooth', 0.06, pan, true); }
    else if (h > 0) { this.voices++; this.played[12]++; this.tone(150, 70, 0.16, 'sine', 0.1, pan, true); this.burst(500, 0.1, 0.05, 'lowpass', pan, false); }
    if (k > 0) { this.voices++; this.played[10]++; this.tone(1800, 2400, 0.08, 'triangle', 0.04, 0, false); }
  }
}
