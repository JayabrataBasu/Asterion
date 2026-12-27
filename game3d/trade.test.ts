import { describe, expect, it } from 'vitest';
import { Galaxy } from '../src/sim/galaxy';
import { WREN } from '../src/sim/ships';
import { TRADE_SLIP, buyPrice, sellPrice } from './economy';
import { HOLD_CAP, doBuy, doSellGood, goodRows, holdFree, holdUsed, nomadGood, nomadTrade, quoteBuy, quoteSell, tradeLine } from './trade';
import { SAVE_VERSION, loadVoyage, newVoyage, onDestroyed, parseVoyage, saveVoyage, serialiseVoyage, type VoyageStorage } from './voyage';

const store = (): VoyageStorage & { m: Map<string, string> } => { const m = new Map<string, string>(); return { m, getItem: k => m.get(k) ?? null, setItem: (k, x) => { m.set(k, x); }, removeItem: k => { m.delete(k); } }; };
const sup = (v: ReturnType<typeof newVoyage>, c: number): number => v.galaxy.st.sys[v.galaxy.st.current].supply[c];

describe('the hold', () => {
  it('is the Wren\'s cargo from the 2D table', () => { expect(HOLD_CAP).toBe(WREN.cargo); expect(HOLD_CAP).toBe(20); });
  it('shows on the station line', () => { const v = newVoyage(1); v.cargo[0] = 12; expect(tradeLine(v)).toBe('6 goods  HOLD 12/20'); });
});

describe('prices', () => {
  it('are economy.ts prices (middle 2D price, buy +6%, sell -6%) with the buy floor; neutral reputation', () => {
    const v = newVoyage(1), g = v.galaxy;
    goodRows(v).forEach(r => {
      expect(r.sell).toBe(sellPrice(g, r.com)); expect(r.buy).toBe(buyPrice(g, r.com, 0));
      expect(r.buy).toBeGreaterThan(r.sell); expect(r.buy).toBeGreaterThanOrEqual(r.sell + 1);
    });
  });
  it('the quote equals the charge, for 1, 10 and max', () => {
    for (const want of [1, 10, 999]) {
      const v = newVoyage(1); v.scrap = 5000;
      const before = v.scrap, q = quoteBuy(v, 3, want), s = sup(v, 3);
      expect(sup(v, 3)).toBe(s);   // a quote moves nothing
      const r = doBuy(v, 3, want);
      expect(r).toEqual(q); expect(before - v.scrap).toBe(q.total); expect(v.cargo[3]).toBe(q.n);
      const sq = quoteSell(v, 3, want), got = v.scrap;
      const sr = doSellGood(v, 3, want);
      expect(sr).toEqual(sq); expect(v.scrap - got).toBe(sq.total);
    }
  });
});

describe('buying', () => {
  it('stops at the hold limit', () => {
    const v = newVoyage(1); v.scrap = 1e6;
    expect(doBuy(v, 1, 999).n).toBe(20); expect(holdUsed(v)).toBe(20); expect(holdFree(v)).toBe(0);
    expect(doBuy(v, 0, 1)).toEqual({ n: 0, total: 0 }); expect(v.cargo[0]).toBe(0);
  });
  it('the hold is shared by the goods', () => {
    const v = newVoyage(1); v.scrap = 1e6;
    doBuy(v, 0, 15); expect(doBuy(v, 4, 10).n).toBe(5); expect(holdUsed(v)).toBe(20);
  });
  it('stops where the scrap ends, charging only what was bought', () => {
    const v = newVoyage(1); v.scrap = 100;
    const r = doBuy(v, 3, 10);
    expect(r.n).toBeGreaterThan(0); expect(r.n).toBeLessThan(10); expect(v.scrap).toBe(100 - r.total); expect(v.scrap).toBeGreaterThanOrEqual(0);
    v.scrap = 0; expect(doBuy(v, 3, 1).n).toBe(0);
  });
  it('refuses a bad good or quantity', () => {
    const v = newVoyage(1); v.scrap = 1000;
    for (const c of [-1, 6, 1.5, NaN]) expect(doBuy(v, c, 1).n).toBe(0);
    for (const q of [0, -3, NaN]) expect(doBuy(v, 0, q).n).toBe(0);
    expect(v.scrap).toBe(1000);
  });
  it('keeps the price paid for the average, and takes it off in step when selling', () => {
    const v = newVoyage(1); v.scrap = 1000;
    const r = doBuy(v, 2, 4);
    expect(v.paid[2]).toBe(r.total);
    doSellGood(v, 2, 2); expect(v.paid[2]).toBe(r.total - Math.round(r.total * 2 / 4));
    doSellGood(v, 2, 99); expect(v.cargo[2]).toBe(0); expect(v.paid[2]).toBe(0);
  });
});

describe('selling', () => {
  it('pays the quote and cannot sell what is not held', () => {
    const v = newVoyage(1); v.scrap = 0;
    expect(doSellGood(v, 0, 5)).toEqual({ n: 0, total: 0 }); expect(v.scrap).toBe(0);
    v.cargo[0] = 3; const q = quoteSell(v, 0, 10);
    expect(q.n).toBe(3); expect(doSellGood(v, 0, 10).total).toBe(q.total); expect(v.scrap).toBe(q.total);
  });
});

describe('supply and wealth react as in 2D (Galaxy.onTrade)', () => {
  it('buying lowers supply and raises price; selling the reverse; wealth moves', () => {
    const v = newVoyage(1); v.scrap = 1e5; const q = v.galaxy.st.sys[v.galaxy.st.current], s0 = q.supply[3], w0 = q.wealth, p0 = sellPrice(v.galaxy, 3);
    doBuy(v, 3, 5);
    expect(q.supply[3]).toBeCloseTo(s0 - 5 * 0.02 * TRADE_SLIP, 9); expect(q.wealth).toBeCloseTo(w0 - 5 * 0.002 * TRADE_SLIP, 9); expect(sellPrice(v.galaxy, 3)).toBeGreaterThanOrEqual(p0);
    doSellGood(v, 3, 5);
    expect(q.supply[3]).toBeCloseTo(s0, 9); expect(q.wealth).toBeCloseTo(w0, 9);
  });
  it('matches a plain Galaxy given the same calls', () => {
    const v = newVoyage(1), g = new Galaxy(1); v.scrap = 1e5; doBuy(v, 1, 3);
    for (let i = 0; i < 3; i++) g.onTrade(1, -TRADE_SLIP);
    expect(v.galaxy.st.sys[v.galaxy.st.current].supply[1]).toBe(g.st.sys[g.st.current].supply[1]);
  });
});

describe('no profit loop at one station', () => {
  it('buy then sell, for every good, seed, size, in any state, never gains', () => {
    for (const seed of [1, 2, 5, 11]) for (let sys = 0; sys < 6; sys++) for (let c = 0; c < 6; c++) for (const n of [1, 3, 10, 20]) {
      const v = newVoyage(seed); v.galaxy.arrive(sys % v.galaxy.systems.length); v.scrap = 1e6;
      // push the market to the edges too
      const q = v.galaxy.st.sys[v.galaxy.st.current];
      for (const sv of [q.supply[c], 0.2, 1.8]) {
        q.supply[c] = sv; v.cargo.fill(0); v.paid.fill(0); v.scrap = 1e6;
        const b = doBuy(v, c, n); doSellGood(v, c, 999);
        expect(1e6 - v.scrap, `seed ${seed} sys ${sys} good ${c} n ${n} supply ${sv}`).toBeGreaterThanOrEqual(b.n > 0 ? 1 : 0);
      }
    }
  });
  it('a long random run of trades at one station never ends richer', () => {
    const v = newVoyage(3); v.scrap = 5000; const start = v.scrap; let a = 1;
    for (let i = 0; i < 400; i++) {
      a = (a * 1103515245 + 12345) & 0x7fffffff; const c = a % 6, n = [1, 10, 999][(a >> 8) % 3];
      if ((a >> 12) & 1) doBuy(v, c, n); else doSellGood(v, c, n);
    }
    doSellGood(v, 0, 999); for (let c = 0; c < 6; c++) doSellGood(v, c, 999);
    expect(v.scrap).toBeLessThanOrEqual(start);
  });
});

describe('the save (v8)', () => {
  it('is version 8 and keeps cargo and the price paid', () => {
    expect(SAVE_VERSION).toBeGreaterThanOrEqual(8);
    const v = newVoyage(1); v.scrap = 500; doBuy(v, 3, 4);
    const r = parseVoyage(serialiseVoyage(v));
    expect(r.kind).toBe('ok'); if (r.kind !== 'ok') return;
    expect(r.voyage.cargo).toEqual(v.cargo); expect(r.voyage.paid).toEqual(v.paid); expect(r.voyage.scrap).toBe(v.scrap);
  });
  it('a v7 save loads with an empty hold', () => {
    const o = JSON.parse(serialiseVoyage(newVoyage(1))); o.v = 7; delete o.cargo; delete o.paid;
    const r = parseVoyage(JSON.stringify(o));
    expect(r.kind).toBe('ok'); if (r.kind !== 'ok') return;
    expect(r.voyage.cargo).toEqual([0, 0, 0, 0, 0, 0]); expect(r.voyage.paid).toEqual([0, 0, 0, 0, 0, 0]);
  });
  it('hand-made cargo is cleaned: whole, bounded by the hold, no price without goods', () => {
    const o = JSON.parse(serialiseVoyage(newVoyage(1))); o.cargo = [30, -4, 'x', 2.7, null, 9]; o.paid = [10, 5, 5, 8, 5, 3];
    const r = parseVoyage(JSON.stringify(o));
    expect(r.kind).toBe('ok'); if (r.kind !== 'ok') return;
    expect(r.voyage.cargo).toEqual([20, 0, 0, 0, 0, 0]); expect(r.voyage.paid).toEqual([10, 0, 0, 0, 0, 0]);
  });
  it('a reload cannot duplicate: saving after a trade holds the new state', () => {
    const s = store(), v = newVoyage(1); v.scrap = 300; doBuy(v, 0, 5); saveVoyage(s, v);
    const l = loadVoyage(s); expect(l.kind).toBe('ok'); if (l.kind !== 'ok') return;
    expect(l.voyage.scrap).toBe(v.scrap); expect(l.voyage.cargo[0]).toBe(5);
    doSellGood(l.voyage, 0, 5); saveVoyage(s, l.voyage);
    const l2 = loadVoyage(s); if (l2.kind !== 'ok') throw new Error('x');
    expect(l2.voyage.cargo[0]).toBe(0);
  });
});

describe('loss on destruction', () => {
  it('cargo goes with the data; scrap stays; Continue keeps cargo', () => {
    const s = store(), v = newVoyage(1); v.scrap = 200; v.data = 40; doBuy(v, 3, 3); const sc = v.scrap;
    saveVoyage(s, v);
    const c = loadVoyage(s); if (c.kind !== 'ok') throw new Error('x'); expect(c.voyage.cargo[3]).toBe(3);
    onDestroyed(v, s, 0);
    expect(v.cargo).toEqual([0, 0, 0, 0, 0, 0]); expect(v.paid).toEqual([0, 0, 0, 0, 0, 0]); expect(v.data).toBe(0); expect(v.scrap).toBe(sc);
    const d = loadVoyage(s); if (d.kind !== 'ok') throw new Error('x'); expect(d.voyage.cargo[3]).toBe(0);
  });
});

describe('nomad fleets', () => {
  it('leave the goods an active delivery needs', () => {
    const v = newVoyage(1), seed = 0.37, com = nomadGood(seed), sys = v.galaxy.st.current;
    v.cargo[com] = 8; v.paid[com] = 80;
    v.jobs.push({ key: 'k', kind: 0, faction: 0, from: sys, to: sys + 1, com, units: 6, kills: 0, got: 0, bodyKey: 0, bodyName: '', reward: 100, rep: 0.05, tier: 0 });
    const r = nomadTrade(v, sys, 2, seed)!;
    expect(r.n).toBe(2); expect(v.cargo[com]).toBe(6);
  });
  it('want one good by seed, deterministic', () => { expect(nomadGood(0.37)).toBe(nomadGood(0.37)); const set = new Set<number>(); for (let i = 1; i < 60; i++) set.add(nomadGood(i / 61)); expect(set.size).toBeGreaterThan(3); });
  it('buy up to 5 at a premium over the sell price, once per site, saved', () => {
    const v = newVoyage(1), seed = 0.37, com = nomadGood(seed), sys = v.galaxy.st.current;
    v.scrap = 0;     v.cargo[com] = 8; v.paid[com] = 80; const sell = sellPrice(v.galaxy, com), s0 = sup(v, com);
    const r = nomadTrade(v, sys, 2, seed)!;
    expect(r.n).toBe(5); expect(r.each).toBeGreaterThan(sell); expect(r.each).toBeLessThanOrEqual(Math.ceil(sell * 1.3)); expect(v.scrap).toBe(r.scrap); expect(v.cargo[com]).toBe(3);
    expect(sup(v, com)).toBe(s0);
    expect(nomadTrade(v, sys, 2, seed)).toBeNull(); expect(v.scrap).toBe(r.scrap);
    const l = parseVoyage(serialiseVoyage(v)); if (l.kind !== 'ok') throw new Error('x');
    expect(nomadTrade(l.voyage, sys, 2, seed)).toBeNull();
    expect(nomadTrade(v, sys, 3, seed)).not.toBeNull();   // another fleet
  });
  it('with none of the good held the offer stays for later', () => {
    const v = newVoyage(1), seed = 0.8, com = nomadGood(seed), sys = v.galaxy.st.current;
    expect(nomadTrade(v, sys, 1, seed)!.n).toBe(0);
    v.cargo[com] = 2; expect(nomadTrade(v, sys, 1, seed)!.n).toBe(2);
    expect(nomadTrade(v, sys, 1, seed)).toBeNull();
  });
  it('the premium sale cannot beat the station: buying then selling to nomads is a loss over many sites? bounded by 5 units a site', () => {
    const v = newVoyage(1), seed = 0.5, com = nomadGood(seed); v.scrap = 1e4;
    const s0 = v.scrap; doBuy(v, com, 5); const r = nomadTrade(v, v.galaxy.st.current, 1, seed)!;
    expect(r.n).toBe(5); expect(v.scrap - s0).toBeLessThanOrEqual(5 * Math.ceil(sellPrice(v.galaxy, com) * 0.35 + 1) + 5);   // the gain is small and bounded
  });
});
