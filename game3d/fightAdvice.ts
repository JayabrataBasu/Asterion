/** What the pilot is told about the Voyage's hull around an F dogfight (P14b): a warning before one starts on a hurt
 *  ship, and a summary after. Pure text; gamePage.ts shows it as a news line. */

/** Below this share of the hull, or of the shield, F asks before starting. */
export const WARN_HULL = 0.6, WARN_SHIELD = 0.25;

const pct = (a: number, b: number): number => Math.max(0, Math.round(100 * a / Math.max(1, b)));

/** The question when F is pressed on a hurt ship ('' when the ship is fit). The fight itself starts with a whole hull,
 *  but what it costs stays (the worse of the two is kept), so a fight can only lower a hull that is already low. */
export function fightWarning(hull: number, hullMax: number, shield: number, shieldMax: number, touch: boolean): string {
  const h = pct(hull, hullMax), low = hull < hullMax * WARN_HULL, dry = shield < shieldMax * WARN_SHIELD;
  if (!low && !dry) return '';
  const again = touch ? 'FIGHT AGAIN' : 'F AGAIN';
  return low ? `HULL ${h}%: FIGHT ANYWAY? DAMAGE STAYS.  ${again} TO FIGHT` : `SHIELD ${pct(shield, shieldMax)}%: FIGHT ANYWAY?  ${again} TO FIGHT`;
}

/** The line after a fight: kills, the hull before and after, and where the repair is (free at any station). */
export function fightSummary(kills: number, hullBefore: number, hullAfter: number, hullMax: number, station: string): string {
  const a = pct(hullBefore, hullMax), b = pct(hullAfter, hullMax), lost = Math.max(0, Math.round(hullBefore - hullAfter));
  const head = `FIGHT OVER: ${kills} ${kills === 1 ? 'KILL' : 'KILLS'}, HULL ${lost > 0 ? `-${lost}` : 'KEPT'} (${a}% > ${b}%)`;
  if (hullAfter >= hullMax * WARN_HULL) return head;
  return `${head}. REPAIR IS FREE AT ${station ? station : 'ANY STATION'}`;
}
