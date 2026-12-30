/** The Voyage flight's hull and shield (blueprint A12 ship systems, M4 D1). Pure: the Wren's numbers from
 *  src/sim/ships.ts, used as the dogfight uses them (dogConfig.ts takes WREN.hullMax and shieldMax unscaled: a hull
 *  of 100 and a shield of 20 are the same figures in both). The flight's counters (flight.ts: `hits` above 22 u/s,
 *  ring-rock `chips`, gas giant `crushDamage`) are routed into it by `intake`. Free flight has none of this. */
import { WREN } from '../src/sim/ships';
import { SHIP } from './shipMods';

export const HULL_MAX = WREN.hullMax;
export const SHIELD_MAX = WREN.shieldMax;
/** A contact above flight.ts's 22 u/s costs this plus CONTACT_K for each unit of speed over it, up to CONTACT_MAX. */
export const CONTACT_BASE = 8, CONTACT_K = 0.4, CONTACT_MAX = 45;
/** A ring rock struck faster than flight.ts's 5 u/s. */
export const CHIP_DAMAGE = 3;
/** One crush-depth tick (gas.ts CRUSH_TICK, half a second); it goes through the shield. */
export const CRUSH_DAMAGE = 2;
/** The shield recharges after WREN.shieldDelay seconds without damage, at WREN.shieldRegen a second. */
/** The hull mends by itself, slowly, after this many seconds without damage, up to the limit `step` is given. */
export const REPAIR_AFTER = 20, REPAIR_RATE = 0.5;
/** After a destruction the tank holds at least this (a quarter of the Wren's), so that nothing is a soft-lock. */
export const RELAUNCH_FUEL = WREN.fuelMax * 0.25;

const IDLE = 1e9;
export interface Hull { hull: number; shield: number; /** Seconds since the last damage. */ calm: number }

/** A whole hull of the ship flown (shipMods.ts SHIP: the Wren's until the page sets another). */
export function newHull(): Hull { return { hull: SHIP.hullMax, shield: SHIP.shieldMax, calm: IDLE }; }
export const destroyed = (h: Readonly<Hull>): boolean => h.hull <= 0;

/** Damage: the shield first, then the hull; `through`: the hull only. */
export function hurt(h: Hull, amount: number, through = false): void {
  if (!(amount > 0) || destroyed(h)) return;
  if (!through) { const took = Math.min(h.shield, amount); h.shield -= took; amount -= took; }
  h.hull = Math.max(0, h.hull - amount);
  h.calm = 0;
}

/** Recovery over `dt` seconds. The hull mends by itself up to `limit` only (a station in the Voyage: 25%, economy.ts
 *  selfRepairLimit: limp home); a hull above the limit is not lowered. */
export function step(h: Hull, dt: number, limit = SHIP.hullMax): void {
  if (destroyed(h)) return;
  const before = h.calm;
  h.calm += dt;
  if (h.calm > SHIP.shieldDelay) h.shield = Math.min(SHIP.shieldMax, h.shield + SHIP.shieldRegen * Math.min(dt, h.calm - SHIP.shieldDelay));
  if (h.calm > REPAIR_AFTER) h.hull = Math.max(h.hull, Math.min(limit, h.hull + REPAIR_RATE * Math.min(dt, h.calm - Math.max(REPAIR_AFTER, before))));
}

/** The flight's counters as last looked at. */
export interface Seen { hits: number; excess: number; chips: number; crush: number }
export const newSeen = (): Seen => ({ hits: 0, excess: 0, chips: 0, crush: 0 });
export type Counters = Readonly<{ hits: number; hitExcess: number; chips: number; crushDamage: number }>;
/** Takes the counters as they are, without damage (a fight's, a new flight's). */
export function syncSeen(seen: Seen, s: Counters): void {
  seen.hits = s.hits; seen.excess = s.hitExcess; seen.chips = s.chips; seen.crush = s.crushDamage;
}

/** Damage for what the flight's counters gained since the last look; returns the amount. A counter that went down (a
 *  new flight) only moves the mark. */
export function intake(h: Hull, s: Counters, seen: Seen): number {
  let total = 0;
  const hits = s.hits - seen.hits, chips = s.chips - seen.chips, crush = s.crushDamage - seen.crush;
  if (hits > 0) total += Math.min(CONTACT_MAX * hits, hits * CONTACT_BASE + Math.max(0, s.hitExcess - seen.excess) * CONTACT_K);
  if (chips > 0) total += chips * CHIP_DAMAGE;
  hurt(h, total);
  if (crush > 0) { hurt(h, crush * CRUSH_DAMAGE, true); total += crush * CRUSH_DAMAGE; }
  syncSeen(seen, s);
  return total;
}

/** An ion storm (D5): above `level` 0.3 (2D) the shield is out and stays out, and nothing recharges or mends while it lasts. */
export function stormOut(h: Hull, level: number): void {
  if (destroyed(h) || !(level > 0.3)) return;
  h.shield = 0; h.calm = 0;
}

/** A dogfight in a Voyage has its own hull; when it ends the Voyage keeps the worse of the two, and a fight never
 *  destroys it (the hull stays at 1 at least). */
export function afterFight(h: Hull, dogHull: number, dogShield: number): void {
  if (destroyed(h)) return;
  const was = h.hull;
  h.hull = Math.max(1, Math.min(h.hull, dogHull));
  h.shield = Math.min(h.shield, Math.max(0, dogShield));
  if (h.hull < was) h.calm = 0;
}

/** After a destruction: hull and shield full, the tank no less than a reserve. Returns the new fuel. */
export function relaunch(h: Hull, fuel: number, hullMax = SHIP.hullMax, fuelMax = WREN.fuelMax): number {
  h.hull = hullMax; h.shield = SHIP.shieldMax; h.calm = IDLE;
  return Math.max(fuel, Math.min(fuelMax, fuelMax * 0.25));
}
