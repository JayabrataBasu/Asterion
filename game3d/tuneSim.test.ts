import { describe, expect, it } from 'vitest';
import { bestPerPair, loop, stats } from './tuneSim';
import { TRADE_FLOOR, TRADE_SLIP, TRADE_SPREAD, TRADE_SUPPLY_K } from './economy';
describe('tuning sim (prints)', () => {
  it('trade over seeds', () => {
    console.log('PARAMS', TRADE_SPREAD, TRADE_FLOOR, TRADE_SLIP, TRADE_SUPPLY_K);
    for (const seed of [1, 2, 3, 4, 5, 6]) console.log('TRADE seed', seed, JSON.stringify(stats(bestPerPair(seed))));
    const t = bestPerPair(1), top = [...t].sort((a, b) => b.net - a.net);
    console.log('LOOP best pair seed1', JSON.stringify(loop(1, top[0].from, top[0].to)));
  });
});

describe('trade balance, seed 1 (M5-T targets, widened by P15b)', () => {
  const t = bestPerPair(1), s = stats(t);
  it('P15b: best trips pay about +150 to +350 a full hold net of fuel; the typical trip +40 to +100; the loser share stays small', () => {
    expect(s.best).toBeGreaterThanOrEqual(150); expect(s.best).toBeLessThanOrEqual(350);
    expect(s.median).toBeGreaterThanOrEqual(40); expect(s.median).toBeLessThanOrEqual(100);
    expect(s.shareLoss).toBeLessThanOrEqual(0.35);
  });
  it('a hold of 20 beats a hold of 10 on the best trip (more is more, no longer a loss)', () => {
    const b = [...t].sort((x, y) => y.net - x.net)[0], half = bestPerPair(1, 10).find(x => x.from === b.from && x.to === b.to)!;
    expect(b.net).toBeGreaterThan(half.net);
  });
  it('repeating the best trip eats its own margin: from the second round it pays about half, soon nothing', () => {
    const b = [...t].sort((x, y) => y.net - x.net)[0], l = loop(1, b.from, b.to);
    expect(l[1]).toBeLessThan(l[0] * 0.6); expect(l[3]).toBeLessThanOrEqual(0);
  });
});
