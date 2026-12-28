import { Traffic } from './traffic';
import { describe, expect, it } from 'vitest';
import { CellCanvas, SOLID } from './dogCells';
import { ROOM } from './dogTypes';
import { UI } from './uiPanel';
import { type Quat, type Vec3, v3 } from './math';
import {
  ARC_POINTS, FULL, MAX_STALK, NavHud, type NavView, SMALL, closing, heightOf, metricWidth, newNavView, niceRange, onDisc, rangeFor, rimCells,
  stalkOf, toRadar,
} from './navHud';
import { MARGIN } from './flightHud';
import { Neutrals } from './radarKinds';

const Q0: Quat = { x: 0, y: 0, z: 0, w: 1 };
const S = Math.SQRT1_2;
const plotOf = (dx: number, dy: number, dz: number, q: Quat = Q0) => toRadar({ x: 0, y: 0, h: 0 }, dx, dy, dz, q);

describe('range', () => {
  it('rounds up to 1, 1.5, 2, 3, 4, 5, 7 times a power of ten', () => {
    expect([1, 27600, 31000, 440000, 5, 0, -3, 70001].map(niceRange)).toEqual([1, 30000, 40000, 500000, 5, 1, 1, 100000]);
  });
  it('is local near the active body, the system the far side of it, and follows a target', () => {
    const r = 6900, local = niceRange(5 * r), r2 = 100;
    expect(rangeFor(r * 1.5, r, 400000, -1)).toBe(local);
    expect(rangeFor(r * 1.5, r, 400000, 300000)).toBe(local);              // near the body, local even with a target
    expect(rangeFor(r * 20, r, 400000, -1)).toBe(500000);                   // cruise, no target: the whole system
    expect(rangeFor(r * 20, r, 400000, 100000)).toBe(150000);               // target: it closes in with the target
    expect(rangeFor(r * 20, r, 400000, 2000)).toBe(local);                  // never under the local range
    expect(rangeFor(r2 * 20, r2, 400000, -1, 3000)).toBe(5000);               // a fight, no target: a combat radar
    expect(rangeFor(r2 * 20, r2, 400000, -1, 100)).toBe(3000);
    expect(rangeFor(r * 20, r, 400000, -1, 900)).toBe(3000);                // not floored by a planet's local range
    expect(rangeFor(r * 1.5, r, 400000, -1, 900)).toBe(3000);               // nor near it, with the hostile well inside it
    expect(rangeFor(r * 1.5, r, 400000, -1, 90000)).toBe(local);            // a far one does not shrink the local view
    expect(rangeFor(r2 * 20, r2, 400000, 100000, 3000)).toBe(150000);         // a target still decides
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
  view.labels = ['TERRAN', 'RINGED', 'GAS GIANT', 'ICE'];
  Object.assign(view, { pos: v3(0, 0, 12000), q: { ...Q0 }, vel: v3(0, 0, -50), active: 0, target: -1 }, over);
  const hud = new NavHud(view);
  return { view, hud, rel, pos: view.pos as Vec3 };
}
const rowText = (c: CellCanvas, y: number, x0: number, x1: number): string => {
  let s = ''; for (let x = x0; x < x1; x++) s += c.at(x, y)?.glyph ?? ' '; return s;
};
const blockText = (c: CellCanvas, h: NavHud): string => {
  const out: string[] = [];
  for (let y = h.rows - 1; y >= 0; y--) out.push(rowText(c, y, h.x, h.x + h.cols - MARGIN));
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
  it('doubles or halves the range by the keys\' steps, within bounds, and says so', () => {
    const { view, hud } = scene();
    hud.update(0.016); const auto = hud.goal;
    expect(hud.zoomBy(1)).toBe(true); hud.update(0.016); expect(hud.goal).toBe(niceRange(auto * 2));
    expect(hud.zoomBy(-1)).toBe(true); expect(hud.zoomBy(-1)).toBe(true); hud.update(0.016); expect(hud.goal).toBe(niceRange(auto / 2));
    for (let i = 0; i < 6; i++) hud.zoomBy(-1);
    expect(hud.zoomBy(-1)).toBe(false); expect(view.zoom).toBe(-3);
    const c = new CellCanvas(); c.begin(160, 50); hud.update(0.016); hud.paint(c, false, 42);
    expect(rowText(c, hud.rows - 1, hud.x, hud.x + FULL.w)).toContain('SET');
    view.zoom = 0; c.begin(160, 50); hud.update(0.016); hud.paint(c, false, 42);
    expect(rowText(c, hud.rows - 1, hud.x, hud.x + FULL.w)).toContain('AUTO');
  });
});

describe('painting', () => {
  const paint = (view = scene(), cols = 160, rows = 50, small = false, reserve = 42) => {
    const c = new CellCanvas(); c.begin(cols, rows);
    view.hud.update(0.016); view.hud.paint(c, small, reserve);
    return { c, h: view.hud };
  };
  const centre = (h: NavHud, legend = false) => ({ cx: h.x + (FULL.w >> 1), cy: FULL.text + (legend ? 1 : 0) + 1 + FULL.ry });
  it('writes a box at the bottom right, a column in from the edge, with the target in labelled lines', () => {
    const { c, h } = paint(scene({ target: 2 }));
    expect(h.cols).toBe(FULL.w + MARGIN); expect(h.rows).toBe(heightOf(FULL)); expect(h.x).toBe(160 - FULL.w - MARGIN);
    const t = blockText(c, h);
    expect(t).toContain('TARGET  ◉ HELIX III GAS GIANT'.replace('◉', '●')); expect(t).toContain('TYPE    GAS GIANT'); expect(t).toContain('DIST    ');
    expect(t).toContain('CLOSING '); expect(t).toContain('BEARING '); expect(t).toContain('HELIX - YELLOW DWARF'); expect(t).toContain('RANGE 40k AUTO');
    expect(t).toContain('[ ] SCALE  V LEGEND');
    expect(rowText(c, 0, h.x, h.x + FULL.w)[0]).toBe('╚'); expect(c.at(160 - 1 - MARGIN, 0)?.glyph).toBe('╝');
    expect(c.at(159, 0)).toBeNull(); expect(c.at(h.x - 1, 0)).toBeNull();
  });
  it('shows the ship at the centre, the cone, both rings with their distance, and the bodies by kind', () => {
    const { c, h } = paint(scene({ target: -1 }));
    const { cx, cy } = centre(h);
    expect(c.at(cx, cy)?.glyph).toBe('▲');
    const t = blockText(c, h);
    expect(t).toContain('40k'); expect(t).toContain('20k');               // the rim, and the ring half way
    expect(t).toMatch(/[╱╲]/);                                           // the cone
    expect(c.at(cx, cy - FULL.ry)?.glyph).toMatch(/[0-9]|k/);             // the rim label sits on the rim's bottom
  });
  it('puts an off-radar target on the rim as an arrow with its distance, and brackets one in range', () => {
    const { c, h } = paint(scene({ target: 1 }));
    const { cx, cy } = centre(h);
    // body 1 is dead ahead and past the local range: an arrow straight above, the distance beside it
    expect(c.at(cx, cy + FULL.ry)?.glyph).toBe('▲');
    expect(rowText(c, cy + FULL.ry, cx + 2, cx + 8)).toMatch(/^205k/);
    expect(blockText(c, h)).toContain('DIST    205k');
    const near = scene({ target: 1 }); near.rel[1].z = -20000; near.pos.z = 0;
    const p = paint(near);
    const row = rowText(p.c, cy + Math.round(0.5 * FULL.ry), cx - 3, cx + 4);   // half the 40k range ahead
    expect(row).toMatch(/\[◉\]/);
  });
  it('points the arrow to a target on the left and says the bearing', () => {
    const v = scene({ target: 1, pos: v3() }); v.rel[1] = v3(-300000, 0, 0);
    const { c, h } = paint(v);
    const { cx, cy } = centre(h);
    expect(c.at(cx - FULL.rx, cy)?.glyph).toBe('◀');
    expect(blockText(c, h)).toMatch(/BEARING ◀ 90°/);
  });
  it('draws a stalk for what is above the ship, longer when higher, dimmer when farther, and none for what is level', () => {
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
    expect(stalkOf(20, 100, 6)).toBeLessThan(stalkOf(40, 100, 6)); expect(stalkOf(1e9, 100, 6)).toBe(MAX_STALK);
    // nearer the ship, brighter
    const k = (dist: number) => { const v = scene({ target: -1, pos: v3() }); v.rel[3] = v3(0, 20000, -dist); const p = paint(v); let kk = 0; for (let y = 0; y < p.h.rows; y++) for (let x = p.h.x; x < p.h.x + FULL.w; x++) if (p.c.at(x, y)?.glyph === '┴') kk = p.c.at(x, y)!.pri; return kk; };
    expect(k(10000)).toBeGreaterThan(0);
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
  it('shows the star and the neutral ships with their own glyphs', () => {
    const v = scene({ target: -1, pos: v3() }); v.view.sun = v3(0, 0, -20000);
    const n = new Neutrals(); n.set(0, 15000, 0, 0); n.set(1, -15000, 0, -5000); v.view.neutral = n;
    const { c, h } = paint(v);
    const t = blockText(c, h);
    expect(t).toContain('★'); expect((t.match(/∙/g) ?? []).length).toBe(2);
  });
  it('writes the legend line only when it is on, and the radar moves up a row for it', () => {
    const off = paint(scene({ target: -1 })), on = paint(scene({ target: -1, legend: true }));
    expect(off.h.legendShown).toBe(false); expect(on.h.legendShown).toBe(true);
    expect(on.h.rows).toBe(off.h.rows + 1); expect(on.h.rows).toBe(heightOf(FULL, true));
    expect(blockText(on.c, on.h)).toContain('●world ○moon ╬dock ✦risk □loot ◇lore @gate');
    expect(blockText(off.c, off.h)).not.toContain('●world');
    expect(on.c.at(centre(on.h, true).cx, centre(on.h, true).cy)?.glyph).toBe('▲');
    const short = paint(scene({ legend: true }), 160, heightOf(FULL));   // no room for the extra row: no legend
    expect(short.h.legendShown).toBe(false); expect(short.h.rows).toBe(heightOf(FULL));
  });
  it('paints every cell of the box solid, so the world cannot speckle it', () => {
    for (const small of [false, true]) for (const legend of [false, true]) {
      const { c, h } = paint(scene({ target: 1, legend }), 160, 50, small);
      for (let y = 0; y < h.rows; y++) for (let x = h.x; x < h.x + h.cols - MARGIN; x++) {
        const e = c.at(x, y);
        expect(e, `${x},${y}`).not.toBeNull();
        expect(e!.flags & SOLID, `${x},${y}`).toBe(SOLID);
      }
    }
  });
  it('has no target: dashes, and still the radar and the system', () => {
    const { c, h } = paint(scene({ target: -1 }));
    const t = blockText(c, h);
    expect(t).toContain('TARGET  --'); expect(t).toContain('HELIX - YELLOW DWARF');
  });
  it('clips a long system name, target name and scan line to the box', () => {
    const v = scene({ target: 1 }); v.view.system = 'AN EXTREMELY LONG SYSTEM NAME INDEED'; v.view.names = ['A', 'AN EXTREMELY LONG BODY NAME THAT GOES ON'];
    v.view.scanPrompt = 'Q SCAN AN EXTREMELY LONG BODY NAME THAT GOES ON';
    const { c, h } = paint(v);
    for (let y = 0; y < h.rows; y++) { expect(c.at(h.x + FULL.w - 1, y)?.glyph).toMatch(/[║╝╗]/); expect(c.at(h.x + FULL.w, y)).toBeNull(); }
  });
  it('is the small cluster in a fight and where the full one has no room, and nothing on a tiny screen', () => {
    const s = paint(scene({ target: 1 }), 160, 50, true);
    expect(s.h.cols).toBe(SMALL.w + MARGIN); expect(s.h.rows).toBe(heightOf(SMALL)); expect(blockText(s.c, s.h)).toContain('TGT');
    expect(blockText(s.c, s.h)).toMatch(/DIST \d+\S* [▲▶▼◀╱╲]/);                 // its distance and a bearing arrow
    const narrow = paint(scene(), 90, 50, false, 42);            // 42 + 46 + 3 > 90: small fits
    expect(narrow.h.cols).toBe(SMALL.w + MARGIN);
    const short = paint(scene(), 160, 18, false);
    expect(short.h.cols).toBe(SMALL.w + MARGIN);
    const tiny = paint(scene(), 50, 10, false);
    expect(tiny.h.cols).toBe(0); expect(tiny.c.used).toBe(0);
  });
  it('keeps clear of the status block on a normal screen and costs few cells beside a full menu panel', () => {
    for (const [cols, rows] of [[160, 50], [120, 40], [100, 36], [240, 70]]) {
      const { c, h } = paint(scene({ target: 1, legend: true }), cols, rows);
      expect(h.x).toBeGreaterThanOrEqual(42);
      expect(c.used).toBeLessThan(1200);
    }
    const { c } = paint(scene({ target: 1, legend: true }));
    expect(c.used + 200 + UI.maxCells).toBeLessThan(ROOM.cells);
  });
  it('is quick and makes no garbage: 2000 frames of update and paint under 0.5 ms each', () => {
    const v = scene({ target: 2, legend: true }); v.view.moon = { center: v3(20000, 0, 0), radius: 1900 };
    v.view.ring = { center: v3(), e1: v3(1, 0, 0), e2: v3(0, 0, -1), radius: 12400 };
    v.view.sun = v3(0, 0, -50000); v.view.neutral = new Neutrals(); for (let i = 0; i < 12; i++) v.view.neutral.set(i, i * 3000, 0, -i * 2000);
    const c = new CellCanvas();
    for (let k = 0; k < 200; k++) { c.begin(160, 50); v.hud.update(0.016); v.hud.paint(c, false, 42); }   // warm up
    const t0 = performance.now();
    for (let k = 0; k < 2000; k++) { v.pos.x = k * 40; c.begin(160, 50); v.hud.update(0.016); v.hud.paint(c, false, 42); }
    expect((performance.now() - t0) / 2000).toBeLessThan(0.5);
    expect(metricWidth(12300)).toBe(3); expect(metricWidth(1234)).toBe(4); expect(metricWidth(7)).toBe(1); expect(metricWidth(1.5e6)).toBe(4);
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
    expect(rowText(a.c, 0, a.h.x, a.h.x + FULL.w)).toContain('Q SCAN HELIX I TERRAN');
    s.view.scanPrompt = '';
    const b = paint(s);
    expect(rowText(b.c, 0, b.h.x, b.h.x + FULL.w)).toBe('╚' + '═'.repeat(FULL.w - 2) + '╝');
  });
  it('says TRAFFIC and how many ships are in range on the bottom border, right side, only when there are some (M5d H1)', () => {
    const s = scene(), tr = new Traffic(); tr.enabled = true; tr.shown = 5; s.view.traffic = tr;
    const a = paint(s);
    expect(rowText(a.c, 0, a.h.x, a.h.x + FULL.w)).toContain('TRAFFIC 5');
    tr.shown = 0;
    expect(rowText(paint(s).c, 0, a.h.x, a.h.x + FULL.w)).not.toContain('TRAFFIC');
    tr.shown = 3; s.view.scanPrompt = 'Q SCAN AN EXTREMELY LONG BODY NAME THAT GOES ON';
    const b = rowText(paint(s).c, 0, a.h.x, a.h.x + FULL.w);
    expect(b).toContain('TRAFFIC 3'); expect(b.length).toBe(FULL.w);
  });
  it('fills the radar rim clockwise from the top as the scan goes', () => {
    const ring = (f: number): { n: number; top: boolean; bottom: boolean } => {
      const s = scene(); s.view.scanProgress = f;
      const { c, h } = paint(s);
      const cx = h.x + (FULL.w >> 1), cy = FULL.text + 1 + FULL.ry;
      let n = 0;
      for (let i = 0; i < FULL.rim.dx.length; i++) if (c.at(cx + FULL.rim.dx[i], cy + FULL.rim.dy[i])?.glyph === '●') n++;
      return { n, top: c.at(cx, cy + FULL.ry)?.glyph === '●', bottom: c.at(cx, cy - FULL.ry)?.glyph === '●' };
    };
    const base = ring(0).n;   // bodies past the range stand on the rim as dim dots
    const half = ring(0.5), all = ring(1.01);
    half.n -= base; all.n -= base;
    expect(half.top).toBe(true); expect(half.bottom).toBe(false);
    expect(all.n).toBeGreaterThan(FULL.rim.dx.length - 12); expect(all.bottom).toBe(true);
    expect(half.n).toBeGreaterThan(all.n * 0.35); expect(half.n).toBeLessThan(all.n * 0.65);
  });
});
