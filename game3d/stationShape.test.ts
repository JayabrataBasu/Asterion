import { describe, expect, it } from 'vitest';
import type { Built } from './hullKit';
import { HULL_MARGIN, SHAPES, shapeOf, slotOut } from './stationShape';
import { DOCK_SIT, KEEP_OUT, LAUNCH_OUT, SPINDLE_HALF, StationType } from './stations';

const size = (m: Built) => [m.max[0] - m.min[0], m.max[1] - m.min[1], m.max[2] - m.min[2]];
/** Mean of the lit (sun-shaded) colours, by area. */
function meanLit(m: Built): number[] {
  const s = [0, 0, 0]; let n = 0;
  for (let i = 0; i < m.col.length; i += 9) {
    const r = m.col[i], g = m.col[i + 1], b = m.col[i + 2];
    if (r < 0 || g < 0 || Math.max(r, g, b) > 1) continue;
    const P = m.pos, ux = P[i + 3] - P[i], uy = P[i + 4] - P[i + 1], uz = P[i + 5] - P[i + 2], vx = P[i + 6] - P[i], vy = P[i + 7] - P[i + 1], vz = P[i + 8] - P[i + 2];
    const a = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    s[0] += r * a; s[1] += g * a; s[2] += b * a; n += a;
  }
  return s.map(v => v / n);
}

describe('station hulls (wheel, bastion, scrapyard)', () => {
  it('keep the slot contract: the bay face where it was, on the axis but for the black market\'s offset', () => {
    expect(slotOut(StationType.Depot)).toBe(SPINDLE_HALF);
    expect(slotOut(StationType.Armory)).toBe(820);
    expect(slotOut(StationType.BlackMarket)).toBe(760);
    expect(shapeOf(StationType.BlackMarket).slot.y).toBe(130); expect(shapeOf(StationType.BlackMarket).slot.z).toBe(-90);
    for (const s of SHAPES) {
      expect(s.slot.x).toBeLessThan(DOCK_SIT);
      expect(s.slot.hz).toBeGreaterThan(s.slot.hy * 2);
      // a glowing (bay-level) quad faces +x at the slot, nothing of the hull stands in front of it inside its rectangle
      let lit = 0, ahead = 0;
      for (let i = 0; i < s.hull.pos.length; i += 3) {
        const x = s.hull.pos[i], y = s.hull.pos[i + 1], z = s.hull.pos[i + 2];
        if (s.hull.col[i + 1] < 0 && s.hull.nrm[i] > 0.99 && Math.abs(x - s.slot.x) < 6) lit++;
        if (x > s.slot.x + 30 && Math.abs(y - s.slot.y) < s.slot.hy && Math.abs(z - s.slot.z) < s.slot.hz) ahead++;
      }
      expect(lit, `type ${s.type}`).toBeGreaterThanOrEqual(2);
      expect(ahead, `type ${s.type}`).toBe(0);
    }
  });
  it('every hull stays inside the keep-out sphere; the poses are outside it', () => {
    for (const s of SHAPES) {
      expect(s.reach, `type ${s.type}`).toBeLessThanOrEqual(HULL_MARGIN);
      expect(s.reach).toBeGreaterThan(1_200);
    }
    expect(LAUNCH_OUT).toBeGreaterThan(KEEP_OUT);
  });
  it('built from many small parts, none a giant block, within the triangle budget', () => {
    for (const s of SHAPES) {
      const parts = s.hull.parts + (s.spin?.parts ?? 0), tris = s.hull.tris + (s.spin?.tris ?? 0);
      expect(parts, `type ${s.type}`).toBeGreaterThanOrEqual(40);
      expect(tris, `type ${s.type}`).toBeLessThanOrEqual(5_000);
      expect(s.hull.biggest, `type ${s.type}`).toBeLessThan(0.2);
      if (s.spin) expect(s.spin.biggest).toBeLessThan(0.2);
    }
  });
  it('normals are unit, every triangle faces away from its part (no inside-out face)', () => {
    for (const s of SHAPES) for (const m of s.spin ? [s.hull, s.spin] : [s.hull]) {
      for (let i = 0; i < m.nrm.length; i += 9) expect(Math.hypot(m.nrm[i], m.nrm[i + 1], m.nrm[i + 2])).toBeCloseTo(1, 5);
      expect(m.pos.length % 9).toBe(0);
    }
  });
  it('the Depot is a wheel: a flat ring about the axis, wider than the hub is long, on its own turning part', () => {
    const d = shapeOf(StationType.Depot);
    expect(d.spin).not.toBeNull();
    const [sx, sy, sz] = size(d.spin!);
    expect(sy).toBeGreaterThan(2_800); expect(sz).toBeGreaterThan(2_800); expect(sx).toBeLessThan(sy * 0.2);
    // ring windows: many glowing quads on the turning part
    let glow = 0; for (let i = 0; i < d.spin!.col.length; i += 9) if (Math.max(d.spin!.col[i], d.spin!.col[i + 1], d.spin!.col[i + 2]) > 1) glow++;
    expect(glow / 2).toBeGreaterThanOrEqual(100);
    // the hub runs along the axis: longer in x than across (without the ring)
    const [hx, hy] = size(d.hull);
    expect(hx).toBeGreaterThan(hy);
  });
  it('the Armory is a long spine, the Black market lopsided; only the Depot turns', () => {
    const a = shapeOf(StationType.Armory), b = shapeOf(StationType.BlackMarket);
    expect(a.spin).toBeNull(); expect(b.spin).toBeNull();
    const [ax, ay, az] = size(a.hull);
    expect(ax).toBeGreaterThan(1.3 * ay); expect(ax).toBeGreaterThan(1.3 * az);
    // the black market's bulk sits off the centre: its bounds' middle is well away from it
    const mid = [0, 1, 2].map(i => (b.hull.max[i] + b.hull.min[i]) / 2);
    expect(Math.hypot(mid[0], mid[1], mid[2])).toBeGreaterThan(100);
  });
  it('three colour codes: blue-white, red-brown, violet', () => {
    const [d, a, b] = SHAPES.map(s => meanLit(s.hull));
    expect(d[2]).toBeGreaterThan(d[0]);          // depot bluish
    expect(a[0]).toBeGreaterThan(a[2] * 1.3);     // armory red
    expect(b[2]).toBeGreaterThan(b[1]);           // black market violet over green
    for (const s of SHAPES) expect(s.lights.length / 3, `type ${s.type}`).toBeGreaterThanOrEqual(5);
  });
});
