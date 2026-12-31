/** P6b: the per-system colour grade, a multiplier folded into the final composite (before its filmic shoulder), so it
 *  costs no pass. Subtle: the star's tint pulls it a quarter of the way (red giants warm, blue stars cool), and the
 *  danger tier adds a faint push (safe a little cool and clean, raided neutral, pirate and lawless warm-red, dim). */
export type Grade = [number, number, number];
const DANGER: readonly Grade[] = [[0.97, 1.0, 1.04], [1, 1, 1], [1.05, 0.97, 0.94], [1.09, 0.93, 0.9]];
const STAR_K = 0.22;
/** The grade for a star tint (STAR_TINT) and a danger tier 0-3; `out` is written and returned. */
export function gradeFor(tint: ArrayLike<number>, tier: number, out: Grade = [1, 1, 1]): Grade {
  const d = DANGER[Math.max(0, Math.min(3, Math.floor(tier) || 0))];
  for (let i = 0; i < 3; i++) out[i] = (1 + (Math.max(0.2, Math.min(2, tint[i] || 1)) - 1) * STAR_K) * d[i];
  return out;
}
/** `cur` eased toward `to` by factor k (per frame), in place. */
export function easeGrade(cur: Grade, to: Readonly<Grade>, k: number): void {
  for (let i = 0; i < 3; i++) cur[i] += (to[i] - cur[i]) * k;
}
/** The composite shader's patch: one uniform, applied before the shoulder. */
export const GRADE_UNIFORM = 'uniform vec3 uGrade;\n';

/** P11: the system's palette, shared by the sky bake (its nebula's hue: skyUniforms.ts uStyle.x, FS_SKY_BAKE hueRgb), the grade's split
 *  toning and vignette (the composite's uPal) and the ship's fill light: two hues of the seed's palette blended, scaled to a largest channel
 *  of 1 (0.2..1 each). `out` is written and returned. */
const HUE_OFF = [0, 0.6667, 0.3333] as const;
export const hueRgb = (h: number, out: Grade = [0, 0, 0]): Grade => {   // the sky bake's hueRgb
  for (let i = 0; i < 3; i++) { const x = h + HUE_OFF[i], f = x - Math.floor(x); out[i] = Math.max(0, Math.min(1, Math.abs(f * 6 - 3) - 1)); }
  return out;
};
const PA: Grade = [0, 0, 0], PB: Grade = [0, 0, 0];
export function palOfSeed(seed: number, out: Grade = [1, 1, 1]): Grade {
  const h = (0.85 + (seed - 1) * 0.618034) % 1;
  hueRgb(h, PA); hueRgb(h - 0.23, PB);
  let m = 1e-3;
  for (let i = 0; i < 3; i++) { out[i] = PA[i] * 0.6 + PB[i] * 0.4; m = Math.max(m, out[i]); }
  for (let i = 0; i < 3; i++) out[i] = Math.max(0.2, Math.min(1, out[i] / m));
  return out;
}
