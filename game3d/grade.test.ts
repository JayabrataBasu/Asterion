import { describe, expect, it } from 'vitest';
import { easeGrade, gradeFor } from './grade';
import { FS_COMPOSITE_DOG, FS_COMPOSITE_G } from './dogShaders';

describe('colour grade', () => {
  it('is neutral for a white star in a raided system and subtle everywhere', () => {
    expect(gradeFor([1, 1, 1], 1)).toEqual([1, 1, 1]);
    for (const tint of [[1.25, 0.62, 0.45], [0.7, 0.95, 1.6]]) for (let t = 0; t < 4; t++)
      for (const c of gradeFor(tint, t)) { expect(c).toBeGreaterThan(0.75); expect(c).toBeLessThan(1.2); }
  });
  it('warms with a red star and with danger, cools with a blue star', () => {
    const red = gradeFor([1.25, 0.62, 0.45], 1), blue = gradeFor([0.7, 0.95, 1.6], 1);
    expect(red[0]).toBeGreaterThan(red[2]); expect(blue[2]).toBeGreaterThan(blue[0]);
    expect(gradeFor([1, 1, 1], 3)[0]).toBeGreaterThan(gradeFor([1, 1, 1], 0)[0]);
  });
  it('eases and survives odd input', () => {
    const c: [number, number, number] = [1, 1, 1]; easeGrade(c, [2, 2, 2], 0.5); expect(c[0]).toBe(1.5);
    expect(gradeFor([NaN, 1, 1], NaN).every(Number.isFinite)).toBe(true);
  });
  it('is in both composite programs', () => {
    expect(FS_COMPOSITE_G).toContain('col *= uGrade'); expect(FS_COMPOSITE_DOG).toContain('col *= uGrade');
  });
});
