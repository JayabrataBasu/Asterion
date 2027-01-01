import { describe, expect, it } from 'vitest';
import { Galaxy, COMMODITIES } from '../src/sim/galaxy';
import { repPriceMod } from '../src/game/contracts';
import { upCost, UP_NAME } from '../src/sim/sim';
import { STATION_MULT } from '../src/sim/world';
import { UNLOCKS } from '../src/sim/unlocks';
import { MODULES } from '../src/sim/ships';
import { WREN } from '../src/sim/ships';
import {
  marketMid, HULL_UNLOCKS, LIFE_KEYS, MODULE_DEFS, buyGood, buyHull, buyModule, buyPrice, dataValue, dockRepair, fuelQuote, hullEarned, listedModules,
  moduleMult, moduleQuote, newLevels, newLifeStats, parseLifeStats, partsFor, refuel, reserveJumpCost, selfRepairLimit, sellData, sellGood,
  sellPrice, stationFactor, addBoss, addDelivered, addKill, addScan, addScrapCollected, addSurveySold, addSystem, noteTier, type Wallet,
  TRADE_SPREAD, TRADE_FLOOR, TRADE_SLIP, midPrice,
} from './economy';

const wallet = (o: Partial<Wallet> = {}): Wallet => ({ scrap: 0, data: 0, parts: 0, ...o });

describe('modules', () => {
  it('has the ten 2D modules in the 2D order', () => {
    expect(MODULE_DEFS.map(d => d.name)).toEqual(UP_NAME);
    expect(MODULE_DEFS.map(d => d.name)).toEqual(MODULES.map(m => m.name));
    expect(MODULE_DEFS.map(d => d.up)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
  it('prices the next level as the 2D price(): round(upCost(level) x station factor)', () => {
    for (const t of [0, 1, 2]) {
      expect(stationFactor(t)).toBe(STATION_MULT[t]);
      for (let l = 0; l < 5; l++) expect(moduleQuote(l, t)!.scrap).toBe(Math.round(upCost(l) * STATION_MULT[t]));
    }
    expect(moduleQuote(0, 0)!.scrap).toBe(30);
    expect(moduleQuote(3, 0)!.scrap).toBe(105);
    expect(moduleQuote(4, 0)!.scrap).toBe(130);
    expect(moduleQuote(0, 1)!.scrap).toBe(24);
    expect(moduleQuote(0, 2)!.scrap).toBe(41);
    expect(moduleQuote(5, 0)).toBeNull();
  });
  it('asks for 1 and 2 relics at levels 4 and 5, none below', () => {
    expect([1, 2, 3, 4, 5].map(partsFor)).toEqual([0, 0, 0, 1, 2]);
    expect(moduleQuote(3, 0)!.parts).toBe(1);
    expect(moduleQuote(4, 0)!.parts).toBe(2);
  });
  it('lists all ten modules from M6', () => {
    expect(listedModules()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    for (const i of [0, 5, 6, 7]) expect(MODULE_DEFS[i].workFrom).toBe(6);
  });
  it('gives the design effects per level', () => {
    const m = (id: string, l: number) => moduleMult(MODULE_DEFS.findIndex(d => d.id === id), l);
    expect(m('hull', 1)).toBeCloseTo(1.12); expect(m('hull', 5)).toBeCloseTo(1.6);
    expect(m('boost', 2)).toBeCloseTo(1.3);
    expect(m('engines', 5)).toBeCloseTo(1.4);
    expect(m('sensors', 3)).toBeCloseTo(1.45);
    expect(m('tanks', 5)).toBeCloseTo(1.75);
    expect(m('magnet', 5)).toBeCloseTo(2);
    expect(m('cannons', 1)).toBeCloseTo(1.1);
    expect(m('reactor', 1)).toBeCloseTo(1.12);
    expect(m('spread', 4)).toBe(2); expect(m('missiles', 3)).toBe(3);
    expect(m('hull', 0)).toBe(1); expect(m('hull', 99)).toBeCloseTo(1.6); expect(m('hull', -3)).toBe(1);
  });
  it('buys one level at a time and charges scrap and parts', () => {
    const w = wallet({ scrap: 1000, parts: 5 }), lv = newLevels();
    const prices: number[] = [];
    for (let k = 0; k < 5; k++) { const before = w.scrap; const r = buyModule(w, lv, 1, 0); expect(r.ok).toBe(true); prices.push(before - w.scrap); }
    expect(prices).toEqual([30, 55, 80, 105, 130]);
    expect(lv[1]).toBe(5); expect(w.parts).toBe(2);
    expect(buyModule(w, lv, 1, 0)).toEqual({ ok: false, why: 'max' });
    expect(w.scrap).toBe(1000 - 400);
  });
  it('refuses without scrap, without parts, without ore, or a bad index, changing nothing', () => {
    const lv = newLevels(); lv[2] = 3;
    const w = wallet({ scrap: 500, parts: 0 });
    expect(buyModule(w, lv, 2, 0)).toEqual({ ok: false, why: 'parts' });
    expect(buyModule(wallet({ scrap: 10, parts: 3 }), lv, 2, 0)).toEqual({ ok: false, why: 'scrap' });
    lv[5] = 2; expect(buyModule(w, lv, 5, 0)).toEqual({ ok: false, why: 'ore' });
    expect(buyModule(w, lv, 11, 0)).toEqual({ ok: false, why: 'bad' });
    expect(buyModule(w, lv, 1.5, 0)).toEqual({ ok: false, why: 'bad' });
    expect(w).toEqual({ scrap: 500, parts: 0, data: 0 }); expect(lv[2]).toBe(3); expect(lv[5]).toBe(2);
  });
});

describe('data', () => {
  it('pays the 2D data x (0.5 + 0.3 x wealth), floored', () => {
    for (const [d, w] of [[240, 0.4], [280, 0.5], [7, 0.33], [1, 0], [99.9, 0.9]]) expect(dataValue(d, w)).toBe(Math.floor(d * (0.5 + 0.3 * w)));
    expect(dataValue(240, 0.4)).toBe(148);
  });
  it('is consumed by the sale, and a second sale pays nothing', () => {
    const w = wallet({ data: 240, scrap: 5 });
    const r = sellData(w, 0.4);
    expect(r).toEqual({ scrap: 148, units: 240 });
    expect(w.data).toBe(0); expect(w.scrap).toBe(153);
    expect(sellData(w, 0.4)).toEqual({ scrap: 0, units: 0 });
    expect(w.scrap).toBe(153);
  });
});

describe('trade', () => {
  const g = new Galaxy(7);
  it('prices the middle 2D price (supply compressed by TRADE_SUPPLY_K) +-TRADE_SPREAD, with the reputation modifier on buying and the floor (M5-T)', () => {
    for (let c = 0; c < COMMODITIES.length; c++) {
      const sell = sellPrice(g, c), mid = marketMid(g, c);
      expect(sell).toBe(Math.max(1, Math.round(mid * (1 - TRADE_SPREAD))));
      const floor = sell + 1 + Math.ceil(sell * TRADE_FLOOR);
      expect(buyPrice(g, c, 0)).toBe(Math.max(floor, Math.round(mid * (1 + TRADE_SPREAD))));
      expect(buyPrice(g, c, 1)).toBeLessThanOrEqual(buyPrice(g, c, 0));
      expect(buyPrice(g, c, -1)).toBeGreaterThanOrEqual(buyPrice(g, c, 0));
      expect(buyPrice(g, c, 1)).toBeGreaterThanOrEqual(floor);
      expect(buyPrice(g, c, 0.5)).toBe(Math.max(floor, Math.round(mid * (1 + TRADE_SPREAD) * repPriceMod(0.5))));
    }
  });
  it('is the 2D price where the supply is neutral (BASE_PRICE and the wealth factor are the Galaxy\'s)', () => {
    const n = new Galaxy(7), q = n.st.sys[n.st.current];
    for (let c = 0; c < COMMODITIES.length; c++) {
      q.supply[c] = 1; q.wealth = 0.5;
      expect(Math.abs(midPrice(n, c) - n.price(c, false) / 1.1)).toBeLessThan(0.5 / 1.1 + 1e-9);
      expect(Math.abs(midPrice(n, c) - n.price(c, true) / 0.9)).toBeLessThan(0.5 / 0.9 + 1e-9);
    }
  });
  it('moves supply and wealth as onTrade does, a TRADE_SLIP share of the 2D step', () => {
    const a = new Galaxy(7), b = new Galaxy(7), w = wallet({ scrap: 1000 });
    buyGood(w, a, 2); b.onTrade(2, -TRADE_SLIP);
    expect(a.state()).toEqual(b.state());
    sellGood(w, a, 2); b.onTrade(2, TRADE_SLIP);
    expect(a.state()).toEqual(b.state());
  });
  it('cannot be looped for profit at one station, at any standing', () => {
    for (const seed of [1, 2, 3, 7, 11]) for (const rep of [-1, 0, 0.6, 1]) {
      const gg = new Galaxy(seed);
      for (let c = 0; c < COMMODITIES.length; c++) {
        const w = wallet({ scrap: 100000 });
        for (let k = 0; k < 40; k++) { const p = buyGood(w, gg, c, rep); expect(p).toBeGreaterThan(0); }
        for (let k = 0; k < 40; k++) sellGood(w, gg, c);
        expect(w.scrap).toBeLessThan(100000);
      }
    }
  });
  it('a single buy then sell loses at every supply and wealth', () => {
    for (let si = 0; si <= 16; si++) for (let wi = 0; wi <= 10; wi++) for (const rep of [-1, 0, 1]) {
      const gg = new Galaxy(3), q = gg.st.sys[gg.st.current];
      for (let c = 0; c < 6; c++) q.supply[c] = 0.2 + 1.6 * si / 16;
      q.wealth = wi / 10;
      for (let c = 0; c < 6; c++) { const w = wallet({ scrap: 1e6 }); buyGood(w, gg, c, rep); sellGood(w, gg, c); expect(w.scrap).toBeLessThan(1e6); }
    }
  });
  it('refuses a buy it cannot pay, taking nothing', () => {
    const gg = new Galaxy(3), w = wallet({ scrap: 0 }), st = JSON.stringify(gg.state());
    expect(buyGood(w, gg, 0)).toBe(0); expect(w.scrap).toBe(0); expect(JSON.stringify(gg.state())).toBe(st);
  });
});

describe('fuel and jumps', () => {
  it('quotes 0.35 a unit, rounding up, as the 2D station extra', () => {
    for (const [fuel, max, scrap] of [[0, 100, 1000], [58, 100, 1000], [99.2, 100, 5], [10, 100, 7], [10, 100, 0]] as const) {
      const q = fuelQuote(fuel, max, scrap), need = Math.ceil(max - fuel);
      const can = Math.min(need, Math.floor(scrap / 0.35 + 1e-9));
      expect(q.units).toBe(can);
      expect(q.cost).toBe(Math.ceil(can * 0.35 - 1e-9) + 0);
      expect(q.cost).toBeLessThanOrEqual(scrap);
    }
    expect(fuelQuote(0, 100, 1000).cost).toBe(35);
    expect(fuelQuote(100, 100, 5)).toEqual({ units: 0, cost: 0, full: true });
  });
  it('refuels within the scrap held and never past the tank', () => {
    const w = wallet({ scrap: 10 });
    const f = refuel(w, 20, 100);
    expect(f).toBe(20 + 28); expect(w.scrap).toBe(0);
    const w2 = wallet({ scrap: 1000 });
    expect(refuel(w2, 61.5, 100)).toBe(100); expect(w2.scrap).toBe(1000 - Math.ceil(39 * 0.35));
    expect(refuel(w2, 100, 100)).toBe(100);
  });
  it('is the 2D jump fuel formula', () => { expect(Galaxy.jumpFuel(6, WREN.fuelBurn)).toBe(Math.ceil(6 * 1.6 * (0.6 + WREN.fuelBurn * 1.6))); });
  it('charges the reserve jump a scrap per fuel unit, free with no scrap or no station, never more than held', () => {
    expect(reserveJumpCost(12, 100, true)).toBe(12);
    expect(reserveJumpCost(11.2, 100, true)).toBe(12);
    expect(reserveJumpCost(12, 5, true)).toBe(5);
    expect(reserveJumpCost(12, 0, true)).toBe(0);
    expect(reserveJumpCost(12, 0.9, true)).toBe(0);
    expect(reserveJumpCost(12, 100, false)).toBe(0);
  });
});

describe('hull', () => {
  it('limits self-repair to 25% once a station exists', () => {
    expect(selfRepairLimit(100, true)).toBe(25);
    expect(selfRepairLimit(112, true)).toBeCloseTo(28);
    expect(selfRepairLimit(100, false)).toBe(100);
  });
  it('repairs hull and shield and refills boost at dock, free, never lowering anything', () => {
    const s = { hull: 12, shield: 0, boost: 3 };
    dockRepair(s, 100, 20, 60);
    expect(s).toEqual({ hull: 100, shield: 20, boost: 60 });
    const t = { hull: 120, shield: 20 };
    dockRepair(t, 100, 20);
    expect(t.hull).toBe(120);
  });
});

describe('ships and lifetime stats', () => {
  it('mirrors the 2D unlock table', () => {
    expect(HULL_UNLOCKS.map(u => [u.id, u.cost, u.need])).toEqual(UNLOCKS.map(u => [u.id, u.cost, u.need]));
    expect(HULL_UNLOCKS.find(u => u.id === 'hive')!.keys).toEqual(['bosses', 'systems']);
  });
  it('names exactly the stats each unlock reads', () => {
    for (const u of HULL_UNLOCKS) {
      const lo = newLifeStats(), hi = newLifeStats();
      for (const k of u.keys) hi[k] = 1e6;
      if (u.id === 'wren') { expect(hullEarned('wren', lo)).toBe(true); continue; }
      expect(hullEarned(u.id, lo), u.id).toBe(false);
      expect(hullEarned(u.id, hi), u.id).toBe(true);
      for (const k of LIFE_KEYS) if (!u.keys.includes(k)) { const o = newLifeStats(); o[k] = 1e6; expect(hullEarned(u.id, o), u.id + k).toBe(false); }
    }
  });
  it('keeps the books with add helpers that ignore nonsense', () => {
    const s = newLifeStats();
    addScan(s); addScan(s, 2); addSurveySold(s, 240.7); addDelivered(s, 5); addSystem(s); addKill(s, 3); addBoss(s); addScrapCollected(s, 80);
    noteTier(s, 3); noteTier(s, 2);
    expect(s).toEqual({ scans: 3, survey: 240, delivered: 5, systems: 1, kills: 3, bosses: 1, scrap: 80, maxTier: 3 });
    addScan(s, -4); addKill(s, NaN); addSurveySold(s, Infinity);
    expect(s.scans).toBe(3); expect(s.kills).toBe(3); expect(s.survey).toBe(240);
  });
  it('reads stats from a save defensively', () => {
    expect(parseLifeStats(null)).toEqual(newLifeStats());
    expect(parseLifeStats({ scans: 4.9, kills: -2, bosses: 'x', scrap: NaN, systems: 2 })).toEqual({ ...newLifeStats(), scans: 4, systems: 2 });
  });
  it('sells a hull once, only after the achievement, for the 2D price', () => {
    const s = newLifeStats(), w = wallet({ scrap: 1000 }), owned = ['wren'];
    expect(buyHull(w, owned, 'needle', s)).toBe('locked');
    noteTier(s, 3);
    expect(buyHull(wallet({ scrap: 149 }), owned, 'needle', s)).toBe('scrap');
    expect(buyHull(w, owned, 'needle', s)).toBe('ok');
    expect(w.scrap).toBe(850); expect(owned).toEqual(['wren', 'needle']);
    expect(buyHull(w, owned, 'needle', s)).toBe('owned');
    expect(buyHull(w, owned, 'nope', s)).toBe('bad');
    expect(w.scrap).toBe(850);
  });
});

describe('the whole economy cannot be looped for profit', () => {
  it('data, modules and fuel only ever turn scrap into effects: selling data twice, or buying a level twice, gains nothing', () => {
    const w = wallet({ scrap: 300, data: 100, parts: 0 }), lv = newLevels();
    const total = (): number => w.scrap;
    sellData(w, 0.5); const afterSale = total();
    sellData(w, 0.5); expect(total()).toBe(afterSale);
    let spent = 0;
    for (let k = 0; k < 10; k++) { const b = w.scrap; if (buyModule(w, lv, 3, 1).ok) spent += b - w.scrap; }
    expect(lv[3]).toBe(3);          // levels 4-5 need parts it does not have
    expect(spent).toBe(32 + 52 + 72);
    expect(w.scrap).toBe(afterSale - spent);
  });
});
