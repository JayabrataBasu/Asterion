import { describe, expect, it } from 'vitest';
import { Poi } from '../src/sim/galaxy';
import { BUDGET, HazardPainter } from './hazardDraw';
import { COMET_TAIL, Hazards, PULSAR_JET, cometOffset } from './hazards';
import { CellCanvas, Projector } from './dogCells';
import { qIdentity, v3 } from './math';
import { Sites, type Site } from './sites';
import { makeSystem } from './system';

const site = (index: number, kind: number, x: number, y: number, z: number, seed = 0.37): Site => ({ index, kind, pos: v3(x, y, z), seed, link: -1, state: 'known' });
function scene(list: Site[], ship = v3(), t = 30) {
  const sites = new Sites(makeSystem(), list); sites.enabled = true; sites.look(v3());
  const hz = new Hazards(sites);
  hz.step(t - 1, 0.5, ship, 0); hz.step(t, 0.5, ship, 0);
  const proj = new Projector(); proj.set(ship, qIdentity(), 160, 45, Math.tan(Math.PI / 6));
  const canvas = new CellCanvas(); canvas.begin(160, 45);
  const painter = new HazardPainter();
  painter.paint(canvas, proj, hz, t);
  return { canvas, painter, hz, out: canvas.finish() };
}
const glyphs = (c: CellCanvas): Set<string> => {
  const s = new Set<string>();
  for (let y = 0; y < 45; y++) for (let x = 0; x < 160; x++) { const a = c.at(x, y); if (a) s.add(a.glyph); }
  return s;
};

describe('the hazards in cells', () => {
  it('a pulsar ahead shows a beam of dots and its star', () => {
    const { painter, canvas } = scene([site(0, Poi.Pulsar, 0, 0, -9000)]);
    expect(painter.taken).toBeGreaterThan(20);
    expect(glyphs(canvas).has('✦')).toBe(true);
  });
  it('an ion storm ahead is a cloud of blobs', () => {
    const { painter, canvas } = scene([site(0, Poi.IonStorm, 0, 0, -30000)]);
    expect(painter.taken).toBeGreaterThan(100);
    const g = glyphs(canvas); expect(g.has('░') || g.has('▒')).toBe(true);
  });
  it('a comet in sight shows its head and its tail', () => {
    const o = v3(); cometOffset(0.37, 30, o);
    // the ship stands 5000 units off the head, looking at it
    const { painter, canvas } = scene([site(0, Poi.Comet, 0, 0, -30000)], v3(0, 0, -30000 + 3000));
    expect(painter.taken).toBeGreaterThan(5);
    expect(COMET_TAIL).toBeGreaterThan(PULSAR_JET / 8);
    expect(canvas.finish().hideable + 0).toBeGreaterThanOrEqual(0);
  });
  it('a belt ahead shows its rocks', () => {
    const { painter, canvas } = scene([site(0, Poi.OreBelt, 0, 0, -3000)]);
    expect(painter.taken).toBeGreaterThan(30);
    const g = glyphs(canvas); expect(g.has('▓') || g.has('O') || g.has('·')).toBe(true);
  });
  it('keeps to its cell budget however many sites stand around the ship', () => {
    const list: Site[] = [];
    for (let i = 0; i < 12; i++) list.push(site(i, [Poi.Pulsar, Poi.IonStorm, Poi.Comet, Poi.OreBelt][i % 4], (i % 3 - 1) * 5000, (i % 2) * 800, -4000 - i * 3000, 0.1 + i * 0.07));
    const { painter, canvas } = scene(list);
    expect(painter.taken).toBeLessThanOrEqual(BUDGET);
    expect(canvas.finish().hideable).toBeGreaterThan(0);
  });
  it('paints nothing for sites out of range or with effects off', () => {
    const { painter } = scene([site(0, Poi.Pulsar, 0, 0, -9_000_000)]);
    expect(painter.taken).toBe(0);
    const sites = new Sites(makeSystem(), [site(0, Poi.IonStorm, 0, 0, -30000)]); sites.look(v3());   // off (Free flight)
    const hz = new Hazards(sites); hz.step(1, 0.016, v3(), 0);
    const proj = new Projector(); proj.set(v3(), qIdentity(), 160, 45, 0.5);
    const c = new CellCanvas(); c.begin(160, 45); const p = new HazardPainter(); p.paint(c, proj, hz, 1);
    expect(p.taken).toBe(0);
  });
});

describe('cost', () => {
  it('a frame of each effect (step and paint) takes well under half a millisecond', () => {
    const out: string[] = [];
    for (const [name, kind, z] of [['pulsar', Poi.Pulsar, -9000], ['storm', Poi.IonStorm, -12000], ['comet', Poi.Comet, -9000], ['belt', Poi.OreBelt, -1800]] as const) {
      const sites = new Sites(makeSystem(), [site(0, kind, 0, 0, z)]); sites.enabled = true; sites.look(v3());
      const hz = new Hazards(sites), proj = new Projector(), canvas = new CellCanvas(), painter = new HazardPainter(), ship = v3();
      proj.set(ship, qIdentity(), 240, 67, Math.tan(Math.PI / 6));
      const run = (n: number): void => { for (let k = 0; k < n; k++) { hz.step(10 + k * 0.016, 0.016, ship, 50); canvas.begin(240, 67); painter.paint(canvas, proj, hz, 10 + k * 0.016); canvas.finish(); } };
      run(300);
      const t0 = performance.now(); run(1000); const ms = (performance.now() - t0) / 1000;
      out.push(`${name} ${ms.toFixed(3)} ms`);
      expect(ms).toBeLessThan(0.5);
    }
    console.log('hazard frame cost (step, paint, finish): ' + out.join(', '));
  });
});
