/** P9: the backdrop of a star system beyond its one large nebula: the sky's mood, its own Milky Way, resolved galaxies, star
 *  clusters and, rarely, a huge feature (a gas giant, a ringed planet, a red giant, a white dwarf, a black hole). Pure and
 *  deterministic from the sky seed and the star's type; the sky bake (skyShaders.ts) draws it once per system. */
import { rng } from './nebula';

type V3 = [number, number, number];
export const SKY_MOODS = ['deep', 'core', 'haze', 'cluster', 'void'] as const;
export type SkyMood = typeof SKY_MOODS[number];
export const SKY_FEATURES = ['none', 'giant', 'ringed', 'redgiant', 'whitedwarf', 'blackhole'] as const;
export type SkyFeature = typeof SKY_FEATURES[number];
/** How many resolved galaxies and clusters the bake's uniform arrays hold. */
export const MAX_BIG = 4, MAX_CLU = 4;

export interface BigGalaxy { dir: V3; size: number; angle: number; ratio: number; kind: number; seed: number; colour: V3 }
export interface Cluster { dir: V3; size: number; kind: number; colour: V3 }
export interface SkySpec {
  mood: SkyMood; moodId: number;
  /** The Milky Way's pole and its direction to the core (unit, perpendicular), its strength, and the core's glow. */
  galN: V3; galC: V3; band: number; coreGlow: number;
  /** Multipliers: the stars' number, the soft nebula clouds, the far galaxies, the whole sky's light. */
  starDens: number; nebAmt: number; galDens: number; light: number;
  /** A haze of dust over part of the sky: colour, strength, the direction it is thickest in. */
  haze: V3; hazeAmt: number; hazeAxis: V3;
  big: BigGalaxy[]; clusters: Cluster[];
  feature: SkyFeature; featureId: number;
  /** The feature: where, the angular radius, its spin axis or disc tilt (radians), the direction of its light, two colours, a seed. */
  fDir: V3; fSize: number; fTilt: number; fLight: V3; fColA: V3; fColB: V3; fSeed: number;
}

const norm = (v: V3): V3 => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const perp = (v: V3, c: V3): V3 => { const k = dot(v, c); return norm([v[0] - c[0] * k, v[1] - c[1] * k, v[2] - c[2] * k]); };
const unit = (r: () => number): V3 => { const z = r() * 2 - 1, a = r() * Math.PI * 2, s = Math.sqrt(1 - z * z); return [Math.cos(a) * s, z, Math.sin(a) * s]; };
const pick = <T,>(r: () => number, w: readonly number[], v: readonly T[]): T => { let x = r() * w.reduce((a, b) => a + b, 0), i = 0; while (i < w.length - 1 && x >= w[i]) x -= w[i++]; return v[i]; };

/** Mood weights by star type (STAR_NAME: yellow dwarf, red dwarf, blue giant, white, orange giant) over SKY_MOODS. */
const MOOD_W: readonly (readonly number[])[] = [
  [0.35, 0.20, 0.15, 0.15, 0.15], [0.20, 0.10, 0.35, 0.10, 0.25], [0.25, 0.25, 0.05, 0.35, 0.10], [0.40, 0.20, 0.10, 0.20, 0.10], [0.15, 0.20, 0.35, 0.10, 0.20],
];
/** The shares of the huge feature (none, giant, ringed, redgiant, whitedwarf, blackhole): about one system in seven has one. */
export const FEATURE_W = [0.86, 0.04, 0.04, 0.025, 0.015, 0.02] as const;
const GALAXY_TINTS: V3[] = [[1.0, 0.78, 0.5], [0.6, 0.75, 1.0], [1.0, 0.62, 0.45], [0.85, 0.85, 1.0], [0.75, 0.95, 0.9], [1.0, 0.9, 0.7]];
const GIANTS: [V3, V3][] = [[[0.95, 0.78, 0.55], [0.62, 0.38, 0.22]], [[0.55, 0.78, 0.95], [0.25, 0.45, 0.8]], [[0.9, 0.55, 0.38], [0.5, 0.25, 0.2]], [[0.82, 0.86, 0.72], [0.5, 0.58, 0.45]]];

/** The sky of the system whose sky seed is `skySeed` and star type `star` (default: a yellow dwarf). */
export function skySpec(skySeed: number, star = 0): SkySpec {
  const r = rng(skySeed * 31 + 17);
  r(); r(); r();
  const sc = Math.max(0, Math.min(4, star | 0));
  const mood = pick(r, MOOD_W[sc], SKY_MOODS), moodId = SKY_MOODS.indexOf(mood);
  const galN = norm(unit(r)), galC = perp(unit(r), galN);
  const base = { deep: [0.85, 0.35, 1.0, 1.0, 1.4, 1.0], core: [1.15, 1.0, 1.15, 0.9, 1.0, 1.0], haze: [0.7, 0.2, 0.6, 0.7, 0.8, 0.85], cluster: [0.8, 0.3, 1.1, 1.0, 1.0, 1.0], void: [0.3, 0.0, 0.35, 0.3, 0.4, 0.7] }[mood];
  const j = () => 0.85 + r() * 0.3;
  const hazeCols: V3[] = [[1.0, 0.45, 0.14], [0.95, 0.35, 0.22], [0.85, 0.5, 0.3], [0.5, 0.5, 0.9]];
  const nBig = mood === 'void' ? 1 : mood === 'deep' ? 4 : 2 + Math.floor(r() * 2);
  const big: BigGalaxy[] = [];
  for (let i = 0; i < nBig; i++) {
    const kind = pick(r, [0.2, 0.4, 0.28, 0.12], [0, 1, 2, 3]);
    big.push({ dir: unit(r), size: 0.06 + r() * 0.07, angle: r() * Math.PI, ratio: kind === 2 ? 0.14 + r() * 0.08 : kind === 1 ? 0.45 + r() * 0.55 : 0.5 + r() * 0.5, kind, seed: r() * 100, colour: GALAXY_TINTS[Math.floor(r() * GALAXY_TINTS.length)] });
  }
  const nClu = mood === 'cluster' ? 3 + Math.floor(r() * 2) : mood === 'void' ? 0 : Math.floor(r() * 2.2);
  const clusters: Cluster[] = [];
  for (let i = 0; i < nClu; i++) {
    const kind = r() < 0.6 ? 0 : 1;
    clusters.push({ dir: unit(r), size: kind === 0 ? 0.03 + r() * 0.035 : 0.04 + r() * 0.04, kind, colour: kind === 0 ? [1.0, 0.86, 0.6] : [0.6, 0.78, 1.0] });
  }
  const hc = hazeCols[sc === 1 || sc === 4 ? Math.floor(r() * 3) : Math.floor(r() * 4)];
  const rf = rng(skySeed * 47 + 11);   // the feature has its own stream: the star's mood changes how many numbers the rest draws
  const featureId = SKY_FEATURES.indexOf(pick(rf, FEATURE_W, SKY_FEATURES));   // from the seed alone: the bake program is chosen before the star is known
  const fDir = unit(rf);
  const giant = GIANTS[Math.floor(rf() * GIANTS.length)];
  const size = [0, 0.22 + rf() * 0.2, 0.17 + rf() * 0.13, 0.11 + rf() * 0.1, 0.02, 0.05 + rf() * 0.04][featureId];
  const light = norm([rf() - 0.5, rf() * 0.8 - 0.4, 0.35 + rf() * 0.5]);   // in the feature's own view frame (x right, y up, z toward the pilot)
  const redgiant: [V3, V3] = [[1.0, 0.36, 0.12], [1.0, 0.62, 0.25]];
  const colours: [V3, V3] = featureId === 3 ? redgiant : featureId === 4 ? [[0.7, 0.85, 1.0], [0.4, 0.55, 1.0]] : featureId === 5 ? [[1.0, 0.82, 0.55], [1.0, 0.38, 0.12]] : giant;
  return {
    mood, moodId, galN, galC, band: base[0] * j(), coreGlow: base[1] * j(), starDens: base[2] * j(), nebAmt: base[3] * j(), galDens: base[4] * j(), light: base[5],
    haze: hc, hazeAmt: mood === 'haze' ? 0.5 + r() * 0.4 : 0, hazeAxis: norm(unit(r)),
    big, clusters,
    feature: SKY_FEATURES[featureId], featureId, fDir, fSize: size, fTilt: rf() * Math.PI, fLight: light, fColA: colours[0], fColB: colours[1], fSeed: rf() * 100,
  };
}

export { cross, dot };
