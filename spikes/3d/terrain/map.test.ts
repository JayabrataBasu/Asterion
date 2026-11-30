/** The map picture for the owner (runs only with TERRAIN_MAP=1): artifacts/terrain/map-seed1.png, 2048 x 1024
 *  equirectangular, height tint, hillshade, sea, lakes and rivers; and a close view of each chain,
 *  map-seed1-chain<n>.png, 1024 x 1024 at 7 units a pixel. Shading exaggerates relief 2x. PNG written with node:zlib. */
import { describe, expect, it } from 'vitest';
import { type Vec3, v3 } from '../math';
import { makeLayout } from './layout';
import { RS, sampleTerrain } from './sample';

/** node:fs, node:zlib and the environment without node's types (the spike compiles with none). */
interface Node {
  env: Record<string, string | undefined>;
  getBuiltinModule(n: 'node:fs'): { mkdirSync(p: string, o: object): void; writeFileSync(p: string, d: Uint8Array): void };
  getBuiltinModule(n: 'node:zlib'): { deflateSync(d: Uint8Array): Uint8Array };
}
const node = (globalThis as unknown as { process: Node }).process;
const { mkdirSync, writeFileSync } = node.getBuiltinModule('node:fs');
const { deflateSync } = node.getBuiltinModule('node:zlib');
const ascii = (s: string): Uint8Array => Uint8Array.from(s, c => c.charCodeAt(0));
function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length), dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  out.set(ascii(type), 4); out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
/** RGB rows to PNG bytes. */
export function png(w: number, h: number, rgb: Uint8Array): Uint8Array {
  const raw = new Uint8Array(h * (1 + 3 * w));
  for (let y = 0; y < h; y++) raw.set(rgb.subarray(y * 3 * w, (y + 1) * 3 * w), y * (1 + 3 * w) + 1);
  const ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 2;
  return concat([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array(0))]);
}

const STOPS: [number, [number, number, number]][] = [
  [0, [196, 186, 140]], [25, [104, 150, 84]], [140, [78, 122, 64]], [240, [150, 136, 96]], [330, [128, 118, 108]],
  [420, [160, 156, 152]], [460, [240, 240, 244]],
];
function tint(h: number): [number, number, number] {
  if (h <= STOPS[0][0]) return STOPS[0][1];
  for (let i = 1; i < STOPS.length; i++) {
    if (h <= STOPS[i][0]) {
      const [a, ca] = STOPS[i - 1], [b, cb] = STOPS[i], t = (h - a) / (b - a);
      return [0, 1, 2].map(k => ca[k] + (cb[k] - ca[k]) * t) as [number, number, number];
    }
  }
  return STOPS[STOPS.length - 1][1];
}

/** Paints a grid of samples: dirAt(i, j, out) gives the direction of pixel (i, j); `px` is the pixel size in units. */
function paint(w: number, h: number, dirAt: (i: number, j: number, o: Vec3) => Vec3, px: (j: number) => number, seed = 1): Uint8Array {
  const l = makeLayout(seed, RS), g = { ground: 0, water: 0 }, d = v3();
  const gr = new Float32Array(w * h), wa = new Float32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    sampleTerrain(l, dirAt(i, j, d), g);
    gr[j * w + i] = g.ground; wa[j * w + i] = g.water;
  }
  const rgb = new Uint8Array(w * h * 3);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const k = j * w + i, gg = gr[k], ww = wa[k];
    const e = gr[j * w + Math.min(w - 1, i + 1)] - gr[j * w + Math.max(0, i - 1)];
    const n = gr[Math.max(0, j - 1) * w + i] - gr[Math.min(h - 1, j + 1) * w + i];
    const s = 2 * px(j) / RELIEF, dx = e / s, dy = n / s; // slopes east and north, exaggerated
    // sun from the north-west, 40 degrees up
    const lx = -0.54, ly = 0.54, lz = 0.64, len = Math.hypot(dx, dy, 1);
    const shade = Math.max(0.15, (-dx * lx - dy * ly + lz) / len / lz);
    let c: [number, number, number];
    if (ww > gg && ww > 0.01) c = [70, 130, 205];
    else if (gg <= 0) { const t = Math.min(1, -gg / 230); c = [40 - 22 * t, 92 - 52 * t, 150 - 60 * t]; }
    else c = tint(gg);
    const f = gg <= 0 || ww > gg ? 1 : shade;
    for (let q = 0; q < 3; q++) rgb[3 * k + q] = Math.max(0, Math.min(255, c[q] * f));
  }
  return rgb;
}

/** The shading exaggerates relief this much (the heights are true). */
const RELIEF = 2;
const OUT = new URL('../../../artifacts/terrain/', import.meta.url).pathname;

describe.skipIf(!node.env.TERRAIN_MAP)('map picture', () => {
  it('writes the equirectangular map of seed 1', () => {
    const W = 2048, H = 1024;
    const rgb = paint(W, H, (i, j, o) => {
      const lon = (i + 0.5) / W * 2 * Math.PI - Math.PI, lat = Math.PI / 2 - (j + 0.5) / H * Math.PI;
      o.x = Math.cos(lat) * Math.cos(lon); o.y = Math.sin(lat); o.z = Math.cos(lat) * Math.sin(lon);
      return o;
    }, j => 2 * Math.PI * RS / W * Math.max(0.05, Math.cos(Math.PI / 2 - (j + 0.5) / H * Math.PI)));
    mkdirSync(OUT, { recursive: true });
    writeFileSync(OUT + 'map-seed1.png', png(W, H, rgb));
    expect(rgb.length).toBe(W * H * 3);
  }, 120000);

  it('writes a close view of each chain', () => {
    const l = makeLayout(1, RS), N = 1024, PX = 7;
    l.chains.forEach((c, n) => {
      const m = Math.floor(c.pts.length / 6), centre = v3(c.pts[3 * m], c.pts[3 * m + 1], c.pts[3 * m + 2]);
      const up = Math.abs(centre.y) < 0.9 ? v3(0, 1, 0) : v3(1, 0, 0);
      const east = v3(up.y * centre.z - up.z * centre.y, up.z * centre.x - up.x * centre.z, up.x * centre.y - up.y * centre.x);
      const el = Math.hypot(east.x, east.y, east.z); east.x /= el; east.y /= el; east.z /= el;
      const north = v3(centre.y * east.z - centre.z * east.y, centre.z * east.x - centre.x * east.z, centre.x * east.y - centre.y * east.x);
      const rgb = paint(N, N, (i, j, o) => {
        const a = (i - N / 2) * PX / RS, b = (N / 2 - j) * PX / RS;
        o.x = centre.x + east.x * a + north.x * b; o.y = centre.y + east.y * a + north.y * b; o.z = centre.z + east.z * a + north.z * b;
        const q = Math.hypot(o.x, o.y, o.z); o.x /= q; o.y /= q; o.z /= q;
        return o;
      }, () => PX);
      writeFileSync(OUT + `map-seed1-chain${n}.png`, png(N, N, rgb));
    });
    expect(l.chains.length).toBeGreaterThan(0);
  }, 300000);
});
