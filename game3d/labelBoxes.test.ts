import { describe, expect, it } from 'vitest';
import { LABEL_CAP, LabelBoxes, tagRank } from './labelBoxes';

describe('label boxes', () => {
  it('drops a later tag that falls on an earlier one, keeps the rest', () => {
    const l = new LabelBoxes();
    expect(l.take(10, 20, 5, 6)).toBe(true);
    expect(l.take(15, 25, 6, 7)).toBe(false);   // overlaps in both axes
    expect(l.take(21, 30, 5, 6)).toBe(true);    // beside it
    expect(l.take(10, 20, 8, 8)).toBe(true);    // below
    expect(l.take(10, 20, 7, 7, 1)).toBe(false); // air of one cell
  });
  it('resets per frame and survives a full table', () => {
    const l = new LabelBoxes();
    for (let i = 0; i < LABEL_CAP + 10; i++) l.claim(i * 3, i * 3 + 1, 0, 0);
    expect(l.n).toBe(LABEL_CAP);
    expect(l.take(5000, 5001, 0, 0)).toBe(true);
    l.reset(); expect(l.free(0, 1000, 0, 100)).toBe(true);
  });
  it('is deterministic: the same claims in the same order give the same result', () => {
    const run = (): boolean[] => { const l = new LabelBoxes(); return [[0, 9, 0, 0], [5, 12, 0, 0], [13, 20, 0, 0], [8, 14, 1, 1]].map(b => l.take(b[0], b[1], b[2], b[3])); };
    expect(run()).toEqual(run()); expect(run()).toEqual([true, false, true, true]);
  });
  it('a tag shown last frame holds against a slightly nearer rival (no flicker)', () => {
    expect(tagRank(100, true)).toBeLessThan(tagRank(90, false));
    expect(tagRank(100, true)).toBeGreaterThan(tagRank(60, false));
  });
});
