import { describe, expect, it } from 'vitest';
import { BEAM_FROM, loadoutOfWeap, MISSILE, SPREAD_GUN, loadoutFor, missilePrice, nextPrimary, oreFor, pelletOffset, rearmQuote, weaponNext } from './weaponTable';
import { GUN } from './weapon';

const lv = (c = 0, s = 0, m = 0, r = 0): number[] => [c, 0, 0, 0, 0, s, m, r, 0, 0];

describe('weapon tables by module level', () => {
  it('level 0 is the plain pulse gun and nothing else', () => {
    const l = loadoutFor(lv());
    expect(l.has).toEqual([true, false, false]); expect(l.missiles).toBe(false); expect(l.missile.cap).toBe(0);
    expect(l.pulse).toEqual({ dmg: GUN.damage, every: GUN.every, heat: GUN.perShot }); expect(l.cool).toBe(GUN.cool);
  });
  it('cannons raise damage 10% and rate 5% a level', () => {
    for (let c = 1; c <= 5; c++) {
      const l = loadoutFor(lv(c));
      expect(l.pulse.dmg).toBeCloseTo(10 * (1 + 0.1 * c)); expect(l.pulse.every).toBeCloseTo(0.14 / (1 + 0.05 * c));
    }
    expect(loadoutFor(lv(5)).pulse.dmg).toBeCloseTo(15);
  });
  it('reactor lowers heat and raises cooling 12% a level, and opens the beam at 2', () => {
    expect(loadoutFor(lv(0, 0, 0, 1)).has[2]).toBe(false); expect(loadoutFor(lv(0, 0, 0, BEAM_FROM)).has[2]).toBe(true);
    const l = loadoutFor(lv(0, 0, 0, 5));
    expect(l.cool).toBeCloseTo(GUN.cool * 1.6); expect(l.pulse.heat).toBeCloseTo(GUN.perShot / 1.6);
  });
  it('spread opens at 1 with 3 pellets and grows one every two levels', () => {
    expect(loadoutFor(lv()).has[1]).toBe(false);
    expect([1, 2, 3, 4, 5].map(s => loadoutFor(lv(0, s)).spread.n)).toEqual([3, 4, 4, 5, 5]);
  });
  it('missiles open at 1 with a magazine of 4, +1 a level, and lock faster', () => {
    expect(loadoutFor(lv(0, 0, 1)).missile.cap).toBe(4); expect(loadoutFor(lv(0, 0, 5)).missile.cap).toBe(8);
    expect(loadoutFor(lv(0, 0, 1)).missile.lock).toBeCloseTo(1.0); expect(loadoutFor(lv(0, 0, 5)).missile.lock).toBeCloseTo(0.6);
    expect(MISSILE.kinetic + MISSILE.em).toBe(60);
  });
  it('the flight\'s four weapon levels make the same loadout as the module levels', () => {
    expect(loadoutOfWeap([3, 4, 2, 2])).toEqual(loadoutFor(lv(3, 4, 2, 2))); expect(loadoutOfWeap([3, 3, 3, 3])).toEqual(loadoutFor(null)); expect(loadoutOfWeap([0, 0, 0, 0]).has).toEqual([true, false, false]);
  });
  it('the free loadout has every weapon', () => {
    const l = loadoutFor(null); expect(l.has).toEqual([true, true, true]); expect(l.missiles).toBe(true); expect(l.missile.cap).toBe(6);
  });
  it('hand-made levels are clamped', () => {
    expect(loadoutFor([NaN, 0, 0, 0, 0, 99, -3, 0, 0, 0]).missiles).toBe(false); expect(loadoutFor([0, 0, 0, 0, 0, 99, 0, 0, 0, 0]).spread.n).toBe(5);
  });
  it('cycling skips weapons that are not open and wraps', () => {
    expect(nextPrimary(loadoutFor(lv()), 0)).toBe(0);
    expect(nextPrimary(loadoutFor(lv(0, 1)), 0)).toBe(1); expect(nextPrimary(loadoutFor(lv(0, 1)), 1)).toBe(0);
    expect(nextPrimary(loadoutFor(lv(0, 1, 0, 2)), 1)).toBe(2); expect(nextPrimary(loadoutFor(lv(0, 1, 0, 2)), 2)).toBe(0);
    expect(nextPrimary(loadoutFor(lv(0, 0, 0, 2)), 0)).toBe(2);
  });
});

describe('spread cone pattern', () => {
  const o = { x: 0, y: 0 };
  it('every pellet lies inside the cone and they are all different', () => {
    for (const n of [3, 4, 5]) {
      const seen = new Set<string>();
      for (let i = 0; i < n; i++) { pelletOffset(i, n, SPREAD_GUN.half, o); expect(Math.hypot(o.x, o.y)).toBeLessThanOrEqual(SPREAD_GUN.half + 1e-9); seen.add(o.x.toFixed(4) + o.y.toFixed(4)); }
      expect(seen.size).toBe(n);
    }
  });
  it('five has a centre pellet; the ring is balanced about the nose', () => {
    pelletOffset(0, 5, 0.1, o); expect(o).toEqual({ x: 0, y: 0 });
    let sx = 0, sy = 0; for (let i = 0; i < 4; i++) { pelletOffset(i, 4, 0.1, o); sx += o.x; sy += o.y; }
    expect(Math.abs(sx)).toBeLessThan(1e-9); expect(Math.abs(sy)).toBeLessThan(1e-9);
  });
});

describe('ore, ammunition and prices', () => {
  it('weapon modules want ore from level 3 (10, 20, 40); others never', () => {
    expect([1, 2, 3, 4, 5].map(t => oreFor(5, t))).toEqual([0, 0, 10, 20, 40]);
    expect(oreFor(1, 5)).toBe(0); expect(oreFor(0, 3)).toBe(10); expect(oreFor(6, 4)).toBe(20); expect(oreFor(7, 5)).toBe(40);
  });
  it('a missile costs 12 at a depot and 10 at an armory (x0.8 rounded)', () => {
    expect(missilePrice(1)).toBe(12); expect(missilePrice(0.8)).toBe(10); expect(missilePrice(0.01)).toBe(1);
  });
  it('rearming buys what is missing, as far as the scrap goes', () => {
    expect(rearmQuote(1, 4, 100, 1)).toEqual({ units: 3, cost: 36, full: false });
    expect(rearmQuote(1, 4, 25, 1)).toEqual({ units: 2, cost: 24, full: false });
    expect(rearmQuote(1, 4, 5, 1)).toEqual({ units: 0, cost: 0, full: false });
    expect(rearmQuote(4, 4, 500, 1)).toEqual({ units: 0, cost: 0, full: true });
  });
  it('the next level words name the effect', () => {
    expect(weaponNext(5, 0)).toContain('3 PELLETS'); expect(weaponNext(6, 0)).toContain('MAGAZINE 4'); expect(weaponNext(7, 1)).toContain('BEAM'); expect(weaponNext(1, 0)).toBe('');
  });
});
