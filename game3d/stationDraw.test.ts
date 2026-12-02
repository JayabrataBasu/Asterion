import { describe, expect, it } from 'vitest';
import { CHARSET } from '../src/gfx/atlas';
import { CellCanvas, Projector } from './dogCells';
import { type Quat, cross, qFromBasis, qIdentity, v3 } from './math';
import { STATION_BUDGET, STATION_LIVE, StationPainter } from './stationDraw';
import { DOCK_SIT, STATION_GLYPH, Station, dockedPose, stationOf } from './stations';
import { makeSystem } from './system';

const def = stationOf(makeSystem())!;
/** The camera at `cam` looking at the station's centre. */
function look(cam: { x: number; y: number; z: number }, st: Station): Quat {
  const f = v3(st.rel.x - cam.x, st.rel.y - cam.y, st.rel.z - cam.z), l = Math.hypot(f.x, f.y, f.z);
  const back = v3(-f.x / l, -f.y / l, -f.z / l), right = cross(v3(), v3(0, 1, 0), back), rl = Math.hypot(right.x, right.y, right.z);
  right.x /= rl; right.y /= rl; right.z /= rl;
  return qFromBasis(right, cross(v3(), back, right), back);
}
function scene(cam: { x: number; y: number; z: number } | null, t = 10, cols = 240, rows = 67, enabled = true) {
  const st = new Station(def); st.enabled = enabled; st.look(v3());
  const at = cam ?? dockedPose(def, v3()).pos;
  const proj = new Projector(); proj.set(at, cam ? look(at, st) : qIdentity(), cols, rows, Math.tan(Math.PI / 6));
  if (!cam) proj.set(at, look(at, st), cols, rows, Math.tan(Math.PI / 6));
  const canvas = new CellCanvas(); canvas.begin(cols, rows);
  const painter = new StationPainter();
  painter.paintStation(canvas, proj, st, t);
  const glyphs = new Set<string>();
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) { const a = canvas.at(x, y); if (a) glyphs.add(a.glyph); }
  return { painter, glyphs, st, proj, canvas };
}
const off = (k: number) => v3(def.pos.x + def.axis.x * k + def.up.x * k * 0.4, def.pos.y + def.axis.y * k + def.up.y * k * 0.4, def.pos.z + def.axis.z * k + def.up.z * k * 0.4);

describe('the station in cells', () => {
  it('near: ring, ribs, windows, spindle, lit bay, running lights, the lane; within its budget', () => {
    const s = scene(off(5_000));
    expect(s.painter.taken).toBeGreaterThan(300);
    expect(s.painter.taken).toBeLessThanOrEqual(STATION_BUDGET);
    for (const g of ['▒', '█', '•', '●', '◆']) expect(s.glyphs.has(g)).toBe(true);
  });
  it('docked: the bay and the ring fill the view behind the panel', () => {
    const s = scene(null);
    expect(DOCK_SIT).toBeGreaterThan(0);
    expect(s.painter.taken).toBeGreaterThan(300);
  });
  it('from far: still a few cells; past its live range nothing (the marker stands for it); off: nothing', () => {
    expect(scene(off(150_000)).painter.taken).toBeGreaterThan(3);
    expect(scene(off(STATION_LIVE)).painter.taken).toBe(0);
    expect(scene(off(5_000), 10, 240, 67, false).painter.taken).toBe(0);
  });
  it('the ring turns: its cells differ a second later', () => {
    const a = scene(off(5_000), 10), b = scene(off(5_000), 14);
    let diff = 0;
    for (let y = 0; y < 67; y++) for (let x = 0; x < 240; x++) if (a.canvas.at(x, y)?.glyph !== b.canvas.at(x, y)?.glyph) diff++;
    expect(diff).toBeGreaterThan(20);
  });
  it('draws only glyphs of the atlas, the marker too', () => {
    for (const g of [...scene(off(5_000)).glyphs, STATION_GLYPH]) expect(CHARSET.includes(g)).toBe(true);
  });
  it('costs well under half a millisecond a frame (240 x 67)', () => {
    const st = new Station(def); st.enabled = true; st.look(v3());
    const at = off(4_000), proj = new Projector(); proj.set(at, look(at, st), 240, 67, Math.tan(Math.PI / 6));
    const canvas = new CellCanvas(), painter = new StationPainter();
    for (let i = 0; i < 50; i++) { canvas.begin(240, 67); painter.paintStation(canvas, proj, st, i / 60); }
    const t0 = performance.now(), N = 200;
    for (let i = 0; i < N; i++) { canvas.begin(240, 67); painter.paintStation(canvas, proj, st, i / 60); }
    expect((performance.now() - t0) / N).toBeLessThan(0.5);
  });
});
