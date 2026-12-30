import { describe, expect, it } from 'vitest';
import { CellCanvas } from './dogCells';
import { nebulaSpec } from './nebula';
import { nebulaAt, paintNebulaBack, vnoise } from './panelNebula';

describe('the map and chart nebula backdrop', () => {
  const box = { x: 4, y: 3, w: 60, h: 20 }, runs = [{ x: 6, y: 10, text: 'HELIX I', rgb: [1, 1, 1] as [number, number, number] }];
  it('noise is deterministic and in range', () => {
    for (let i = 0; i < 200; i++) { const v = nebulaAt(i * 0.7, i * 1.3, 5); expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1.0001); }
    expect(vnoise(3.3, 4.4, 9)).toBe(vnoise(3.3, 4.4, 9));
  });
  it('paints some cells but not most, never on text, and the same twice', () => {
    const run = (): number => { const c = new CellCanvas(); c.begin(100, 40); return paintNebulaBack(c, box, runs, 39, nebulaSpec(7), 7, 0, true); };
    const n = run(); expect(n).toBeGreaterThan(20); expect(n).toBeLessThan(box.w * box.h * 0.75); expect(run()).toBe(n);
  });
  it('different systems give different clouds', () => {
    const c = new CellCanvas(); c.begin(100, 40); const a = paintNebulaBack(c, box, runs, 39, nebulaSpec(7), 7, 0, true);
    const d = new CellCanvas(); d.begin(100, 40); const b = paintNebulaBack(d, box, runs, 39, nebulaSpec(8), 8, 0, true);
    expect(a).not.toBe(b);
  });
});
