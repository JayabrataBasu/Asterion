import { describe, expect, it } from 'vitest';
import { CHARSET } from '../src/gfx/atlas';
import { Poi } from '../src/sim/galaxy';
import { CellCanvas, Projector } from './dogCells';
import { BUDGET } from './hazardDraw';
import { Hazards } from './hazards';
import { LargePainter } from './largeDraw';
import { Large, MEGA_R, megaPieces, megaPoint } from './largeSites';
import { qIdentity, v3 } from './math';
import { Salvage } from './salvage';
import { type Site, Sites } from './sites';
import { makeSystem } from './system';

const site = (index: number, kind: number, x: number, y: number, z: number, seed = 0.37): Site => ({ index, kind, pos: v3(x, y, z), seed, link: 3, state: 'known' });
function scene(list: Site[], ship = v3(), t = 30, cols = 240, rows = 67) {
  const sites = new Sites(makeSystem(), list); sites.enabled = true; sites.look(v3());
  const hz = new Hazards(sites), sv = new Salvage(sites), lg = new Large(sites);
  lg.step(0.016, ship);
  const proj = new Projector(); proj.set(ship, qIdentity(), cols, rows, Math.tan(Math.PI / 6));
  const canvas = new CellCanvas(); canvas.begin(cols, rows);
  const painter = new LargePainter();
  painter.paintAll(canvas, proj, hz, sv, t);
  painter.paintLarge(lg, t);
  const glyphs = new Set<string>();
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) { const a = canvas.at(x, y); if (a) glyphs.add(a.glyph); }
  return { painter, glyphs, lg, sites, hz, sv, proj, canvas };
}

describe('the large sites in cells', () => {
  it('a wormhole ahead is a swirl of arms round a bright eye, seen from far', () => {
    const near = scene([site(0, Poi.Wormhole, 0, 0, -60_000)]);
    expect(near.painter.taken).toBeGreaterThan(100);
    expect(near.glyphs.has('@') || near.glyphs.has('O')).toBe(true);
    const far = scene([site(0, Poi.Wormhole, 0, 0, -300_000)]);
    expect(far.lg.live[0]).toBe(1);
    expect(far.painter.taken).toBeGreaterThan(20);
  });
  it('a megastructure is a long arc across the view, near and from far', () => {
    const seed = 0.31, p = megaPieces(seed), o = v3();
    megaPoint(seed, (p[0] + p[1]) / 2, 0, 0, o);
    // the ship 400 000 off, the ring ahead
    const far = scene([site(0, Poi.Mega, 0, 0, -400_000, seed)]);
    expect(far.painter.taken).toBeGreaterThan(100);
    expect(far.glyphs.has('=') || far.glyphs.has('-')).toBe(true);
    // beside its arc: it runs across the screen
    const ship = v3(o.x, o.y + 3000, o.z);
    const near = scene([site(0, Poi.Mega, 0, 0, 0, seed)], ship);
    expect(near.painter.taken).toBeGreaterThan(30);   // the view's own share of it (the camera looks along -z)
    expect(Math.hypot(o.x, o.y, o.z)).toBeCloseTo(MEGA_R, 0);
  });
  it('uses only glyphs of the atlas and keeps to the budget', () => {
    const { glyphs } = scene([site(0, Poi.Wormhole, 0, 0, -40_000), site(1, Poi.Mega, 30_000, 0, -200_000, 0.6)]);
    for (const g of glyphs) expect(CHARSET.includes(g), g).toBe(true);
    const many: Site[] = [];
    for (let i = 0; i < 8; i++) many.push(site(i, i & 1 ? Poi.Mega : Poi.Wormhole, (i - 4) * 20_000, 0, -30_000 - i * 10_000, 0.1 + i * 0.1));
    expect(scene(many).painter.taken).toBeLessThanOrEqual(BUDGET);
  });
  it('paints nothing out of range or with the sites off', () => {
    expect(scene([site(0, Poi.Wormhole, 0, 0, -9_000_000)]).painter.taken).toBe(0);
    const sites = new Sites(makeSystem(), [site(0, Poi.Mega, 0, 0, -50_000)]); sites.look(v3());
    const lg = new Large(sites); lg.step(0.016, v3());
    const proj = new Projector(); proj.set(v3(), qIdentity(), 240, 67, 0.5);
    const c = new CellCanvas(); c.begin(240, 67); const p = new LargePainter();
    p.paintAll(c, proj, new Hazards(sites), new Salvage(sites), 1); p.paintLarge(lg, 1);
    expect(p.taken).toBe(0);
  });
  it('costs little a frame (step and paint, 240 x 67)', () => {
    const cases: [string, Site[], ReturnType<typeof v3>][] = [
      ['wormhole', [site(0, Poi.Wormhole, 0, 0, -30_000)], v3()],
      ['mega', [site(0, Poi.Mega, 0, 0, -100_000, 0.31)], v3()],
    ];
    for (const [name, list, ship] of cases) {
      const s = scene(list, ship);
      const t0 = performance.now(), N = 200;
      for (let k = 0; k < N; k++) {
        s.lg.step(0.016, ship);
        s.canvas.begin(240, 67); s.painter.paintAll(s.canvas, s.proj, s.hz, s.sv, k * 0.016); s.painter.paintLarge(s.lg, k * 0.016); s.canvas.finish();
      }
      const ms = (performance.now() - t0) / N;
      console.log(`${name}: ${ms.toFixed(3)} ms a frame, ${s.painter.taken} cells`);
      expect(ms, name).toBeLessThan(0.5);
    }
  });
});
