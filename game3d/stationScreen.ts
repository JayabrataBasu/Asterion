/** The station's services (blueprint A10, M5 E3): what SELL DATA and REFUEL show and do. Pure over a Voyage: the page
 *  saves after each. Prices come from economy.ts only, so the quote on the screen is the charge. */
import { type Wallet, addSurveySold, dataValue, fuelQuote, refuel, sellData } from './economy';
import { MAX_JOBS, boardFor } from './jobs';
import { GOODS, holdCap, holdUsed, sellOre } from './trade';
import { loadoutFor, rearmQuote } from './weaponTable';
import { stationFactor } from './economy';
import type { Voyage } from './voyage';
import { CLAIM_SCRAP, atBase, canClaim, vaultTotals } from './homeBase';
import { shipById } from '../src/sim/ships';
import { HULL_IDS } from './hulls';
const HULL_COUNT = HULL_IDS.length;

/** The wealth of the system the ship is in (it moves with trade, as in 2D). */
export const wealthHere = (v: Voyage): number => v.galaxy.st.sys[v.galaxy.st.current]?.wealth ?? 0.5;

export interface Quote { dataUnits: number; dataScrap: number; oreUnits: number; oreScrap: number; fuelUnits: number; fuelCost: number; fuelFull: boolean }
export function quoteOf(v: Voyage, fuelMax: number): Quote {
  const f = fuelQuote(v.fuel, fuelMax, v.scrap), units = Math.max(0, Math.floor(v.data));
  const ore = sellOre(v, false);
  return { dataUnits: units, dataScrap: dataValue(units, wealthHere(v)), oreUnits: ore.n, oreScrap: ore.total, fuelUnits: f.units, fuelCost: f.cost, fuelFull: f.full };
}

/** The Voyage's stocks as a wallet for economy.ts (parts: E4). */
function wallet(v: Voyage): Wallet { return { scrap: v.scrap, data: Math.floor(v.data), parts: v.parts }; }

/** Sells all the data at this system's wealth, and all the ore at its price for ORE (trade.ts sellOre): consumed, scrap paid, the
 *  survey statistic raised. `scrap` and `units` are the data's, `ore` and `oreScrap` the ore's. */
export function doSell(v: Voyage): { scrap: number; units: number; ore: number; oreScrap: number } {
  const w = wallet(v), r = sellData(w, wealthHere(v));
  if (r.units > 0) {
    v.scrap = w.scrap; v.data = Math.max(0, v.data - r.units);
    addSurveySold(v.stats, r.units);
  }
  const o = sellOre(v, true);
  return { ...r, units: Math.max(0, r.units), ore: o.n, oreScrap: o.total };
}

/** Buys fuel up to the top of the tank for what the scrap pays (a partial fill is allowed). */
export function doRefuel(v: Voyage, fuelMax: number): { units: number; cost: number } {
  const q = fuelQuote(v.fuel, fuelMax, v.scrap);
  if (q.units <= 0) return { units: 0, cost: 0 };
  const w = wallet(v);
  v.fuel = refuel(w, v.fuel, fuelMax); v.scrap = w.scrap;
  return { units: q.units, cost: q.cost };
}

export interface StationRow { id: 'modules' | 'hangar' | 'home' | 'vault' | 'trade' | 'jobs' | 'sell' | 'refuel' | 'rearm' | 'undock'; label: string }
const pad = (s: string, n: number): string => s.padEnd(n);
/** The rows of the station screen that exist in this build (TRADE and CONTRACTS are built; the HANGAR comes later). */
/** The columns of a row (M5b F4): the service, its quantity, its price or state, each starting at the same cell. */
export const COL_NAME = 11, COL_QTY = 13;
const row3 = (name: string, qty: string, right = ''): string => pad(name, COL_NAME) + (right ? pad(qty, COL_QTY) + right : qty);
export function stationRows(v: Voyage, fuelMax: number, type = 0): StationRow[] {
  const q = quoteOf(v, fuelMax), ld = loadoutFor(v.levels);
  const rm = ld.missiles ? rearmQuote(v.missiles, ld.missile.cap, v.scrap, stationFactor(type)) : null;
  return [
    { id: 'modules', label: row3('MODULES', 'install and upgrade') },
    { id: 'hangar', label: row3('HANGAR', `${v.owned.length} OF ${HULL_COUNT} HULLS`, `FLYING ${shipById(v.ship).name}`) },
    { id: 'trade', label: row3('TRADE', `${GOODS} goods`, `HOLD ${holdUsed(v)}/${holdCap(v)}`) },
    { id: 'jobs', label: row3('CONTRACTS', `${boardFor(v).length} offers`, `ACTIVE ${v.jobs.length}/${MAX_JOBS}`) },
    { id: 'home', label: homeRow(v) },
    { id: 'vault', label: (() => { const [a, b, c] = vaultTotals(v); return row3('VAULT', 'safe storage', a + b + c > 0 ? `${a + b + c} stored` : 'empty'); })() },
    { id: 'sell', label: q.dataUnits > 0 && q.oreUnits > 0 ? row3('SELL', `${q.dataUnits} DATA ${q.oreUnits} ORE`, `-> ${q.dataScrap + q.oreScrap} scrap`)
      : q.dataUnits > 0 ? row3('SELL DATA', `${q.dataUnits} units`, `-> ${q.dataScrap} scrap`)
      : q.oreUnits > 0 ? row3('SELL ORE', `${q.oreUnits} units`, `-> ${q.oreScrap} scrap`) : row3('SELL DATA', 'NO DATA TO SELL') },
    { id: 'refuel', label: q.fuelFull ? row3('REFUEL', 'TANK FULL') : q.fuelUnits <= 0 ? row3('REFUEL', 'NO SCRAP') : row3('REFUEL', `${q.fuelUnits} units`, `${q.fuelCost} scrap`) },
    ...(rm ? [{ id: 'rearm' as const, label: rm.full ? row3('REARM', `MAGAZINE FULL ${v.missiles}/${ld.missile.cap}`) : rm.units <= 0 ? row3('REARM', 'NO SCRAP') : row3('REARM', `${rm.units} missiles`, `${rm.cost} scrap`) }] : []),
    { id: 'undock', label: 'UNDOCK' },
  ];
}

/** The HOME row (P7c): the base's core level at the base, the claim offer elsewhere, where the base is otherwise. */
function homeRow(v: Voyage): string {
  if (v.base && atBase(v)) return row3('HOME BASE', `CORE LEVEL ${v.base.level}`, 'ENTER');
  if (v.base) return row3('HOME BASE', `AT ${(v.galaxy.systems[v.base.system]?.name ?? '?').toUpperCase()}`);
  if (v.galaxy.st.current === 0) return row3('HOME BASE', 'NOT AT HELIX');
  return row3('HOME BASE', 'CLAIM A BASE', canClaim(v).ok ? `${CLAIM_SCRAP} scrap` : 'NOT YET');
}
