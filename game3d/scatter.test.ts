import { describe, expect, it } from 'vitest';
import { len, sub, v3 } from './math';
import { Mat, groundWater, layoutOf, makePlanet, material, rawSurfaceRadius } from './planet';
import { BOULDER_RANGE, GroundScatter, SCATTER_CELL, SCATTER_PER_FRAME, TREE, TREE_RANGE, scatterCell } from './scatter';
import { startPlaces } from './terrain/layout';

const p = makePlanet(1), n = Math.round(Math.PI / 2 * p.radius / SCATTER_CELL);
const ENV = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

/** The camera 25 up over each low start. */
function starts(): { x: number; y: number; z: number }[] {
  const st = startPlaces(layoutOf(p));
  return (['chain', 'valley', 'coast'] as const).map(k => {
    const d = st[k].dir, r = rawSurfaceRadius(p, d) + 25;
    return v3(p.center.x + d.x * r, p.center.y + d.y * r, p.center.z + d.z * r);
  });
}

describe('ground scenery', () => {
  it('a cell holds the same thing every time (no shimmer, no change on return)', () => {
    for (let i = 0; i < 200; i++) {
      const a = scatterCell(p, i % 6, n, 1000 + i * 7, 2000 + i * 3), b = scatterCell(p, i % 6, n, 1000 + i * 7, 2000 + i * 3);
      expect(b).toEqual(a);
    }
  });
  it('stands on dry land, on the ground: boulders sunk a third, trees at the foot; trees below the dry line, not steep', () => {
    let trees = 0, boulders = 0;
    const g = { ground: 0, water: 0 };
    for (let i = 0; i < 6000; i++) {
      const s = scatterCell(p, i % 6, n, (i * 7919) % n, (i * 104729) % n);
      if (!s) continue;
      const rel = sub(v3(), s.pos, p.center), r = len(rel), d = v3(rel.x / r, rel.y / r, rel.z / r);
      groundWater(p, d, g);
      expect(material(p, d, g.ground, g.water)).toBe(Mat.Land);
      const top = p.radius + Math.max(g.ground, g.water);
      if (s.kind === TREE) { trees++; expect(Math.abs(top - r - 0.5)).toBeLessThan(0.01); expect(g.ground).toBeLessThan(160 * p.relief / 500); }
      else { boulders++; expect(Math.abs(top - r - s.size * 0.35)).toBeLessThan(0.01); }
      expect(Math.hypot(s.q.x, s.q.y, s.q.z, s.q.w)).toBeCloseTo(1, 6);
    }
    expect(trees).toBeGreaterThan(20);
    expect(boulders).toBeGreaterThan(20);
  });
  it('near the camera only, nearest first, at most SCATTER_PER_FRAME new cells a frame, then steady', () => {
    for (const cam of starts()) {
      const g = new GroundScatter(p);
      g.update(cam, 25);
      const first = g.items.length;
      let frames = 1;
      for (; frames < 200 && (g as unknown as { pendingLeft: boolean }).pendingLeft; frames++) g.update(cam, 25);
      expect(frames).toBeLessThan(200);
      expect(g.items.length).toBeGreaterThanOrEqual(first);
      for (const s of g.items) {
        const d = len(sub(v3(), s.pos, cam));
        expect(d).toBeLessThan((s.kind === TREE ? TREE_RANGE : BOULDER_RANGE) + 2 * SCATTER_CELL + 30);
      }
      const before = g.items.slice();
      g.update(cam, 25);
      expect(g.items).toEqual(before);
      expect(first).toBeLessThanOrEqual(SCATTER_PER_FRAME);
    }
  });
  it('nothing high up', () => {
    const g = new GroundScatter(p), cam = starts()[0];
    g.update(cam, 2000);
    expect(g.items).toHaveLength(0);
  });
});

describe.skipIf(!ENV.DOG_PERF)('ground scenery timing', () => {
  it('a frame of flight at top speed costs under 0.3 ms on average once filled', () => {
    const g = new GroundScatter(p), cam = starts()[1];
    for (let i = 0; i < 100; i++) g.update(cam, 25); // filled
    const t0 = performance.now(), N = 600;
    for (let i = 0; i < N; i++) { cam.x += 2.4; g.update(cam, 25); } // 143 units a second at 60 frames
    expect((performance.now() - t0) / N).toBeLessThan(0.3);
  });
});
