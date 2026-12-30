/** P7a: the eight hulls' models and engine flames for the player's ship (the 2D roster, src/sim/ships.ts), built in code like
 *  the Wren (meshes.ts `Builder`: flat-shaded triangles, nose -Z, up +Y, right +X, a channel above 1 glows). Made to read at ASCII
 *  resolution from the chase view (behind and above): each has its own planform, because the cells see the outline first:
 *    wren     the X-wing (meshes.ts, as it was)
 *    needle   a thin dart: long pointed spine, tiny delta stubs, one engine
 *    anvil    a bar of four long cannons across a squat armoured body, a ram prow, two big engines
 *    sextant  a boom with a wide flat sensor ring round it and a mast
 *    mule     a boxy hauler: a cab at the front, two columns of containers, a row of four engines
 *    shade    a dark flying wing: a chevron with glowing edges, two flat engine slits
 *    magpie   a fork: two long tractor arms reaching ahead of a black and white body, a patch plate, an askew mast
 *    hive     a catamaran carrier: two long pods joined by a deck with a lit bay and a bridge tower, four engines
 *  Pure; made once at load. `back`: the z where every engine's flame starts. */
import { Builder, type C, type Mesh, type P, flameMesh, wrenMesh, ENGINES, ENGINE_BACK, type FlameSpec, WREN_FLAME } from './meshes';

export interface HullModel { readonly id: string; readonly mesh: Mesh; readonly flame: FlameSpec; readonly back: number; /** Furthest corner from the centre. */ readonly radius: number }

const STEEL: C = [0.46, 0.47, 0.5], DARK: C = [0.3, 0.31, 0.34], GLASS: C = [0.12, 0.22, 0.42];
const RED: C = [0.85, 0.18, 0.12], GLOW: C = [2.4, 0.9, 0.35], CYAN: C = [0.1, 0.85, 1.3];

/** A convex polygon `poly` ([x, z] points, in order) extruded from y0 to y1. */
function plan(b: Builder, poly: readonly (readonly [number, number])[], y0: number, y1: number, col: C, under: C = col): void {
  let cx = 0, cz = 0;
  for (const [x, z] of poly) { cx += x; cz += z; }
  const inside: P = [cx / poly.length, (y0 + y1) / 2, cz / poly.length], n = poly.length;
  for (let i = 1; i + 1 < n; i++) {
    b.tri([poly[0][0], y1, poly[0][1]], [poly[i][0], y1, poly[i][1]], [poly[i + 1][0], y1, poly[i + 1][1]], col, inside);
    b.tri([poly[0][0], y0, poly[0][1]], [poly[i][0], y0, poly[i][1]], [poly[i + 1][0], y0, poly[i + 1][1]], under, inside);
  }
  for (let i = 0; i < n; i++) {
    const a = poly[i], c = poly[(i + 1) % n], side: C = [col[0] * 0.8, col[1] * 0.8, col[2] * 0.8];
    b.tri([a[0], y0, a[1]], [c[0], y0, c[1]], [c[0], y1, c[1]], side, inside); b.tri([a[0], y0, a[1]], [c[0], y1, c[1]], [a[0], y1, a[1]], side, inside);
  }
}
/** An upright block: centre (x, z), half sizes w across and d along, from y0 up to y1. */
const vbox = (b: Builder, x: number, z: number, y0: number, y1: number, w: number, d: number, col: C): void =>
  plan(b, [[x - w, z - d], [x + w, z - d], [x + w, z + d], [x - w, z + d]], y0, y1, col);
/** An engine: a dark housing from z0 to z1 and a glowing back to `back`. */
function engine(b: Builder, x: number, y: number, z0: number, z1: number, back: number, w: number, h: number, glow: C = GLOW): void {
  b.box(x, y, z0, z1, w, h, DARK, 1.08);
  b.box(x, y, z1, back, w * 0.82, h * 0.82, glow);
}
const mirror = (poly: readonly (readonly [number, number])[]): [number, number][] => poly.map(([x, z]) => [-x, z] as [number, number]).reverse();

// ------------------------------------------------------------------ needle
const NEEDLE_BACK = 10.5;
function needle(): Mesh {
  const b = new Builder(), W: C = [0.86, 0.88, 0.9];
  plan(b, [[0, -21], [1.1, -9], [1.4, 8], [0, NEEDLE_BACK], [-1.4, 8], [-1.1, -9]], -0.7, 0.7, W, DARK);
  b.box(0, 0.5, 1, -8, 0.7, 0.55, GLASS, 0.5, 0.1);
  b.box(0, 0.7, 8, -4, 0.28, 0.14, CYAN);   // a lit stripe down the spine
  for (const s of [-1, 1]) {
    const r: [number, number][] = [[1.2, -1], [6.2, 7.5], [6.2, 9.8], [1.2, 9]];
    plan(b, s > 0 ? r : mirror(r).map(([x, z]) => [x, z] as [number, number]), -0.2, 0.2, W, DARK);
    vbox(b, s * 6.1, 8.6, -1.4, 1.6, 0.14, 1.1, RED);   // the tip fins
    b.box(s * 0.9, -0.2, 2, -6, 0.22, 0.2, DARK);        // gun slits at the nose
  }
  engine(b, 0, 0, 5.5, NEEDLE_BACK - 0.3, NEEDLE_BACK, 0.95, 0.95, [1.4, 1.5, 2.6]);
  return b.done();
}

// ------------------------------------------------------------------ anvil
const ANVIL_BACK = 12.4;
function anvil(): Mesh {
  const b = new Builder(), HAZ: C = [0.9, 0.55, 0.1];
  plan(b, [[-5, -6], [5, -6], [8.5, 2], [7.5, 12], [-7.5, 12], [-8.5, 2]], -2.2, 2.2, STEEL, DARK);
  plan(b, [[-16, -11], [16, -11], [16, -5.5], [-16, -5.5]], -1.8, 1.8, DARK, DARK);
  for (let i = -3; i <= 3; i++) if (i % 2 === 0) plan(b, [[i * 4.2 - 1.2, -11.05], [i * 4.2 + 1.2, -11.05], [i * 4.2 + 1.2, -9.8], [i * 4.2 - 1.2, -9.8]], -1.82, 1.82, HAZ);   // hazard stripes on the bar
  plan(b, [[-4.5, -11], [4.5, -11], [0, -19]], -1.6, 1.6, STEEL, DARK);
  for (const x of [-14.2, -9.4, 9.4, 14.2]) { b.box(x, 0, -5.5, -23, 0.85, 0.85, DARK, 0.85); b.box(x, 0, -22.4, -23.4, 0.6, 0.6, RED); }
  b.box(0, 2.2, 6, -4, 2.2, 0.9, GLASS, 0.5, 0.2);
  for (const s of [-1, 1]) { plan(b, [[s * 8.5, 0], [s * 11.5, 2], [s * 11.5, 11], [s * 7.5, 12]], -1.2, 1.2, STEEL, DARK); engine(b, s * 4, 0, 8, ANVIL_BACK - 0.4, ANVIL_BACK, 2.0, 1.7); }
  return b.done();
}

// ------------------------------------------------------------------ sextant
const SEXTANT_BACK = 11;
function sextant(): Mesh {
  const b = new Builder(), TEAL: C = [0.28, 0.62, 0.66], W: C = [0.86, 0.9, 0.9];
  plan(b, [[0, -17], [1.4, -8], [1.7, 9], [0, SEXTANT_BACK], [-1.7, 9], [-1.4, -8]], -1.2, 1.2, W, DARK);
  b.box(0, 1.1, 2, -9, 0.8, 0.55, GLASS, 0.5, 0.1);
  const N = 18, R = 12.5, hw = 1.2, c0 = -1;
  for (let i = 0; i < N; i++) {   // the sensor ring, flat
    const a0 = i / N * Math.PI * 2, a1 = (i + 1) / N * Math.PI * 2;
    const q = (a: number, r: number): [number, number] => [Math.cos(a) * r, c0 + Math.sin(a) * r];
    plan(b, [q(a0, R - hw), q(a0, R + hw), q(a1, R + hw), q(a1, R - hw)], -0.35, 0.35, i % 3 === 0 ? CYAN : TEAL, DARK);
  }
  for (const [x0, z0, x1, z1] of [[1.5, c0, R - hw, c0], [-1.5, c0, -(R - hw), c0], [0, c0 + 1.7, 0, c0 + R - hw], [0, c0 - 1.7, 0, c0 - R + hw]] as const) {
    const horiz = z0 === z1, w = 0.3;
    plan(b, horiz ? [[x0, z0 - w], [x1, z1 - w], [x1, z1 + w], [x0, z0 + w]] : [[x0 - w, z0], [x1 - w, z1], [x1 + w, z1], [x0 + w, z0]], -0.22, 0.22, DARK);
  }
  vbox(b, 0, 5, 1.2, 7, 0.28, 0.28, STEEL);   // the mast and its dish
  plan(b, Array.from({ length: 8 }, (_, i) => [Math.cos(i / 8 * Math.PI * 2) * 2.4, 5 + Math.sin(i / 8 * Math.PI * 2) * 2.4] as [number, number]), 6.8, 7.3, W, DARK);
  b.box(0, 0, -17, -20, 0.22, 0.22, RED);
  engine(b, 0, 0, 5, SEXTANT_BACK - 0.3, SEXTANT_BACK, 1.1, 1.1, [0.6, 1.8, 2.2]);
  return b.done();
}

// ------------------------------------------------------------------ mule
const MULE_BACK = 18;
function mule(): Mesh {
  const b = new Builder(), CONT: C[] = [[0.7, 0.25, 0.18], [0.75, 0.55, 0.15], [0.2, 0.5, 0.52], [0.35, 0.45, 0.65], [0.3, 0.52, 0.25], [0.7, 0.7, 0.68]], YEL: C = [0.8, 0.62, 0.12];
  plan(b, [[-3.2, -6], [3.2, -6], [3.6, 15], [-3.6, 15]], -2.6, 2.6, DARK);
  let k = 0;
  for (const z of [0.5, 6.5, 12]) for (const s of [-1, 1]) {
    const h = 2.8 + (k % 3) * 0.7, c = CONT[k++ % CONT.length];
    vbox(b, s * 7.2, z, -2.8, h, 3.4, 2.8, c);
    vbox(b, s * 7.2, z, h, h + 0.15, 3.0, 0.4, [c[0] * 0.6, c[1] * 0.6, c[2] * 0.6]);
  }
  plan(b, [[-3.2, -15], [3.2, -15], [3.6, -5.5], [-3.6, -5.5]], -1.8, 2.6, YEL, DARK);
  plan(b, [[-2.2, -15], [2.2, -15], [0, -18.5]], -1.4, 1.8, YEL, DARK);
  b.box(0, 2.9, -5.6, -12.5, 2.3, 0.6, GLASS, 0.6, 0.2);
  for (const s of [-1, 1]) { vbox(b, s * 4.4, -9.5, 2.6, 4, 1.1, 1.1, STEEL); b.box(s * 4.4, 3.5, -9.5, -13, 0.28, 0.28, DARK); }
  plan(b, [[-10.2, 14.8], [10.2, 14.8], [10.2, MULE_BACK - 1], [-10.2, MULE_BACK - 1]], -2.4, 2.4, DARK);
  for (const x of [-7.5, -2.5, 2.5, 7.5]) engine(b, x, 0, MULE_BACK - 3.2, MULE_BACK - 0.4, MULE_BACK, 1.55, 1.7);
  return b.done();
}

// ------------------------------------------------------------------ shade
const SHADE_BACK = 8.2;
function shade(): Mesh {
  const b = new Builder(), SK: C = [0.2, 0.2, 0.27], EDGE: C = [0.2, 1.4, 2.0];
  plan(b, [[0, -15], [3.4, -4], [3.4, 7], [-3.4, 7], [-3.4, -4]], -0.55, 0.95, SK, [0.1, 0.1, 0.14]);
  b.box(0, 0.95, 2, -7, 0.9, 0.3, GLASS, 0.4, 0.05);
  for (const s of [-1, 1]) {
    const wing: [number, number][] = [[3.2, -5], [16.5, 8.5], [16.5, 10.2], [3.2, 5.2]];
    plan(b, s > 0 ? wing : mirror(wing), -0.28, 0.28, SK, [0.1, 0.1, 0.14]);
    const edge: [number, number][] = [[3.2, -5], [16.5, 8.5], [16.2, 8.9], [2.9, -4.5]];
    plan(b, s > 0 ? edge : mirror(edge), 0.29, 0.42, EDGE);
    b.box(s * 2.3, 0, 5, SHADE_BACK - 0.4, 1.0, 0.5, DARK, 1.05); b.box(s * 2.3, 0, SHADE_BACK - 0.4, SHADE_BACK, 0.85, 0.4, [0.9, 0.3, 1.7]);
  }
  return b.done();
}

// ------------------------------------------------------------------ magpie
const MAGPIE_BACK = 10.2;
function magpie(): Mesh {
  const b = new Builder(), BLK: C = [0.16, 0.16, 0.19], WHT: C = [0.82, 0.82, 0.8], HAZ: C = [0.85, 0.5, 0.1], TRACT: C = [0.3, 1.8, 0.7];
  plan(b, [[-3.8, -4], [3.8, -4], [4.8, 10], [-4.8, 10]], -2, 2, BLK, DARK);
  plan(b, [[-2.5, -10], [2.5, -10], [3.4, -4], [-3.4, -4]], -1.3, 1.9, WHT, DARK);
  b.box(0, 2, -4, -9, 1.8, 0.55, GLASS, 0.6, 0.15);
  plan(b, [[-9.5, -4], [9.5, -4], [9.5, -1.6], [-9.5, -1.6]], -1, 1, HAZ, DARK);
  for (const s of [-1, 1]) {
    plan(b, s > 0 ? [[7.2, -1.6], [10, -1.6], [10, -21], [7.2, -21]] : [[-10, -1.6], [-7.2, -1.6], [-7.2, -21], [-10, -21]], -0.9, 0.9, WHT, DARK);
    plan(b, s > 0 ? [[3.8, -21], [10, -21], [10, -19.4], [3.8, -19.4]] : [[-10, -21], [-3.8, -21], [-3.8, -19.4], [-10, -19.4]], -0.7, 0.7, BLK);   // the hooked tips
    b.box(s * 8.6, 0, -21, -22.6, 0.75, 0.75, TRACT);
    engine(b, s * 2.8, 0, 6.5, MAGPIE_BACK - 0.3, MAGPIE_BACK, 1.4, 1.3, [2.2, 1.5, 0.4]);
  }
  plan(b, [[0.5, 1], [4.4, 1], [4.4, 8], [0.5, 8]], 2, 2.25, WHT);   // a patch plate on one side only
  vbox(b, -3, 4, 2, 6.2, 0.15, 0.15, STEEL); b.box(-3, 6, 4, 2.4, 0.12, 0.12, STEEL);   // a mast, askew
  return b.done();
}

// ------------------------------------------------------------------ hive
const HIVE_BACK = 17.2;
function hive(): Mesh {
  const b = new Builder(), PALE: C = [0.62, 0.68, 0.76];
  for (const s of [-1, 1]) {
    const pod: [number, number][] = [[8, -14], [12.5, -9], [17.5, -3], [17.5, 16], [8, 16]];
    plan(b, s > 0 ? pod : mirror(pod), -2.4, 2.8, PALE, DARK);
    vbox(b, s * 12.8, 4, 2.8, 4.4, 1.3, 1.3, STEEL);   // the pod turrets
    b.box(s * 12.8, 3.6, 4, -2, 0.3, 0.3, DARK);
    for (const x of [10.5, 15]) engine(b, s * x, 0.2, 13, HIVE_BACK - 0.4, HIVE_BACK, 1.45, 1.5, [1.5, 1.7, 2.6]);
  }
  plan(b, [[-8.2, -4], [8.2, -4], [8.2, 15.5], [-8.2, 15.5]], -1.2, 1.2, DARK, DARK);
  plan(b, [[-3.6, 2], [3.6, 2], [3.6, 13], [-3.6, 13]], 1.21, 1.35, [1.7, 1, 0.3]);   // the lit bay
  plan(b, [[-3.8, -4], [3.8, -4], [2.4, -11], [-2.4, -11]], -1.2, 3.4, PALE, DARK);   // the bridge tower
  b.box(0, 3.4, -5, -9.5, 1.8, 0.5, GLASS, 0.6, 0.1);
  for (const s of [-1, 1]) plan(b, [[s * 4.2, 1], [s * 6.2, 1], [s * 6.2, 14], [s * 4.2, 14]], 1.21, 2.2, STEEL, DARK);   // bay walls
  return b.done();
}

function radiusOf(m: Mesh): number {
  let r = 0;
  for (let i = 0; i < m.pos.length; i += 3) r = Math.max(r, Math.hypot(m.pos[i], m.pos[i + 1], m.pos[i + 2]));
  return r;
}
const flame = (engines: readonly (readonly [number, number])[], w: number, hot: C, hotBoost: C = [0.5, 1.5, 2.8]): FlameSpec =>
  ({ engines, w, hot, hotBoost, cool: [hot[0] * 0.44, hot[1] * 0.2, hot[2] * 0.27], coolBoost: [0.12, 0.35, 1.15] });

/** Every hull, in the roster's order (ships.ts ROSTER). */
export const HULL_IDS: readonly string[] = ['wren', 'needle', 'anvil', 'sextant', 'mule', 'shade', 'magpie', 'hive'];
const built = new Map<string, HullModel>();
/** How much each model is drawn smaller than it was built, so that the chase view (a fixed distance) is not covered by a wide hull: about 26 across at most. */
const SCALE: Readonly<Record<string, number>> = { anvil: 0.82, sextant: 0.82, mule: 0.78, shade: 0.8, magpie: 0.88, hive: 0.72 };
function shrunk(h: HullModel): HullModel {
  const k = SCALE[h.id];
  if (!k) return h;
  const pos = Float32Array.from(h.mesh.pos, v => v * k), f = h.flame;
  return { id: h.id, mesh: { pos, nrm: h.mesh.nrm, col: h.mesh.col }, back: h.back * k, radius: h.radius * k,
    flame: { ...f, engines: f.engines.map(([x, y]) => [x * k, y * k] as const), w: f.w * k } };
}
function make(id: string): HullModel { return shrunk(build(id)); }
function build(id: string): HullModel {
  switch (id) {
    case 'needle': { const m = needle(); return { id, mesh: m, flame: flame([[0, 0]], 1.05, [1.5, 1.6, 2.8], [0.8, 1.6, 3]), back: NEEDLE_BACK, radius: radiusOf(m) }; }
    case 'anvil': { const m = anvil(); return { id, mesh: m, flame: flame([[-4, 0], [4, 0]], 1.5, [2.8, 1.0, 0.2]), back: ANVIL_BACK, radius: radiusOf(m) }; }
    case 'sextant': { const m = sextant(); return { id, mesh: m, flame: flame([[0, 0]], 0.9, [0.5, 1.9, 2.3], [0.5, 1.5, 2.8]), back: SEXTANT_BACK, radius: radiusOf(m) }; }
    case 'mule': { const m = mule(); return { id, mesh: m, flame: flame([[-7.5, 0], [-2.5, 0], [2.5, 0], [7.5, 0]], 1.3, [2.4, 1.6, 0.4]), back: MULE_BACK, radius: radiusOf(m) }; }
    case 'shade': { const m = shade(); return { id, mesh: m, flame: flame([[-2.3, 0], [2.3, 0]], 0.8, [0.9, 0.3, 1.8], [0.5, 0.5, 2.6]), back: SHADE_BACK, radius: radiusOf(m) }; }
    case 'magpie': { const m = magpie(); return { id, mesh: m, flame: flame([[-2.8, 0], [2.8, 0]], 1.1, [2.4, 1.7, 0.4]), back: MAGPIE_BACK, radius: radiusOf(m) }; }
    case 'hive': { const m = hive(); return { id, mesh: m, flame: flame([[-15, 0.2], [-10.5, 0.2], [10.5, 0.2], [15, 0.2]], 1.15, [1.6, 1.9, 2.8], [0.6, 1.4, 2.8]), back: HIVE_BACK, radius: radiusOf(m) }; }
    default: { const m = wrenMesh(); return { id: 'wren', mesh: m, flame: WREN_FLAME, back: ENGINE_BACK, radius: radiusOf(m) }; }
  }
}
/** The model of hull `id` (the Wren's for an unknown one), made on first use and kept. */
export function hullModel(id: string): HullModel {
  const k = HULL_IDS.includes(id) ? id : 'wren';
  let m = built.get(k);
  if (!m) { m = make(k); built.set(k, m); }
  return m;
}
/** The index of a hull in HULL_IDS (the Wren's, 0, for an unknown one). */
export const hullIndex = (id: string): number => Math.max(0, HULL_IDS.indexOf(id));
export { flameMesh, ENGINES };
