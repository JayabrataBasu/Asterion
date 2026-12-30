/** P6b: cheap hologram touches on the interface, as brightness only (no cell is added): a faint band of light travelling
 *  down the panels' frames, and a short dip in the target brackets now and then. Both stay under the 3 Hz limit and are
 *  steady (factor 1) for a player who prefers reduced motion. The page sets `holo.t` (seconds) before it paints. */
export const holo = { t: 0, calm: false };
/** Seconds the band takes down a frame, and the frame's length it covers. */
const BAND_S = 3.2;
/** The frame's brightness at row `y` of a panel `h` rows tall (1 = unlit): a soft band 1.5 rows wide, up to +25%. */
export function frameK(y: number, h: number, t = holo.t, calm = holo.calm): number {
  if (calm || h < 3) return 1;
  const pos = ((t / BAND_S) % 1) * (h + 6) - 3, d = (y - pos) / 1.5;
  return 1 + 0.25 * Math.exp(-d * d);
}
/** The target brackets' brightness: 1, with a dip to 0.8 for 0.05 s every 1.7 s (0.6 Hz). */
export function bracketK(t = holo.t, calm = holo.calm): number {
  return calm || (t % 1.7) > 0.05 ? 1 : 0.8;
}
