import { describe, expect, it } from 'vitest';
import type { Built } from './hullKit';
import { FOE_SHAPES, foeLength } from './foeShapes';
import { FOES, FoeKind } from './foeTable';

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
