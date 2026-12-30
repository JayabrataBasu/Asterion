/** P6: which large nebula a star system has, and its look. Pure and deterministic from the system's sky seed; the
 *  sky bake (FS_SKY_BAKE, nebulaShaders.ts) draws it once per system into the sky cube map, so it costs nothing per frame. */
export const NEBULA_TYPES = ['pillars', 'emission', 'remnant', 'planetary', 'reflection', 'dark', 'hand'] as const;
export type NebulaType = typeof NEBULA_TYPES[number];

type V3 = [number, number, number];
/** The emission lines of the telescope photos, as light colours. */
const H: V3 = [1.0, 0.22, 0.18], O: V3 = [0.12, 0.85, 0.78], S: V3 = [1.0, 0.70, 0.18];
const BLUE: V3 = [0.30, 0.50, 1.0], PALE: V3 = [0.55, 0.78, 1.0], WHITE: V3 = [0.85, 0.9, 1.0];
const XRAY: V3 = [0.45, 0.70, 1.0], ORANGE: V3 = [1.0, 0.50, 0.12], GOLD: V3 = [1.0, 0.82, 0.30];
const MAG: V3 = [0.95, 0.20, 0.55], GREEN: V3 = [0.45, 0.90, 0.40];
/** Palettes: [first, second, third]. 0 hydrogen / oxygen / sulphur, 3 reflection blues. */
export const NEBULA_PALETTES: readonly (readonly [V3, V3, V3])[] = [
  [H, O, S], [MAG, BLUE, O], [S, H, BLUE], [BLUE, PALE, WHITE], [GREEN, O, MAG], [H, MAG, S],
  [XRAY, ORANGE, GOLD],   // 6: Hand of God, the 2025 Chandra composite
  [ORANGE, GREEN, BLUE],  // 7: the 2023 version
];
const PALETTE_OF: Record<NebulaType, readonly number[]> = {
  pillars: [0, 2, 4], emission: [0, 1, 2, 4], remnant: [0, 1, 4], planetary: [0, 4, 1], reflection: [3], dark: [5, 1], hand: [6, 6, 6, 6, 7],
};

export interface NebulaSpec {
  type: NebulaType;
  /** Index into NEBULA_TYPES, which the shader reads. */
  typeId: number;
  /** Centre direction and the direction of its "up" (unit, perpendicular). */
  c: V3; u: V3;
  /** Angular radius in radians (as tan), and the ellipse aspect. */
  size: number; aspect: number;
  palette: number; colours: readonly [V3, V3, V3];
  /** Direction toward the lighting stars, in the nebula's plane (unit), and two noise offsets. */
  light: [number, number]; offset: [number, number];
}

/** The share of systems with the Hand of God (MSH 15-52). */
export const HAND_SHARE = 0.04;

export function rng(seed: number): () => number {
  let a = (Math.imul(seed | 0, 0x9e3779b1) ^ 0x85ebca6b) >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const norm = (v: V3): V3 => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

/** The nebula of the system whose sky seed is `skySeed`. */
export function nebulaSpec(skySeed: number): NebulaSpec {
  const r = rng(skySeed * 7 + 3);
  r(); r();
  const base = Math.min(5, Math.floor(r() * 6));
  const typeId = rng(skySeed * 13 + 5)() < HAND_SHARE ? 6 : base;   // a few percent of systems: a rare sight
  const type = NEBULA_TYPES[typeId];
  const z = r() * 1.6 - 0.8, a = r() * Math.PI * 2, rr = Math.sqrt(1 - z * z);   // centre: anywhere but straight up or down
  const c: V3 = [Math.cos(a) * rr, z, Math.sin(a) * rr];
  const t = norm([r() - 0.5, r() - 0.5, r() - 0.5]);
  const dp = t[0] * c[0] + t[1] * c[1] + t[2] * c[2];
  const u = norm([t[0] - c[0] * dp, t[1] - c[1] * dp, t[2] - c[2] * dp]);
  const pals = PALETTE_OF[type];
  const palette = pals[Math.floor(r() * pals.length)];
  const la = Math.PI * (0.5 + (r() - 0.5) * 0.7);   // the lighting stars sit in the upper half of the picture
  const wide = type === 'remnant' || type === 'planetary';
  return {
    type, typeId, c, u,
    size: type === 'hand' ? 0.5 + r() * 0.1 : wide ? 0.45 + r() * 0.15 : type === 'pillars' ? 0.45 + r() * 0.1 : 0.55 + r() * 0.2,
    aspect: 0.75 + r() * 0.5,
    palette, colours: NEBULA_PALETTES[palette],
    light: [Math.cos(la), Math.sin(la)], offset: [r() * 50, r() * 50],
  };
}
