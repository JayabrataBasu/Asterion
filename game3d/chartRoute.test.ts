import { describe, expect, it } from 'vitest';
import { Galaxy } from '../src/sim/galaxy';
import { type RouteWorld, FILTERS, chartKeyOf, cycle, isDanger, passes, planRoute, reachable } from './chartRoute';

// a line of systems 10 apart: 0 - 1 - 2 - 3, range 14; 4 is far off; 5 has no fix
const sys = (id: number, x: number, y: number, fog = 2) => ({ id, fog, x, y });
const world = (fuel = 100, current = 0): RouteWorld => ({
  systems: [sys(0, 0, 0), sys(1, 10, 0), sys(2, 20, 0), sys(3, 30, 0), sys(4, 90, 90), sys(5, 40, 0, 0)], current, range: 14, fuel, burn: 0.25,
});
const hopCost = (d: number): number => Galaxy.jumpFuel(d, 0.25);

describe('the jump range filter', () => {
  it('is in range with a fix, not the system itself', () => {
    const w = world();
    expect(reachable(w, 1)).toBe(true);
    expect(reachable(w, 2)).toBe(false);
    expect(reachable(w, 0)).toBe(false);
    expect(reachable({ ...w, current: 3 }, 5)).toBe(false); // no fix
    expect(reachable(w, 99)).toBe(false);
  });
});

describe('route preview', () => {
  it('goes hop by hop with the fuel of each and the total', () => {
    const r = planRoute(world(), 3)!;
    expect(r.path).toEqual([0, 1, 2, 3]);
    expect(r.hops.map(h => h.cost)).toEqual([hopCost(10), hopCost(10), hopCost(10)]);
    expect(r.fuel).toBe(3 * hopCost(10));
    expect(r.dist).toBeCloseTo(30);
    expect(r.enough).toBe(true);
    expect(r.short).toBe(-1);
  });
  it('is one hop for a system in range', () => {
    const r = planRoute(world(), 1)!;
    expect(r.path).toEqual([0, 1]);
    expect(r.fuel).toBe(hopCost(10));
  });
  it('names the first hop the tank cannot pay', () => {
    const c = hopCost(10), r = planRoute(world(c * 2 - 1), 3)!;
    expect(r.enough).toBe(false);
    expect(r.short).toBe(1);
  });
  it('is null for the current system, an unreachable one, one without a fix, or one that does not exist', () => {
    const w = world();
    expect(planRoute(w, 0)).toBeNull();
    expect(planRoute(w, 4)).toBeNull();
    expect(planRoute(w, 5)).toBeNull();
    expect(planRoute(w, 77)).toBeNull();
  });
  it('does not pass through systems without a fix', () => {
    const w = world();
    const gap = { ...w, systems: w.systems.map(s => (s.id === 2 ? { ...s, fog: 0 } : s)) };
    expect(planRoute(gap, 3)).toBeNull();
  });
  it('takes the cheaper way round, fewest hops on a tie', () => {
    const w: RouteWorld = { systems: [sys(0, 0, 0), sys(1, 12, 0), sys(2, 24, 0), sys(3, 12, 8)], current: 0, range: 14, fuel: 99, burn: 0.25 };
    const r = planRoute(w, 2)!;
    expect(r.path).toEqual([0, 1, 2]);
  });
  it('never costs more than the direct jump when that is in range', () => {
    const w = world();
    expect(planRoute(w, 1)!.fuel).toBeLessThanOrEqual(hopCost(10));
  });
});

describe('filters', () => {
  const s = (o: Partial<{ fog: number; station: string; piracy: number; hazards: number }> = {}) => ({ fog: 2, station: '', piracy: 0, hazards: 0, ...o });
  it('all shows every system with a fix', () => {
    expect(passes('all', s())).toBe(true);
    expect(passes('all', s({ fog: 0 }))).toBe(false);
  });
  it('stations, unvisited and danger', () => {
    expect(passes('stations', s({ station: 'X DEPOT' }))).toBe(true);
    expect(passes('stations', s())).toBe(false);
    expect(passes('unvisited', s({ fog: 1 }))).toBe(true);
    expect(passes('unvisited', s())).toBe(false);
    expect(passes('danger', s({ piracy: 0.6 }))).toBe(true);
    expect(passes('danger', s({ hazards: 1 }))).toBe(true);
    expect(passes('danger', s({ piracy: 0.2 }))).toBe(false);
    expect(isDanger(s({ piracy: 0.5 }))).toBe(true);
  });
  it('cycles through the ones that pass, wrapping both ways', () => {
    const list = [s(), s({ station: 'A' }), s(), s({ station: 'B' }), s({ fog: 0, station: 'C' })];
    expect(cycle(list, 0, 1, 'stations')).toBe(1);
    expect(cycle(list, 1, 1, 'stations')).toBe(3);
    expect(cycle(list, 3, 1, 'stations')).toBe(1);
    expect(cycle(list, 1, -1, 'stations')).toBe(3);
    expect(cycle(list, 0, 1, 'all')).toBe(1);
    expect(cycle(list, 3, 1, 'all')).toBe(0);
    expect(cycle(list, 2, 1, 'danger')).toBe(2);
  });
});

describe('the key map', () => {
  it('1-4 are the filters in order, on both rows', () => {
    FILTERS.forEach((f, i) => {
      expect(chartKeyOf(`Digit${i + 1}`)).toEqual({ t: 'filter', f });
      expect(chartKeyOf(`Numpad${i + 1}`)).toEqual({ t: 'filter', f });
    });
    expect(chartKeyOf('Digit5')).toBeNull();
    expect(chartKeyOf('Digit0')).toBeNull();
  });
  it('N P R G Home', () => {
    expect(chartKeyOf('KeyN')).toEqual({ t: 'cycle', dir: 1 });
    expect(chartKeyOf('KeyP')).toEqual({ t: 'cycle', dir: -1 });
    expect(chartKeyOf('KeyR')).toEqual({ t: 'route' });
    expect(chartKeyOf('KeyG')).toEqual({ t: 'go' });
    expect(chartKeyOf('Home')).toEqual({ t: 'home' });
  });
  it('leaves the panel keys and the rest alone', () => {
    for (const c of ['ArrowUp', 'Enter', 'Escape', 'KeyM', 'Tab', 'KeyW', 'KeyZ']) expect(chartKeyOf(c), c).toBeNull();
  });
});
