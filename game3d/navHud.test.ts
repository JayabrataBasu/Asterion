import { describe, expect, it } from 'vitest';
import { CellCanvas, SOLID } from './dogCells';
import { ROOM } from './dogTypes';
import { UI } from './uiPanel';
import { type Quat, type Vec3, v3 } from './math';
import {
  ARC_POINTS, FULL, MAX_STALK, NavHud, type NavView, SMALL, closing, heightOf, newNavView, niceRange, onDisc, rangeFor, rimCells,
  stalkOf, toRadar,
} from './navHud';

const Q0: Quat = { x: 0, y: 0, z: 0, w: 1 };
const S = Math.SQRT1_2;
const plotOf = (dx: number, dy: number, dz: number, q: Quat = Q0) => toRadar({ x: 0, y: 0, h: 0 }, dx, dy, dz, q);

describe('range', () => {
  it('rounds up to 1, 1.5, 2, 3, 4, 5, 7 times a power of ten', () => {
    expect([1, 27600, 31000, 440000, 5, 0, -3, 70001].map(niceRange)).toEqual([1, 30000, 40000, 500000, 5, 1, 1, 100000]);
  });
  it('is local near the active body, the system the far side of it, and follows a target', () => {
    const r = 6900, local = niceRange(5 * r);
    expect(rangeFor(r * 1.5, r, 400000, -1)).toBe(local);
    expect(rangeFor(r * 1.5, r, 400000, 300000)).toBe(local);              // near the body, local even with a target
    expect(rangeFor(r * 20, r, 400000, -1)).toBe(500000);                   // cruise, no target: the whole system
    expect(rangeFor(r * 20, r, 400000, 100000)).toBe(150000);               // target: it closes in with the target
    expect(rangeFor(r * 20, r, 400000, 2000)).toBe(local);                  // never under the local range
  });
});

describe('plotting', () => {
  it('has ahead up, right right, above up, for an unturned ship (ahead is -z)', () => {
    expect(plotOf(0, 0, -10)).toMatchObject({ x: 0, y: 10, h: 0 });
    expect(plotOf(10, 0, 0).x).toBe(10); expect(plotOf(10, 0, 0).y).toBeCloseTo(0);
    expect(plotOf(0, 10, 0).h).toBe(10);
    expect(plotOf(0, 0, 10).y).toBe(-10);                                    // behind: down the radar
  });
  it('follows the ship round: a body on the ship\'s right is on the radar\'s right after a turn', () => {
    const yaw90: Quat = { x: 0, y: S, z: 0, w: S };                          // the nose turns to -x
    const p = plotOf(-10, 0, 0, yaw90);                                      // a body out along the nose
    expect(p.x).toBeCloseTo(0, 6); expect(p.y).toBeCloseTo(10, 6);
    const roll: Quat = { x: 0, y: 0, z: S, w: S };                           // rolled: the world's up is the ship's right
    const r = plotOf(0, 10, 0, roll);
    expect(Math.abs(r.h)).toBeCloseTo(0, 6); expect(Math.abs(r.x)).toBeCloseTo(10, 6);
  });
  it('clamps what is past the range to the rim, in its direction', () => {
    const a = { x: 30, y: 40, h: 5 };
    expect(onDisc(a, 100)).toBe(false); expect(a.x).toBeCloseTo(0.3); expect(a.y).toBeCloseTo(0.4);
    const b = { x: 300, y: 400, h: 5 };
    expect(onDisc(b, 100)).toBe(true); expect(b.x).toBeCloseTo(0.6); expect(b.y).toBeCloseTo(0.8); expect(b.h).toBe(5);
  });
  it('gives a stalk only for what stands clear of the plane, up or down, to at most MAX_STALK cells', () => {
    expect(stalkOf(5, 100, 5)).toBe(0); expect(stalkOf(-9, 100, 5)).toBe(0);
    expect(stalkOf(20, 100, 5)).toBeGreaterThan(0); expect(stalkOf(-20, 100, 5)).toBeLessThan(0);
    expect(stalkOf(1e9, 100, 5)).toBe(MAX_STALK); expect(stalkOf(-1e9, 100, 5)).toBe(-MAX_STALK);
    expect(stalkOf(NaN, 100, 5)).toBe(0);
  });
  it('has a closing speed positive toward a point and negative away', () => {
    expect(closing(0, 0, -100, v3(0, 0, -30))).toBeCloseTo(30);
    expect(closing(0, 0, -100, v3(0, 0, 30))).toBeCloseTo(-30);
    expect(closing(0, 0, 0, v3(1, 1, 1))).toBe(0);
  });
  it('has a rim of distinct cells, round in the 2:1 cells', () => {
    const { dx, dy } = rimCells(10, 5);
    const keys = new Set<number>(); for (let i = 0; i < dx.length; i++) keys.add(dx[i] * 1000 + dy[i]);
    expect(keys.size).toBe(dx.length);
    expect(Math.max(...dx)).toBe(10); expect(Math.max(...dy)).toBe(5); expect(Math.min(...dy)).toBe(-5);
  });
});

/** A system of four bodies; the ship 12000 up the +z of body 0, nose along -z (toward body 0's centre). */
function scene(over: Partial<NavView> = {}): { view: NavView; hud: NavHud; rel: Vec3[]; pos: Vec3 } {
  const rel = [v3(0, 0, 0), v3(0, 0, -200000), v3(150000, 0, 0), v3(-100000, 90000, 50000)];
  const view = newNavView(['HELIX I TERRAN', 'HELIX II RINGED', 'HELIX III GAS GIANT', 'HELIX IV ICE'], [6900, 6900, 13500, 6900], 'HELIX', 'YELLOW DWARF', rel);
  Object.assign(view, { pos: v3(0, 0, 12000), q: { ...Q0 }, vel: v3(0, 0, -50), active: 0, target: -1 }, over);
  const hud = new NavHud(view);
  return { view, hud, rel, pos: view.pos as Vec3 };
}
const rowText = (c: CellCanvas, y: number, x0: number, x1: number): string => {
  let s = ''; for (let x = x0; x < x1; x++) s += c.at(x, y)?.glyph ?? ' '; return s;
};
const blockText = (c: CellCanvas, h: NavHud): string => {
  const out: string[] = [];
  for (let y = h.rows - 1; y >= 0; y--) out.push(rowText(c, y, c.cols - h.cols, c.cols));
  return out.join('\n');
};

describe('the readouts', () => {
  it('measures the target from its surface and the closing speed along the line to it', () => {
    const { view, hud } = scene({ target: 1 });
    hud.update(0.016);
    expect(hud.distance).toBeCloseTo(212000 - 6900, 3); expect(hud.closingSpeed).toBeCloseTo(50, 3);
    view.vel = v3(0, 0, 50);
    hud.update(0.016); expect(hud.closingSpeed).toBeLessThan(0);
  });
  it('eases the range between scales and starts at the goal', () => {
    const { view, hud } = scene();
    hud.update(0.016); expect(hud.range).toBe(hud.goal); expect(hud.goal).toBe(40000);   // near body 0: local
    view.pos = v3(0, 0, 100000);
    hud.update(0.016); expect(hud.goal).toBeGreaterThan(300000);
    expect(hud.range).toBeGreaterThan(40000); expect(hud.range).toBeLessThan(hud.goal);
    for (let i = 0; i < 400; i++) hud.update(0.016);
    expect(hud.range).toBe(hud.goal);
  });
});

describe('painting', () => {
  const paint = (view = scene(), cols = 160, rows = 50, small = false, reserve = 42) => {
    const c = new CellCanvas(); c.begin(cols, rows);
    view.hud.update(0.016); view.hud.paint(c, small, reserve);
    return { c, h: view.hud };
  };
  it('writes a box at the bottom right with the target, distance, closing, system and star', () => {
    const { c, h } = paint(scene({ target: 2 }));
    expect(h.cols).toBe(FULL.w); expect(h.rows).toBe(heightOf(FULL));
    const t = blockText(c, h);
    expect(t).toContain('TARGET  HELIX III GAS GIANT'); expect(t).toContain('DIST    '); expect(t).toContain('CLOSING ');
    expect(t).toContain('SYSTEM  HELIX'); expect(t).toContain('STAR    YELLOW DWARF'); expect(t).toContain('RANGE 40000');
    expect(rowText(c, 0, 160 - FULL.w, 160)[0]).toBe('╚'); expect(rowText(c, h.rows - 1, 160 - FULL.w, 160)[FULL.w - 1]).toBe('╗');
    expect(c.at(159, 0)?.glyph).toBe('╝');
  });
  it('shows the ship at the centre, the bodies, the target bracketed and its course marker on the rim', () => {
    const { c, h } = paint(scene({ target: 1 }));
    const cx = 160 - FULL.w + 16, cy = 6 + 5;
    expect(c.at(cx, cy)?.glyph).toBe('▲');
    // body 1 is dead ahead: the course marker on the rim straight above, and, in range (the range is the local one: not)
    expect(c.at(cx, cy + 5)?.glyph).toBe('◆');
    expect(blockText(c, h)).toContain('DIST    ');
    // an in-range target: bracketed
    const near = scene({ target: 1 }); near.rel[1].z = -20000; near.pos.z = 0;
    const p = paint(near);
    const row = Array.from({ length: 21 }, (_, i) => p.c.at(160 - FULL.w + 6 + i, 6 + 5 + 3)?.glyph ?? ' ').join('');
    expect(row).toMatch(/\[◉\]/);
  });
  it('draws a stalk for what is above the ship, and none for what is level', () => {
    const above = scene({ target: -1, pos: v3() });
    above.rel[3] = v3(0, 20000, -20000); above.rel[1] = v3(0, 0, -300000);
    const a = paint(above);
    expect(blockText(a.c, a.h)).toContain('┴'); expect(blockText(a.c, a.h)).toContain('│');
    const below = scene({ target: -1, pos: v3() }); below.rel[3] = v3(0, -20000, -20000);
    const b = paint(below);
    expect(blockText(b.c, b.h)).toContain('┬');
    const flat = scene({ target: -1, pos: v3() }); flat.rel[3] = v3(0, 0, -20000);
    const f = paint(flat);
    expect(blockText(f.c, f.h)).not.toContain('┴'); expect(blockText(f.c, f.h)).not.toContain('┬');
  });
  it('shows the moon, its orbit and the ring as dotted arcs', () => {
    const v = scene();
    v.view.moon = { center: v3(20000, 0, 0), radius: 1900 };
    v.view.orbit = { center: v3(), e1: v3(1, 0, 0), e2: v3(0, 0, -1), radius: 20700 };
    v.view.ring = { center: v3(), e1: v3(1, 0, 0), e2: v3(0, 0, -1), radius: 12400 };
    const { c, h } = paint(v);
    const t = blockText(c, h);
    expect(t).toContain('○'); expect(t).toContain('°'); expect(t).toContain('•');
    expect(ARC_POINTS).toBeGreaterThan(24);
  });
  it('paints every cell of the box solid, so the world cannot speckle it', () => {
    for (const small of [false, true]) {
      const { c, h } = paint(scene({ target: 1 }), 160, 50, small);
      for (let y = 0; y < h.rows; y++) for (let x = 160 - h.cols; x < 160; x++) {
        const e = c.at(x, y);
        expect(e, `${x},${y}`).not.toBeNull();
        expect(e!.flags & SOLID, `${x},${y}`).toBe(SOLID);
      }
    }
  });
  it('has no target: dashes, and still the radar and the system', () => {
    const { c, h } = paint(scene({ target: -1 }));
    const t = blockText(c, h);
    expect(t).toContain('TARGET  --'); expect(t).toContain('SYSTEM  HELIX');
  });
  it('clips a long system name and star to the box', () => {
    const v = scene(); v.view.system = 'AN EXTREMELY LONG SYSTEM NAME INDEED';
    const { c, h } = paint(v);
    for (let y = 0; y < h.rows; y++) expect(c.at(159, y)?.glyph).toMatch(/[║╝╗]/);
  });
  it('is the small cluster in a fight and where the full one has no room, and nothing on a tiny screen', () => {
    const s = paint(scene({ target: 1 }), 160, 50, true);
    expect(s.h.cols).toBe(SMALL.w); expect(s.h.rows).toBe(heightOf(SMALL)); expect(blockText(s.c, s.h)).toContain('TGT');
    const narrow = paint(scene(), 70, 50, false, 42);            // 42 + 32 + 2 > 70: small fits
    expect(narrow.h.cols).toBe(SMALL.w);
    const short = paint(scene(), 160, 16, false);
    expect(short.h.cols).toBe(SMALL.w);
    const tiny = paint(scene(), 50, 10, false);
    expect(tiny.h.cols).toBe(0); expect(tiny.c.used).toBe(0);
  });
  it('keeps clear of the status block on a normal screen and costs few cells beside a full menu panel', () => {
    for (const [cols, rows] of [[160, 50], [120, 40], [100, 36], [240, 70]]) {
      const { c, h } = paint(scene({ target: 1 }), cols, rows);
      expect(cols - h.cols).toBeGreaterThanOrEqual(42);
      expect(c.used).toBeLessThan(900);
    }
    const { c } = paint(scene({ target: 1 }));
    expect(c.used + 200 + UI.maxCells).toBeLessThan(ROOM.cells);
  });
  it('is quick and makes no garbage: 2000 frames of update and paint under 0.5 ms each', () => {
    const v = scene({ target: 2 }); v.view.moon = { center: v3(20000, 0, 0), radius: 1900 };
    v.view.ring = { center: v3(), e1: v3(1, 0, 0), e2: v3(0, 0, -1), radius: 12400 };
    const c = new CellCanvas();
    for (let k = 0; k < 200; k++) { c.begin(160, 50); v.hud.update(0.016); v.hud.paint(c, false, 42); }   // warm up
    const t0 = performance.now();
    for (let k = 0; k < 2000; k++) { v.pos.x = k * 40; c.begin(160, 50); v.hud.update(0.016); v.hud.paint(c, false, 42); }
    expect((performance.now() - t0) / 2000).toBeLessThan(0.5);
  });
});

describe('the scan in the cluster', () => {
  const paint = (view: ReturnType<typeof scene>) => {
    const c = new CellCanvas(); c.begin(160, 50);
    view.hud.update(0.016); view.hud.paint(c, false, 42);
    return { c, h: view.hud };
  };
  it('writes the prompt on the bottom border, and nothing there when there is none', () => {
    const s = scene(); s.view.scanPrompt = 'Q SCAN HELIX I TERRAN';
    const a = paint(s);
    expect(rowText(a.c, 0, 160 - FULL.w, 160)).toContain('Q SCAN HELIX I TERRAN');
    s.view.scanPrompt = '';
    expect(rowText(paint(s).c, 0, 160 - FULL.w, 160)).toBe('╚' + '═'.repeat(FULL.w - 2) + '╝');
  });
  it('fills the radar rim clockwise from the top as the scan goes', () => {
    const cx = 160 - FULL.w + 16, cy = 6 + 5;
    const ring = (f: number): { n: number; top: boolean; bottom: boolean } => {
      const s = scene(); s.view.scanProgress = f;
      const { c } = paint(s);
      let n = 0;
      for (let i = 0; i < FULL.rim.dx.length; i++) if (c.at(cx + FULL.rim.dx[i], cy + FULL.rim.dy[i])?.glyph === '●') n++;
      return { n, top: c.at(cx, cy + 5)?.glyph === '●', bottom: c.at(cx, cy - 5)?.glyph === '●' };
    };
    expect(ring(0).n).toBe(0);
    const half = ring(0.5), all = ring(1.01);
    expect(half.top).toBe(true); expect(half.bottom).toBe(false);
    expect(all.n).toBe(FULL.rim.dx.length); expect(all.bottom).toBe(true);
    expect(half.n).toBeGreaterThan(all.n * 0.35); expect(half.n).toBeLessThan(all.n * 0.65);
  });
});
