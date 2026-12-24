import { describe, expect, it } from 'vitest';
import type { Built } from './hullKit';
import { FOE_SHAPES, foeLength } from './foeShapes';
import { FOES, FoeKind } from './foeTable';
import { Foes } from './foes';
import { v3 } from './math';
import { FOE_MAX_BOOST, foeBoost, shipBasis, sizeFoes } from './props';
import { camAxes, cellBox, floorCells } from './trafficSize';

const size = (m: Built) => [m.max[0] - m.min[0], m.max[1] - m.min[1], m.max[2] - m.min[2]];
const count = (m: Built, f: (r: number, g: number, b: number) => boolean) => { let n = 0; for (let i = 0; i < m.col.length; i += 9) if (f(m.col[i], m.col[i + 1], m.col[i + 2])) n++; return n; };

describe('hostile hulls', () => {
  it('one design for each of the eight kinds, each its own name', () => {
    expect(FOE_SHAPES.length).toBe(8);
    expect(FOE_SHAPES.map(s => s.name)).toEqual(FOES.slice(0, 8).map(f => f.name.toLowerCase()));
  });
  it('built about 100 long from many parts, no part dominating (not a block), within the triangle budget', () => {
    for (const s of FOE_SHAPES) {
      const [lx, ly, lz] = size(s.mesh);
      expect(lx, s.name).toBeGreaterThan(85); expect(lx, s.name).toBeLessThan(115);
      expect(s.mesh.parts, s.name).toBeGreaterThanOrEqual(12);
      expect(s.mesh.tris, s.name).toBeLessThanOrEqual(900);
      expect(s.mesh.biggest, s.name).toBeLessThan(0.4);
      expect(ly / lx, s.name).toBeLessThan(0.45);   // a ship, not a cube
      expect(lz, s.name).toBeGreaterThan(8);
    }
  });
  it('distinct silhouettes: span over length and height over length differ between kinds', () => {
    const sig = FOE_SHAPES.map(s => { const [x, y, z] = size(s.mesh); return [z / x, y / x]; });
    for (let a = 0; a < sig.length; a++) for (let b = a + 1; b < sig.length; b++) {
      const d = Math.hypot(sig[a][0] - sig[b][0], sig[a][1] - sig[b][1]);
      expect(d, `${FOE_SHAPES[a].name} vs ${FOE_SHAPES[b].name}`).toBeGreaterThan(0.025);
    }
    // the sniper is the thinnest lance, the gunship and the minelayer wide; a drone's blades sweep forward
    const span = (k: FoeKind) => sig[k][0];
    expect(span(FoeKind.Sniper)).toBeLessThan(span(FoeKind.Gunship));
    expect(span(FoeKind.Sniper)).toBeLessThan(span(FoeKind.Drone));
    expect(span(FoeKind.Gunship)).toBeGreaterThan(0.75);
    expect(size(FOE_SHAPES[FoeKind.Dreadnought].mesh)[1]).toBeGreaterThan(size(FOE_SHAPES[FoeKind.Drone].mesh)[1]);
  });
  it('livery stripes, glowing engines at the back, glowing accents; a cockpit of glass', () => {
    for (const s of FOE_SHAPES) {
      const m = s.mesh;
      expect(count(m, (r, g) => r < 0 && g >= 0), s.name).toBeGreaterThan(0);
      let back = 0;
      for (let i = 0; i < m.col.length; i += 9) if (m.col[i + 1] < 0) { back++; expect(m.pos[i], s.name).toBeLessThan(-25); }
      expect(back, s.name).toBeGreaterThan(0);
      expect(count(m, (r, g, b) => r >= 0 && g >= 0 && Math.max(r, g, b) > 1), s.name).toBeGreaterThan(0);
      expect(s.engine[0], s.name).toBeLessThan(-40); expect(s.nose[0], s.name).toBeGreaterThan(40);
      expect(foeLength(s)).toBeGreaterThan(0);
    }
    for (const k of [FoeKind.Drone, FoeKind.Gunship, FoeKind.Sniper, FoeKind.Tender]) expect(count(FOE_SHAPES[k].mesh, (r, g, b) => b > 0.3 && b < 0.5 && r < 0.2 && g < 0.3 && r >= 0 && g >= 0), FOE_SHAPES[k].name).toBeGreaterThan(0);
  });
});

describe('K2: hostiles keep the traffic\'s size floor and lean (props.ts sizeFoes)', () => {
  const ROWS = 62, TAN_Y = Math.tan(Math.PI / 6);
  const q = { x: 0, y: 0, z: 0, w: 1 };   // camera at the origin looking down -z, level
  /** One hostile of `kind` at `dist` straight ahead, flying across the view (side on, level: the old flat-bar view). */
  function one(kind: FoeKind, dist: number): Foes {
    const fs = new Foes(); fs.enabled = true;
    const i = fs.spawn(kind, 0, 0, -dist, 1, 0, 0);
    fs.look(v3()); fs.fade.fill(1);   // grown (a new one grows from nothing: L1)
    sizeFoes(fs, v3(), q, ROWS, TAN_Y, 0);
    expect(i).toBe(0);
    return fs;
  }
  it('within 25 km every kind is drawn at least at the floor (a patrol\'s, a hauler\'s for the dreadnought), from 1.5 km out', () => {
    const F = new Float64Array(9); camAxes(q, F);
    for (let k = 0; k < 8; k++) for (const dist of [1_500, 3_000, 10_000, 24_000]) {
      const fs = one(k as FoeKind, dist), sh = FOE_SHAPES[k], s = FOES[k].length / foeLength(sh) * foeBoost(fs, 0, FOES[k].length, dist, ROWS, TAN_Y);
      const Fv = v3(), U = v3(), R = v3();
      shipBasis(fs.fwd[0], 2, 0, 0, Fv, U, R, v3(), v3(), fs.bank[0] + fs.roll[0], fs.upv[0]);
      const box = cellBox(sh.mesh.min, sh.mesh.max, s, Fv, U, R, v3(0, 0, -dist), F, ROWS, TAN_Y, { w: 0, h: 0 }), fl = floorCells(dist, k === FoeKind.Dreadnought ? 1.7 : 1.15, { w: 0, h: 0 });
      // the floor is met unless a cap holds it (the hull would reach toward the camera, or the most a hull is blown up)
      const b = foeBoost(fs, 0, FOES[k].length, dist, ROWS, TAN_Y), capped = b >= Math.min(FOE_MAX_BOOST, 0.4 * 2 * dist / FOES[k].length) - 1e-3;
      expect(capped, `${sh.name} ${dist}`).toBe(false);
      if (!capped) expect(Math.max(box.w / fl.w, box.h / fl.h), `${sh.name} ${dist}`).toBeGreaterThanOrEqual(0.999);
    }
  });
  it('drawn at its true size where it is shot at (within 600), and leaned so its wings show seen side on', () => {
    for (let k = 0; k < 7; k++) {
      const fs = one(k as FoeKind, 400);
      expect(fs.boost[0], FOE_SHAPES[k].name).toBe(1);
      expect(Math.abs(fs.roll[0]), FOE_SHAPES[k].name).toBeGreaterThan(0.3);
    }
    const far = one(FoeKind.Gunship, 40_000);
    expect(far.boost[0]).toBe(0);   // beyond the floor's reach: the far rule (a speck)
  });
  it('sizes ten hostiles without making anything', () => {
    const fs = new Foes(); fs.enabled = true;
    for (let i = 0; i < 10; i++) fs.spawn((i % 8) as FoeKind, i * 300, 50, -800 - i * 900, 1, 0.1, 0);
    fs.look(v3());
    sizeFoes(fs, v3(), q, ROWS, TAN_Y, 0);
    const t0 = performance.now();
    for (let n = 0; n < 2000; n++) sizeFoes(fs, v3(), q, ROWS, TAN_Y, n * 0.016);
    expect((performance.now() - t0) / 2000).toBeLessThan(0.05);
  });
});
