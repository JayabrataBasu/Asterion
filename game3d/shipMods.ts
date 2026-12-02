/** The ship's module effects as the flight reads them (M5 E4). One shared record: 1 everywhere (the Wren's own numbers)
 *  unless a Voyage is flown, when the page sets it from the Voyage's module levels (modules.ts `modsFor`). Free flight
 *  sets it back to the plain Wren, so nothing a Voyage bought reaches it. Light on purpose: flight code imports it. */
import { WREN } from '../src/sim/ships';

export interface Mods {
  /** Max hull, boost capacity, fuel capacity (absolute). */
  hullMax: number; boostCap: number; fuelMax: number;
  /** Multipliers on thrust, top speed, scan range and rate, pickup range. */
  accel: number; top: number; sensor: number; magnet: number;
}
export const PLAIN: Readonly<Mods> = Object.freeze({
  hullMax: WREN.hullMax, boostCap: WREN.boostCap, fuelMax: WREN.fuelMax, accel: 1, top: 1, sensor: 1, magnet: 1,
});
/** The live record (mutated in place; never replaced, so a reference stays good). */
export const MODS: Mods = { ...PLAIN };
/** The hyperdrive's tank as the Voyage has it (hyperdrive.ts `Drive` with a live fuel max). */
export const DRIVE = { fuelMax: WREN.fuelMax, burn: WREN.fuelBurn, range: WREN.jumpRange, charge: WREN.jumpCharge };

/** Sets the record (null: the plain Wren, as Free flight and the title have it). */
export function setMods(m: Readonly<Mods> | null): void {
  Object.assign(MODS, m ?? PLAIN);
  DRIVE.fuelMax = MODS.fuelMax;
}
