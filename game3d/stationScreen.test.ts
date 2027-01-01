import { describe, expect, it } from 'vitest';
import { dataValue, fuelQuote } from './economy';
import { WREN_DRIVE } from './hyperdrive';
import { doRefuel, doSell, quoteOf, stationRows } from './stationScreen';
import { newVoyage } from './voyage';

const MAX = WREN_DRIVE.fuelMax;
const wealthOf = (v: ReturnType<typeof newVoyage>): number => v.galaxy.st.sys[v.galaxy.st.current].wealth;

describe('the station screen\'s trades', () => {
  it('quotes the data sale from this system\'s wealth, and charges exactly that', () => {
    const v = newVoyage(1); v.data = 240; v.scrap = 10;
    const q = quoteOf(v, MAX);
    expect(q.dataUnits).toBe(240); expect(q.dataScrap).toBe(dataValue(240, wealthOf(v)));
    const r = doSell(v);
    expect(r.scrap).toBe(q.dataScrap); expect(v.scrap).toBe(10 + q.dataScrap); expect(v.data).toBe(0);
    expect(v.stats.survey).toBe(240); expect(v.stats.scrap).toBe(0);
  });
  it('selling twice pays once (the data is consumed); nothing to sell is a refusal', () => {
    const v = newVoyage(1); v.data = 50;
    expect(doSell(v).units).toBe(50);
    const s = v.scrap;
    expect(doSell(v)).toEqual({ scrap: 0, units: 0, ore: 0, oreScrap: 0 });
    expect(v.scrap).toBe(s); expect(v.stats.survey).toBe(50);
  });
  it('refuels what is needed at 0.35 a unit and the quote matches the charge', () => {
    const v = newVoyage(1); v.fuel = MAX - 20; v.scrap = 100;
    const q = quoteOf(v, MAX);
    expect(q.fuelUnits).toBe(20); expect(q.fuelCost).toBe(7);
    const r = doRefuel(v, MAX);
    expect(r).toEqual({ units: 20, cost: 7 });
    expect(v.fuel).toBe(MAX); expect(v.scrap).toBe(93);
  });
  it('a partial fill when the scrap is short; none with no scrap; none when full', () => {
    const v = newVoyage(1); v.fuel = 0; v.scrap = 7;
    const q = fuelQuote(0, MAX, 7);
    expect(doRefuel(v, MAX)).toEqual({ units: q.units, cost: q.cost });
    expect(v.fuel).toBe(q.units); expect(v.scrap).toBe(7 - q.cost); expect(q.units).toBe(20);
    v.scrap = 0;
    expect(doRefuel(v, MAX)).toEqual({ units: 0, cost: 0 });
    v.fuel = MAX; v.scrap = 50;
    expect(doRefuel(v, MAX)).toEqual({ units: 0, cost: 0 }); expect(v.scrap).toBe(50);
  });
  it('a fractional tank is topped up whole and never over the top', () => {
    const v = newVoyage(1); v.fuel = MAX - 0.4; v.scrap = 5;
    doRefuel(v, MAX);
    expect(v.fuel).toBe(MAX); expect(v.scrap).toBe(4);
  });
  it('rows: only what exists, with the figures; the rows say why one cannot be used', () => {
    const v = newVoyage(1); v.data = 0; v.fuel = MAX;
    let r = stationRows(v, MAX);
    expect(r.map(x => x.id)).toEqual(['modules', 'hangar', 'trade', 'jobs', 'home', 'vault', 'sell', 'refuel', 'undock']);
    expect(r[3].label).toMatch(/CONTRACTS +\d offers +ACTIVE 0\/3/);
    expect(r[6].label).toMatch(/NO DATA/); expect(r[7].label).toMatch(/FULL/);
    v.data = 100; v.fuel = 50; v.scrap = 0;
    r = stationRows(v, MAX);
    expect(r[6].label).toMatch(new RegExp(`SELL DATA +100 units +-> ${dataValue(100, wealthOf(v))} scrap`));
    // the columns line up: quantities start at one cell, prices at another
    expect(r[2].label.indexOf('HOLD')).toBe(r[3].label.indexOf('ACTIVE')); expect(r[3].label.indexOf('ACTIVE')).toBe(r[6].label.indexOf('->'));
    expect(r[1].label.indexOf('FLYING')).toBe(r[2].label.indexOf('HOLD'));
    expect(r[2].label.indexOf('6 goods')).toBe(r[6].label.indexOf('100 units'));
    expect(r[7].label).toMatch(/NO SCRAP/);
  });
});
