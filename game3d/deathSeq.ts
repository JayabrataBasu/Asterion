/** The pilot's death (P1, B7): the hull is hidden at once and the ship comes apart in a staged blast for DEATH_S seconds before
 *  the DESTROYED screen. Pure: which blasts are due between two moments, no allocation. */
export const DEATH_S = 1.8;
/** When each blast goes off (seconds), its size (ship lengths' worth of units) and its offset from the ship (x, y, z in the same units). */
export const BLASTS: readonly { at: number; r: number; dx: number; dy: number; dz: number; debris: number }[] = [
  { at: 0.0, r: 70, dx: 0, dy: 0, dz: 0, debris: 24 },
  { at: 0.3, r: 45, dx: 30, dy: 10, dz: -20, debris: 8 },
  { at: 0.6, r: 55, dx: -35, dy: -8, dz: 15, debris: 8 },
  { at: 1.0, r: 40, dx: 15, dy: 25, dz: 30, debris: 6 },
  { at: 1.35, r: 90, dx: 0, dy: 0, dz: 0, debris: 30 },
];
/** The indices of the blasts whose time lies in [from, to). */
export function dueBlasts(from: number, to: number, out: number[]): number {
  let n = 0;
  for (let i = 0; i < BLASTS.length; i++) if (BLASTS[i].at >= from && BLASTS[i].at < to) out[n++] = i;
  return n;
}
