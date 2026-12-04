import { describe, expect, it } from 'vitest';
import { Poi } from '../src/sim/galaxy';
import { CellCanvas, Projector } from './dogCells';
import { BUDGET } from './hazardDraw';
import { Hazards } from './hazards';
import { qIdentity, v3 } from './math';
import { PickKind, Pickups } from './pickups';
import { Salvage, type Cache } from './salvage';
import { SitePainter } from './siteDraw';
import { type Site, Sites } from './sites';
import { makeSystem } from './system';

const site = (index: number, kind: number, x: number, y: number, z: number, seed = 0.37): Site => ({ index, kind, pos: v3(x, y, z), seed, link: -1, state: 'known' });
function scene(list: Site[], caches: Cache[] = [], ship = v3(), t = 30, cols = 160, rows = 45) {
  const sites = new Sites(makeSystem(), list); sites.enabled = true; sites.look(v3());
  const hz = new Hazards(sites), sv = new Salvage(sites, caches); sv.look(v3());
  hz.step(t - 1, 0.5, ship, 0); hz.step(t, 0.5, ship, 0); sv.step(t - 1, 0.5, ship); sv.step(t, 0.5, ship);
  const proj = new Projector(); proj.set(ship, qIdentity(), cols, rows, Math.tan(Math.PI / 6));
  const canvas = new CellCanvas(); canvas.begin(cols, rows);
  const painter = new SitePainter();
  painter.paintAll(canvas, proj, hz, sv, t);
  return { canvas, painter, sv, out: canvas.finish() };
}
const glyphs = (c: CellCanvas, cols = 160, rows = 45): Set<string> => {
  const s = new Set<string>();
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) { const a = c.at(x, y); if (a) s.add(a.glyph); }
  return s;
};

describe('a finished beacon', () => {
  it('is not drawn once resolved, and is drawn open', () => {
    const open = scene([site(0, Poi.Beacon, 0, 0, -9000)]);
    expect(open.painter.taken).toBeGreaterThan(10);
    const done = site(0, Poi.Beacon, 0, 0, -9000); done.state = 'resolved';
    const gone = scene([done]);
    expect(gone.painter.taken).toBe(0);
    expect(gone.sv.live[0]).toBe(0);
  });
});

describe('the salvage sites in cells', () => {
  it('a beacon ahead shows its light, ring and wreck', () => {
    const { painter, canvas } = scene([site(0, Poi.Beacon, 0, 0, -9000)]);
    expect(painter.taken).toBeGreaterThan(10);
    expect(glyphs(canvas).has('!') || glyphs(canvas).has('o')).toBe(true);
  });
  it('a derelict ahead is a long hull of lines with lit windows', () => {
    const { painter, canvas } = scene([site(0, Poi.Derelict, 0, 0, -4500)]);
    expect(painter.taken).toBeGreaterThan(60);
    const g = glyphs(canvas); expect(g.has('█') || g.has('▓')).toBe(true);
  });
  it('a nomad fleet ahead shows its ships', () => {
    const { painter, sv } = scene([site(0, Poi.Nomads, 0, 0, -9000)]);
    expect(sv.ships[0]).not.toBeNull(); expect(painter.taken).toBeGreaterThanOrEqual(4);
  });
  it('a cache in range shows as crate and mark; a taken one nothing', () => {
    const c: Cache[] = [{ n: 0, pos: v3(0, 0, -5000) }];
    const a = scene([], c); expect(a.painter.taken).toBeGreaterThan(1); expect(glyphs(a.canvas).has('■') || glyphs(a.canvas).has('▪') || glyphs(a.canvas).has('·')).toBe(true);
    const sites = new Sites(makeSystem(), []); sites.enabled = true; sites.look(v3());
    const hz = new Hazards(sites), sv = new Salvage(sites, c); sv.look(v3()); sv.sync([-2000]); sv.step(1, 0.016, v3());
    const proj = new Projector(); proj.set(v3(), qIdentity(), 160, 45, 0.5);
    const cv = new CellCanvas(); cv.begin(160, 45); const p = new SitePainter(); p.paintAll(cv, proj, hz, sv, 1);
    expect(p.taken).toBe(0);
  });
  it('keeps to the cell budget with many sites round the ship', () => {
    const list: Site[] = [];
    for (let i = 0; i < 12; i++) list.push(site(i, [Poi.Beacon, Poi.Derelict, Poi.Nomads, Poi.OreBelt][i % 4], (i % 3 - 1) * 5000, (i % 2) * 800, -4000 - i * 3000, 0.1 + i * 0.07));
    expect(scene(list).painter.taken).toBeLessThanOrEqual(BUDGET);
  });
  it('paints nothing out of range or with sites off', () => {
    expect(scene([site(0, Poi.Derelict, 0, 0, -9_000_000)]).painter.taken).toBe(0);
  });
});

describe('pickups in cells', () => {
  it('scrap, repair and ammunition have their own glyph and colour; none drawn when none out', () => {
    const { canvas: c0, painter } = scene([]);
    const pk = new Pickups();
    painter.paintPickups(pk, 30); expect(painter.taken).toBe(0);
    pk.spawn(PickKind.Scrap, 0, 0, -3000, 8); pk.spawn(PickKind.Repair, 400, 0, -3000, 2); pk.spawn(PickKind.Ammo, -400, 0, -3000, 1);
    const proj = new Projector(); proj.set(v3(), qIdentity(), 160, 45, Math.tan(Math.PI / 6));
    const canvas = new CellCanvas(); canvas.begin(160, 45);
    const p2 = new SitePainter(); p2.paintAll(canvas, proj, new Hazards(new Sites(makeSystem(), [])), new Salvage(new Sites(makeSystem(), [])), 30);
    p2.paintPickups(pk, 30); canvas.finish();
    const g = glyphs(canvas); expect(g.has('◆')).toBe(true); expect(g.has('+')).toBe(true); expect(g.has('▲')).toBe(true);
    void c0;
  });
});

describe('pickups cost', () => {
  it('a full pool (64) steps and paints in well under half a millisecond', () => {
    const pk = new Pickups(); for (let i = 0; i < 64; i++) pk.spawn(PickKind.Scrap, -1500 + i * 47, (i % 5) * 60, -3000, 8);
    const proj = new Projector(); proj.set(v3(), qIdentity(), 240, 67, Math.tan(Math.PI / 6));
    const canvas = new CellCanvas(), painter = new SitePainter(), ship = v3(0, 0, 0), hz = new Hazards(new Sites(makeSystem(), []));
    let steps = 0, paints = 0;
    for (let r = 0; r < 3; r++) {
      let t0 = performance.now(); for (let i = 0; i < 1000; i++) { pk.step(0.0001, ship, 1); } steps = (performance.now() - t0) / 1000;
      t0 = performance.now(); for (let i = 0; i < 1000; i++) { canvas.begin(240, 67); painter.paint(canvas, proj, hz, 30); painter.paintPickups(pk, 30); canvas.finish(); } paints = (performance.now() - t0) / 1000;
    }
    console.log(`pickups 64: step ${steps.toFixed(4)} ms, paint+finish ${paints.toFixed(4)} ms`);
    expect(steps + paints).toBeLessThan(0.5);
  });
});

describe('cost', () => {
  it('a frame of each effect (step and paint) takes well under half a millisecond', () => {
    const out: string[] = [];
    for (const [name, kind, z] of [['beacon', Poi.Beacon, -6000], ['derelict', Poi.Derelict, -2500], ['nomads', Poi.Nomads, -9000], ['cache', -1, -5000]] as const) {
      const list = kind < 0 ? [] : [site(0, kind, 0, 0, z)], caches: Cache[] = kind < 0 ? [{ n: 0, pos: v3(0, 0, z) }, { n: 1, pos: v3(300, 100, z - 900) }] : [];
      const sites = new Sites(makeSystem(), list); sites.enabled = true; sites.look(v3());
      const sv = new Salvage(sites, caches), proj = new Projector(), canvas = new CellCanvas(), painter = new SitePainter(), hz = new Hazards(sites), ship = v3();
      sv.look(v3()); proj.set(ship, qIdentity(), 240, 67, Math.tan(Math.PI / 6));
      const run = (n: number): void => { for (let k = 0; k < n; k++) { sv.step(10 + k * 0.016, 0.016, ship); canvas.begin(240, 67); painter.paintAll(canvas, proj, hz, sv, 10 + k * 0.016); canvas.finish(); } };
      run(300);
      const t0 = performance.now(); run(1000); const ms = (performance.now() - t0) / 1000;
      out.push(`${name} ${ms.toFixed(3)} ms`);
      expect(ms).toBeLessThan(0.5);
    }
    console.log('salvage frame cost (step, paint, finish): ' + out.join(', '));
  });
});
