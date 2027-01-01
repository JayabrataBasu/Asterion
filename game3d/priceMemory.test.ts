import { describe, expect, it } from 'vitest';
import { COMMODITIES } from '../src/sim/galaxy';
import { BACKUP_PREFIX, SAVE_KEY, SAVE_VERSION, loadVoyage, newVoyage, onJump, parseVoyage, saveVoyage, serialiseVoyage, type Voyage, type VoyageStorage } from './voyage';
import { ageText, bestRoute, bestSellFor, boardHints, cleanPrices, noteMarket, pricesToJson, recoverMarket, rememberPrices, routeLine, sellSeenLine, RECOVER_S } from './priceMemory';
import { buyPrice, sellPrice } from './economy';
import { doBuy, doSellGood, goodRows, tradeHint } from './trade';
import { hasStation } from './stations';
import { galaxyChartOf } from './chart';

const store = (): VoyageStorage & { m: Map<string, string> } => { const m = new Map<string, string>(); return { m, getItem: k => m.get(k) ?? null, setItem: (k, x) => { m.set(k, x); }, removeItem: k => { m.delete(k); } }; };
const stationIds = (seed: number): number[] => Array.from({ length: 40 }, (_, i) => i).filter(i => i > 0 && hasStation(seed, i));
/** Visits `id` at pilot clock `t` (the board is seen). */
const visit = (v: Voyage, id: number, t: number): void => { v.clock = t; v.galaxy.arrive(id); v.dock(); };

describe('price memory (P15b)', () => {
  it('a new voyage remembers its first board (the prices it sees); a dock updates and dates it', () => {
    const v = newVoyage(1);
    const m = v.prices.get(0)!; expect(m).toBeDefined();
    COMMODITIES.forEach((_, c) => { expect(m.buy[c]).toBe(buyPrice(v.galaxy, c, 0)); expect(m.sell[c]).toBe(sellPrice(v.galaxy, c)); });
    const [a] = stationIds(1); visit(v, a, 600);
    expect(v.prices.get(a)!.clock).toBe(600); expect(v.prices.size).toBe(2);
    visit(v, 0, 1500); expect(v.prices.get(0)!.clock).toBe(1500);
  });
  it('a trade updates the memory to the board after it', () => {
    const v = newVoyage(1); v.scrap = 5000;
    const before = v.prices.get(0)!.buy[0];
    doBuy(v, 0, 20);
    expect(v.prices.get(0)!.buy[0]).toBe(buyPrice(v.galaxy, 0, 0)); expect(v.prices.get(0)!.buy[0]).toBeGreaterThan(before);
    doSellGood(v, 0, 20); expect(v.prices.get(0)!.sell[0]).toBe(sellPrice(v.galaxy, 0));
  });
  it('ages read in minutes, hours and days', () => {
    expect([10, 90, 7300, 90000].map(ageText)).toEqual(['JUST NOW', '1M AGO', '2H AGO', '1D AGO']);
  });
  it('the market mends what trades moved, 8% of the gap each 3 minutes, and only where the pilot was', () => {
    const v = newVoyage(1); v.scrap = 5000; doBuy(v, 1, 20);
    const q = v.galaxy.st.sys[0], moved = q.supply[1];
    expect(recoverMarket(v)).toBe(0); expect(q.supply[1]).toBe(moved);
    v.clock = v.prices.get(0)!.clock + RECOVER_S * 5; expect(recoverMarket(v)).toBe(5);
    const started = v.galaxy.st.sys[0].supply[1];
    expect(Math.abs(started - 1)).toBeLessThan(5); expect(started).toBeGreaterThan(moved - 1e-9 - 1);
    const w = newVoyage(1); expect(recoverMarket(w, 7)).toBe(0);   // never seen
  });
  it('knows the best route from what it has seen, and says so on the trade screen', () => {
    const v = newVoyage(1); v.scrap = 2000;
    expect(routeLine(v, bestRoute(v))[0]).toMatch(/NONE YET/); expect(tradeHint(v)[1]).toMatch(/DOCK AT MORE STATIONS/);
    const near = stationIds(1).filter(i => v.galaxy.dist(0, i) <= 14);
    expect(near.length).toBeGreaterThan(0);
    const there = near[0]; visit(v, there, 300);
    // the remembered board of `there` is made dear for food, so that the route is certain
    v.prices.get(there)!.sell[0] = 200; visit(v, 0, 600); v.prices.get(there)!.sell[0] = 200;
    const r = bestRoute(v)!; expect(r).not.toBeNull(); expect(r.to).toBe(there); expect(r.net).toBeGreaterThan(0);
    const [l1, l2] = tradeHint(v);
    expect(l1).toMatch(/^BEST KNOWN: BUY [A-Z ]+ HERE$/); expect(l2).toContain(v.galaxy.systems[there].name); expect(l2).toMatch(/ LY: ABOUT \+\d+ A FULL HOLD \(SEEN \d+M AGO\)/);
    expect(sellSeenLine(v, 0)).toContain('BEST SELL SEEN'); expect(sellSeenLine(v, 0)).toContain('200');
    expect(goodRows(v)[0].seen).toBe(sellSeenLine(v, 0));
    expect(bestSellFor(v, 0)!.each).toBe(200 - buyPrice(v.galaxy, 0, 0));
  });
  it('ignores systems out of jump range and never suggests a loss', () => {
    const v = newVoyage(1);
    const far = stationIds(1).find(i => v.galaxy.dist(0, i) > 14)!;
    visit(v, far, 100); v.prices.get(far)!.sell.fill(9999); visit(v, 0, 200); v.prices.get(far)!.sell.fill(9999);
    expect(bestRoute(v)).toBeNull();
    const near = stationIds(1).find(i => v.galaxy.dist(0, i) <= 14)!;
    visit(v, near, 300); v.prices.get(near)!.sell.fill(1); visit(v, 0, 400); v.prices.get(near)!.sell.fill(1);
    expect(bestRoute(v)).toBeNull();
  });
  it('the chart shows the remembered board with its age, and nothing for a board never seen', () => {
    const v = newVoyage(1), a = stationIds(1)[0];
    v.galaxy.arrive(a);   // visited, not docked
    let c = galaxyChartOf(v); expect(c.systems[a].cheap).toBe('');
    v.clock = 1000; v.dock(); v.clock = 1000 + 1500;
    c = galaxyChartOf(v); expect(c.systems[a].cheap).toMatch(/^[A-Z ]+ \d+$/); expect(c.systems[a].priceAge).toBe('25M AGO');
    expect(boardHints(v, a)!.age).toBe('25M AGO');
  });
});

describe('save version 16 (P15b)', () => {
  it('round-trips the memory', () => {
    const v = newVoyage(1), a = stationIds(1)[0]; visit(v, a, 777);
    const r = parseVoyage(serialiseVoyage(v));
    if (r.kind !== 'ok') throw new Error('not ok');
    expect([...r.voyage.prices.keys()].sort()).toEqual([0, a]);
    expect(r.voyage.prices.get(a)).toEqual(v.prices.get(a)); expect(JSON.parse(serialiseVoyage(v)).v).toBe(16); expect(SAVE_VERSION).toBe(16);
  });
  it('a version 15 save migrates with no memory, is copied to a .bak before the first write, and learns on the next dock', () => {
    const v = newVoyage(1), o = JSON.parse(serialiseVoyage(v)) as Record<string, unknown>;
    o.v = 15; delete o.prices;
    const s = store(); s.setItem(SAVE_KEY, JSON.stringify(o));
    const l = loadVoyage(s);
    if (l.kind !== 'ok') throw new Error('not ok');
    expect(l.voyage.prices.size).toBe(0); expect(s.m.get(BACKUP_PREFIX + '1')).toBe(JSON.stringify(o));
    expect(saveVoyage(s, l.voyage)).toBe(true); expect(JSON.parse(s.m.get(SAVE_KEY)!).v).toBe(16);
    expect(s.m.get(BACKUP_PREFIX + '1')).toBe(JSON.stringify(o));   // the old text is still there
    l.voyage.dock(); expect(l.voyage.prices.size).toBe(1);
  });
  it('a newer save is copied aside and never overwritten; a corrupt one too', () => {
    const newer = JSON.stringify({ ...JSON.parse(serialiseVoyage(newVoyage(1))), v: 17 }), s = store();
    s.setItem(SAVE_KEY, newer);
    const l = loadVoyage(s); expect(l).toEqual({ kind: 'aside', reason: 'newer', backupKey: BACKUP_PREFIX + '1' });
    expect(s.m.get(SAVE_KEY)).toBe(newer); expect(s.m.get(BACKUP_PREFIX + '1')).toBe(newer);
    const bad = '{"v":16,"seed":1,"galaxy":'; s.setItem(SAVE_KEY, bad);
    const k = loadVoyage(s); expect(k).toEqual({ kind: 'aside', reason: 'corrupt', backupKey: BACKUP_PREFIX + '2' });
    expect(s.m.get(SAVE_KEY)).toBe(bad);
  });
  it('a hand-damaged memory is cleaned: bad rows dropped, numbers bounded, the rest of the save loads', () => {
    const o = JSON.parse(serialiseVoyage(newVoyage(1))) as Record<string, unknown>;
    o.prices = { 0: [5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 3: [1, 2], 4: 'x', 99: [0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], 5: [-3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], 6: [1, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], 7: [1, NaN, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1] };
    const r = parseVoyage(JSON.stringify(o));
    if (r.kind !== 'ok') throw new Error('not ok');
    expect([...r.voyage.prices.keys()]).toEqual([0]); expect(r.voyage.prices.get(0)!.buy).toEqual([1, 2, 3, 4, 5, 6]);
    expect(cleanPrices(null, 40).size).toBe(0); expect(cleanPrices([1, 2], 40).size).toBe(0);
    expect(Object.keys(pricesToJson(r.voyage.prices))).toEqual(['0']);
  });
  it('the galaxy tick follows the pilot clock (it sets the drift) and survives a save', () => {
    const v = newVoyage(1); v.stamp(0); v.stamp(100_000); v.stamp(200_000); v.stamp(300_000);
    expect(v.galaxy.st.tick).toBe(Math.floor(v.clock / 300));
    const r = parseVoyage(serialiseVoyage(v)); if (r.kind !== 'ok') throw new Error('x');
    expect(r.voyage.galaxy.st.tick).toBe(Math.floor(r.voyage.clock / 300));
  });
  it('onJump with a store remembers nothing by itself (a board is seen only at a dock)', () => {
    const v = newVoyage(1), a = stationIds(1)[0], s = store();
    onJump(v, s, a, 1000); expect(v.prices.has(a)).toBe(false);
    void noteMarket; void rememberPrices;
  });
});
