/** Visits round the pilot (M6 J2 "locals", flown by npcPose.ts since P2): a route flown once during its window, dropping out of cruise at its start and
 *  back into it at its end with a streak, laid by the pilot's place when its window opens (traffic.ts layLane: a way
 *  between two places; P2b). Pure functions of the Voyage clock and the seed. */
import type { Route } from './npcPose';

/** A visit's longest time out (s) and how many are out together. */
export const LOCAL_LIFE = 120, LOCAL_SLOTS = 2;

/** A visit's schedule: slot j's n-th window opens at `localStart(n, j, seed)`; the windows of one slot follow on from each other. */
export const localShift = (seed: number, j: number): number => hash(seed, j, 77) * (LOCAL_LIFE / LOCAL_SLOTS);
export const localStart = (n: number, j: number, seed: number): number => n * LOCAL_LIFE + j * (LOCAL_LIFE / LOCAL_SLOTS) + localShift(seed, j);
/** The window of slot j that is on at clock `t` (negative windows are fine: a clock of 0 is part-way through one). */
export const localWindow = (t: number, seed: number, j: number): number => Math.floor((t - j * (LOCAL_LIFE / LOCAL_SLOTS) - localShift(seed, j)) / LOCAL_LIFE);

export function hash(seed: number, n: number, k: number): number {
  let x = Math.imul((seed | 0) ^ Math.imul((n | 0) + 0x3c6ef372, 0x9e3779b1) ^ Math.imul(k, 0x85ebca6b), 0x27d4eb2d);
  x ^= x >>> 15; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 13; return (x >>> 0) / 4294967296;
}

/** The window a visit's route was laid in (-1e9 none). */
export interface Visit { id: number; route: Route }
export const newVisit = (): Visit => ({ id: -1e9, route: { legs: [], cycle: 1, phase: 0, once: true, t0: 0 } });
