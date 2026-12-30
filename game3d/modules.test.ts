import { describe, expect, it } from 'vitest';
import { listedModules, moduleQuote } from './economy';
import { MODS, DRIVE, PLAIN, setMods } from './shipMods';
import { doBuyModule, modsFor, moduleRows, nextEffect, partsReward, pipsOf, rowLabel } from './modules';
import { newVoyage } from './voyage';
import { WREN } from '../src/sim/ships';

describe('the modules screen', () => {
  it('lists all ten modules from M6, in the 2D order (the weapon modules work from M6)', () => {
    const v = newVoyage(1);
    expect(moduleRows(v, 0).map(r => r.id)).toEqual(['cannons', 'hull', 'boost', 'engines', 'magnet', 'spread', 'missiles', 'reactor', 'sensors', 'tanks']);
    expect(listedModules().length).toBe(10);
  });
  it('prices are by module (economy.ts MODULE_BASE) + 25 a level, x the station factor, and levels 4 and 5 want 1 and 2 parts', () => {
    expect(moduleQuote(0, 0)).toEqual({ scrap: 30, parts: 0, target: 1, ore: 0 });
    expect(moduleQuote(0, 1)!.scrap).toBe(24); expect(moduleQuote(0, 2)!.scrap).toBe(41);
    expect(moduleQuote(3, 0)).toEqual({ scrap: 105, parts: 1, target: 4, ore: 0 });
    expect(moduleQuote(3, 0, 5)).toEqual({ scrap: 125, parts: 1, target: 4, ore: 20 });
    expect(moduleQuote(4, 0)).toEqual({ scrap: 130, parts: 2, target: 5, ore: 0 });
    expect(moduleQuote(5, 0)).toBeNull();
    const v = newVoyage(1); v.levels[1] = 3;
    const r = moduleRows(v, 0).find(x => x.id === 'hull')!;
    expect(r.scrap).toBe(105); expect(r.parts).toBe(1); expect(rowLabel(r)).toContain('105 SCRAP +1 PART');
    expect(pipsOf(2)).toBe('**---');
  });
  it('buying spends scrap and parts, raises one level, and the quote is the charge', () => {
    const v = newVoyage(1); v.scrap = 100;
    const r = doBuyModule(v, 1, 0);
    expect(r.ok).toBe(true); expect(v.levels[1]).toBe(1); expect(v.scrap).toBe(70);
    expect(doBuyModule(v, 1, 0).ok).toBe(true); expect(v.levels[1]).toBe(2); expect(v.scrap).toBe(15);
  });
  it('cannot buy without scrap or without parts, and nothing changes', () => {
    const v = newVoyage(1); v.scrap = 20;
    expect(doBuyModule(v, 2, 0)).toEqual({ ok: false, why: 'scrap' }); expect(v.levels[2]).toBe(0); expect(v.scrap).toBe(20);
    v.levels[2] = 3; v.scrap = 500; v.parts = 0;
    expect(doBuyModule(v, 2, 0)).toEqual({ ok: false, why: 'parts' }); expect(v.levels[2]).toBe(3); expect(v.scrap).toBe(500);
    expect(moduleRows(v, 0).find(r => r.id === 'boost')!.why).toBe('parts');
    v.parts = 1;
    expect(doBuyModule(v, 2, 0).ok).toBe(true); expect(v.levels[2]).toBe(4); expect(v.parts).toBe(0); expect(v.scrap).toBe(500 - 100);
  });
  it('weapon modules need ore for their frame from level 3 and say so; others never', () => {
    const v = newVoyage(1); v.scrap = 9999; v.parts = 9; v.levels[5] = 2; v.ore = 5;
    const r = moduleRows(v, 0).find(x => x.id === 'spread')!;
    expect(r.ore).toBe(10); expect(r.why).toBe('ore'); expect(rowLabel(r)).toContain('+10 ORE');
    expect(doBuyModule(v, 5, 0)).toEqual({ ok: false, why: 'ore' }); expect(v.levels[5]).toBe(2); expect(v.ore).toBe(5); expect(v.scrap).toBe(9999);
    v.ore = 14; expect(doBuyModule(v, 5, 0).ok).toBe(true); expect(v.levels[5]).toBe(3); expect(v.ore).toBe(4);
    expect(moduleRows(v, 0).find(x => x.id === 'hull')!.ore).toBe(0);
  });
  it('level 1 of spread and missiles costs scrap only, by module (economy.ts MODULE_BASE) + 25 a level, x the station factor', () => {
    const v = newVoyage(1); v.scrap = 100;
    expect(moduleRows(v, 1).find(x => x.id === 'spread')!.scrap).toBe(40);
    expect(doBuyModule(v, 5, 1).ok).toBe(true); expect(v.scrap).toBe(60); expect(v.levels[5]).toBe(1);
    expect(doBuyModule(v, 6, 0).ok).toBe(true); expect(v.scrap).toBe(5);
  });
  it('cannot go over level 5', () => {
    const v = newVoyage(1); v.scrap = 9999; v.parts = 9; v.levels[9] = 5;
    expect(doBuyModule(v, 9, 0)).toEqual({ ok: false, why: 'max' }); expect(v.levels[9]).toBe(5);
    expect(moduleRows(v, 0).find(r => r.id === 'tanks')!.max).toBe(true);
    expect(v.scrap).toBe(9999);
  });
  it('the next level is described in plain words', () => {
    expect(nextEffect(1, 0)).toBe('MAX HULL +12% (NOW +0% > +12%)');
    expect(nextEffect(9, 2)).toBe('FUEL CAPACITY +15% (NOW +30% > +45%)');
    expect(nextEffect(1, 5)).toBe('');
    expect(nextEffect(5, 0)).toBe('OPENS THE SPREAD GUN: 3 PELLETS'); expect(nextEffect(6, 0)).toBe('OPENS HOMING MISSILES: MAGAZINE 4');
  });
});

describe('what the levels do to the ship', () => {
  it('level 0 and no levels are the plain Wren', () => {
    expect(modsFor(null)).toEqual({ ...PLAIN });
    expect(modsFor(new Array(10).fill(0))).toEqual({ ...PLAIN, weap: [0, 0, 0, 0] });
    expect(PLAIN.hullMax).toBe(WREN.hullMax); expect(PLAIN.boostCap).toBe(WREN.boostCap); expect(PLAIN.fuelMax).toBe(WREN.fuelMax);
  });
  it('each of the six modules moves its own number by its step', () => {
    const l = new Array(10).fill(0);
    l[1] = 5; l[2] = 2; l[3] = 5; l[4] = 3; l[8] = 4; l[9] = 1;
    const m = modsFor(l);
    expect(m.hullMax).toBe(160); expect(m.boostCap).toBe(130);
    expect(m.accel).toBeCloseTo(1.4); expect(m.top).toBeCloseTo(1.4);
    expect(m.magnet).toBeCloseTo(1.6); expect(m.sensor).toBeCloseTo(1.6); expect(m.fuelMax).toBe(115);
    expect(modsFor([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 5])).toEqual({ ...PLAIN, weap: [0, 0, 0, 0] }); // junk beyond ten is ignored
  });
  it('the weapon modules change only the weapon levels the flight reads; a Voyage at level 0 has the pulse only', () => {
    const l = new Array(10).fill(0); l[0] = 5; l[5] = 4; l[6] = 3; l[7] = 2;
    expect(modsFor(l)).toEqual({ ...PLAIN, weap: [5, 4, 3, 2] });
    expect(modsFor(new Array(10).fill(0)).weap).toEqual([0, 0, 0, 0]);   // a Voyage's ship starts with the pulse only
    expect(PLAIN.weap).toEqual([3, 3, 3, 3]);                            // Free flight and the title: the free full loadout
  });
  it('the live record is set from a Voyage and put back for Free flight; the drive follows the tank', () => {
    const v = newVoyage(1); v.levels[9] = 3;
    setMods(modsFor(v.levels));
    expect(MODS.fuelMax).toBe(145); expect(DRIVE.fuelMax).toBe(145);
    setMods(null);
    expect(MODS).toEqual({ ...PLAIN }); expect(DRIVE.fuelMax).toBe(WREN.fuelMax);
  });
  it('the voyage knows its own maxima', () => {
    const v = newVoyage(1);
    expect(v.fuelMax).toBe(100); expect(v.hullMax).toBe(100);
    v.levels[9] = 5; v.levels[1] = 5;
    expect(v.fuelMax).toBe(175); expect(v.hullMax).toBe(160);
  });
});

describe('relics', () => {
  it('a find gives 1 to 3 parts by its seed, always the same for one seed', () => {
    const seen = new Set<number>();
    for (let i = 0; i < 100; i++) { const p = partsReward(i / 100); seen.add(p); expect(p).toBeGreaterThanOrEqual(1); expect(p).toBeLessThanOrEqual(3); expect(partsReward(i / 100)).toBe(p); }
    expect([...seen].sort()).toEqual([1, 2, 3]);
    expect(partsReward(NaN)).toBe(1); expect(partsReward(0.999999)).toBe(3);
  });
  it('findParts adds whole parts only', () => {
    const v = newVoyage(1);
    v.findParts(2); v.findParts(-1); v.findParts(NaN); v.findParts(1.9);
    expect(v.parts).toBe(3);
  });
});

describe('the modules advice (review P7)', () => {
  it('prices differ by module: 25 to 60 at level 1 and the cheapest is a first buy', () => {
    const v = newVoyage(1), rows = moduleRows(v, 0);
    expect(Math.min(...rows.map(r => r.scrap))).toBe(25); expect(Math.max(...rows.map(r => r.scrap))).toBe(60);
  });
  it('marks one module that fits: the hull for a new pilot, the guns after kills, the tanks after a jump', () => {
    const v = newVoyage(1);
    expect(moduleRows(v, 0).filter(r => r.fit).map(r => r.id)).toEqual(['hull']);
    v.stats.jumps = 1; expect(moduleRows(v, 0).filter(r => r.fit).map(r => r.id)).toEqual(['tanks']);
    v.stats.kills = 3; expect(moduleRows(v, 0).filter(r => r.fit).map(r => r.id)).toEqual(['cannons']);
    expect(rowLabel(moduleRows(v, 0).find(r => r.fit)!)).toContain('FITS YOU');
  });
});
