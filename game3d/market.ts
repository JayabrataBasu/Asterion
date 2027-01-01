/** P15b: what a station's market is like, apart from the 2D supply and wealth it already had: the good it makes (cheap) and the good it
 *  lacks (dear) by station type and how rich the system is, a seeded difference per system and good, and a slow drift over the pilot
 *  clock (the galaxy never ticks in the 3D game, so the drift is a pure function of `Galaxy.st.tick`, which `Voyage.stamp` sets to the
 *  epoch of the clock). Pure and deterministic; the price functions in economy.ts multiply the 2D middle price by `marketMod`. */
import { hash2 } from '../src/core/util';
import { firstWealth, stationTypeOf } from './stations';

/** Seconds of pilot clock in one market epoch (the drift's step). */
export const EPOCH_S = 300;
/** The seeded swing of a good's price at a system (+- a share), and the slow drift's swing over its period (60 to 120 minutes). */
export const MARKET_VARY = 0.13, MARKET_DRIFT = 0.06;
/** Goods in the 2D order: FOOD, ORE, FUEL CELLS, MEDICINE, PARTS, LUXURIES. A Depot (a trading hub) grows food and refines fuel and
 *  lacks medicine and luxuries; an Armory (industry) mines ore and makes parts and lacks food and fuel. */
export const TYPE_BIAS: readonly (readonly number[])[] = [
  [0.88, 1.0, 0.90, 1.12, 1.05, 1.10],
  [1.12, 0.87, 1.09, 1.05, 0.88, 1.0],
];
/** Medicine and luxuries sell dearer in a wealthy system (+- this share over the wealth range). */
export const WEALTH_TILT = 0.2;

/** The factor on the middle price of good `com` at system `sys` in market epoch `epoch`. */
export function marketMod(seed: number, sys: number, com: number, epoch: number): number {
  const type = stationTypeOf(seed, sys), salt = (seed & 0xffff) + 101;
  const h = hash2(sys * 17 + com * 5 + 1, salt), ph = hash2(sys * 19 + com * 7 + 3, salt + 7), pr = hash2(sys * 23 + com * 11 + 5, salt + 13);
  let m = (TYPE_BIAS[type]?.[com] ?? 1) * (1 + MARKET_VARY * (2 * h - 1));
  if (com === 3 || com === 5) m *= 1 + WEALTH_TILT * (firstWealth(seed, sys) - 0.55) / 0.25 * 0.5;
  return m * (1 + MARKET_DRIFT * Math.sin(6.283185307 * (epoch / (12 + 12 * pr) + ph)));
}
