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
