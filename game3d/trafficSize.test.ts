import { describe, expect, it } from 'vitest';
import { type Vec3, v3 } from './math';
import { ROLL_FAR, ROLL_NEAR } from './props';
import { FOV_Y } from './render';
import { SHIP_SHAPES, lengthOf } from './shipShapes';
import { ROLES } from './traffic';
import { sizeBoost } from './trafficLife';
import { FOE_FLOOR, MAX_BOOST, MESH_FAR, ROLE_K, leanOf, cellBox, floorCells, silBoost, type Cells } from './trafficSize';

// 1920x1080 at the default cell (8 px wide, 16 tall), less the browser's bars: the scene grid is 240 x 60-62 (the UI size, Large, has its own grid)
const ROWS = 60, TAN_Y = Math.tan(FOV_Y / 2);
const NAMES = [['hauler (freighter)', 'tanker'], ['shuttle', 'tug'], ['patrol (fighter) / convoy escort', 'patrol (corvette)'], ['drifter (pod)', 'drifter (wreck)']];
const DISTS = [1_000, 1_500, 2_000, 3_000, 5_000, 10_000, 25_000];

/** A camera `dist` from a ship heading +x, level, seen from `az` degrees off its starboard side toward the nose and `el` up
 *  (as the harness's asterionViewSlot), looking at it: the ship's axes, its place from the camera and the camera's rows. */
function view(dist: number, az: number, el: number): { F: Vec3; U: Vec3; R: Vec3; rel: Vec3; m: number[] } {
  const F = v3(1, 0, 0), U = v3(0, 1, 0), R = v3(0, 0, 1);
  const a = az * Math.PI / 180, e = el * Math.PI / 180;
  const d = v3((R.x * Math.cos(a) + F.x * Math.sin(a)) * Math.cos(e), Math.sin(e), (R.z * Math.cos(a) + F.z * Math.sin(a)) * Math.cos(e));
  // back = d; right = worldUp x back; up = back x right
  const rx = d.z, rz = -d.x, rl = Math.hypot(rx, rz); const r = v3(rx / rl, 0, rz / rl);
  const u = v3(d.y * r.z - d.z * r.y, d.z * r.x - d.x * r.z, d.x * r.y - d.y * r.x);
  return { F, U, R, rel: v3(-d.x * dist, -d.y * dist, -d.z * dist), m: [r.x, r.y, r.z, u.x, u.y, u.z, d.x, d.y, d.z] };
}

/** On-screen size of role `r`, variant `vi` at `dist` seen from `az`/`el`: as drawn before J1 (the length's 3-row rule) or now. */
function size(r: number, vi: number, dist: number, az: number, el: number, rule: 'old' | 'new', length = ROLES[r].length): Cells {
  const sh = SHIP_SHAPES[r][vi], s = length / lengthOf(sh), v = view(dist, az, el), out = { w: 0, h: 0 };
  if (rule === 'new' && r !== 3) {   // leaned as sizeTraffic flies it
    const w = Math.min(1, Math.max(0, (dist - ROLL_NEAR) / (ROLL_FAR - ROLL_NEAR))), d = v3(-v.rel.x / dist, -v.rel.y / dist, -v.rel.z / dist), th = leanOf(d.y, d.z) * w * w * (3 - 2 * w), c = Math.cos(th), sn = Math.sin(th);
    v.U.y = c; v.U.z = -sn; v.R.y = sn; v.R.z = c;
  }
  const b = rule === 'old' ? sizeBoost(length, dist, ROWS, TAN_Y) : silBoost(ROLE_K[r], length, sh.mesh.min, sh.mesh.max, s, dist, ROWS, TAN_Y);
  return cellBox(sh.mesh.min, sh.mesh.max, s * b, v.F, v.U, v.R, v.rel, v.m, ROWS, TAN_Y, out);
}

function table(rule: 'old' | 'new', az: number, el: number, lengths?: number[]): string {
  const lines = [`${rule} rule, view ${az} deg off the beam, ${el} up; cells w x h at ${DISTS.map(d => d / 1000 + 'k').join(', ')}`];
  for (let r = 0; r < 4; r++) for (let vi = 0; vi < 2; vi++)
    lines.push(`  ${NAMES[r][vi].padEnd(34)} L${(lengths?.[r] ?? ROLES[r].length).toString().padStart(5)}  ` + DISTS.map(d => { const c = size(r, vi, d, az, el, rule, lengths?.[r]); return `${c.w.toFixed(0)}x${c.h.toFixed(0)}`.padStart(8); }).join(''));
  return lines.join('\n');
}

describe('trafficSize: the cell box', () => {
  it('a box seen square on is its length across and its height up', () => {
    const v = view(3000, 0, 0), out = { w: 0, h: 0 };
    cellBox([-50, -10, -20], [50, 10, 20], 10, v.F, v.U, v.R, v.rel, v.m, ROWS, TAN_Y, out);
    const row = 2 * 3000 * TAN_Y / ROWS;
    expect(out.w).toBeCloseTo(1000 / (row / 2), 3);
    expect(out.h).toBeCloseTo(200 / row, 3);
  });
  it('behind the camera: zero', () => {
    const v = view(3000, 0, 0), out = { w: 1, h: 1 }; v.rel.x = -v.rel.x; v.rel.y = -v.rel.y; v.rel.z = -v.rel.z;
    cellBox([-50, -10, -20], [50, 10, 20], 10, v.F, v.U, v.R, v.rel, v.m, ROWS, TAN_Y, out);
    expect(out.w).toBe(0);
  });
  it('the floor (on the box, P2b): 14x3.8 at 1.5k and nearer, 10.5x2.8 at 3k, 4.8x1.3 at 10k, 2.5x0.7 at 25k, by role; the hostiles keep theirs', () => {
    const o = { w: 0, h: 0 };
    expect(floorCells(800, 1, o)).toEqual({ w: 14, h: 3.8 });
    expect(floorCells(3000, 1, o)).toEqual({ w: 10.5, h: 2.8 });
    expect(floorCells(10_000, 1, o)).toEqual({ w: 4.8, h: 1.3 });
    expect(floorCells(25_000, 1, o)).toEqual({ w: 2.5, h: 0.7 }); expect(floorCells(40_000, 1, o)).toEqual({ w: 1.6, h: 0.45 });
    floorCells(5000, 1, o); expect(o.w).toBeLessThan(10.5); expect(o.w).toBeGreaterThan(7);
    expect(floorCells(3000, 1.7, o).w).toBeCloseTo(17.85, 5); expect(floorCells(3000, 1, o, FOE_FLOOR)).toEqual({ w: 17, h: 7 });
  });
});

describe('trafficSize: measured table (printed) and the acceptance targets', () => {
  it('prints the sizes before J1 and now', () => {
    (globalThis as unknown as { process: { stdout: { write(s: string): void } } }).process.stdout.write('\n' + [table('old', 40, 12, [2200, 800, 1200, 700]), table('new', 40, 12), table('new', 0, 8), table('new', 75, 8)].join('\n\n') + '\n');
  });

  // every role and variant, from the side, three-quarters and near the nose, a little above and below
  const views: [number, number][] = [[0, 8], [40, 12], [60, -10], [75, 5], [-40, 12]];
  it('a ship is found but never out of scale (P2b): at least 12x2 at 1.5k and 8x1.5 at 3k for every role, variant and view; smaller the farther; a hauler under 2.6 of its true size to 10k, and well under the station beside it', () => {
    for (let r = 0; r < 4; r++) for (let vi = 0; vi < 2; vi++) for (const [az, el] of views) {
      const at = (d: number): Cells => size(r, vi, d, az, el, 'new'), a = at(1_500), b = at(3_000), n = `${NAMES[r][vi]} ${az}/${el}`;
      expect(a.w, n).toBeGreaterThanOrEqual(12); expect(a.h, n).toBeGreaterThanOrEqual(2); expect(b.w, n).toBeGreaterThanOrEqual(8); expect(b.h, n).toBeGreaterThanOrEqual(1.5);
      let last = Infinity; for (const d of [1_500, 3_000, 5_000, 10_000, 15_000, 24_000]) { const c = at(d); expect(c.w, `${n} ${d}`).toBeLessThan(last * 0.93); last = c.w; }
    }
    for (let vi = 0; vi < 2; vi++) { const m = SHIP_SHAPES[0][vi].mesh, L = ROLES[0].length; for (const d of [1_500, 3_000, 6_000, 10_000, 20_000]) { const k = silBoost(ROLE_K[0], L, m.min, m.max, L / lengthOf(SHIP_SHAPES[0][vi]), d, ROWS, TAN_Y); if (d <= 10_000) expect(k, `${d}`).toBeLessThan(2.6); expect(L * k).toBeLessThan(0.65 * 2_800); } }
  });
  it('a hauler is about 1.7x a shuttle on screen (same distance, same view)', () => {
    for (const d of [2_000, 3_000, 10_000]) for (const [az, el] of [[0, 8], [40, 12]] as [number, number][]) {
      const h = size(0, 0, d, az, el, 'new'), s = size(1, 0, d, az, el, 'new'), k = Math.sqrt(h.w * h.h / (s.w * s.h));
      expect(k, `${d} ${az}`).toBeGreaterThan(1.35); expect(k).toBeLessThan(2.3);
    }
  });
  it('the floor gives way to the true size smoothly (P2): nearer is always larger on screen, no corner, and near a ship is its true size', () => {
    for (let r = 0; r < 4; r++) for (let vi = 0; vi < 2; vi++) {
      const sh = SHIP_SHAPES[r][vi], L = ROLES[r].length, s = L / lengthOf(sh), b = (d: number): number => silBoost(ROLE_K[r], L, sh.mesh.min, sh.mesh.max, s, d, ROWS, TAN_Y);
      let last = 0, slope = NaN;
      for (let d = 24_000; d > 80; d *= 0.99) {
        const px = b(d) / d; expect(px, `${r}/${vi} at ${d.toFixed(0)}`).toBeGreaterThan(last * 0.9999);
        const g = last > 0 ? Math.log(px / last) : NaN; if (!Number.isNaN(slope)) expect(Math.abs(g - slope)).toBeLessThan(0.009);   // (the floor's own points bend it a little)
        slope = g; last = px;
      }
      expect(b(L * 1.5)).toBeLessThan(1.21); expect(b(1_500)).toBeLessThan(r === 0 ? 2.3 : 6.5);
    }
  });
  it('beyond MESH_FAR the speck (0); never blown past MAX_BOOST or into the camera', () => {
    const sh = SHIP_SHAPES[1][0], s = ROLES[1].length / lengthOf(sh);
    let D = MESH_FAR + 10;
    expect(silBoost(1, ROLES[1].length, sh.mesh.min, sh.mesh.max, s, D, ROWS, TAN_Y)).toBe(0);
    for (const d of [300, 1_000, 5_000, 24_000]) {
      D = d;
      const b = silBoost(1, ROLES[1].length, sh.mesh.min, sh.mesh.max, s, D, ROWS, TAN_Y);
      expect(b).toBeLessThanOrEqual(MAX_BOOST); expect(ROLES[1].length * b / 2).toBeLessThanOrEqual(Math.max(0.4 * d, ROLES[1].length / 2) + 1e-6); expect(b).toBeGreaterThanOrEqual(1);
    }
  });
});
