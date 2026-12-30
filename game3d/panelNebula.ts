/** P6b: the system's own nebula faintly behind the system map and the galaxy chart: the empty cells of their panel show
 *  soft dots and light shades in the nebula's palette (nebula.ts) instead of black. Pure over the panel's text, deterministic
 *  from the sky seed, no allocation per frame (one scratch array, grown). Drawn only while one of the two screens is up. */
import { type CellCanvas, Pri, Role } from './dogCells';
import { type NebulaSpec } from './nebula';
import type { Box, Run } from './uiPanel';

const GLYPHS = ['·', '░', '▒'];
let scratch = new Uint8Array(0);
const col: [number, number, number] = [0, 0, 0];

function h2(x: number, y: number, s: number): number {
  let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 2246822519);
  n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
/** Smooth value noise at (x, y). */
export function vnoise(x: number, y: number, s: number): number {
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = h2(x0, y0, s), b = h2(x0 + 1, y0, s), c = h2(x0, y0 + 1, s), d = h2(x0 + 1, y0 + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
/** The nebula's density at cell (x, y) of a panel: three octaves, stretched along the rows (cells are twice as tall). */
export function nebulaAt(x: number, y: number, seed: number): number {
  return 0.55 * vnoise(x * 0.07, y * 0.14, seed) + 0.3 * vnoise(x * 0.16 + 9, y * 0.32 + 4, seed + 1) + 0.15 * vnoise(x * 0.37, y * 0.74, seed + 2);
}

/** Paints the empty cells of `box` (rows counted from the bottom, `up` the canvas's top row; `runs` the text) in the nebula's
 *  colours where its density is high, and returns how many it painted. Cells with text, and the rest, are left to the caller's gap. */
export function paintNebulaBack(canvas: CellCanvas, box: Box, runs: readonly Run[], up: number, spec: NebulaSpec, seed: number, flags: number, gaps: boolean): number {
  const n = box.w * box.h;
  if (n > scratch.length) scratch = new Uint8Array(n);
  scratch.fill(0, 0, n);
  for (const r of runs) {
    const y = r.y - box.y;
    if (y < 0 || y >= box.h) continue;
    for (let i = 0; i < r.text.length; i++) { const x = r.x + i - box.x; if (x >= 0 && x < box.w && r.text[i] !== ' ') scratch[y * box.w + x] = 1; }
  }
  let painted = 0;
  for (let y = 0; y < box.h; y++) for (let x = 0; x < box.w; x++) {
    if (scratch[y * box.w + x]) continue;
    const gx = box.x + x, gy = box.y + y, d = nebulaAt(gx, gy, seed);
    const k = (d - 0.52) / 0.26;   // 0 at the threshold, 1 well inside
    if (k > 0.04) {
      const q = Math.min(1, k), c = spec.colours, t = nebulaAt(gx + 31, gy + 17, seed + 7);
      const a = t < 0.5 ? c[0] : c[1], b = t < 0.5 ? c[1] : c[2], m = t < 0.5 ? t * 2 : (t - 0.5) * 2;
      col[0] = a[0] + (b[0] - a[0]) * m; col[1] = a[1] + (b[1] - a[1]) * m; col[2] = a[2] + (b[2] - a[2]) * m;
      canvas.put(gx, up - gy, GLYPHS[q > 0.66 ? 2 : q > 0.33 ? 1 : 0], Pri.Panel, Role.Panel, col, 0.12 + 0.26 * q, 0, flags);
      painted++;
    } else if (gaps) canvas.gap(gx, up - gy, Pri.Panel, Role.Panel, flags);
  }
  return painted;
}
