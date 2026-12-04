/** A system's rock richness (progression design section 8, M6 I1): the ore its rocks can give in all, from the galaxy
 *  seed and the system's number, spent as rocks are destroyed and kept in the Voyage (voyage.ts `rich`), so leaving and
 *  coming back does not refill it. Pure. */
import { hash2 } from '../src/core/util';

/** The smallest pool and the spread above it: 90 to 149 ore a system ("about 120"). */
export const RICH_BASE = 90, RICH_SPAN = 60;
/** The most systems a save keeps spent figures for. */
export const RICH_KEPT = 1000;

/** The ore the rocks of `system` hold when untouched. */
export function richnessOf(galaxySeed: number, system: number): number {
  return RICH_BASE + Math.floor(hash2(Math.floor(galaxySeed) * 7919 + 31, system * 104729 + 17) * RICH_SPAN);
}

/** Ore a destroyed rock of size 1..3 gives (a pickup of this value, whole units): large 2, medium 1, small half the time. */
export function oreOf(size: number, roll: number): number {
  return size >= 3 ? 2 : size === 2 ? 1 : roll < 0.5 ? 1 : 0;
}
/** Scrap a small rock leaves (low: 1, now and then 2), and the chance that it leaves any. */
export const SMALL_SCRAP_CHANCE = 0.55;
export function scrapOf(size: number, roll: number): number {
  return size === 1 && roll < SMALL_SCRAP_CHANCE ? (roll < SMALL_SCRAP_CHANCE * 0.3 ? 2 : 1) : 0;
}
