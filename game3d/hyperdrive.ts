/** The hyperdrive's rules (blueprint A5, M3 T4): the tank and drive of a ship, the cost and range of a jump, the charge
 *  as a small state machine, the scoop in a gas giant's upper air and the reserve jump that keeps an empty tank from
 *  ending the voyage. Pure: no DOM, no graphics. Numbers are the 2D game's (src/sim/ships.ts, galaxy.ts). */
import { Galaxy } from '../src/sim/galaxy';
import { type ShipDef, WREN } from '../src/sim/ships';
import { CRUSH_K, cloudAltitude } from './gas';
import type { Planet } from './planet';
import type { Vec3 } from './math';

export interface Drive { readonly fuelMax: number; readonly burn: number; readonly range: number; readonly charge: number }

/** The tank and drive of a ship def. */
export function driveOf(d: Pick<ShipDef, 'fuelMax' | 'fuelBurn' | 'jumpRange' | 'jumpCharge'> = WREN): Drive {
  return { fuelMax: d.fuelMax, burn: d.fuelBurn, range: d.jumpRange, charge: d.jumpCharge };
}
export const WREN_DRIVE: Drive = driveOf(WREN);

/** Fuel units a scoop takes in each second. */
export const SCOOP_RATE = 9;
/** The reserve jump charges this many times slower than a jump. */
export const RESERVE_SLOW = 3;
/** How long 'JUMP COMPLETE' stays on the HUD, seconds. */
export const DONE_SHOWN = 4;

export function jumpCost(drive: Drive, distance: number): number { return Galaxy.jumpFuel(distance, drive.burn); }
export function inRange(drive: Drive, distance: number): boolean { return distance <= drive.range; }

export type Charge =
  | { kind: 'idle' }
  /** `left` seconds to go of `total`; a reserve jump costs no fuel (TODO M5: it costs scrap). */
  | { kind: 'charging'; to: number; left: number; total: number; reserve: boolean };

export const IDLE: Charge = { kind: 'idle' };

/** Why a charge cannot begin, or null. A reserve jump ignores range and fuel (it is the way out of an empty tank). */
export function chargeRefusal(drive: Drive, fuel: number, distance: number, reserve: boolean): string | null {
  if (reserve) return null;
  if (!inRange(drive, distance)) return 'OUT OF RANGE';
  if (fuel < jumpCost(drive, distance)) return 'NOT ENOUGH FUEL';
  return null;
}

/** Begins a charge; the refused one stays idle. */
export function startCharge(drive: Drive, fuel: number, distance: number, to: number, reserve: boolean): Charge {
  if (chargeRefusal(drive, fuel, distance, reserve)) return IDLE;
  const total = drive.charge * (reserve ? RESERVE_SLOW : 1);
  return { kind: 'charging', to, left: total, total, reserve };
}

/** Counts `dt` seconds of flight off the charge. Returns the next state and whether the charge has just completed. */
export function stepCharge(c: Charge, dt: number): { charge: Charge; done: boolean } {
  if (c.kind !== 'charging') return { charge: c, done: false };
  const left = c.left - Math.max(0, dt);
  return left <= 0 ? { charge: IDLE, done: true } : { charge: { ...c, left }, done: false };
}

/** 0..1 of the charge done. */
export function progress(c: Charge): number { return c.kind === 'charging' ? 1 - c.left / c.total : 0; }

/** Fuel after a finished jump (a reserve jump spends none). */
export function fuelAfter(drive: Drive, fuel: number, distance: number, reserve: boolean): number {
  return reserve ? fuel : Math.max(0, fuel - jumpCost(drive, distance));
}

/** The scoop's band: the gas giant's upper air, from the crush depth up to the top of its atmosphere. */
export function inScoopBand(p: Planet, pos: Vec3): boolean {
  if (p.kind !== 'gas') return false;
  const h = cloudAltitude(p, pos);
  return h >= -CRUSH_K * p.radius && h <= p.atmo;
}
/** Fuel after `dt` seconds of flight (scooping if `scooping`), up to the tank. */
export function scoop(drive: Drive, fuel: number, dt: number, scooping: boolean): number {
  return scooping ? Math.min(drive.fuelMax, fuel + SCOOP_RATE * Math.max(0, dt)) : fuel;
}

export interface Reach { readonly id: number; readonly fog: number; readonly distance: number; readonly cost: number; readonly inRange: boolean }
/** The no-soft-lock rule: when no system can be jumped to (none in range with the fuel for it), the nearest system
 *  with a fix, which a reserve jump reaches; otherwise null. */
export function reserveTarget(systems: readonly Reach[], current: number, fuel: number): number | null {
  const others = systems.filter(s => s.id !== current && s.fog > 0);
  if (others.some(s => s.inRange && s.cost <= fuel)) return null;
  let best: Reach | null = null;
  for (const s of others) if (!best || s.distance < best.distance) best = s;
  return best ? best.id : null;
}

/** The HUD line: fuel gauge and, charging, the charge bar. */
export function hudLine(drive: Drive, fuel: number, c: Charge, cells = 10): string {
  const bar = (k: number): string => { const n = Math.round(Math.max(0, Math.min(1, k)) * cells); return '#'.repeat(n) + '.'.repeat(cells - n); };
  const f = `FUEL [${bar(fuel / drive.fuelMax)}] ${Math.floor(fuel)}/${drive.fuelMax}`;
  if (c.kind !== 'charging') return f;
  return `${f}   ${c.reserve ? 'RESERVE ' : ''}JUMP [${bar(progress(c))}] ${Math.ceil(c.left)}s   J cancels`;
}
