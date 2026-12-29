/** P4 stage 2: how strong the speed streaks are at a speed. Pure. 0 at rest and slow; a faint few when coasting
 *  (STREAK_COAST), full in a boost (STREAK_BOOST), and in cruise from STREAK_CRUISE to 1.6 at 20,000 units a second
 *  (more lanes and longer lines the faster), so stills at 0, 250, 414 and 20,000 can be put in order without the HUD. */
export const STREAK_COAST = [60, 400] as const, STREAK_BOOST = [160, 380] as const, STREAK_CRUISE = [2500, 6000] as const, STREAK_FAST = [7000, 20000] as const;
/** The most a coasting ship's streaks reach (of 1). */
export const COAST_K = 0.3;

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function streakStrength(speed: number, boost: boolean, fight: boolean, onBody: boolean): number {
  if (onBody) return 0;
  const coast = COAST_K * smooth(STREAK_COAST[0], STREAK_COAST[1], speed);
  const burn = boost ? smooth(STREAK_BOOST[0], STREAK_BOOST[1], speed) : 0;
  const cruise = smooth(STREAK_CRUISE[0], STREAK_CRUISE[1], speed) * (1 + 0.6 * smooth(STREAK_FAST[0], STREAK_FAST[1], speed));
  return Math.max(coast, burn, cruise) * (fight ? 0.6 : 1);
}

/** The flame's length factor at time `t` (s): a 12 Hz flutter of a few per cent, steadier at idle (an ember) and livelier in thrust and boost
 *  (`level` is the flare's level, 0.25 idle, 0.9 thrust, 1.35 boost). Deterministic, so a still frame is repeatable. */
export function flameFlicker(t: number, level: number): number {
  const amp = 0.02 + 0.06 * Math.min(1, Math.max(0, (level - 0.25) / 1.1));
  return 1 + amp * Math.sin(t * 75.4) * (0.6 + 0.4 * Math.sin(t * 31.7));
}
