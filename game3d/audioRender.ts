/** Harness only (P10): renders the key sounds offline (OfflineAudioContext) through the real bus, limiter and clipper, and
 *  measures them: peak, RMS, clipped samples, dominant frequency, the energy in bands, a spectrogram. Imported by the
 *  browser harness (`import('/game3d/audioRender.ts')`), never by the game. */
import { AudioBus } from './audioBus';
import { EngineSound, newEngineIn } from './engineSound';
import { Music, newMusicIn } from './music';
import { Place } from './musicPlan';
import { Fx, Sfx } from './sfx';

const SR = 24000;
export interface Item {
  name: string; seconds: number;
  /** Frequency range (Hz) the dominant frequency must fall in; null: not asserted. */ dom: [number, number] | null;
  /** From and to (s) of the part measured. */ from: number; to: number;
  /** Set up on the bus; may return a per-0.1 s driver. */ build(bus: AudioBus, ctx: OfflineAudioContext): ((t: number) => void) | void;
}
const fxItem = (name: string, fx: Fx, seconds: number, dom: [number, number] | null, pan = 0): Item =>
  ({ name, seconds, dom, from: 0, to: seconds, build: bus => { new Sfx(bus).play(fx, 1, pan); } });
const engineItem = (name: string, seconds: number, dom: [number, number] | null, set: (e: ReturnType<typeof newEngineIn>) => void): Item =>
  ({ name, seconds, dom, from: seconds / 2, to: seconds, build: bus => { const e = new EngineSound(bus), i = newEngineIn(); i.on = true; set(i); e.update(i); } });
const musicItem = (name: string, seconds: number, place: Place, seed: number, star: number, tension: number, dom: [number, number] | null): Item =>
  ({ name, seconds, dom, from: seconds * 0.4, to: seconds, build: bus => {
    const m = new Music(bus), i = newMusicIn(); i.place = place; i.seed = seed; i.star = star; i.tension = tension;
    m.update(i, 0.1);
    return () => m.update(i, 0.1);
  } });

export const ITEMS: Item[] = [
  fxItem('hostile_shot_right', Fx.HostileShot, 0.4, [150, 1500], 0.9), fxItem('hostile_heavy', Fx.HostileHeavy, 0.6, [60, 600], -0.8),
  fxItem('hit_hull', Fx.HitHull, 0.5, [40, 600]), fxItem('hit_shield', Fx.HitShield, 0.4, [300, 4000]),
  fxItem('explosion', Fx.Explosion, 1.2, [25, 300]), fxItem('passing', Fx.Passing, 1.6, [100, 1800], 0.5),
  fxItem('clamp_dock', Fx.ClampDock, 0.5, [40, 800]), fxItem('clamp_undock', Fx.ClampUndock, 0.5, [40, 800]),
  fxItem('charge_start', Fx.ChargeStart, 1.6, [80, 900]), fxItem('jump', Fx.Jump, 2.0, [40, 4000]),
  fxItem('ui_tick', Fx.UiTick, 0.4, [1000, 4000]), fxItem('ui_confirm', Fx.UiConfirm, 0.3, [800, 1500]), fxItem('ui_deny', Fx.UiDeny, 0.4, [100, 400]),
  fxItem('hull_alarm', Fx.HullAlarm, 0.5, [600, 1000]), fxItem('scan_ping', Fx.ScanPing, 0.8, [1400, 1700]),
  fxItem('pickup', Fx.Pickup, 0.3, [900, 1600]), fxItem('arrive', Fx.Arrive, 1.6, [30, 400]),
  engineItem('engine_vacuum_idle', 6, [20, 120], i => { i.burn = 0; i.air = 0; }),
  engineItem('engine_vacuum_boost', 6, [30, 400], i => { i.burn = 2; i.throttle = 1; i.speed = 1200; i.air = 0; }),
  engineItem('engine_air_fast', 6, [20, 700], i => { i.burn = 1; i.throttle = 1; i.speed = 1700; i.air = 1; }),
  musicItem('music_space_blue_giant', 24, Place.Space, 31337, 2, 0, [60, 1200]), musicItem('music_space_red_dwarf', 24, Place.Space, 4242, 1, 0, [60, 1200]),
  musicItem('music_title', 24, Place.Title, 1, 0, 0, [60, 1200]), musicItem('music_docked', 24, Place.Docked, 99, 0, 0, [60, 1200]),
  musicItem('music_combat', 24, Place.Space, 31337, 2, 1, [30, 1200]),
];

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) { let cr = 1, ci = 0; for (let k = 0; k < len / 2; k++) {
      const ur = re[i + k], ui = im[i + k], vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci, vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
      re[i + k] = ur + vr; im[i + k] = ui + vi; re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
      const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t; } }
  }
}

function wav(l: Float32Array, r: Float32Array): string {
  const n = l.length, b = new DataView(new ArrayBuffer(44 + n * 4));
  const s = (o: number, t: string): void => { for (let i = 0; i < t.length; i++) b.setUint8(o + i, t.charCodeAt(i)); };
  s(0, 'RIFF'); b.setUint32(4, 36 + n * 4, true); s(8, 'WAVE'); s(12, 'fmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 2, true);
  b.setUint32(24, SR, true); b.setUint32(28, SR * 4, true); b.setUint16(32, 4, true); b.setUint16(34, 16, true); s(36, 'data'); b.setUint32(40, n * 4, true);
  for (let i = 0; i < n; i++) { b.setInt16(44 + i * 4, Math.max(-1, Math.min(1, l[i])) * 32767, true); b.setInt16(46 + i * 4, Math.max(-1, Math.min(1, r[i])) * 32767, true); }
  const u = new Uint8Array(b.buffer); let bin = '';
  for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(bin);
}

export interface Report { name: string; peak: number; peakDb: number; rmsDb: number; clipped: number; domHz: number; domOk: boolean | null; lowDb: number; midDb: number; highDb: number; panBalance: number; wav: string; spec: string }

export async function renderItem(it: Item): Promise<Report> {
  const frames = Math.ceil(it.seconds * SR), ctx = new OfflineAudioContext(2, frames, SR);
  const bus = new AudioBus(() => ctx as unknown as AudioContext); bus.unlock();
  const drive = it.build(bus, ctx);
  if (drive) for (let t = 0.1; t < it.seconds - 0.05; t += 0.1) void ctx.suspend(t).then(() => { drive(t); void ctx.resume(); });
  const buf = await ctx.startRendering();
  const L = buf.getChannelData(0), R = buf.getChannelData(1), a = Math.floor(it.from * SR), z = Math.min(frames, Math.floor(it.to * SR));
  let peak = 0, sq = 0, clipped = 0, sl = 0, sr = 0;
  for (let i = 0; i < frames; i++) { const x = Math.max(Math.abs(L[i]), Math.abs(R[i])); if (x > peak) peak = x; if (x >= 0.999) clipped++; }
  const N = 4096, re = new Float64Array(N), im = new Float64Array(N), mag = new Float64Array(N / 2);
  const mono = new Float32Array(frames);
  for (let i = 0; i < frames; i++) mono[i] = (L[i] + R[i]) / 2;
  for (let i = a; i < z; i++) { sq += mono[i] * mono[i]; sl += L[i] * L[i]; sr += R[i] * R[i]; }
  // average magnitude spectrum over windows inside [a, z)
  let w = 0;
  for (let s0 = a; s0 + N <= Math.max(z, a + N) && s0 + N <= frames; s0 += N / 2) {
    for (let i = 0; i < N; i++) { re[i] = mono[s0 + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)); im[i] = 0; }
    fft(re, im); for (let k = 0; k < N / 2; k++) mag[k] += Math.hypot(re[k], im[k]); w++;
  }
  const hz = (k: number): number => k * SR / N;
  let best = 1, e = [0, 0, 0];
  for (let k = 1; k < N / 2; k++) { mag[k] /= Math.max(1, w); if (mag[k] > mag[best]) best = k; const f = hz(k); e[f < 250 ? 0 : f < 2000 ? 1 : 2] += mag[k] * mag[k]; }
  const db = (x: number): number => 10 * Math.log10(Math.max(1e-20, x));
  const dom = hz(best);
  // spectrogram: 200 columns by 96 rows (log frequency 40 Hz..10 kHz)
  const cv = document.createElement('canvas'); cv.width = 200; cv.height = 96; const g = cv.getContext('2d')!, img = g.createImageData(200, 96);
  for (let c = 0; c < 200; c++) {
    const s0 = Math.min(frames - N, Math.floor(c / 200 * (frames - N)));
    for (let i = 0; i < N; i++) { re[i] = mono[s0 + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)); im[i] = 0; }
    fft(re, im);
    for (let r = 0; r < 96; r++) {
      const f = 40 * Math.pow(250, r / 95), k = Math.min(N / 2 - 1, Math.round(f * N / SR)), v = Math.max(0, Math.min(1, (db(Math.hypot(re[k], im[k]) / N) + 90) / 70));
      const p = ((95 - r) * 200 + c) * 4; img.data[p] = 255 * Math.min(1, v * 2); img.data[p + 1] = 255 * Math.max(0, v * 2 - 1); img.data[p + 2] = 255 * (1 - v) * 0.5; img.data[p + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return { name: it.name, peak, peakDb: db(peak * peak), rmsDb: db(sq / Math.max(1, z - a)), clipped, domHz: dom, domOk: it.dom ? dom >= it.dom[0] && dom <= it.dom[1] : null,
    lowDb: db(e[0]), midDb: db(e[1]), highDb: db(e[2]), panBalance: sl + sr > 0 ? (sr - sl) / (sr + sl) : 0, wav: wav(L, R), spec: cv.toDataURL('image/png') };
}
