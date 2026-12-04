/** The three station hulls (M5b F4) as small meshes in the station's own frame, made once at load: x along the bay's
 *  axis (+x is the bay's side), y the station's `up`, z the third (axis x up). The painter (stationDraw.ts) turns them
 *  about x, shades the faces that face the camera, draws their edges, the lit slot, the spikes, masts and lights.
 *
 *  - Depot: a Coriolis-style cuboctahedron (6 squares, 8 triangles) with a lit rectangular slot in its +x square.
 *  - Armory: an angular octagonal keep with four big pyramid spikes round it, four short turret barrels near its face,
 *    and a spike behind; its slot is a wide low gun-port in the front octagon.
 *  - Black market: a patchwork of four boxes of different sizes bolted together off-centre, panels in mismatched colours,
 *    a fuel tank, a mast with a light; its slot is off the centre of the main box's face.
 *
 *  Everything stays inside the keep-out sphere (stations.ts KEEP_OUT), so the ship never flies through a hull. Pure. */
import { KEEP_OUT, SPINDLE_HALF, StationType } from './stations';

/** Face tones: the hull, the accent, the second accent, rust. */
export const enum Tone { Hull = 0, Accent = 1, Accent2 = 2, Rust = 3 }

export interface Face {
  /** Vertex indices in order round the face. */
  readonly v: readonly number[];
  readonly tone: Tone;
  /** Outward unit normal and the centre, local. */
  readonly nx: number; readonly ny: number; readonly nz: number;
  readonly cx: number; readonly cy: number; readonly cz: number;
  /** Panel detail: an inset outline at this share of the face (0 none). */
  readonly inset: number;
}

export interface Shape {
  readonly type: StationType;
  /** x, y, z per vertex. */
  readonly verts: Float64Array;
  readonly faces: readonly Face[];
  /** a, b, face, other face (-1 none) per edge. */
  readonly edges: Int32Array;
  /** The slot: a rectangle square to x at `x`, centred at (y, z), half sizes hy (along y) and hz (along z). */
  readonly slot: { readonly x: number; readonly y: number; readonly z: number; readonly hy: number; readonly hz: number; readonly face: number };
  /** Spikes, barrels and masts: ax ay az bx by bz per segment, and its tone. */
  readonly segs: Float64Array; readonly segTone: Uint8Array;
  /** Running lights: x y z each, and which of the two colours. */
  readonly lights: Float64Array; readonly lightSide: Uint8Array;
  /** Lit windows: x y z and the face they sit on. */
  readonly windows: Float64Array;
  /** Tanks: x y z radius. */
  readonly tanks: Float64Array;
  /** The farthest point from the centre. */
  readonly reach: number;
}

interface Build { verts: number[]; faces: Face[]; edges: number[]; segs: number[]; segTone: number[]; lights: number[]; lightSide: number[]; windows: number[]; tanks: number[] }
const newBuild = (): Build => ({ verts: [], faces: [], edges: [], segs: [], segTone: [], lights: [], lightSide: [], windows: [], tanks: [] });

/** Adds a convex solid: its points and faces (indices into `pts`), normals out from `centre`. */
function solid(b: Build, pts: readonly (readonly number[])[], faces: readonly (readonly number[])[], tones: readonly Tone[], insets: readonly number[], centre: readonly number[]): void {
  const base = b.verts.length / 3, f0 = b.faces.length;
  for (const p of pts) b.verts.push(p[0], p[1], p[2]);
  faces.forEach((f, i) => {
    let cx = 0, cy = 0, cz = 0;
    for (const k of f) { cx += pts[k][0]; cy += pts[k][1]; cz += pts[k][2]; }
    cx /= f.length; cy /= f.length; cz /= f.length;
    let nx = cx - centre[0], ny = cy - centre[1], nz = cz - centre[2];
    // the plane's own normal (Newell), turned outward
    let px = 0, py = 0, pz = 0;
    for (let j = 0; j < f.length; j++) {
      const a = pts[f[j]], c = pts[f[(j + 1) % f.length]];
      px += (a[1] - c[1]) * (a[2] + c[2]); py += (a[2] - c[2]) * (a[0] + c[0]); pz += (a[0] - c[0]) * (a[1] + c[1]);
    }
    if (px * nx + py * ny + pz * nz < 0) { px = -px; py = -py; pz = -pz; }
    const l = Math.hypot(px, py, pz) || 1;
    nx = px / l; ny = py / l; nz = pz / l;
    b.faces.push({ v: f.map(k => k + base), tone: tones[i % tones.length], nx, ny, nz, cx, cy, cz, inset: insets[i % insets.length] });
  });
  const seen = new Map<string, number>();
  faces.forEach((f, i) => {
    for (let j = 0; j < f.length; j++) {
      const a = f[j] + base, c = f[(j + 1) % f.length] + base, key = a < c ? `${a}-${c}` : `${c}-${a}`;
      const at = seen.get(key);
      if (at === undefined) { seen.set(key, b.edges.length); b.edges.push(Math.min(a, c), Math.max(a, c), f0 + i, -1); } else b.edges[at + 3] = f0 + i;
    }
  });
}

function seg(b: Build, a: readonly number[], c: readonly number[], tone: Tone): void { b.segs.push(a[0], a[1], a[2], c[0], c[1], c[2]); b.segTone.push(tone); }
function light(b: Build, p: readonly number[], side: 0 | 1): void { b.lights.push(p[0], p[1], p[2]); b.lightSide.push(side); }
/** Windows on face `f`: `n` points round its centre at `r` of the way to its corners. */
function windows(b: Build, f: number, n: number, r: number): void {
  const face = b.faces[f];
  for (let i = 0; i < n; i++) {
    const k = face.v[i % face.v.length], k2 = face.v[(i + 1) % face.v.length], s = (i + 0.5) / n;
    const vx = b.verts[k * 3] * (1 - s) + b.verts[k2 * 3] * s, vy = b.verts[k * 3 + 1] * (1 - s) + b.verts[k2 * 3 + 1] * s, vz = b.verts[k * 3 + 2] * (1 - s) + b.verts[k2 * 3 + 2] * s;
    b.windows.push(face.cx + (vx - face.cx) * r, face.cy + (vy - face.cy) * r, face.cz + (vz - face.cz) * r, f);
  }
}

function finish(b: Build, type: StationType, slot: Shape['slot']): Shape {
  let reach = 0;
  const pts = [...b.verts, ...b.segs, ...b.lights];
  for (let i = 0; i < pts.length; i += 3) reach = Math.max(reach, Math.hypot(pts[i], pts[i + 1], pts[i + 2]));
  for (let i = 0; i < b.tanks.length; i += 4) reach = Math.max(reach, Math.hypot(b.tanks[i], b.tanks[i + 1], b.tanks[i + 2]) + b.tanks[i + 3]);
  return { type, verts: Float64Array.from(b.verts), faces: b.faces, edges: Int32Array.from(b.edges), slot, segs: Float64Array.from(b.segs), segTone: Uint8Array.from(b.segTone),
    lights: Float64Array.from(b.lights), lightSide: Uint8Array.from(b.lightSide), windows: Float64Array.from(b.windows), tanks: Float64Array.from(b.tanks), reach };
}

/** The Depot: a cuboctahedron, its +x square face at the bay (SPINDLE_HALF out, where the old bay was). */
function depot(): Shape {
  const a = SPINDLE_HALF, b = newBuild();
  const P = [[a, a, 0], [a, -a, 0], [-a, a, 0], [-a, -a, 0], [a, 0, a], [a, 0, -a], [-a, 0, a], [-a, 0, -a], [0, a, a], [0, a, -a], [0, -a, a], [0, -a, -a]];
  const sq = [[0, 4, 1, 5], [2, 6, 3, 7], [0, 8, 2, 9], [1, 10, 3, 11], [4, 8, 6, 10], [5, 9, 7, 11]];
  const xy = (sx: number, sy: number): number => (sx > 0 ? (sy > 0 ? 0 : 1) : (sy > 0 ? 2 : 3));
  const xz = (sx: number, sz: number): number => (sx > 0 ? (sz > 0 ? 4 : 5) : (sz > 0 ? 6 : 7));
  const yz = (sy: number, sz: number): number => (sy > 0 ? (sz > 0 ? 8 : 9) : (sz > 0 ? 10 : 11));
  const tri: number[][] = [];
  for (const sx of [1, -1]) for (const sy of [1, -1]) for (const sz of [1, -1]) tri.push([xy(sx, sy), xz(sx, sz), yz(sy, sz)]);
  solid(b, P, [...sq, ...tri], [Tone.Accent2, Tone.Hull, Tone.Hull, Tone.Hull, Tone.Hull, Tone.Hull, Tone.Hull, Tone.Hull, Tone.Hull, Tone.Hull, Tone.Hull, Tone.Hull, Tone.Hull, Tone.Hull],
    [0, 0.62, 0.62, 0.62, 0.62, 0.62, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5], [0, 0, 0]);
  for (let f = 6; f < 14; f++) windows(b, f, 3, 0.55);
  for (let f = 2; f < 6; f++) windows(b, f, 4, 0.82);
  // running lights at the four corners of the bay face, red and green, and two at the back
  light(b, [a, a, 0], 0); light(b, [a, -a, 0], 0); light(b, [a, 0, a], 1); light(b, [a, 0, -a], 1);
  light(b, [-a, a, 0], 0); light(b, [-a, -a, 0], 1);
  return finish(b, StationType.Depot, { x: a, y: 0, z: 0, hy: a * 0.16, hz: a * 0.46, face: 0 });
}

/** The Armory: an octagonal keep (front and back octagons and eight sides), spikes and barrels. */
function armory(): Shape {
  const L = 820, R = 1_000, b = newBuild(), P: number[][] = [];
  for (const x of [L, -L]) for (let k = 0; k < 8; k++) { const t = (k + 0.5) * Math.PI / 4; P.push([x, Math.cos(t) * R, Math.sin(t) * R]); }
  const front = [0, 1, 2, 3, 4, 5, 6, 7], back = [15, 14, 13, 12, 11, 10, 9, 8], sides: number[][] = [];
  for (let k = 0; k < 8; k++) sides.push([k, (k + 1) % 8, 8 + (k + 1) % 8, 8 + k]);
  solid(b, P, [front, back, ...sides], [Tone.Accent2, Tone.Hull, Tone.Hull, Tone.Accent2], [0, 0.55, 0.6], [0, 0, 0]);
  for (let f = 2; f < 10; f++) windows(b, f, 2, 0.5);
  // four big spikes on alternate sides: pyramids from the face out past the hull, a red light at each tip
  const apo = R * Math.cos(Math.PI / 8), TIP = 1_720;
  for (let k = 0; k < 8; k += 2) {
    const t = (k + 1) * Math.PI / 4, ny = Math.cos(t), nz = Math.sin(t), ty = -nz, tz = ny;
    const tip = [0, ny * TIP, nz * TIP];
    for (const [ax, at] of [[340, 260], [340, -260], [-340, 260], [-340, -260]]) seg(b, [ax, ny * apo + ty * at, nz * apo + tz * at], tip, Tone.Accent);
    light(b, tip, 0);
  }
  // four short turret barrels on the other sides, near the front
  for (let k = 1; k < 8; k += 2) {
    const t = (k + 1) * Math.PI / 4, ny = Math.cos(t), nz = Math.sin(t);
    seg(b, [L * 0.45, ny * apo, nz * apo], [L * 0.45 + 260, ny * (apo + 520), nz * (apo + 520)], Tone.Accent);
    light(b, [L * 0.45 + 260, ny * (apo + 520), nz * (apo + 520)], 1);
  }
  // the spike behind
  for (let k = 0; k < 8; k += 2) seg(b, P[8 + k], [-1_720, 0, 0], Tone.Accent);
  light(b, [-1_720, 0, 0], 0);
  return finish(b, StationType.Armory, { x: L, y: 0, z: 0, hy: 150, hz: 560, face: 0 });
}

/** A box's eight corners and six faces (the +x face first). */
function box(c: readonly number[], h: readonly number[]): { pts: number[][]; faces: number[][] } {
  const pts: number[][] = [];
  for (const sx of [1, -1]) for (const sy of [1, -1]) for (const sz of [1, -1]) pts.push([c[0] + sx * h[0], c[1] + sy * h[1], c[2] + sz * h[2]]);
  // index: (sx<0)*4 + (sy<0)*2 + (sz<0)
  return { pts, faces: [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]] };
}

/** The Black market: four boxes off the centre, panels in mismatched tones, a tank and a mast. */
function blackMarket(): Shape {
  const b = newBuild();
  const parts: [number[], number[], Tone[]][] = [
    [[0, 0, 0], [760, 620, 560], [Tone.Hull, Tone.Rust, Tone.Accent, Tone.Hull, Tone.Accent2, Tone.Rust]],
    [[-250, 790, 300], [420, 300, 470], [Tone.Accent2, Tone.Hull, Tone.Rust, Tone.Accent, Tone.Hull, Tone.Accent]],
    [[-480, -520, -700], [380, 330, 300], [Tone.Accent, Tone.Accent2, Tone.Hull, Tone.Rust, Tone.Accent, Tone.Hull]],
    [[560, -520, 560], [200, 170, 220], [Tone.Rust, Tone.Accent, Tone.Accent2, Tone.Hull, Tone.Rust, Tone.Accent2]],
  ];
  for (const [c, h, tones] of parts) {
    const bx = box(c, h);
    solid(b, bx.pts, bx.faces, tones, [0.6, 0, 0.7, 0.45, 0, 0.55], c);
  }
  windows(b, 2, 4, 0.6); windows(b, 4, 3, 0.7); windows(b, 6, 4, 0.5); windows(b, 12, 3, 0.6);
  b.tanks.push(250, 120, -880, 300);
  // the mast on the top box with a dish of two cross bars and a light
  const top = [-250, 1_090, 300], tip = [-250, 1_620, 300];
  seg(b, top, tip, Tone.Accent2);
  seg(b, [-250, 1_480, 120], [-250, 1_480, 480], Tone.Accent); seg(b, [-430, 1_480, 300], [-70, 1_480, 300], Tone.Accent);
  light(b, tip, 0);
  light(b, [760, 620, -560], 1); light(b, [760, -620, 560], 0); light(b, [-860, -850, -1_000], 1); light(b, [-670, 1_090, 770], 0);
  return finish(b, StationType.BlackMarket, { x: 760, y: 130, z: -90, hy: 130, hz: 380, face: 0 });
}

export const SHAPES: readonly Shape[] = [depot(), armory(), blackMarket()];
export const shapeOf = (type: number): Shape => SHAPES[type] ?? SHAPES[0];

/** How far the station's bay face stands out along its axis (the docked and launch poses are beyond it). */
export const slotOut = (type: number): number => shapeOf(type).slot.x;
/** Within the keep-out sphere with this margin. */
export const HULL_MARGIN = KEEP_OUT - 60;
