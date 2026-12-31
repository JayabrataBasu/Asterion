/** Ship and rock models built in code: flat-shaded triangle lists, counter-clockwise seen from outside.
 *  Ship axes: nose -Z, up +Y, right +X. A colour channel above 1 marks a part that glows (unlit). */
import { FLARE_RINGS } from './flare';

export interface Mesh { pos: Float32Array; nrm: Float32Array; col: Float32Array }

export type P = [number, number, number];
export type C = [number, number, number];

export class Builder {
  private pos: number[] = []; private nrm: number[] = []; private col: number[] = [];

  /** Adds a triangle, turned so that it faces away from `inside`. */
  tri(a: P, b: P, c: P, col: C, inside: P): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-9) return;
    nx /= l; ny /= l; nz /= l;
    const ox = (a[0] + b[0] + c[0]) / 3 - inside[0], oy = (a[1] + b[1] + c[1]) / 3 - inside[1], oz = (a[2] + b[2] + c[2]) / 3 - inside[2];
    if (nx * ox + ny * oy + nz * oz < 0) { [b, c] = [c, b]; nx = -nx; ny = -ny; nz = -nz; }
    for (const p of [a, b, c]) { this.pos.push(...p); this.nrm.push(nx, ny, nz); this.col.push(...col); }
  }

  /** A convex six-sided solid from its eight corners: 0-3 one end, 4-7 the other, in the same turning order. */
  hexa(k: P[], col: C): void {
    const inside: P = [0, 1, 2].map(i => k.reduce((s, p) => s + p[i], 0) / 8) as P;
    const quad = (a: number, b: number, c: number, d: number): void => {
      this.tri(k[a], k[b], k[c], col, inside); this.tri(k[a], k[c], k[d], col, inside);
    };
    quad(0, 1, 2, 3); quad(4, 5, 6, 7);
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; quad(i, j, j + 4, i + 4); }
  }

  /** Box along Z from z0 to z1, centred on (x, y), half sizes (w, h) at z0 and scaled by `taper` at z1. */
  box(x: number, y: number, z0: number, z1: number, w: number, h: number, col: C, taper = 1, lift = 0): void {
    const ring = (z: number, s: number, dy: number): P[] => [
      [x - w * s, y - h * s + dy, z], [x + w * s, y - h * s + dy, z], [x + w * s, y + h * s + dy, z], [x - w * s, y + h * s + dy, z],
    ];
    this.hexa([...ring(z0, 1, 0), ...ring(z1, taper, lift)], col);
  }

  done(): Mesh { return { pos: new Float32Array(this.pos), nrm: new Float32Array(this.nrm), col: new Float32Array(this.col) }; }
}

const HULL: C = [0.78, 0.78, 0.80], DARK: C = [0.36, 0.37, 0.40], RED: C = [0.85, 0.18, 0.12];
const GLASS: C = [0.12, 0.22, 0.42], GLOW: C = [2.4, 0.9, 0.35];
const NAV_PORT: C = [2.6, 0.2, 0.14], NAV_STAR: C = [0.2, 2.4, 0.5], NAV_TAIL: C = [2.4, 2.4, 2.6], COCKPIT_GLOW: C = [0.5, 1.5, 2.3];

const ENGINE_X = 2.6, ENGINE_Y = 1.3;
/** Where the Wren's four engines are, across and up. */
export const ENGINES: readonly (readonly [number, number])[] =
  [-1, 1].flatMap(sx => [-1, 1].map(sy => [sx * ENGINE_X, sy * ENGINE_Y] as const));
/** The Wren's four wing-tip cannon muzzles (ship frame), in firing order: pair 0 is 0 and 1 (upper right, lower
 *  left), pair 1 is 2 and 3 (upper left, lower right). They match the cannons wrenMesh draws. */
export const CANNONS: readonly (readonly [number, number, number])[] = [
  [13, 4.74, -9.5], [-13, -4.74, -9.5], [-13, 4.74, -9.5], [13, -4.74, -9.5],
];
/** The enemy raider's size (ship frame, nose -Z): wing span, length, height; its cannon at the nose, its engine light
 *  at the back; the radius of a sphere holding all of it. */
export const RAIDER = { span: 26, length: 22, height: 6, nose: [0, 0, -12], engine: [0, 0, 10], radius: 15 } as const;
/** Where their glowing backs end, toward the tail. */
export const ENGINE_BACK = 8.1;
const FLAME: C = [2.6, 1.1, 0.3], BOOST_FLAME: C = [0.5, 1.5, 2.8];
const FLAME_TAIL: C = [1.15, 0.22, 0.08], BOOST_TAIL: C = [0.12, 0.35, 1.15];

/** What a hull's engine flames are like (P7a): where the engines are (across, up), the flame's half width, and its colours. */
export interface FlameSpec { readonly engines: readonly (readonly [number, number])[]; readonly w: number; readonly hot: C; readonly hotBoost: C; readonly cool: C; readonly coolBoost: C }
export const WREN_FLAME: FlameSpec = { engines: ENGINES, w: 0.7, hot: FLAME, hotBoost: BOOST_FLAME, cool: FLAME_TAIL, coolBoost: BOOST_TAIL };

/** The engine flames, from z = 0 (the exits) back to z = 1, in sections so that they can bend (see flare.ts):
 *  the renderer stretches z to the flare's length. The last part thins and dims into a trailing tail. The Wren's four unless
 *  a hull's `spec` says otherwise. */
export function flameMesh(boost: boolean, spec: FlameSpec = WREN_FLAME): Mesh {
  const b = new Builder(), w = boost ? spec.w * 0.85 / 0.7 : spec.w;
  const hot = boost ? spec.hotBoost : spec.hot, cool = boost ? spec.coolBoost : spec.cool;
  const last = FLARE_RINGS - 1, width = (u: number): number => w * (u < 0.55 ? 1 - 0.55 * u : 0.7 - 1.3 * (u - 0.55));
  for (let i = 0; i < last; i++) {
    const z0 = i / last, z1 = (i + 1) / last, m = i / (last - 1);
    const col = hot.map((h, c) => h + (cool[c] - h) * m * m) as C;
    for (const [x, y] of spec.engines) b.box(x, y, z0, z1, width(z0), width(z0), col, width(z1) / width(z0));
  }
  return b.done();
}

/** The Wren, the 2D game's X-wing style fighter: about 23 long and 26 across the wing tips. */
export function wrenMesh(): Mesh {
  const b = new Builder();
  b.box(0, 0, 7, -9, 1.7, 1.4, HULL, 0.55, -0.2);         // fuselage, narrowing toward the nose
  b.box(0, -0.25, -9, -15, 0.95, 0.75, HULL, 0.35, -0.2); // nose
  b.box(0, -0.4, -14.6, -16, 0.35, 0.3, RED, 0.6);        // nose tip
  b.box(0, 1.5, 1.5, -3.5, 0.95, 0.5, GLASS, 0.6, -0.3);   // canopy
  b.box(0, 0, 7, 8.2, 1.3, 1.1, DARK);                     // tail block
  b.box(0, 1.12, 7.3, 8.0, 0.4, 0.14, NAV_TAIL);           // P11: tail beacon
  b.box(0, 1.78, -0.6, -2.6, 0.28, 0.06, COCKPIT_GLOW);      // P11: the lit cockpit strip along the canopy
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      const dihedral = 0.36 * sy;                           // the X: upper wings tilt up, lower ones down
      const tipX = sx * 13, tipY = sy * 0.6 + 11.5 * dihedral;
      const rootX = sx * 1.6, rootY = sy * 0.6;
      const t = 0.18;
      // wing plate: root chord z 1..6.5, tip chord z 2.5..5.5
      b.hexa([
        [rootX, rootY - t, 6.5], [rootX, rootY - t, 1], [tipX, tipY - t, 2.5], [tipX, tipY - t, 5.5],
        [rootX, rootY + t, 6.5], [rootX, rootY + t, 1], [tipX, tipY + t, 2.5], [tipX, tipY + t, 5.5],
      ], HULL);
      // red band near the root
      const mx = sx * 5.2, my = sy * 0.6 + (5.2 / 13) * 11.5 * dihedral;
      b.hexa([
        [mx, my - t - 0.05, 6.2], [mx, my - t - 0.05, 1.6], [mx + sx * 1.6, my + 1.6 / 13 * 11.5 * dihedral - t - 0.05, 1.8], [mx + sx * 1.6, my + 1.6 / 13 * 11.5 * dihedral - t - 0.05, 6.0],
        [mx, my + t + 0.05, 6.2], [mx, my + t + 0.05, 1.6], [mx + sx * 1.6, my + 1.6 / 13 * 11.5 * dihedral + t + 0.05, 1.8], [mx + sx * 1.6, my + 1.6 / 13 * 11.5 * dihedral + t + 0.05, 6.0],
      ], RED);
      // engine at the wing root, glowing at the back
      const ex = sx * ENGINE_X, ey = sy * ENGINE_Y;
      b.box(ex, ey, 0, 7.6, 0.85, 0.85, DARK, 1.1);
      b.box(ex, ey, 7.6, ENGINE_BACK, 0.7, 0.7, GLOW);
      // wing-tip cannon with a red muzzle
      b.box(tipX, tipY, 5, -8, 0.3, 0.3, DARK, 0.8);
      b.box(tipX, tipY, -8, -9.5, 0.22, 0.22, RED);
      b.box(tipX, tipY, 5.1, 5.9, 0.26, 0.26, sx < 0 ? NAV_PORT : NAV_STAR);   // P11: running lights, red to port and green to starboard
    }
  }
  return b.done();
}

const RAID_HULL: C = [0.85, 0.2, 0.15], RAID_DARK: C = [0.34, 0.1, 0.09], RAID_GLOW: C = [2.4, 0.75, 0.25];

/** The enemy raider: a red arrowhead with one big engine, unlike the Wren's X. Its size is RAIDER (nose at
 *  z = -12, tail at z = 10, wing tips 13 across, 3 up and down), everything inside RAIDER.radius. */
export function raiderMesh(): Mesh {
  const b = new Builder(), h = RAIDER.height / 2, nz = RAIDER.nose[2], tz = RAIDER.engine[2], sx = RAIDER.span / 2;
  const nose: P = [0, 0, nz], top: P = [0, h, -1], bot: P = [0, -h, -1], notch: P = [0, 0, 6];
  const centre: P = [0, 0, -1];
  for (const s of [-1, 1]) {
    const tip: P = [s * sx, 0, 7], back: P = [s * 3, 0, 8];
    b.tri(nose, tip, top, RAID_HULL, centre); b.tri(nose, tip, bot, RAID_DARK, centre);
    b.tri(tip, back, top, RAID_HULL, centre); b.tri(tip, back, bot, RAID_DARK, centre);
    b.tri(back, notch, top, RAID_HULL, centre); b.tri(back, notch, bot, RAID_DARK, centre);
  }
  b.box(0, 0.4, 2, tz - 0.6, 1.8, 1.4, RAID_DARK, 0.9);   // engine housing
  b.box(0, 0.4, tz - 0.6, tz, 1.4, 1.1, RAID_GLOW);       // its glowing back
  b.box(0, 1.2, -6, -1, 0.7, 0.6, [0.14, 0.12, 0.2], 1.3, 0.4); // canopy slit
  return b.done();
}

/** Integer hash -> [0,1). */
function hash(n: number): number {
  let h = Math.imul(n ^ 0x5bd1e995, 0x27d4eb2d);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/** A lumpy rock of about unit radius: an icosahedron, split `splits` times, pushed in and out by a seeded bump
 *  field. Fewer splits give the same shape in fewer triangles. */
/** A tree for the ground scenery (scatter.ts), one unit tall, base at the origin, up +Y: a short trunk and a
 *  six-sided cone of dark green, two tones so the sides read. */
export function treeMesh(): Mesh {
  const b = new Builder(), S = 6, ring = (y: number, r: number, i: number): P => [Math.cos(i * 2 * Math.PI / S) * r, y, Math.sin(i * 2 * Math.PI / S) * r];
  const TRUNK: C = [0.32, 0.22, 0.14], LEAF: C = [0.12, 0.34, 0.12], LEAF2: C = [0.16, 0.42, 0.14];
  for (let i = 0; i < S; i++) {
    b.tri(ring(0, 0.07, i), ring(0, 0.07, i + 1), ring(0.3, 0.07, i + 1), TRUNK, [0, 0.15, 0]);
    b.tri(ring(0, 0.07, i), ring(0.3, 0.07, i + 1), ring(0.3, 0.07, i), TRUNK, [0, 0.15, 0]);
    b.tri(ring(0.22, 0.34, i), ring(0.22, 0.34, i + 1), [0, 1, 0], i & 1 ? LEAF : LEAF2, [0, 0.4, 0]);
    b.tri(ring(0.22, 0.34, i), ring(0.22, 0.34, i + 1), [0, 0.22, 0], LEAF, [0, 0.4, 0]);
  }
  return b.done();
}

export function rockMesh(seed: number, splits = 2): Mesh {
  const t = (1 + Math.sqrt(5)) / 2;
  let verts: P[] = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]];
  let faces: [number, number, number][] = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4],
    [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11],
    [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  const unit = (p: P): P => { const l = Math.hypot(...p); return [p[0] / l, p[1] / l, p[2] / l]; };
  verts = verts.map(unit);
  for (let s = 0; s < splits; s++) {
    const mids = new Map<string, number>();
    const mid = (a: number, b: number): number => {
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      let i = mids.get(k);
      if (i === undefined) {
        const A = verts[a], B = verts[b];
        i = verts.push(unit([(A[0] + B[0]) / 2, (A[1] + B[1]) / 2, (A[2] + B[2]) / 2])) - 1;
        mids.set(k, i);
      }
      return i;
    };
    const next: [number, number, number][] = [];
    for (const [a, b, c] of faces) {
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    faces = next;
  }
  // a few seeded bumps and dents, plus an overall squash
  const bumps = Array.from({ length: 7 }, (_, i) => ({
    d: unit([hash(seed * 31 + i * 3) - 0.5, hash(seed * 31 + i * 3 + 1) - 0.5, hash(seed * 31 + i * 3 + 2) - 0.5]),
    k: (hash(seed * 17 + i) - 0.45) * 0.55,
  }));
  const sq: P = [0.8 + 0.4 * hash(seed + 101), 0.65 + 0.3 * hash(seed + 102), 0.85 + 0.3 * hash(seed + 103)];
  const shaped = verts.map(v => {
    let r = 1;
    for (const { d, k } of bumps) r += k * Math.max(0, v[0] * d[0] + v[1] * d[1] + v[2] * d[2]) ** 3;
    r += 0.06 * (hash(Math.round((v[0] + 2) * 97) * 7919 + Math.round((v[1] + 2) * 89) * 104729 + Math.round((v[2] + 2) * 83) + seed) - 0.5);
    return [v[0] * r * sq[0], v[1] * r * sq[1], v[2] * r * sq[2]] as P;
  });
  const tone = hash(seed + 7);
  const base: C = [0.42 + 0.12 * tone, 0.37 + 0.06 * tone, 0.32 - 0.04 * tone];
  const b = new Builder();
  for (const [i, j, k] of faces) {
    const shade = 0.88 + 0.24 * hash(i * 7 + j * 13 + k * 29 + seed);
    b.tri(shaped[i], shaped[j], shaped[k], [base[0] * shade, base[1] * shade, base[2] * shade], [0, 0, 0]);
  }
  return b.done();
}
