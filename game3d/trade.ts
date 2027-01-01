/** The TRADE screen's logic (blueprint A10, M5 E5): six goods at this system's prices (economy.ts, Galaxy.price), the hold,
 *  buying and selling in quantities, and the nomad fleets' one-off sale. Pure over a Voyage; the page saves after each.
 *  A quote is made by running the very same loop on a copy of the market, so the quote on the screen is the charge. */
import { COMMODITIES } from '../src/sim/galaxy';
import { hash2 } from '../src/core/util';
import { type Wallet, TRADE_SLIP, buyGood, buyPrice, sellGood, sellPrice } from './economy';
import { repHere } from './jobs';
import { addLot, removeSome } from './lots';
import { shipById } from '../src/sim/ships';
import { GOODS, HOLD_CAP, type Voyage } from './voyage';
import { bestRoute, rememberPrices, routeLine, sellSeenLine } from './priceMemory';

export { HOLD_CAP, GOODS };
export const GOOD_NAMES: readonly string[] = COMMODITIES;
/** Standing that changes no price (kept for tests); buying uses the standing with the faction of the system (jobs.ts repHere). */
export const REP_NEUTRAL = 0;

/** The hold of the hull flown (hulls.ts: the Wren's 20, the Mule's 80). */
export const holdCap = (v?: Pick<Voyage, 'ship'>): number => (v ? shipById(v.ship).cargo : HOLD_CAP);
export const holdUsed = (v: Pick<Voyage, 'cargo'>): number => v.cargo.reduce((a, b) => a + b, 0);
export const holdFree = (v: Pick<Voyage, 'cargo' | 'ship'>): number => Math.max(0, holdCap(v) - holdUsed(v));

/** `n` units for `total` scrap (n 0: not possible). */
export interface Opt { n: number; total: number }
export const MAX_QTY = 999;

function marketNow(v: Voyage): { supply: number[]; wealth: number } {
  const q = v.galaxy.st.sys[v.galaxy.st.current];
  return { supply: q.supply.slice(), wealth: q.wealth };
}
function marketBack(v: Voyage, m: { supply: number[]; wealth: number }): void {
  const q = v.galaxy.st.sys[v.galaxy.st.current];
  for (let i = 0; i < m.supply.length; i++) q.supply[i] = m.supply[i];
  q.wealth = m.wealth;
}

/** Buys up to `want` units of good `com`, one at a time, each at the price then (the market moves as in 2D), until the hold or
 *  the scrap runs out. `commit` false: works out the same and puts the market back. */
function run(v: Voyage, com: number, want: number, buy: boolean, commit: boolean): Opt {
  if (!Number.isInteger(com) || com < 0 || com >= GOODS || !(want >= 1)) return { n: 0, total: 0 };
  const w: Wallet = { scrap: v.scrap, data: 0, parts: 0 }, keep = commit ? null : marketNow(v);
  const slip = TRADE_SLIP * HOLD_CAP / holdCap(v), limit = Math.min(Math.floor(want), MAX_QTY, buy ? holdFree(v) : v.cargo[com]);
  let n = 0, total = 0;
  for (; n < limit; n++) {
    const p = buy ? buyGood(w, v.galaxy, com, repHere(v), slip) : sellGood(w, v.galaxy, com, slip);
    if (p <= 0) break;
    total += p;
  }
  if (keep) marketBack(v, keep);
  else if (n > 0) {
    v.stats.trades += n;
    if (buy) { v.scrap = w.scrap; v.cargo[com] += n; v.paid[com] += total; addLot(v.lots, com, v.galaxy.st.current, n); }
    else {
      const had = v.cargo[com];
      v.scrap += total; v.cargo[com] = had - n; removeSome(v.lots, com, n, v.galaxy.st.current);
      v.paid[com] = had - n <= 0 ? 0 : Math.max(0, v.paid[com] - Math.round(v.paid[com] * n / had));
    }
    rememberPrices(v);   // P15b: the board after the trade is the one last seen
  }
  return { n, total };
}

export const quoteBuy = (v: Voyage, com: number, want: number): Opt => run(v, com, want, true, false);
export const quoteSell = (v: Voyage, com: number, want: number): Opt => run(v, com, want, false, false);
export const doBuy = (v: Voyage, com: number, want: number): Opt => run(v, com, want, true, true);
export const doSellGood = (v: Voyage, com: number, want: number): Opt => run(v, com, want, false, true);

export interface GoodRow {
  com: number; name: string; buy: number; sell: number; have: number; avg: number;
  /** P15b: the best price seen elsewhere for this good (priceMemory.ts sellSeenLine). */ seen?: string;
  buy1: Opt; buy10: Opt; buyMax: Opt; sell1: Opt; sell10: Opt; sellAll: Opt;
}
export function goodRow(v: Voyage, com: number): GoodRow {
  const g = v.galaxy, have = v.cargo[com] ?? 0;
  return {
    com, name: GOOD_NAMES[com] ?? '?', buy: buyPrice(g, com, repHere(v)), sell: sellPrice(g, com), have, avg: have > 0 ? Math.round(v.paid[com] / have) : 0, seen: sellSeenLine(v, com),
    buy1: quoteBuy(v, com, 1), buy10: quoteBuy(v, com, 10), buyMax: quoteBuy(v, com, MAX_QTY),
    sell1: quoteSell(v, com, 1), sell10: quoteSell(v, com, 10), sellAll: quoteSell(v, com, MAX_QTY),
  };
}
/** P15b: the TRADE screen's hint, the best route from what the pilot has seen (priceMemory.ts). */
export const tradeHint = (v: Voyage): string[] => routeLine(v, bestRoute(v));
export const goodRows = (v: Voyage): GoodRow[] => GOOD_NAMES.map((_, c) => goodRow(v, c));

/** The list row: `FOOD         BUY  14  SELL  11  HAVE  3`. */
export function goodLabel(r: GoodRow): string {
  return `${r.name.padEnd(11)} BUY ${String(r.buy).padStart(3)}  SELL ${String(r.sell).padStart(3)}  HAVE ${String(r.have).padStart(2)}`;
}
/** The station screen's TRADE line. */
export const tradeLine = (v: Voyage): string => `${GOODS} goods`.padEnd(9) + `HOLD ${holdUsed(v)}/${holdCap(v)}`;
/** The status block's CARGO value. */
export const cargoText = (used: number, cap: number): string => `${used}/${cap}`;

// ------------------------------------------------------------------ mined ore (M6 I1)
/** Ore from shattered rocks (Voyage.ore) is sold as the trade list's ORE at this system's price, a unit at a time, the market moving
 *  as in a sale of goods (it is a stock apart from the hold: it takes no room). `commit` false: works out the same and puts the market back. */
export const ORE_GOOD = COMMODITIES.indexOf('ORE');
export function sellOre(v: Voyage, commit: boolean): Opt {
  const have = Math.floor(v.ore);
  if (have <= 0) return { n: 0, total: 0 };
  const w: Wallet = { scrap: v.scrap, data: 0, parts: 0 }, keep = commit ? null : marketNow(v);
  let n = 0, total = 0;
  for (; n < have; n++) { const p = sellGood(w, v.galaxy, ORE_GOOD); if (p <= 0) break; total += p; }
  if (keep) marketBack(v, keep);
  else if (n > 0) { v.scrap += total; v.ore -= n; rememberPrices(v); }
  return { n, total };
}

// ------------------------------------------------------------------ nomad fleets
/** A nomad fleet buys one good, by its site's seed, at this much over the station's sell price here. */
export const NOMAD_PREMIUM = 1.25;
/** The most units it takes. */
export const NOMAD_UNITS = 5;
/** Units of a good that active delivery jobs need: the nomads leave them alone (M5 fix M4). */
const reservedFor = (v: Voyage, com: number): number => v.jobs.reduce((n, j) => n + (j.kind === 0 && j.com === com ? j.units : 0), 0);
export function nomadGood(seed: number): number { return Math.floor(hash2(Math.floor(seed * 1e6), 77) * GOODS); }

/** The fleet's offer to a pilot who meets it: sells up to NOMAD_UNITS of the good it wants from the hold at the premium, once for
 *  each site ever (kept in the Voyage's site progress, tag 'n'); null when it already traded. A pilot with none of the good
 *  keeps the offer for a later visit. No market effect (the fleet is its own market). */
export function nomadTrade(v: Voyage, system: number, site: number, seed: number): { com: number; n: number; scrap: number; each: number } | null {
  if (v.takenAt(system, 'n', site) > 0) return null;
  const com = nomadGood(seed), each = Math.max(1, Math.round(sellPrice(v.galaxy, com, system) * NOMAD_PREMIUM)), n = Math.min(NOMAD_UNITS, Math.max(0, (v.cargo[com] ?? 0) - reservedFor(v, com)));
  if (n <= 0) return { com, n: 0, scrap: 0, each };
  const had = v.cargo[com];
  v.cargo[com] = had - n; removeSome(v.lots, com, n, system); v.paid[com] = had - n <= 0 ? 0 : Math.max(0, v.paid[com] - Math.round(v.paid[com] * n / had));
  v.scrap += each * n;
  v.setTaken(system, 'n', site, 1);
  return { com, n, scrap: each * n, each };
}
