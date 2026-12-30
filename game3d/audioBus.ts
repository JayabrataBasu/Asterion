/** The audio bus (P10): one AudioContext for the page, a master gain, a compressor-limiter and a soft clipper after it
 *  (so nothing can pass full scale), a separate SFX and MUSIC gain, a hard cap on the voices the new modules start at
 *  once, and the browser rules: made only by `unlock()` from a click or key, suspended while the tab is hidden.
 *  The volumes are the player's (`prefs`, kept in storage apart from the save). Nothing here runs per frame except
 *  `sync()`, which allocates nothing. */
import type { AudioOpen } from './dogAudio';

export const BUS = Object.freeze({
  /** Voices of the P10 one-shots sounding at once, at most (the guns' own have theirs: dogAudio.ts). */ voices: 28,
  /** Master gain ahead of the limiter. */ master: 0.85,
  /** Defaults: effects loud, music modest. */ sfx: 0.8, music: 0.35,
  /** Seconds a level change takes. */ ease: 0.08,
  /** Seconds of the shared noise buffer. */ noise: 2,
});

const STORE = 'asterion3d.audio';

/** The player's volumes (0..1), music mute, and a version that rises with each change so the bus can notice. */
export class AudioPrefs {
  sfx: number = BUS.sfx; music: number = BUS.music; musicMuted = false; version = 0;
  /** The page's storage, if any. */
  private store: Pick<Storage, 'getItem' | 'setItem'> | null = null;

  /** Reads the saved values (bad or missing ones keep the defaults). */
  attach(store: Pick<Storage, 'getItem' | 'setItem'> | null): void {
    this.store = store;
    if (!store) return;
    try {
      const o = JSON.parse(store.getItem(STORE) ?? 'null') as Record<string, unknown> | null;
      if (o && typeof o === 'object') {
        if (typeof o.sfx === 'number' && o.sfx >= 0 && o.sfx <= 1) this.sfx = o.sfx;
        if (typeof o.music === 'number' && o.music >= 0 && o.music <= 1) this.music = o.music;
        if (typeof o.musicMuted === 'boolean') this.musicMuted = o.musicMuted;
        this.version++;
      }
    } catch { /* unreadable: defaults */ }
  }
  set(sfx: number, music: number, muted: boolean): void {
    this.sfx = Math.min(1, Math.max(0, sfx)); this.music = Math.min(1, Math.max(0, music)); this.musicMuted = muted; this.version++;
    try { this.store?.setItem(STORE, JSON.stringify({ sfx: this.sfx, music: this.music, musicMuted: this.musicMuted })); } catch { /* full or refused */ }
  }
}
export const prefs = new AudioPrefs();

const browserOpen: AudioOpen = () => {
  const w = globalThis as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  const AC = w.AudioContext ?? w.webkitAudioContext;
  return AC ? new AC() : null;
};

/** A soft clip curve: tanh-like, so the output never passes 1 whatever comes in. */
function clipCurve(n: number): Float32Array {
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(1.2 * x) / Math.tanh(1.2); }
  return c;
}

export class AudioBus {
  ctx: AudioContext | null = null;
  /** Where effects and music connect (after the limiter's master). */
  sfx!: GainNode; music!: GainNode;
  private master!: GainNode;
  /** One shared noise buffer for every burst and rumble. */
  noise!: AudioBuffer;
  /** Voices sounding, the most at once and the starts refused for the cap (for tests and the harness). */
  voices = 0; peak = 0; refused = 0;
  /** Nodes made in all, for the harness's bounded-graph check, and live pooled voices. */
  made = 0;
  private applied = -1; private hidden = false; private asleep = false;
  private readonly onVis = (): void => this.visibility();
  /** Called when a voice ends. */
  readonly freed = (): void => { if (this.voices > 0) this.voices--; };

  constructor(private readonly open: AudioOpen = browserOpen) {}

  get live(): boolean { return this.ctx !== null; }

  /** From a click or key: makes the context once (and resumes it if the browser suspended it). */
  unlock(): void {
    if (this.ctx) { if (this.ctx.state === 'suspended' && !this.hidden) void this.ctx.resume(); return; }
    const ctx = this.open();
    if (!ctx) return;
    this.ctx = ctx;
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -9; lim.knee.value = 6; lim.ratio.value = 20; lim.attack.value = 0.003; lim.release.value = 0.14;
    const clip = ctx.createWaveShaper(); clip.curve = clipCurve(1025) as Float32Array<ArrayBuffer>;
    this.master = ctx.createGain(); this.master.gain.value = BUS.master;
    this.sfx = ctx.createGain(); this.music = ctx.createGain();
    this.sfx.gain.value = prefs.sfx; this.music.gain.value = prefs.musicMuted ? 0 : prefs.music;
    this.sfx.connect(this.master); this.music.connect(this.master);
    this.master.connect(lim); lim.connect(clip); clip.connect(ctx.destination);
    const n = Math.floor(ctx.sampleRate * BUS.noise);
    this.noise = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    let s = 0x9e3779b9;
    for (let i = 0; i < n; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; d[i] = (s / 4294967296) * 2 - 1; }
    this.made += 7; this.applied = prefs.version;
    if (typeof document !== 'undefined') { document.addEventListener('visibilitychange', this.onVis); this.hidden = document.hidden; if (this.hidden) this.visibility(); }
  }

  /** Closes the context (the page is leaving, or a test is done). */
  close(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVis);
    this.ctx = null; this.voices = 0;
    void ctx.close?.();
  }

  private visibility(): void {
    const ctx = this.ctx;
    this.hidden = typeof document !== 'undefined' && document.hidden;
    if (!ctx) return;
    if (this.hidden && ctx.state === 'running') { this.asleep = true; void ctx.suspend(); }
    else if (!this.hidden && this.asleep) { this.asleep = false; void ctx.resume(); }
  }

  /** Each frame: follows the player's volumes. Allocates nothing. */
  sync(): void {
    const ctx = this.ctx;
    if (!ctx || this.applied === prefs.version) return;
    this.applied = prefs.version;
    this.sfx.gain.setTargetAtTime(prefs.sfx, ctx.currentTime, BUS.ease);
    this.music.gain.setTargetAtTime(prefs.musicMuted ? 0 : prefs.music, ctx.currentTime, BUS.ease);
  }

  /** True and counted if a voice may start; its end must call `freed`. */
  voice(): boolean {
    if (!this.ctx) return false;
    if (this.voices >= BUS.voices) { this.refused++; return false; }
    if (++this.voices > this.peak) this.peak = this.voices;
    return true;
  }
}

/** The page's bus, shared by the new modules and (for its context, limiter and levels) the older gun voices. */
export const sharedBus = new AudioBus();
