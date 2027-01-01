/** Balance simulation (M5-T): pure, no browser. Real trips over a seed's stations with the real buy/sell code (economy.ts),
 *  the real jump fuel, the real market reaction. Used by tuneSim.test.ts, which prints the numbers. */
import { Galaxy, COMMODITIES } from '../src/sim/galaxy';
import { WREN } from '../src/sim/ships';
import { TRADE_SLIP, buyGood, sellGood, type Wallet } from './economy';
import { hasStation } from './stations';

export const HOLD = 20;
export interface Trip { from: number; to: number; com: number; ly: number; fuelScrap: number; units: number; cost: number; take: number; net: number }

const snap = (g: Galaxy): { s: number[][]; w: number[] } => ({ s: g.st.sys.map(q => q.supply.slice()), w: g.st.sys.map(q => q.wealth) });
const back = (g: Galaxy, k: { s: number[][]; w: number[] }): void => { g.st.sys.forEach((q, i) => { q.supply = k.s[i].slice(); q.wealth = k.w[i]; }); };
export const fuelScrap = (ly: number): number => Math.ceil(Galaxy.jumpFuel(ly, WREN.fuelBurn) * 7 / 20);

/** One trip: buy `units` of `com` at `from`, jump, sell all at `to`. Leaves the market moved (caller restores). */
export function trip(g: Galaxy, from: number, to: number, com: number, units = HOLD): Trip {
  const slip = TRADE_SLIP * HOLD / Math.max(HOLD, units);   // P15b: as trade.ts (a hull's whole hold moves the market like a Wren's)
  const w: Wallet = { scrap: 1e9, data: 0, parts: 0 }, ly = g.dist(from, to);
  g.arrive(from); const s0 = w.scrap; let n = 0;
  for (; n < units; n++) if (!buyGood(w, g, com, 0, slip)) break;
  const cost = s0 - w.scrap;
  g.arrive(to); const s1 = w.scrap;
  for (let i = 0; i < n; i++) sellGood(w, g, com, slip);
  const take = w.scrap - s1, f = fuelScrap(ly);
  return { from, to, com, ly, fuelScrap: f, units: n, cost, take, net: take - cost - f };
}

/** Every ordered pair of stations within jump range, every good: the best good of each pair at a full hold (a fresh market each). */
export function bestPerPair(seed: number, units = HOLD): Trip[] {
  const g = new Galaxy(seed), k = snap(g), out: Trip[] = [];
  for (const a of g.systems) for (const b of g.systems) {
    if (a.id === b.id || !hasStation(seed, a.id) || !hasStation(seed, b.id) || g.dist(a.id, b.id) > WREN.jumpRange) continue;
    let best: Trip | null = null;
    for (let c = 0; c < COMMODITIES.length; c++) { back(g, k); const t = trip(g, a.id, b.id, c, units); if (!best || t.net > best.net) best = t; }
    if (best) out.push(best);
  }
  back(g, k);
  return out;
}

export interface Stats { pairs: number; best: number; p90: number; median: number; p25: number; mean: number; share40: number; shareLoss: number }
export function stats(t: Trip[]): Stats {
  const a = t.map(x => x.net).sort((x, y) => x - y), q = (p: number): number => a[Math.min(a.length - 1, Math.floor(p * a.length))] ?? 0;
  return { pairs: a.length, best: a[a.length - 1] ?? 0, p90: q(0.9), median: q(0.5), p25: q(0.25), mean: Math.round(a.reduce((x, y) => x + y, 0) / Math.max(1, a.length)), share40: a.filter(x => x >= 20).length / Math.max(1, a.length), shareLoss: a.filter(x => x <= 0).length / Math.max(1, a.length) };
}

/** The same two stations round and round with the best good each leg (buy A sell B, buy B sell A): net per round trip, successive. */
export function loop(seed: number, a: number, b: number, rounds = 6): number[] {
  const g = new Galaxy(seed), out: number[] = [];
  for (let r = 0; r < rounds; r++) {
    let best: Trip | null = null, k = snap(g);
    for (let c = 0; c < 6; c++) { back(g, k); const t = trip(g, a, b, c); if (!best || t.net > best.net) best = t; }
    back(g, k); trip(g, a, b, best!.com);
    k = snap(g);
    let r2: Trip | null = null;
    for (let c = 0; c < 6; c++) { back(g, k); const t = trip(g, b, a, c); if (!r2 || t.net > r2.net) r2 = t; }
    back(g, k); trip(g, b, a, r2!.com);
    out.push(best!.net + r2!.net);
  }
  return out;
}
