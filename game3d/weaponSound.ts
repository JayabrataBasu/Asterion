/** The gun's sound in Voyage and Free flight (M6 I1): the dogfight's own voices (dogAudio.ts: the gun's saw, the hit's click,
 *  the explosion's thump) played from the weapon's counters, so there is one sound design. Its context is made by `unlock()`
 *  on the first fly click, as the fight's is, and suspended while paused. No engine hum. At most a few voices at once. */
import { DogAudio } from './dogAudio';
import { Projector } from './dogCells';
import type { Weapon } from './weapon';

const MAX_VOICES = 8;

export class WeaponSound extends DogAudio {
  private shots = 0; private hits = 0; private kills = 0; private warned = false; private awake = true;
  /** Voices started, by kind, for the tests and the harness: shot, hit, kill, refusal. */
  readonly played = [0, 0, 0, 0];

  constructor(open?: ConstructorParameters<typeof DogAudio>[1]) { super(new Projector(), open); }

  /** Each frame: what the weapon did since the last. `active`: flying (not paused, in a menu or a fight). Counters that went
   *  back (a new weapon) are taken as they are. */
  hear(w: Weapon, active: boolean): void {
    const ctx = this.ctx;
    const ds = w.shots - this.shots, dh = w.hits - this.hits, dk = w.kills - this.kills, warn = w.warning !== '';
    this.shots = w.shots; this.hits = w.hits; this.kills = w.kills;
    const newWarn = warn && !this.warned; this.warned = warn;
    if (!ctx) return;
    if (!active) { if (this.awake && ctx.state === 'running') void ctx.suspend(); this.awake = false; return; }
    if (!this.awake || ctx.state === 'suspended') void ctx.resume();
    this.awake = true;
    if (this.voices >= MAX_VOICES) return;
    if (ds > 0) { this.voices++; this.played[0]++; this.tone(1250, 280, 0.09, 'sawtooth', 0.045, 0, true); }
    if (dk > 0) { this.voices++; this.played[2]++; this.boom(0.55, 0); }
    else if (dh > 0) { this.voices++; this.played[1]++; this.burst(2400, 0.06, 0.07, 'bandpass', 0, true); this.tone(1500, 1100, 0.05, 'triangle', 0.03, 0, false); }
    if (newWarn) { this.voices++; this.played[3]++; this.tone(190, 120, 0.1, 'square', 0.035, 0, true); }
  }
}
