import { describe, expect, it } from 'vitest';
import { addLot, cleanLots, foreignUnits, newLots, removeForeign, removeSome, syncLots } from './lots';

describe('cargo lots (where the goods were bought)', () => {
  it('counts only goods from outside the destination', () => {
    const l = newLots(6), cargo = [0, 0, 0, 0, 0, 0];
    addLot(l, 1, 4, 5); cargo[1] = 5;
    expect(foreignUnits(l, cargo, 1, 4)).toBe(0);
    expect(foreignUnits(l, cargo, 1, 7)).toBe(5);
    addLot(l, 1, 7, 3); cargo[1] = 8;
    expect(foreignUnits(l, cargo, 1, 7)).toBe(5);
    expect(foreignUnits(l, cargo, 1, 4)).toBe(3);
  });
  it('units with no record count as from elsewhere (an older save, a hand-set hold)', () => {
    expect(foreignUnits(newLots(6), [0, 9, 0, 0, 0, 0], 1, 3)).toBe(9);
  });
  it('a delivery takes the foreign goods and leaves the local ones', () => {
    const l = newLots(6), cargo = [0, 6, 0, 0, 0, 0];
    addLot(l, 1, 4, 4); addLot(l, 1, 7, 2);
    expect(removeForeign(l, 1, 4, 7)).toBe(4);
    cargo[1] -= 4;
    expect(foreignUnits(l, cargo, 1, 7)).toBe(0);
    expect(l[1][7]).toBe(2);
    expect(l[1][4] ?? 0).toBe(0);
  });
  it('a sale takes the goods of this system first', () => {
    const l = newLots(6);
    addLot(l, 0, 4, 3); addLot(l, 0, 7, 2);
    removeSome(l, 0, 3, 7);
    expect(l[0][7] ?? 0).toBe(0); expect(l[0][4]).toBe(2);
  });
  it('sync fits the records to the hold', () => {
    const l = newLots(6);
    addLot(l, 2, 5, 4);
    syncLots(l, [0, 0, 6, 0, 0, 0]); expect(l[2][-1]).toBe(2);
    syncLots(l, [0, 0, 3, 0, 0, 0]); expect((l[2][-1] ?? 0) + (l[2][5] ?? 0)).toBe(3);
  });
  it('cleaning a saved value keeps good entries and never exceeds the hold', () => {
    const c = cleanLots({ x: 1 }, [4, 0, 0, 0, 0, 0]);
    expect(c[0][-1]).toBe(4);
    const d = cleanLots([{ '3': 2, '-1': 1, a: 5, '9999': 1, '2': -4 }, 'x'], [2, 0, 0, 0, 0, 0], 20);
    expect(d[0][3]).toBe(2); expect(Object.values(d[0]).reduce((a, b) => a + b, 0)).toBe(2);
    expect(d.length).toBe(6);
  });
});
