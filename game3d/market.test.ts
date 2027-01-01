import { describe, expect, it } from 'vitest';
import { Galaxy } from '../src/sim/galaxy';
import { MARKET_DRIFT, MARKET_VARY, TYPE_BIAS, marketMod } from './market';
import { marketMid, midPrice, buyPrice, sellPrice, TRADE_SPREAD } from './economy';
import { stationTypeOf } from './stations';
import { newVoyage } from './voyage';
import { doBuy, quoteBuy } from './trade';

describe('market (P15b)', () => {
  it('is deterministic from (seed, system, good, epoch) and stays within the bounds the constants give', () => {
    const lo = Math.min(...TYPE_BIAS.flat()) * (1 - MARKET_VARY) * (1 - MARKET_DRIFT) * 0.85, hi = Math.max(...TYPE_BIAS.flat()) * (1 + MARKET_VARY) * (1 + MARKET_DRIFT) * 1.15;
    for (const seed of [1, 2, 3]) for (let s = 0; s < 40; s++) for (let c = 0; c < 6; c++) for (const e of [0, 7, 31, 500]) {
      const a = marketMod(seed, s, c, e); expect(a).toBe(marketMod(seed, s, c, e)); expect(a).toBeGreaterThan(lo); expect(a).toBeLessThan(hi);
    }
  });
  it('varies by station type: depots are cheap in food and dear in medicine, armories the other way (on average)', () => {
    const avg = (type: number, c: number): number => { let n = 0, t = 0; for (const seed of [1, 2, 3, 4]) for (let s = 0; s < 40; s++) if (stationTypeOf(seed, s) === type) { t += marketMod(seed, s, c, 0); n++; } return t / n; };
    expect(avg(0, 0)).toBeLessThan(avg(1, 0)); expect(avg(0, 3)).toBeGreaterThan(avg(1, 3));
    expect(avg(1, 1)).toBeLessThan(avg(0, 1)); expect(avg(1, 4)).toBeLessThan(avg(0, 4));
  });
  it('drifts slowly over the clock: a few epochs move a price by little, an hour or two by up to the drift', () => {
    let big = 0;
    for (let s = 1; s < 40; s++) for (let c = 0; c < 6; c++) {
      const a = marketMod(1, s, c, 10), b = marketMod(1, s, c, 11), z = marketMod(1, s, c, 40);
      expect(Math.abs(b / a - 1)).toBeLessThan(0.06);
      big = Math.max(big, Math.abs(z / a - 1));
    }
    expect(big).toBeGreaterThan(0.04);
  });
  it('the price functions use it: marketMid = midPrice x marketMod at the galaxy tick; the spread round it is unchanged', () => {
    const g = new Galaxy(3); g.st.tick = 9;
    for (let c = 0; c < 6; c++) {
      expect(marketMid(g, c)).toBeCloseTo(midPrice(g, c) * marketMod(3, g.st.current, c, 9), 9);
      expect(sellPrice(g, c)).toBe(Math.max(1, Math.round(marketMid(g, c) * (1 - TRADE_SPREAD))));
      expect(buyPrice(g, c, 0)).toBeGreaterThan(sellPrice(g, c));
    }
    g.st.tick = 200;
    expect(marketMid(g, 2)).not.toBe(midPrice(g, 2) * marketMod(3, g.st.current, 2, 9));
  });
  it('buying and selling at one station still always loses', () => {
    for (const seed of [1, 5]) { const g = new Galaxy(seed); for (let s = 0; s < 40; s += 3) { g.arrive(s); for (let c = 0; c < 6; c++) expect(buyPrice(g, c, 1)).toBeGreaterThan(sellPrice(g, c)); } }
  });
  it('a bigger hold moves the market no more per whole hold: a Mule\'s 80 units shift the supply as a Wren\'s 20 do, and the quote is still the charge', () => {
    const a = newVoyage(1), b = newVoyage(1); a.scrap = 1e6; b.scrap = 1e6; b.ship = 'mule';
    const qa = quoteBuy(a, 0, 999), qb = quoteBuy(b, 0, 999);
    expect(qa.n).toBe(20); expect(qb.n).toBe(80);
    const ra = doBuy(a, 0, 999), rb = doBuy(b, 0, 999);
    expect(ra).toEqual(qa); expect(rb).toEqual(qb);
    expect(b.galaxy.st.sys[0].supply[0]).toBeCloseTo(a.galaxy.st.sys[0].supply[0], 6);
    expect(rb.total / rb.n).toBeLessThan(ra.total / ra.n * 1.05);
  });
});
