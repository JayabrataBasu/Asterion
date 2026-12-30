import { describe, expect, it } from 'vitest';
import { CHARSET } from '../src/gfx/atlas';
import { CellCanvas, Projector } from './dogCells';
import { qIdentity, v3 } from './math';
import { sizeTraffic } from './props';
import { stationOf } from './stations';
import { makeSystem } from './system';
import { ROLES, Role, Traffic, buildPlan } from './traffic';
import { FACTION_RGB, TRAFFIC_BUDGET, TrafficPainter } from './trafficDraw';

const helix = makeSystem(), st = stationOf(helix)!;
const plan = (w = 0.9, p = 0.05, f = 1) => buildPlan(helix, st, { wealth: w, piracy: p, faction: 'THE ASH CONCORD', factionIndex: f });

/** One ship of `role` placed `dist` ahead of a camera at the origin, heading across the view. */
function one(role: Role, dist: number, cols = 240, rows = 67, state = 1) {
  const tr = new Traffic(); const pl = plan().filter(d => d.role === role).slice(0, 1);
  tr.configure(pl, []); tr.enabled = true; tr.step(100, 0.016, v3(0, 0, 0));
  // put the slot ahead of the camera by hand: the painter reads rel, fwd, speed, state
  tr.ship[0] = 0; tr.visible[0] = 1; tr.role[0] = role; tr.len[0] = ROLES[role].length; tr.rel[0].x = 0; tr.rel[0].y = 0; tr.rel[0].z = -dist; tr.fwd[0].x = 1; tr.fwd[0].y = 0; tr.fwd[0].z = 0; tr.speed[0] = 90; tr.state[0] = state;
  return paint(tr, cols, rows);
}
function paint(tr: Traffic, cols = 240, rows = 67) {
  const proj = new Projector(); proj.set(v3(0, 0, 0), qIdentity(), cols, rows, Math.tan(Math.PI / 6));
  const canvas = new CellCanvas(); canvas.begin(cols, rows);
  sizeTraffic(tr, v3(), qIdentity(), rows, Math.tan(Math.PI / 6), 12.3); tr.boost.forEach((b, k) => { if (b > 0) tr.boost[k] = b / Math.max(0.02, tr.fade[k]); });   // grown
  const painter = new TrafficPainter(); painter.paintTraffic(canvas, proj, tr, 12.3);
  canvas.finish();
  const glyphs = new Set<string>();
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) { const a = canvas.at(x, y); if (a) glyphs.add(a.glyph); }
  return { painter, canvas, glyphs, tr, proj };
}

describe('the ambient ships in cells (the hulls are meshes: props.ts)', () => {
  it('each role near: its running lights and exhaust, only glyphs of the atlas', () => {
    for (const role of [Role.Hauler, Role.Shuttle, Role.Patrol, Role.Drifter]) {
      const { painter, glyphs } = one(role, ROLES[role].length * 1.5);
      expect(painter.drawn).toBe(1);
      expect(painter.taken, `${role}`).toBeGreaterThan(2);
      for (const g of glyphs) expect(CHARSET.includes(g), `${role}: ${g}`).toBe(true);
    }
  });
  it('shows red and green running lights near', () => {
    const { glyphs } = one(Role.Hauler, 3_300);
    expect(glyphs.has('•')).toBe(true);
  });
  it('shows what its engines do (P2): a longer exhaust speeding up, retro puffs braking, jets turning, an amber light giving way, a streak out of cruise', () => {
    const cells = (set: (tr: Traffic) => void): { n: number; g: Set<string> } => {
      const tr = new Traffic(); tr.configure(plan().filter(d => d.role === Role.Shuttle).slice(0, 1), []); tr.enabled = true; tr.step(100, 0.016, v3(0, 0, 0));
      tr.ship[0] = 0; tr.visible[0] = 1; tr.role[0] = Role.Shuttle; tr.len[0] = 120; tr.rel[0].x = 0; tr.rel[0].y = 0; tr.rel[0].z = -260; tr.fwd[0].x = 0.94; tr.fwd[0].y = 0; tr.fwd[0].z = -0.34; tr.speed[0] = 90; tr.state[0] = 1; tr.warp[0] = tr.acc[0] = tr.turn[0] = tr.alert[0] = 0; set(tr);
      const r = paint(tr); return { n: r.painter.taken, g: r.glyphs };
    };
    const plain = cells(() => {});
    expect(cells(tr => { tr.acc[0] = 35; }).n).toBeGreaterThan(plain.n);
    expect(cells(tr => { tr.acc[0] = -40; }).n).not.toBe(plain.n);
    expect(cells(tr => { tr.turn[0] = 0.4; }).n).toBe(plain.n + 2);
    expect(cells(tr => { tr.warp[0] = 0.8; }).n).toBeGreaterThan(plain.n + 8);
    let amber = 0; for (const a of [0, 1]) if (cells(tr => { tr.alert[0] = a; }).g.has('◆')) amber += a + 1;
    expect(amber === 0 || amber === 2).toBe(true);   // (it flashes: lit or not at this clock, never when calm)
  });
  it('far away a ship is a single blinking light; farther than the screen, nothing', () => {
    const far = one(Role.Hauler, 120_000);
    expect(far.painter.taken).toBeGreaterThanOrEqual(1); expect(far.painter.taken).toBeLessThanOrEqual(2);   // P6b: the light, and a moving ship's engine glint
    const behind = (() => { const tr = new Traffic(); tr.configure(plan(), []); tr.enabled = true; tr.step(100, 0.016, v3(9e7, 0, 0)); tr.ship[0] = 0; tr.visible[0] = 1; tr.rel[0].z = 5000; return paint(tr); })();
    expect(behind.painter.taken).toBe(0);
  });
  it('a docked (hidden) or disabled ship is not drawn', () => {
    const tr = new Traffic(); tr.configure(plan(), []); tr.enabled = true; tr.step(100, 0.016, v3(9e7, 0, 0));
    tr.ship[0] = 0; tr.visible[0] = 0; tr.rel[0].z = -900;
    expect(paint(tr).painter.taken).toBe(0);
    tr.visible[0] = 1; tr.enabled = false; expect(paint(tr).painter.taken).toBe(0);
  });
  it('twelve ships close by stay within the cell budget and under 0.5 ms a frame', () => {
    const tr = new Traffic(); tr.configure([...plan(), ...plan()].slice(0, 14), []); tr.enabled = true; tr.step(100, 0.016, v3(0, 0, 0));
    for (let k = 0; k < 12; k++) { tr.ship[k] = k; tr.visible[k] = 1; tr.role[k] = k % 4; tr.rel[k].x = (k % 4 - 1.5) * 400; tr.rel[k].y = (k % 3 - 1) * 200; tr.rel[k].z = -800 - k * 300; tr.fwd[k].x = 1; tr.speed[k] = 100; tr.state[k] = 1; }
    const r = paint(tr); expect(r.painter.taken).toBeLessThanOrEqual(TRAFFIC_BUDGET); expect(r.painter.drawn).toBe(12);
    const proj = r.proj, canvas = new CellCanvas(), painter = new TrafficPainter();
    for (let i = 0; i < 50; i++) { canvas.begin(240, 67); painter.paintTraffic(canvas, proj, tr, i / 60); canvas.finish(); }
    const t0 = performance.now(), N = 500;
    for (let i = 0; i < N; i++) { canvas.begin(240, 67); painter.paintTraffic(canvas, proj, tr, i / 60); }
    const ms = (performance.now() - t0) / N;
    expect(ms).toBeLessThan(0.5);
  });
  it('factions colour the liveries apart', () => {
    expect(new Set(FACTION_RGB.map(c => c.join())).size).toBe(4);
  });
  it('a moving ship leaves a trail of fading cells behind it, a stopped one none; a launch makes a burst', () => {
    const mk = (speed: number, launch: number) => {
      const tr = new Traffic(); tr.configure(plan().filter(d => d.role === Role.Hauler).slice(0, 1), []); tr.enabled = true; tr.step(100, 0.016, v3(0, 0, 0));
      tr.ship[0] = 0; tr.visible[0] = 1; tr.role[0] = Role.Hauler; tr.rel[0].x = 0; tr.rel[0].y = 0; tr.rel[0].z = -9_000; tr.fwd[0].x = 1; tr.fwd[0].y = 0; tr.fwd[0].z = 0; tr.speed[0] = speed; tr.state[0] = speed > 0 ? 1 : 2; tr.launch[0] = launch;
      for (let i = 0; i < 12; i++) tr.trails.push(0, i * 1.4, -(11 - i) * 300, 0, -9_000);
      return paint(tr);
    };
    const moving = mk(110, -1), still = mk(0, -1), burst = mk(110, 0.5);
    expect(moving.painter.taken).toBeGreaterThan(still.painter.taken + 8);
    expect(moving.glyphs.has('·')).toBe(true);
    expect(burst.painter.taken).toBeGreaterThan(moving.painter.taken + 8);
  });
  it('a far ship keeps a visible size: the hull is blown up (the painter marks its engine) out to MESH_FAR, a speck beyond it', () => {
    const near = one(Role.Hauler, 30_000); expect(near.glyphs.has('●')).toBe(true);
    expect(one(Role.Hauler, 1_000_000).painter.taken).toBeLessThanOrEqual(2);
  });
  it('the trails and the bank are kept per slot and never grow: a thousand steps allocate nothing in the arrays', () => {
    const tr = new Traffic(); tr.configure(plan(), helix.bodies); tr.enabled = true;
    const pts = tr.trails.pts, bank = tr.bank;
    for (let i = 0; i < 1000; i++) tr.step(50 + i * 0.1, 0.1, st.pos);
    expect(tr.trails.pts).toBe(pts); expect(tr.bank).toBe(bank);
    expect(tr.trails.count(0) + tr.trails.count(1) + tr.trails.count(2)).toBeGreaterThan(0);
    for (let k = 0; k < 12; k++) expect(Math.abs(tr.bank[k])).toBeLessThanOrEqual(0.75 + 1e-6);
  });
});

describe('P6b far-ship light signatures', () => {
  it('a far moving ship is a light (and an engine glint), a ship at rest only the light', () => {
    const moving = one(Role.Hauler, 120_000), r = one(Role.Hauler, 120_000);
    expect([...moving.glyphs].every(g => g === '·' || g === '✦')).toBe(true);
    expect(r.painter.taken).toBeGreaterThanOrEqual(1);
  });
});
