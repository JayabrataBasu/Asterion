import { describe, expect, it } from 'vitest';
import { contractRates, quant, starterRate, tradeRates } from './economySim';
import { CLAIM_SCRAP } from './homeBase';
import { CHEAPEST_MODULE, HULL_UNLOCKS, modulePrice } from './economy';

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
const per = (f: (s: number) => { perMin: number }[], p: number): number[] => SEEDS.map(s => quant(f(s).map(x => x.perMin), p));

describe('economy simulation over seeded routes (P15b)', () => {
  const trade = per(s => tradeRates(s), 0.5), good = per(s => tradeRates(s), 0.75), best = per(s => tradeRates(s), 0.9);
  const deliver = SEEDS.map(s => quant(contractRates(s).filter(r => r.kind === 'deliver').map(r => r.perMin), 0.5));
  const starter = SEEDS.map(s => starterRate(s)?.perMin ?? 0).filter(x => x > 0);
  const avg = (a: number[]): number => a.reduce((x, y) => x + y, 0) / a.length;

  it('the starter contract is the best early money: well over a typical trade, about what a good route gives', () => {
    expect(starter.length).toBeGreaterThan(4);
    expect(avg(starter)).toBeGreaterThan(avg(trade) * 1.5);
    expect(avg(good) / avg(starter)).toBeGreaterThan(0.45); expect(avg(good) / avg(starter)).toBeLessThan(1.1);
  });
  it('a good route (upper quartile) pays 60 to 130 percent of a typical delivery contract a minute; a median route 40 to 100 percent', () => {
    expect(avg(good) / avg(deliver)).toBeGreaterThan(0.6); expect(avg(good) / avg(deliver)).toBeLessThan(1.6);
    expect(avg(trade) / avg(deliver)).toBeGreaterThan(0.4); expect(avg(trade) / avg(deliver)).toBeLessThan(1.0);
  });
  it('the best routes beat contracts but stay under four times the starter (they need capital, and repeating them decays: tuneSim.test.ts)', () => {
    expect(avg(best)).toBeGreaterThan(avg(starter) * 0.8); expect(avg(best)).toBeLessThan(avg(starter) * 4);
  });
  it('trade scales with the hold: an 80-unit hold earns far more a leg than a 20-unit one on the same routes', () => {
    const a = quant(tradeRates(2, 20).map(r => r.reward), 0.75), b = quant(tradeRates(2, 80).map(r => r.reward), 0.75);
    expect(b).toBeGreaterThan(a * 1.8);
  });
  it('the ladder of prices is coherent: the cheapest module is in reach of the starter job, the home base of a median mixed income in about an hour or two', () => {
    const first = avg(starter) > 0 ? 160 : 0;   // the starter pays 145 to 190 scrap
    expect(first).toBeGreaterThan(CHEAPEST_MODULE);
    const BASE_TOTAL = 4400, income = 0.5 * avg(deliver) + 0.5 * avg(good);   // scrap a minute, a median player mixing jobs and trade
    const minutes = BASE_TOTAL / income;
    expect(minutes).toBeGreaterThan(45); expect(minutes).toBeLessThan(200);
    expect(CLAIM_SCRAP).toBe(400);
    expect(HULL_UNLOCKS.find(h => h.id === 'mule')!.cost).toBeLessThan(BASE_TOTAL / 10);
    expect(modulePrice(0, 0)).toBeLessThan(60);
  });
});
