/** P15b price memory: the buy and sell price of each good the last time the pilot saw a station's board, per system, with the pilot clock of
 *  that sighting (its age). Saved (voyage.ts version 16). Also the market's slow recovery of what trading moved (a visit after some
 *  minutes finds the supply part-way back to where the system began), the best known route and the lines the trade screen and the
 *  chart show. Pure over a Voyage; small and cold (runs on a dock, a trade, a screen opening). */
import { Galaxy, COMMODITIES, N_SYS } from '../src/sim/galaxy';
import { shipById } from '../src/sim/ships';
import { buyPrice, sellPrice, BASE_PRICE, fuelQuote } from './economy';
import type { Voyage } from './voyage';

export const GOODS_N = COMMODITIES.length;
/** One sighting: the pilot clock (seconds) and the prices [buy x6, sell x6]. */
export interface PriceMem { clock: number; buy: number[]; sell: number[] }
export type Prices = Map<number, PriceMem>;
/** Seconds of play in one recovery step (the 2D galaxy tick: 3 minutes) and the share of the gap each step closes (the 2D 0.08). */
export const RECOVER_S = 180, RECOVER_K = 0.08, RECOVER_MAX = 40;

const fin = (n: unknown, lo: number, hi: number): number | null => (typeof n === 'number' && Number.isFinite(n) && n >= lo && n <= hi ? n : null);

/** What a save holds: { "<system>": [clock, b0..b5, s0..s5] }; anything else is dropped. */
export function cleanPrices(raw: unknown, systems: number): Prices {
  const out: Prices = new Map();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, a] of Object.entries(raw)) {
    const id = Number(k);
    if (!/^\d+$/.test(k) || id >= Math.min(systems, N_SYS) || !Array.isArray(a) || a.length !== 1 + 2 * GOODS_N || out.size >= N_SYS) continue;
    const clock = fin(a[0], 0, 1e9);
    if (clock === null) continue;
    const buy: number[] = [], sell: number[] = [];
    let ok = true;
    for (let c = 0; c < GOODS_N && ok; c++) { const b = fin(a[1 + c], 1, 1e6), s = fin(a[1 + GOODS_N + c], 1, 1e6); if (b === null || s === null) ok = false; else { buy.push(Math.round(b)); sell.push(Math.round(s)); } }
    if (ok) out.set(id, { clock, buy, sell });
  }
  return out;
}
export function pricesToJson(p: Prices): Record<string, number[]> {
  const o: Record<string, number[]> = {};
  for (const [id, m] of p) o[id] = [Math.round(m.clock), ...m.buy, ...m.sell];
  return o;
}

/** The repair of the market: the supply and wealth of the current system close 8% of their gap to where the galaxy began, once for each 3
 *  minutes since the pilot's last sighting here (at most 40 steps). Nothing for a system never seen. */
const fresh = new Map<number, { supply: number[][]; wealth: number[] }>();
function began(seed: number): { supply: number[][]; wealth: number[] } {
  let f = fresh.get(seed);
  if (!f) { const g = new Galaxy(seed); f = { supply: g.st.sys.map(q => q.supply.slice()), wealth: g.st.sys.map(q => q.wealth) }; fresh.set(seed, f); }
  return f;
}
export function recoverMarket(v: Voyage, sys = v.galaxy.st.current): number {
  const m = v.prices.get(sys);
  if (!m) return 0;
  const n = Math.min(RECOVER_MAX, Math.floor((v.clock - m.clock) / RECOVER_S));
  if (n <= 0) return 0;
  const k = 1 - Math.pow(1 - RECOVER_K, n), f = began(v.galaxy.seed), q = v.galaxy.st.sys[sys];
  for (let c = 0; c < GOODS_N; c++) q.supply[c] += (f.supply[sys][c] - q.supply[c]) * k;
  q.wealth += (f.wealth[sys] - q.wealth) * k;
  return n;
}

/** Remembers this system's board as it is now (the standing with its faction counts in the buy price). */
export function rememberPrices(v: Voyage, sys = v.galaxy.st.current): void {
  const g = v.galaxy, rep = v.rep[g.systems[sys]?.faction ?? 0] ?? 0;
  let m = v.prices.get(sys);
  if (!m) { if (v.prices.size >= N_SYS) return; m = { clock: 0, buy: new Array(GOODS_N).fill(1), sell: new Array(GOODS_N).fill(1) }; v.prices.set(sys, m); }
  m.clock = v.clock;
  for (let c = 0; c < GOODS_N; c++) { m.buy[c] = buyPrice(g, c, rep, sys); m.sell[c] = sellPrice(g, c, sys); }
}
/** A dock: the market has mended what the pilot's last trades moved, then the board is seen. */
export function noteMarket(v: Voyage): void { recoverMarket(v); rememberPrices(v); }

/** `JUST NOW`, `12M AGO`, `3H AGO`, `2D AGO`. */
export function ageText(seconds: number): string {
  const s = Math.max(0, seconds);
  return s < 60 ? 'JUST NOW' : s < 3600 ? `${Math.floor(s / 60)}M AGO` : s < 86400 ? `${Math.floor(s / 3600)}H AGO` : `${Math.floor(s / 86400)}D AGO`;
}
export const ageOf = (v: Pick<Voyage, 'clock' | 'prices'>, sys: number): string => { const m = v.prices.get(sys); return m ? ageText(v.clock - m.clock) : ''; };

/** The chart's hint for a system the pilot has seen the board of: the good cheapest and dearest against its base price, and how old that is. */
export function boardHints(v: Pick<Voyage, 'clock' | 'prices'>, sys: number): { cheap: string; dear: string; age: string } | null {
  const m = v.prices.get(sys);
  if (!m) return null;
  let lo = 0, hi = 0, loK = Infinity, hiK = -Infinity;
  for (let c = 0; c < GOODS_N; c++) { const k = (m.buy[c] + m.sell[c]) / 2 / BASE_PRICE[c]; if (k < loK) { loK = k; lo = c; } if (k > hiK) { hiK = k; hi = c; } }
  return { cheap: `${COMMODITIES[lo]} ${m.buy[lo]}`, dear: `${COMMODITIES[hi]} ${m.sell[hi]}`, age: ageText(v.clock - m.clock) };
}

export interface Route { com: number; to: number; ly: number; units: number; each: number; net: number; age: number; fuel: number }
const fuelScrapOf = (v: Voyage, ly: number): number => fuelQuote(0, Galaxy.jumpFuel(ly, shipById(v.ship).fuelBurn), 1e9).cost;

/** The best remembered place to sell `com` from here (other systems in jump range; the greatest sell price less the buy price here over a whole hold, less the fuel),
 *  or null when nothing pays. `net` is the estimate before the market moves: the trade itself moves it by some 5% each way. */
export function bestSellFor(v: Voyage, com: number, free = v.holdCap): Route | null {
  const g = v.galaxy, here = g.st.current, range = shipById(v.ship).jumpRange;
  const b = buyPrice(g, com, v.rep[g.systems[here]?.faction ?? 0] ?? 0), units = Math.max(1, free);   // a whole hold: a route is ranked by what it could pay, not by the scrap in hand
  let best: Route | null = null;
  for (const [id, m] of v.prices) {
    if (id === here) continue;
    const ly = g.dist(here, id);
    if (ly > range) continue;
    const each = m.sell[com] - b, fuel = fuelScrapOf(v, ly), net = each * units - fuel;
    if (each > 0 && net > 0 && (!best || net > best.net)) best = { com, to: id, ly, units, each, net, age: v.clock - m.clock, fuel };
  }
  return best;
}
/** The best remembered route from here over every good: what to buy here and where to sell it. Null when nothing is known that pays. */
export function bestRoute(v: Voyage): Route | null {
  let best: Route | null = null;
  const free = Math.max(1, v.holdCap - v.cargo.reduce((a, b) => a + b, 0));
  for (let c = 0; c < GOODS_N; c++) { const r = bestSellFor(v, c, free); if (r && (!best || r.net > best.net)) best = r; }
  return best;
}
/** The hint lines for the trade screen: what to buy here, where to sell it, for how much and how old the sighting. */
export function routeLine(v: Voyage, r: Route | null): string[] {
  if (!r) return ['BEST KNOWN ROUTE: NONE YET', 'DOCK AT MORE STATIONS TO LEARN THEIR PRICES'];
  return [`BEST KNOWN: BUY ${COMMODITIES[r.com]} HERE`, `SELL AT ${v.galaxy.systems[r.to]?.name ?? '?'}, ${r.ly.toFixed(1)} LY: ABOUT +${Math.round(r.net)} A FULL HOLD (SEEN ${ageText(r.age)})`];
}
export function sellSeenLine(v: Voyage, com: number): string {
  const r = bestSellFor(v, com);
  if (!r) return 'NO BETTER PRICE SEEN IN RANGE';
  return `BEST SELL SEEN: ${v.galaxy.systems[r.to]?.name ?? '?'} ${v.prices.get(r.to)!.sell[com]} (${r.ly.toFixed(1)} LY, ${ageText(r.age)})`;
}
