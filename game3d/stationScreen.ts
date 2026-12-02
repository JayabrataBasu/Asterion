/** The station's services (blueprint A10, M5 E3): what SELL DATA and REFUEL show and do. Pure over a Voyage: the page
 *  saves after each. Prices come from economy.ts only, so the quote on the screen is the charge. */
import { type Wallet, addSurveySold, dataValue, fuelQuote, refuel, sellData } from './economy';
import { jobsLine } from './jobs';
import { tradeLine } from './trade';
import type { Voyage } from './voyage';

/** The wealth of the system the ship is in (it moves with trade, as in 2D). */
export const wealthHere = (v: Voyage): number => v.galaxy.st.sys[v.galaxy.st.current]?.wealth ?? 0.5;

export interface Quote { dataUnits: number; dataScrap: number; fuelUnits: number; fuelCost: number; fuelFull: boolean }
export function quoteOf(v: Voyage, fuelMax: number): Quote {
  const f = fuelQuote(v.fuel, fuelMax, v.scrap), units = Math.max(0, Math.floor(v.data));
  return { dataUnits: units, dataScrap: dataValue(units, wealthHere(v)), fuelUnits: f.units, fuelCost: f.cost, fuelFull: f.full };
}

/** The Voyage's stocks as a wallet for economy.ts (parts: E4). */
function wallet(v: Voyage): Wallet { return { scrap: v.scrap, data: Math.floor(v.data), parts: v.parts }; }

/** Sells all the data at this system's wealth: consumed, scrap paid, the survey statistic raised. */
export function doSell(v: Voyage): { scrap: number; units: number } {
  const w = wallet(v), r = sellData(w, wealthHere(v));
  if (r.units <= 0) return r;
  v.scrap = w.scrap; v.data = Math.max(0, v.data - r.units);
  addSurveySold(v.stats, r.units);
  return r;
}

/** Buys fuel up to the top of the tank for what the scrap pays (a partial fill is allowed). */
export function doRefuel(v: Voyage, fuelMax: number): { units: number; cost: number } {
  const q = fuelQuote(v.fuel, fuelMax, v.scrap);
  if (q.units <= 0) return { units: 0, cost: 0 };
  const w = wallet(v);
  v.fuel = refuel(w, v.fuel, fuelMax); v.scrap = w.scrap;
  return { units: q.units, cost: q.cost };
}

export interface StationRow { id: 'modules' | 'trade' | 'jobs' | 'sell' | 'refuel' | 'undock'; label: string }
const pad = (s: string, n: number): string => s.padEnd(n);
/** The rows of the station screen that exist in this build (TRADE and CONTRACTS are built; the HANGAR comes later). */
export function stationRows(v: Voyage, fuelMax: number): StationRow[] {
  const q = quoteOf(v, fuelMax);
  return [
    { id: 'modules', label: pad('MODULES', 11) + 'install and upgrade' },
    { id: 'trade', label: pad('TRADE', 11) + tradeLine(v) },
    { id: 'jobs', label: pad('CONTRACTS', 11) + jobsLine(v) },
    { id: 'sell', label: pad('SELL DATA', 11) + (q.dataUnits > 0 ? `${q.dataUnits} -> ${q.dataScrap} scrap` : 'NO DATA TO SELL') },
    { id: 'refuel', label: pad('REFUEL', 11) + (q.fuelFull ? 'TANK FULL' : q.fuelUnits <= 0 ? 'NO SCRAP' : `${q.fuelUnits} units  ${q.fuelCost} scrap`) },
    { id: 'undock', label: 'UNDOCK' },
  ];
}
