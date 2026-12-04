import { describe, expect, it } from 'vitest';
import { CellCanvas, Projector } from './dogCells';
import { qAxisAngle, qIdentity, v3 } from './math';
import { REACH, closestToNose, newTarget, nextTarget, paintTarget, reached, setTarget, settleTarget } from './target';

/** Four bodies seen from the first: the active one below the ship, one ahead (-Z), one to the right, one behind. */
const rel = [v3(0, 0, 0), v3(0, 0, -300000), v3(300000, 0, -1000), v3(0, 0, 300000)];
const radius = [7000, 7000, 20000, 7000];
const pos = v3(0, 8000, 0), q = qIdentity();

describe('choosing a target', () => {
  it('takes the body closest to the nose first, goes round the others, then none', () => {
    const t = newTarget(), seen: number[] = [];
    for (let i = 0; i < 4; i++) { nextTarget(t, rel, pos, q, -1); seen.push(t.index); }
    expect(seen).toEqual([1, 2, 3, 0]);
    nextTarget(t, rel, pos, q, -1);
    expect(t.index).toBe(-1);
    nextTarget(t, rel, pos, q, -1);
    expect(t.index).toBe(1); // round again
  });

  it('follows the nose', () => {
    expect(closestToNose(rel, pos, qAxisAngle(qIdentity(), v3(0, 1, 0), -Math.PI / 2), -1)).toBe(2);
    expect(closestToNose(rel, pos, qAxisAngle(qIdentity(), v3(0, 1, 0), Math.PI), -1)).toBe(3);
    expect(closestToNose(rel, pos, q, 1)).toBe(2);
  });

  it('leaves out the body already reached', () => {
    const t = newTarget(), seen: number[] = [];
    const down = qAxisAngle(qIdentity(), v3(1, 0, 0), -Math.PI / 2);
    expect(closestToNose(rel, pos, down, -1)).toBe(0);
    for (let i = 0; i < 4; i++) { nextTarget(t, rel, pos, down, 0); seen.push(t.index); }
    expect(seen).not.toContain(0);
    expect(seen.at(-1)).toBe(-1);
    expect(new Set(seen).size).toBe(4);
  });

  it('ends at none when the first one chosen has been reached since', () => {
    const t = newTarget();
    nextTarget(t, rel, pos, q, -1); // 1 is first
    const seen: number[] = [];
    for (let i = 0; i < 3; i++) { nextTarget(t, rel, pos, q, 1); seen.push(t.index); }
    expect(seen).toEqual([2, 3, 0]);
    nextTarget(t, rel, pos, q, 1);
    expect(t.index).toBe(-1);
  });

  it('is kept until it is the active body and reached', () => {
    const t = newTarget();
    nextTarget(t, rel, pos, q, -1);
    settleTarget(t, 0, true);
    expect(t.index).toBe(1);
    settleTarget(t, 1, false);
    expect(t.index).toBe(1);
    settleTarget(t, 1, true);
    expect(t.index).toBe(-1);
  });

  it('is reached within a share of the radius over the surface', () => {
    expect(reached(radius[0], v3(0, radius[0] * (1 + REACH) - 1, 0))).toBe(true);
    expect(reached(radius[0], v3(0, radius[0] * (1 + REACH) + 1, 0))).toBe(false);
  });
});

describe('a course set on the map', () => {
  it('is the target T uses: the round of presses starts at it and ends with none', () => {
    const rel = [v3(0, 0, -100), v3(100, 0, 0), v3(0, 0, 100)], t = newTarget();
    expect(setTarget(t, 1, -1)).toBe(true);
    expect(t).toEqual({ index: 1, first: 1 });
    const seen: number[] = [];
    for (let i = 0; i < 3; i++) { nextTarget(t, rel, v3(), qIdentity(), -1); seen.push(t.index); }
    expect(seen).toEqual([2, 0, -1]);
    setTarget(t, 2, -1); setTarget(t, 0, -1);
    expect(t).toEqual({ index: 0, first: 0 });
    settleTarget(t, 0, true);
    expect(t.index).toBe(-1);
  });

  it('is not set to a body already reached, which leaves the course as it was', () => {
    const t = newTarget();
    setTarget(t, 2, 0);
    expect(setTarget(t, 0, 0)).toBe(false);
    expect(t).toEqual({ index: 2, first: 2 });
  });
});

describe('the target marker', () => {
  const COLS = 160, ROWS = 45;
  const paint = (centre: ReturnType<typeof v3>, clear = { cols: 0, rows: 0 }) => {
    const canvas = new CellCanvas(), proj = new Projector();
    canvas.begin(COLS, ROWS);
    proj.set(v3(), qIdentity(), COLS, ROWS, Math.tan(Math.PI / 6));
    paintTarget(canvas, proj, centre, 7000, 'HELIX II RINGED', 372000, clear);
    const lines = Array.from({ length: ROWS }, (_, r) =>
      Array.from({ length: COLS }, (_, c) => canvas.at(c, r)?.glyph ?? ' ').join(''));
    /** [column, row from the bottom] of a string, or null. */
    const find = (s: string): [number, number] | null => {
      const r = lines.findIndex(l => l.includes(s));
      return r < 0 ? null : [lines[r].indexOf(s), r];
    };
    return { lines, find };
  };

  it('brackets a target in view, with its name and distance above it', () => {
    const { find } = paint(v3(0, 0, -379000));
    const name = find('HELIX II RINGED')!, dist = find('372000')!, left = find('[')!, right = find(']')!;
    expect(left[1]).toBe(22); expect(right[1]).toBe(22);
    expect(left[0]).toBeLessThan(80); expect(right[0]).toBeGreaterThan(80);
    expect(name[1]).toBeGreaterThan(dist[1]);
    expect(dist[1]).toBeGreaterThan(22);
    expect(Math.abs(name[0] + 7 - 80)).toBeLessThanOrEqual(1);
  });

  it('puts the label under it near the top of the screen', () => {
    const y = 300000 * Math.tan(Math.PI / 6) * 0.9;
    const { find } = paint(v3(0, y, -300000));
    expect(find('HELIX II RINGED')![1]).toBeLessThan(find('[')![1]);
  });

  it.each([
    ['right', v3(300000, 0, -1000), '▶'], ['left', v3(-300000, 0, -1000), '◀'],
    ['up', v3(0, 300000, -1000), '▲'], ['down', v3(0, -300000, -1000), '▼'],
    ['behind', v3(1000, 0, 300000), '▶'],
  ] as const)('points %s from the edge to a target out of view, with name and distance on screen', (_, at, glyph) => {
    const { find } = paint(at);
    const arrow = find(glyph)!, name = find('HELIX II RINGED')!;
    expect(arrow).not.toBeNull();
    expect(name).not.toBeNull();
    expect(find('372000')).not.toBeNull();
    expect(find('[')).toBeNull();
    expect(Math.abs(name[1] - arrow[1])).toBeLessThanOrEqual(2);
  });

  it('stays out of the block the figures take at the bottom left', () => {
    const clear = { cols: 70, rows: 20 };
    for (const at of [v3(-300000, -150000, -1000), v3(-1000, -300000, -1000), v3(-150000, -80000, -300000)]) {
      const { lines } = paint(at, clear);
      for (let r = 0; r < clear.rows; r++) expect(lines[r].slice(0, clear.cols).trim()).toBe('');
      expect(lines.join('')).toContain('HELIX II RINGED');
    }
  });

  it('keeps its label, arrow and brackets out of a box it is given (the approach panel), at the box and all round it', () => {
    const box = { bx: 60, by: 0, bw: 40, bh: 8 }, clear = { cols: 0, rows: 0, ...box };
    const spots = [v3(0, 0, -379000), v3(0, -60000, -379000), v3(0, -150000, -300000), v3(-30000, -90000, -379000), v3(40000, -100000, -379000), v3(300000, -300000, -1000)];
    for (const at of spots) {
      const { lines, find } = paint(at, clear);
      for (let r = box.by; r < box.by + box.bh; r++) expect(lines[r].slice(box.bx, box.bx + box.bw).trim(), `${at.x},${at.y}`).toBe('');
      expect(find('HELIX II RINGED'), `${at.x},${at.y}`).not.toBeNull();
      expect(find('372000')).not.toBeNull();
    }
  });

  it('stays on screen with a huge body close by', () => {
    const { find } = paint(v3(2000, 0, -8000));
    expect(find('HELIX II RINGED')).not.toBeNull();
    expect(find('372000')).not.toBeNull();
  });
});
