/** The ship's module effects as the flight reads them (M5 E4). One shared record: 1 everywhere (the Wren's own numbers)
 *  unless a Voyage is flown, when the page sets it from the Voyage's module levels (modules.ts `modsFor`). Free flight
 *  sets it back to the plain Wren, so nothing a Voyage bought reaches it. Light on purpose: flight code imports it. */
import { type ShipDef, WREN, assignShip, cloneShip, shipById } from '../src/sim/ships';

export interface Mods {
  /** Max hull, boost capacity, fuel capacity (absolute). */
  hullMax: number; boostCap: number; fuelMax: number;
  /** Multipliers on thrust, top speed, scan range and rate, pickup range. */
  accel: number; top: number; sensor: number; magnet: number;
  /** The weapon modules' levels: cannons, spread, missiles, reactor (weaponTable.ts). The plain Wren (Free flight, the title): all 3, a free
   *  full loadout; a Voyage sets its own levels, so level 0 is the pulse only. */
  weap: readonly [number, number, number, number];
}
export const PLAIN: Readonly<Mods> = Object.freeze({
  hullMax: WREN.hullMax, boostCap: WREN.boostCap, fuelMax: WREN.fuelMax, accel: 1, top: 1, sensor: 1, magnet: 1, weap: [3, 3, 3, 3] as [number, number, number, number],
});
/** The live record (mutated in place; never replaced, so a reference stays good). */
export const MODS: Mods = { ...PLAIN };
/** The hyperdrive's tank as the Voyage has it (hyperdrive.ts `Drive` with a live fuel max). */
export const DRIVE = { fuelMax: WREN.fuelMax, burn: WREN.fuelBurn, range: WREN.jumpRange, charge: WREN.jumpCharge };

/** The hull flown now (P7a): a live copy of the ship's definition, which the flight, the HUD and the hull read where they read the
 *  Wren. The Wren until the page says otherwise (`setShip`); the dogfight sets the Wren back for its length, as its own flight is the
 *  Wren's. Never replaced, so a reference stays good. */
export const SHIP: ShipDef = cloneShip(WREN);
/** Makes `id` the hull flown (an unknown id: the Wren); the hyperdrive's range, burn and charge follow. */
export function setShip(id: string): void {
  assignShip(SHIP, shipById(id));
  DRIVE.burn = SHIP.fuelBurn; DRIVE.range = SHIP.jumpRange; DRIVE.charge = SHIP.jumpCharge;
}

/** Sets the record (null: the plain Wren, as Free flight and the title have it). */
export function setMods(m: Readonly<Mods> | null): void {
  Object.assign(MODS, m ?? PLAIN);
  DRIVE.fuelMax = MODS.fuelMax;
}

/** Travel pace (M5b F1): the joined game's flight outside a dogfight goes this much faster and quicker (thrust, top speed,
 *  boost speed, the cruise's slowest pace, the boost tank's refill); contact damage and its speed threshold scale with it,
 *  so a hit of the same relative speed hurts the same. 1 everywhere else (the dogfight, the standalone flight pages, the
 *  headless runs); the page's Game sets it before each step (game.ts). */
export const PACE = { k: 1 };
/** The pace the game flies at when no fight is on, and how much more the boost tank refills per second at that pace. */
export const TRAVEL_PACE = 1.75, TRAVEL_REGEN = 1.7;
/** The pace table for a pace `k`: what flight.ts multiplies the Wren's numbers by. */
export function paceTable(k: number): { thrust: number; top: number; hit: number; regen: number } {
  return { thrust: k, top: k, hit: k, regen: k <= 1 ? 1 : TRAVEL_REGEN };
}

/** Seconds a hull takes to follow the stick: none for the Wren and lighter, 0.22 s per 100 mass over it (Anvil 0.15, Mule 0.26,
 *  Hive 0.35). Time constant of an exponential approach. */
export const turnLag = (mass: number): number => Math.max(0, (mass - 100) / 100) * 0.22;
