import { describe, expect, it } from 'vitest';
import type { Built } from './hullKit';
import { NOMINAL, SHIP_SHAPES, VARIANTS, shipShape, variantOf } from './shipShapes';
import { Role } from './traffic';

const size = (m: Built) => [m.max[0] - m.min[0], m.max[1] - m.min[1], m.max[2] - m.min[2]];
const count = (m: Built, f: (r: number, g: number, b: number) => boolean) => { let n = 0; for (let i = 0; i < m.col.length; i += 9) if (f(m.col[i], m.col[i + 1], m.col[i + 2])) n++; return n; };

describe('ambient ship hulls', () => {
  it('two variants for each of the four roles, each its own name', () => {
    expect(SHIP_SHAPES.length).toBe(4);
    for (const r of SHIP_SHAPES) expect(r.length).toBe(VARIANTS);
    expect(new Set(SHIP_SHAPES.flat().map(s => s.name)).size).toBe(8);
  });
  it('built about the nominal length along x (drawn at the role\'s length), from many parts within the triangle budget', () => {
    for (const s of SHIP_SHAPES.flat()) {
      const [lx] = size(s.mesh);
      expect(lx, s.name).toBeGreaterThan(NOMINAL * 0.6); expect(lx, s.name).toBeLessThan(NOMINAL * 1.1);
      expect(s.mesh.parts, s.name).toBeGreaterThanOrEqual(12);
      expect(s.mesh.tris, s.name).toBeLessThanOrEqual(700);
      expect(s.mesh.biggest, s.name).toBeLessThan(0.45);
    }
  });
  it('proportions per role: haulers long, shuttles and patrols winged, drifters stubby', () => {
    const ratio = (s: Built) => { const [x, y, z] = size(s); return { long: x / Math.max(y, z), span: z / x }; };
    for (const s of SHIP_SHAPES[Role.Hauler]) expect(ratio(s.mesh).long, s.name).toBeGreaterThan(4);
    expect(ratio(SHIP_SHAPES[Role.Shuttle][0].mesh).span).toBeGreaterThan(0.7);
    expect(ratio(SHIP_SHAPES[Role.Patrol][0].mesh).span).toBeGreaterThan(0.7);
    expect(ratio(SHIP_SHAPES[Role.Patrol][1].mesh).span).toBeGreaterThan(0.45);
    expect(ratio(SHIP_SHAPES[Role.Shuttle][1].mesh).span).toBeGreaterThan(0.6);   // M6 J1: the tug's engine pods ride on stubby wings
    for (const s of SHIP_SHAPES[Role.Drifter]) expect(ratio(s.mesh).long, s.name).toBeLessThan(3.2);
    // the patrol's nose is a point: the foremost vertices are close to the axis
    for (const s of SHIP_SHAPES[Role.Patrol]) {
      const m = s.mesh; let w = 0;
      for (let i = 0; i < m.pos.length; i += 3) if (m.pos[i] > m.max[0] - 3) w = Math.max(w, Math.abs(m.pos[i + 2]));
      expect(w, s.name).toBeLessThan(2.5);
    }
  });
  it('livery parts take the faction colour; engines glow at the back; lights red to port and green to starboard', () => {
    for (const s of SHIP_SHAPES.flat()) {
      expect(count(s.mesh, (r, g) => r < 0 && g >= 0), s.name).toBeGreaterThan(0);
      let back = 0;
      for (let i = 0; i < s.mesh.col.length; i += 9) if (s.mesh.col[i + 1] < 0) { back++; expect(s.mesh.pos[i], s.name).toBeLessThan(-20); }
      expect(back, s.name).toBeGreaterThan(0);
      const k = s.lightKind, p = s.lights;
      expect([...k].filter(x => x === 3).length).toBeGreaterThanOrEqual(1);
      for (let i = 0; i < k.length; i++) { if (k[i] === 0) expect(p[i * 3 + 2]).toBeLessThan(0); if (k[i] === 1) expect(p[i * 3 + 2]).toBeGreaterThan(0); }
      expect([...k]).toContain(0); expect([...k]).toContain(1); expect([...k]).toContain(2);
    }
  });
  it('the variant is fixed by the seed, and seeds pick both', () => {
    for (let role = 0; role < 4; role++) {
      const seen = new Set<number>();
      for (let seed = 0; seed < 200; seed++) {
        const v = variantOf(seed * 7919, role);
        expect(v).toBe(variantOf(seed * 7919, role));
        expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThan(VARIANTS);
        seen.add(v);
      }
      expect(seen.size).toBe(VARIANTS);
      expect(shipShape(role, 12345)).toBe(SHIP_SHAPES[role][variantOf(12345, role)]);
    }
  });
});
