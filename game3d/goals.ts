/** P15b: the goal ladder. After the first-hour guide (onboard.ts) the NEXT line names one long-term goal with its progress, the first one of
 *  `GOALS` the pilot has not yet met: `GOAL 3/12: CLAIM A HOME BASE (400 SCRAP, 3 STATIONS DOCKED 2/3)`. Every goal reads only what a Voyage keeps
 *  for good (lifetime stats, docks, hulls, achievements, the base, the systems visited), so a goal met stays met and nothing new is saved.
 *  The guide shows it in flight when no contract is active and in the station screens always. Pure and cold: the numbers are read a few times a
 *  second (`goalState`, no allocation) and the words are made only when the number changes (`goalText`). */
import type { Voyage } from './voyage';
import { CLAIM_DOCKS, CLAIM_SCRAP } from './homeBase';
import { CHEAPEST_MODULE } from './economy';

type V = Pick<Voyage, 'stats' | 'levels' | 'owned' | 'ach' | 'base' | 'docks' | 'galaxy'>;
/** How far from HELIX (light years) a visited system must be to count as another sector. */
export const FAR_LY = 45;
export interface Goal {
  id: string;
  /** Progress now and the most it counts (done when `have >= need`); whole numbers. */
  have(v: V): number; need: number;
  /** The words after `GOAL n/N: `, from the progress. */
  words(have: number, v: V): string;
}
const sum = (a: readonly number[]): number => { let n = 0; for (let i = 0; i < a.length; i++) n += a[i]; return n; };
const far = (v: V): number => { let m = 0; const g = v.galaxy; for (const id of g.st.visited) { const d = g.dist(0, id); if (d > m) m = d; } return Math.floor(m); };

export const GOALS: readonly Goal[] = [
  { id: 'module', need: 1, have: v => Math.min(1, sum(v.levels)), words: () => `FIT A MODULE AT A STATION (FROM ${CHEAPEST_MODULE} SCRAP)` },
  { id: 'trade', need: 40, have: v => Math.min(40, v.stats.trades), words: h => `TRADE 40 UNITS OF GOODS, BUY LOW SELL HIGH (${h}/40)` },
  { id: 'sys5', need: 5, have: v => Math.min(5, v.stats.systems), words: h => `VISIT 5 STAR SYSTEMS (${h}/5)` },
  { id: 'earn1000', need: 1000, have: v => Math.min(1000, v.stats.earned), words: h => `EARN 1000 SCRAP IN ALL (${h}/1000)` },
  { id: 'base', need: 1, have: v => (v.base ? 1 : 0),
    words: (_, v) => `CLAIM A HOME BASE (${CLAIM_SCRAP} SCRAP, ${CLAIM_DOCKS} STATIONS DOCKED ${Math.min(CLAIM_DOCKS, v.docks.length)}/${CLAIM_DOCKS})` },
  { id: 'hull2', need: 2, have: v => Math.min(2, v.owned.length), words: () => 'OWN A SECOND HULL: EARN ITS SLIP, THEN BUY IT AT A STATION' },
  { id: 'ach10', need: 10, have: v => Math.min(10, v.ach.length), words: h => `UNLOCK 10 ACHIEVEMENTS (${h}/10)` },
  { id: 'boss', need: 1, have: v => Math.min(1, v.stats.bosses), words: () => 'DESTROY A PIRATE DREADNOUGHT' },
  { id: 'far', need: FAR_LY, have: v => Math.min(FAR_LY, far(v)), words: h => `JUMP TO A FAR SECTOR, ${FAR_LY} LY FROM HELIX (${h}/${FAR_LY} LY)` },
  { id: 'sys15', need: 15, have: v => Math.min(15, v.stats.systems), words: h => `VISIT 15 STAR SYSTEMS (${h}/15)` },
  { id: 'core3', need: 3, have: v => v.base?.level ?? 0, words: (h, v) => (v.base ? `UPGRADE THE BASE CORE TO LEVEL 3 (${h}/3)` : 'CLAIM A HOME BASE, THEN UPGRADE ITS CORE TO LEVEL 3') },
  { id: 'hull4', need: 4, have: v => Math.min(4, v.owned.length), words: h => `OWN 4 HULLS (${h}/4)` },
];
export const GOAL_N = GOALS.length;

/** The goal now: its index (GOAL_N when all are met) and its progress; written into `out` (nothing made). */
export interface GoalState { index: number; have: number }
export function goalState(v: V, out: GoalState = { index: 0, have: 0 }): GoalState {
  out.index = GOAL_N; out.have = 0;
  for (let i = 0; i < GOAL_N; i++) { const g = GOALS[i], h = g.have(v); if (h < g.need) { out.index = i; out.have = h; break; } }
  return out;
}
/** `GOAL 3/12: CLAIM A HOME BASE (...)`, '' when the ladder is done. */
export function goalText(v: V, s: GoalState): string {
  return s.index >= GOAL_N ? '' : `GOAL ${s.index + 1}/${GOAL_N}: ${GOALS[s.index].words(s.have, v)}`;
}
/** Goals met (by the ladder's own reading, in any order). */
export const goalsDone = (v: V): number => { let n = 0; for (const g of GOALS) if (g.have(v) >= g.need) n++; return n; };
