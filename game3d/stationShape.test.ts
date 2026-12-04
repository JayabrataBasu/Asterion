import { describe, expect, it } from 'vitest';
import { HULL_MARGIN, SHAPES, shapeOf } from './stationShape';
import { DOCK_SIT, KEEP_OUT, LAUNCH_OUT, StationType } from './stations';

describe('station hulls', () => {
  it('the Depot is a cuboctahedron: 12 corners, 6 squares and 8 triangles, 24 edges each between two faces', () => {
    const s = shapeOf(StationType.Depot);
    expect(s.verts.length / 3).toBe(12);
    expect(s.faces.filter(f => f.v.length === 4).length).toBe(6);
    expect(s.faces.filter(f => f.v.length === 3).length).toBe(8);
    expect(s.edges.length / 4).toBe(24);
    for (let e = 0; e < s.edges.length; e += 4) expect(s.edges[e + 3]).toBeGreaterThanOrEqual(0);
    // all edges the same length (a uniform solid)
    const L = (e: number) => Math.hypot(s.verts[s.edges[e] * 3] - s.verts[s.edges[e + 1] * 3], s.verts[s.edges[e] * 3 + 1] - s.verts[s.edges[e + 1] * 3 + 1], s.verts[s.edges[e] * 3 + 2] - s.verts[s.edges[e + 1] * 3 + 2]);
    for (let e = 0; e < s.edges.length; e += 4) expect(L(e)).toBeCloseTo(L(0), 6);
  });
  it('every hull stays inside the keep-out sphere; the poses are outside it', () => {
    for (const s of SHAPES) {
      expect(s.reach, `type ${s.type}`).toBeLessThanOrEqual(HULL_MARGIN);
      expect(s.reach).toBeGreaterThan(1_200);
      expect(s.slot.x).toBeLessThan(DOCK_SIT);
    }
    expect(LAUNCH_OUT).toBeGreaterThan(KEEP_OUT);
  });
  it('faces are flat, their normals point out, and every closed solid\'s edges join two faces', () => {
    for (const s of SHAPES) {
      for (const f of s.faces) {
        expect(Math.hypot(f.nx, f.ny, f.nz)).toBeCloseTo(1, 6);
        for (const k of f.v) {
          const d = (s.verts[k * 3] - f.cx) * f.nx + (s.verts[k * 3 + 1] - f.cy) * f.ny + (s.verts[k * 3 + 2] - f.cz) * f.nz;
          expect(Math.abs(d), `type ${s.type}`).toBeLessThan(1e-6);
        }
      }
      for (let e = 0; e < s.edges.length; e += 4) expect(s.edges[e + 3], `type ${s.type} edge ${e / 4}`).toBeGreaterThanOrEqual(0);
    }
  });
  it('the slot is a rectangle on the bay face (+x), inside it, wider than tall', () => {
    for (const s of SHAPES) {
      const f = s.faces[s.slot.face];
      expect(f.nx).toBeCloseTo(1, 6);
      expect(f.cx).toBeCloseTo(s.slot.x, 6);
      expect(s.slot.hz).toBeGreaterThan(s.slot.hy * 2);
    }
  });
  it('three silhouettes: faces, spikes and bulk differ', () => {
    const [d, a, b] = SHAPES;
    expect(d.segs.length).toBe(0);
    expect(a.segs.length / 6).toBeGreaterThanOrEqual(16);   // spikes and barrels
    expect(b.tanks.length / 4).toBe(1);
    expect(new Set(SHAPES.map(s => s.faces.length)).size).toBe(3);
    // the black market is lopsided: its corners' mean is off the centre
    let mx = 0, my = 0, mz = 0; const n = b.verts.length / 3;
    for (let i = 0; i < n; i++) { mx += b.verts[i * 3]; my += b.verts[i * 3 + 1]; mz += b.verts[i * 3 + 2]; }
    expect(Math.hypot(mx / n, my / n, mz / n)).toBeGreaterThan(50);
  });
});
