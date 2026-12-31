import { describe, expect, it } from 'vitest';
import { ENTRIES, artH, artW, chooserKey, chooserLayout, entryAt, layers, sway, wordCells, wrap } from './chooserLayout';

const SIZES: [number, number][] = [[192, 54], [154, 44], [100, 40], [80, 30], [66, 25], [72, 24], [60, 20], [40, 16], [30, 12], [20, 8]];

describe('the chooser layout', () => {
  it('keeps both panels inside the grid and apart, at every size', () => {
    for (const [cols, rows] of SIZES) {
      const l = chooserLayout(cols, rows), [a, b] = l.boxes;
      for (const box of l.boxes) {
        expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.w).toBeLessThanOrEqual(cols);
        expect(box.y).toBeGreaterThanOrEqual(0); expect(box.h).toBeGreaterThanOrEqual(3);
      }
      const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
      expect(apart, `${cols}x${rows}`).toBe(true);
    }
  });
  it('fits the panels above the footer wherever there is room for them (80x30 and larger)', () => {
    for (const [cols, rows] of SIZES.filter(([c, r]) => c >= 80 && r >= 30)) {
      const l = chooserLayout(cols, rows);
      for (const box of l.boxes) expect(box.y + box.h, `${cols}x${rows}`).toBeLessThanOrEqual(l.footerY);
    }
  });
  it('shows the logo only where it and its panels fit, and the label only where it fits a panel', () => {
    expect(chooserLayout(192, 54).logo).not.toBeNull();
    expect(chooserLayout(60, 20).logo).toBeNull();
    const big = chooserLayout(192, 54);
    expect(big.k).toBe(2);
    for (const i of [0, 1]) {
      const b = big.boxes[i], at = big.label[i];
      const ext = layers(big.k) * 0.4; expect(at.x - ext).toBeGreaterThan(b.x); expect(at.x + artW(big.k) + ext).toBeLessThan(b.x + b.w);
      expect(at.y).toBeGreaterThan(b.y); expect(at.y + artH(big.k)).toBeLessThan(b.y + b.h - 2);
    }
    expect(chooserLayout(80, 30).k).toBeGreaterThan(0);
    expect(chooserLayout(30, 12).k).toBe(0);
  });
  it('puts the panels side by side on a wide grid and one above the other on a narrow one', () => {
    const wide = chooserLayout(120, 40), narrow = chooserLayout(60, 40);
    expect(wide.boxes[0].y).toBe(wide.boxes[1].y);
    expect(narrow.boxes[1].y).toBeGreaterThan(narrow.boxes[0].y);
  });
  it('finds the panel under a cell', () => {
    const l = chooserLayout(120, 40), [a, b] = l.boxes;
    expect(entryAt(l, a.x + 1, a.y + 1)).toBe(0);
    expect(entryAt(l, b.x + b.w - 1, b.y + b.h - 1)).toBe(1);
    expect(entryAt(l, a.x - 1, a.y)).toBe(-1);
    expect(entryAt(l, a.x + a.w, a.y + 1)).toBe(-1);   // the gap between them
  });
  it('wraps a description within the width, and the panels hold their descriptions', () => {
    for (const line of wrap(ENTRIES[1].desc, 20)) expect(line.length).toBeLessThanOrEqual(20);
    expect(wrap('', 10)).toEqual([]);
    const l = chooserLayout(150, 44);
    for (const lines of l.desc) for (const t of lines) expect(t.length).toBeLessThanOrEqual(l.boxes[0].w - 2);
  });
});

describe('the chooser keys', () => {
  it('moves with arrows and WASD, wrapping between the two', () => {
    expect(chooserKey(0, 'ArrowRight')).toEqual({ sel: 1, go: -1 });
    expect(chooserKey(1, 'ArrowRight')).toEqual({ sel: 0, go: -1 });
    expect(chooserKey(1, 'ArrowLeft')).toEqual({ sel: 0, go: -1 });
    expect(chooserKey(0, 'KeyS')).toEqual({ sel: 1, go: -1 });
    expect(chooserKey(1, 'KeyW')).toEqual({ sel: 0, go: -1 });
  });
  it('opens the chosen one on Enter or Space, and 1 and 2 open theirs at once', () => {
    expect(chooserKey(1, 'Enter')).toEqual({ sel: 1, go: 1 });
    expect(chooserKey(0, 'Space')).toEqual({ sel: 0, go: 0 });
    expect(chooserKey(1, 'Digit1')).toEqual({ sel: 0, go: 0 });
    expect(chooserKey(0, 'Digit2')).toEqual({ sel: 1, go: 1 });
    expect(chooserKey(0, 'Numpad2')).toEqual({ sel: 1, go: 1 });
  });
  it('leaves other keys alone', () => {
    expect(chooserKey(0, 'KeyQ')).toBeNull(); expect(chooserKey(0, 'F5')).toBeNull(); expect(chooserKey(0, 'Escape')).toBeNull();
  });
  it('goes to the two games\' pages by relative address', () => {
    expect(ENTRIES.map(e => e.href)).toEqual(['play2d.html', 'game3d/play.html']);
    for (const e of ENTRIES) expect(e.href.startsWith('/')).toBe(false);
  });
});

describe('the labels', () => {
  it('2D and 3D have cells inside their box, at both scales, and the bigger has four times as many', () => {
    for (const word of ['2D', '3D']) for (const k of [1, 2]) {
      const c = wordCells(word, k);
      expect(c.length).toBeGreaterThan(0);
      for (let i = 0; i < c.length; i += 2) { expect(c[i]).toBeGreaterThanOrEqual(0); expect(c[i]).toBeLessThan(artW(k)); expect(c[i + 1]).toBeLessThan(artH(k)); }
    }
    expect(wordCells('2D', 2).length).toBe(4 * wordCells('2D', 1).length);
    expect(wordCells('3D', 1)).toBe(wordCells('3D', 1));   // made once
  });
  it('the extrusion sways within bounds and never stands still', () => {
    const o = { x: 0, y: 0 }, seen = new Set<number>();
    for (let t = 0; t < 60; t += 0.5) { sway(t, o); expect(Math.abs(o.x)).toBeLessThanOrEqual(1); expect(o.y).toBeGreaterThan(0); seen.add(Math.round(o.x * 10)); }
    expect(seen.size).toBeGreaterThan(5);
  });
});

describe('the descriptions (P12b)', () => {
  it('are whole or absent: never cut in the middle of a sentence', () => {
    for (let cols = 40; cols <= 130; cols += 3) for (let rows = 14; rows <= 40; rows += 2) {
      const l = chooserLayout(cols, rows), inner = l.boxes[0].w - 2;
      for (let i = 0; i < 2; i++) {
        if (l.desc[i].length === 0) continue;
        expect(l.desc[i].join(' ')).toBe(ENTRIES[i].desc);
        expect(wrap(ENTRIES[i].desc, inner - 4).length).toBeLessThanOrEqual(l.descRows);
      }
    }
  });
});
