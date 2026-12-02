/** The Voyage economy (blueprint A10, progression design 2026-12-03): pure functions pinned to the 2D formulas.
 *  The pages wire these (gamePage.ts, trade.ts, jobs.ts). Scrap, salvage parts and survey data live in a `Wallet` (the Voyage
 *  already has scrap and data). Everything that spends or sells is an exchange that cannot be looped for profit:
 *  buying then selling at one station loses, data is consumed when sold, a module level is bought once (the next
 *  purchase is the next level). */
import { STATION_MULT } from '../src/sim/world';
import { Galaxy, COMMODITIES } from '../src/sim/galaxy';
import { repPriceMod } from '../src/game/contracts';
import { upCost, UP_MAX, UP_N } from '../src/sim/sim';
import { UNLOCKS, unlockOf } from '../src/sim/unlocks';
import type { Stats } from '../src/core/save';

export interface Wallet { scrap: number; data: number; parts: number }

// ------------------------------------------------------------------ stations and modules
/** Station types, in the order of the 2D STATION_MULT: Depot 1.0, Armory 0.8, Black market 1.35. */
export type StationType = 0 | 1 | 2;
export const STATION_NAMES = ['DEPOT', 'ARMORY', 'BLACK MARKET'] as const;
export const stationFactor = (t: number): number => STATION_MULT[t] ?? 1;

/** The milestone the build has reached; modules whose `workFrom` is later are not listed or sold. */
export const MILESTONE = 5;
export interface ModuleDef {
  id: string; name: string;
  /** Index in the 2D module list (sim.ts Up) and in a save's level array. */
  up: number;
  /** The fraction (or count for 'count') each level adds. */
  per: number; kind: 'mult' | 'count';
  /** What it changes, for the effects that work now. */
  effect: string; workFrom: 5 | 6;
}
export const MODULE_DEFS: readonly ModuleDef[] = [
  { id: 'cannons', name: 'CANNONS', up: 0, per: 0.10, kind: 'mult', effect: 'bolt damage and fire rate', workFrom: 6 },
  { id: 'hull', name: 'HULL PLATING', up: 1, per: 0.12, kind: 'mult', effect: 'max hull', workFrom: 5 },
  { id: 'boost', name: 'BOOST CELLS', up: 2, per: 0.15, kind: 'mult', effect: 'boost capacity', workFrom: 5 },
  { id: 'engines', name: 'ENGINES', up: 3, per: 0.08, kind: 'mult', effect: 'acceleration and top speed', workFrom: 5 },
  { id: 'magnet', name: 'SCRAP MAGNET', up: 4, per: 0.20, kind: 'mult', effect: 'pickup range', workFrom: 5 },
  { id: 'spread', name: 'SPREAD SHOT', up: 5, per: 0.5, kind: 'count', effect: 'pellets', workFrom: 6 },
  { id: 'missiles', name: 'MISSILES', up: 6, per: 1, kind: 'count', effect: 'missiles', workFrom: 6 },
  { id: 'reactor', name: 'REACTOR', up: 7, per: 0.12, kind: 'mult', effect: 'energy and cooling', workFrom: 6 },
  { id: 'sensors', name: 'SENSORS', up: 8, per: 0.15, kind: 'mult', effect: 'scan range and rate', workFrom: 5 },
  { id: 'tanks', name: 'FUEL TANKS', up: 9, per: 0.15, kind: 'mult', effect: 'fuel capacity', workFrom: 5 },
];
export const MODULE_MAX = UP_MAX;
export const MODULE_N = UP_N;
export const moduleDef = (i: number): ModuleDef | undefined => MODULE_DEFS[i];
export const moduleWorks = (i: number): boolean => (MODULE_DEFS[i]?.workFrom ?? 99) <= MILESTONE;
/** Indices of the modules a station lists (only those whose system exists). */
export function listedModules(): number[] { const o: number[] = []; for (let i = 0; i < MODULE_N; i++) if (moduleWorks(i)) o.push(i); return o; }
export const newLevels = (): number[] => new Array(MODULE_N).fill(0);
/** Multiplier (or added count) for a module at a level: 1 + per x level for 'mult', per x level for 'count'. */
export function moduleMult(i: number, level: number): number {
  const d = MODULE_DEFS[i], l = Math.min(MODULE_MAX, Math.max(0, level | 0));
  if (!d) return 1;
  return d.kind === 'count' ? d.per * l : 1 + d.per * l;
}

/** Salvage parts a purchase of `target` level needs besides scrap: levels 4 and 5 cost 1 and 2. */
export const partsFor = (target: number): number => (target >= 5 ? 2 : target >= 4 ? 1 : 0);
export interface Quote { scrap: number; parts: number; target: number }
/** The price of the next level, from the current level: the 2D `price(u)`, round(upCost(level) x station factor). */
export function moduleQuote(level: number, type: number): Quote | null {
  if (!(level >= 0) || level >= MODULE_MAX) return null;
  const l = Math.floor(level);
  return { scrap: Math.round(upCost(l) * stationFactor(type)), parts: partsFor(l + 1), target: l + 1 };
}
export type Buy = { ok: true; paid: Quote } | { ok: false; why: 'max' | 'scrap' | 'parts' | 'later' | 'bad' };
/** Buys the next level: spends scrap and parts, raises the level by one. Nothing changes on a refusal. */
export function buyModule(w: Wallet, levels: number[], i: number, type: number): Buy {
  if (!Number.isInteger(i) || i < 0 || i >= MODULE_N || levels.length < MODULE_N) return { ok: false, why: 'bad' };
  if (!moduleWorks(i)) return { ok: false, why: 'later' };
  const q = moduleQuote(levels[i], type);
  if (!q) return { ok: false, why: 'max' };
  if (w.scrap < q.scrap) return { ok: false, why: 'scrap' };
  if (w.parts < q.parts) return { ok: false, why: 'parts' };
  w.scrap -= q.scrap; w.parts -= q.parts; levels[i] = q.target;
  return { ok: true, paid: q };
}

// ------------------------------------------------------------------ data
/** Scrap for the survey data: the 2D station extra, floor(data x (0.5 + 0.3 x wealth)). */
export const dataValue = (data: number, wealth: number): number => Math.floor(Math.max(0, data) * (0.5 + 0.3 * wealth));
/** Sells every unit of data (consumed). Returns the scrap paid, and the units sold for the survey statistic. */
export function sellData(w: Wallet, wealth: number): { scrap: number; units: number } {
  const units = Math.max(0, w.data | 0);
  if (units <= 0) return { scrap: 0, units: 0 };
  const scrap = dataValue(w.data, wealth);
  w.scrap += scrap; w.data = 0;
  return { scrap, units };
}

// ------------------------------------------------------------------ trade
/** Standing makes buying cheaper or dearer by up to 12% in the 2D rule (contracts.ts repPriceMod); the no-loop floor below holds the gain near 10%. Selling is not changed, so
 *  that a friend cannot buy and sell for profit; a buy always costs at least 1 scrap and a tenth more than the sell price here, which covers the market's own move after a trade and rounding. */
export function buyPrice(g: Galaxy, com: number, rep = 0, sys = g.st.current): number {
  const sell = g.price(com, true, sys);
  return Math.max(sell + 1 + Math.ceil(sell * 0.1), Math.round(g.price(com, false, sys) * repPriceMod(rep)));
}
export const sellPrice = (g: Galaxy, com: number, sys = g.st.current): number => g.price(com, true, sys);
/** One unit bought: pays at the quote and moves the market as Galaxy.onTrade(com, -1). Returns the price, 0 if refused. */
export function buyGood(w: Wallet, g: Galaxy, com: number, rep = 0): number {
  if (!(com >= 0 && com < COMMODITIES.length)) return 0;
  const p = buyPrice(g, com, rep);
  if (w.scrap < p) return 0;
  w.scrap -= p; g.onTrade(com, -1);
  return p;
}
/** One unit sold at the quote; moves the market as Galaxy.onTrade(com, 1). */
export function sellGood(w: Wallet, g: Galaxy, com: number): number {
  if (!(com >= 0 && com < COMMODITIES.length)) return 0;
  const p = sellPrice(g, com);
  w.scrap += p; g.onTrade(com, 1);
  return p;
}

// ------------------------------------------------------------------ fuel and jumps
export const FUEL_PRICE = 0.35;
/** 0.35 = 7/20: integer arithmetic keeps the quote exact (2D uses ceil(units x 0.35)). */
const fuelCostOf = (units: number): number => Math.ceil(units * 7 / 20);
export interface FuelQuote { units: number; cost: number; full: boolean }
/** A refill to the tank's top for what the scrap pays: whole units, the 2D sums. */
export function fuelQuote(fuel: number, fuelMax: number, scrap: number): FuelQuote {
  const need = Math.max(0, Math.ceil(fuelMax - fuel));
  if (need <= 0) return { units: 0, cost: 0, full: true };
  const units = Math.min(need, Math.floor(Math.floor(Math.max(0, scrap)) * 20 / 7));
  return { units, cost: fuelCostOf(units), full: false };
}
/** Refuels, spends the scrap, returns the new fuel level. */
export function refuel(w: Wallet, fuel: number, fuelMax: number): number {
  const q = fuelQuote(fuel, fuelMax, w.scrap);
  w.scrap -= q.cost;
  return Math.min(fuelMax, fuel + q.units);
}
/** The cost of the reserve jump (the free jump with an empty tank): 1 scrap for each unit of fuel the jump would
 *  have taken, never more than the scrap held, and nothing with no station in the Voyage or no scrap. */
export function reserveJumpCost(jumpFuel: number, scrap: number, hasStation: boolean): number {
  if (!hasStation || !(scrap >= 1)) return 0;
  return Math.min(Math.max(0, Math.ceil(jumpFuel)), Math.floor(scrap));
}
/** Fuel for a jump (the 2D formula). */
export const jumpFuel = (d: number, burn: number): number => Galaxy.jumpFuel(d, burn);

// ------------------------------------------------------------------ hull
/** Self-repair stops at 25% of the hull once the Voyage has a station (limp home); before then it mends fully. */
export const SELF_REPAIR_CAP = 0.25;
export const selfRepairLimit = (hullMax: number, hasStation: boolean): number => (hasStation ? hullMax * SELF_REPAIR_CAP : hullMax);
/** Docking repairs hull and shield and refills boost, free (design question 3). */
export function dockRepair(s: { hull: number; shield: number; boost?: number }, hullMax: number, shieldMax: number, boostMax = 0): void {
  s.hull = Math.max(s.hull, hullMax); s.shield = Math.max(s.shield, shieldMax);
  if (s.boost !== undefined) s.boost = Math.max(s.boost, boostMax);
}

// ------------------------------------------------------------------ ships
export interface HullUnlock { id: string; cost: number; need: string; keys: (keyof LifeStats)[] }
const UNLOCK_KEYS: Record<string, (keyof LifeStats)[]> = {
  wren: [], needle: ['maxTier'], magpie: ['scrap'], sextant: ['scans'], anvil: ['bosses'], shade: ['survey'], mule: ['delivered'], hive: ['bosses', 'systems'],
};
export const HULL_UNLOCKS: readonly HullUnlock[] = UNLOCKS.map(u => ({ id: u.id, cost: u.cost, need: u.need, keys: UNLOCK_KEYS[u.id] ?? [] }));

// ------------------------------------------------------------------ lifetime stats
/** The lifetime stats the unlocks read (a subset of the 2D Stats). Bookkeeping; the Voyage and jobs.ts keep it. */
export type LifeStats = Pick<Stats, 'scans' | 'survey' | 'delivered' | 'systems' | 'kills' | 'bosses' | 'scrap' | 'maxTier'>;
export const LIFE_KEYS: readonly (keyof LifeStats)[] = ['scans', 'survey', 'delivered', 'systems', 'kills', 'bosses', 'scrap', 'maxTier'];
export const newLifeStats = (): LifeStats => ({ scans: 0, survey: 0, delivered: 0, systems: 0, kills: 0, bosses: 0, scrap: 0, maxTier: 0 });
const pos = (n: number): number => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
export const addScan = (s: LifeStats, n = 1): void => { s.scans += pos(n); };
/** Survey data sold (units, not scrap). */
export const addSurveySold = (s: LifeStats, units: number): void => { s.survey += pos(units); };
export const addDelivered = (s: LifeStats, units: number): void => { s.delivered += pos(units); };
export const addSystem = (s: LifeStats, n = 1): void => { s.systems += pos(n); };
export const addKill = (s: LifeStats, n = 1): void => { s.kills += pos(n); };
export const addBoss = (s: LifeStats, n = 1): void => { s.bosses += pos(n); };
/** Scrap collected (found, not earned by selling): the Magpie's 1500. */
export const addScrapCollected = (s: LifeStats, n: number): void => { s.scrap += pos(n); };
export const noteTier = (s: LifeStats, tier: number): void => { if (tier > s.maxTier) s.maxTier = pos(tier); };
/** Reads stats from a save: every field a non-negative whole number, anything else 0. */
export function parseLifeStats(a: unknown): LifeStats {
  const o = newLifeStats();
  if (a && typeof a === 'object') for (const k of LIFE_KEYS) { const v = (a as Record<string, unknown>)[k]; if (typeof v === 'number') o[k] = pos(v); }
  return o;
}
const full2d = (s: LifeStats): Stats => ({ ...s, jumps: 0, fragments: 0 });
/** Has the achievement for a hull been earned? */
export const hullEarned = (id: string, s: LifeStats): boolean => unlockOf(id).ok(full2d(s));
/** Buys a hull: achievement first, then scrap, once (an owned hull is refused). */
export function buyHull(w: Wallet, owned: string[], id: string, s: LifeStats): 'ok' | 'owned' | 'locked' | 'scrap' | 'bad' {
  const u = UNLOCKS.find(x => x.id === id);
  if (!u) return 'bad';
  if (owned.includes(id)) return 'owned';
  if (!u.ok(full2d(s))) return 'locked';
  if (w.scrap < u.cost) return 'scrap';
  w.scrap -= u.cost; owned.push(id);
  return 'ok';
}
