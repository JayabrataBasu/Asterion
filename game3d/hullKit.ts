/** A small kit for building hull meshes in code from many small oriented parts (M5c G2): boxes, oriented plates, prisms
 *  and frustums (cylinders, nozzles, tanks, barrels), cones, rectangular-section rings (tori) and flat quads (windows,
 *  slots). Flat-shaded triangle lists, counter-clockwise seen from outside (each triangle is turned away from its part's
 *  inside point), as meshes.ts builds the Wren and the raider, drawn by propLayer.ts through the ships' pass.
 *
 *  Colour codes (read by the props shader):
 *  - a plain colour (every channel 0..1) is lit by the sun;
 *  - any channel above 1 glows (unlit), as in meshes.ts;
 *  - `livery(k)`: the instance's livery colour (a faction's) times k, lit;
 *  - `pulse(rgb)`: glows at the instance's glow level (engine by thrust, a bay by docking).
 *  Every part's box is kept, so tests can check bounds, proportions and that no single part dominates. Pure; runs once
 *  at load. */

export type P = readonly [number, number, number];
export type C = readonly [number, number, number];

export interface Mesh { readonly pos: Float32Array; readonly nrm: Float32Array; readonly col: Float32Array }
export interface Built extends Mesh {
  /** Triangles and parts (each primitive call is one part). */
  readonly tris: number; readonly parts: number;
  /** Bounds of every vertex. */
  readonly min: P; readonly max: P;
  /** The largest part's box volume over the whole mesh's box volume (a giant plain block reads near 1). */
  readonly biggest: number;
}

/** The instance's livery (faction) colour at strength k (0..1). */
export const livery = (k: number): C => [-Math.max(0.01, k), 0, 0];
/** Glows at the instance's glow level. */
export const pulse = (r: number, g: number, b: number): C => [r, -Math.max(0.01, g), b];

type V = [number, number, number];
const sub = (a: P, b: P): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: P, b: P, k = 1): V => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const crs = (a: P, b: P): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const nrm = (a: P): V => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

export class Kit {
  private pos: number[] = []; private nrm: number[] = []; private col: number[] = [];
  private nParts = 0; private bigVol = 0;
  private lo: V = [Infinity, Infinity, Infinity]; private hi: V = [-Infinity, -Infinity, -Infinity];

  /** A triangle, turned to face away from `inside`. */
  tri(a: P, b: P, c: P, col: C, inside: P): void {
    const u = sub(b, a), v = sub(c, a);
    let n = crs(u, v);
    const l = Math.hypot(n[0], n[1], n[2]);
    if (l < 1e-9) return;
    n = [n[0] / l, n[1] / l, n[2] / l];
    const o = sub([(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3], inside);
    if (n[0] * o[0] + n[1] * o[1] + n[2] * o[2] < 0) { [b, c] = [c, b]; n = [-n[0], -n[1], -n[2]]; }
    for (const p of [a, b, c]) {
      this.pos.push(p[0], p[1], p[2]); this.nrm.push(n[0], n[1], n[2]); this.col.push(col[0], col[1], col[2]);
      for (let i = 0; i < 3; i++) { if (p[i] < this.lo[i]) this.lo[i] = p[i]; if (p[i] > this.hi[i]) this.hi[i] = p[i]; }
    }
  }
  private quad4(a: P, b: P, c: P, d: P, col: C, inside: P): void { this.tri(a, b, c, col, inside); this.tri(a, c, d, col, inside); }

  private part(pts: readonly P[]): void {
    this.nParts++;
    const lo: V = [Infinity, Infinity, Infinity], hi: V = [-Infinity, -Infinity, -Infinity];
    for (const p of pts) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], p[i]); hi[i] = Math.max(hi[i], p[i]); }
    this.bigVol = Math.max(this.bigVol, (hi[0] - lo[0]) * (hi[1] - lo[1]) * (hi[2] - lo[2]));
  }

  /** A flat quad (a window, a slot, a panel face), facing away from `inside`. */
  quad(a: P, b: P, c: P, d: P, col: C, inside: P): void { this.part([a, b, c, d]); this.quad4(a, b, c, d, col, inside); }

  /** A convex six-faced solid from eight corners: 0-3 one end, 4-7 the other, in the same turning order. `cols`: one
   *  colour, or six (end 0, end 1, then the four sides from corner 0). */
  hexa(k: readonly P[], cols: C | readonly C[]): void {
    this.part(k);
    const inside: P = [0, 1, 2].map(i => k.reduce((s, p) => s + p[i], 0) / 8) as unknown as P;
    const cl = (i: number): C => (Array.isArray(cols[0]) ? (cols as readonly C[])[i] : cols as C);
    this.quad4(k[0], k[1], k[2], k[3], cl(0), inside); this.quad4(k[4], k[5], k[6], k[7], cl(1), inside);
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; this.quad4(k[i], k[j], k[j + 4], k[i + 4], cl(2 + i), inside); }
  }

  /** An axis-aligned box: centre, half sizes. */
  box(c: P, h: P, cols: C | readonly C[]): void {
    const [x, y, z] = c, [a, b, d] = h;
    this.hexa([[x - a, y - b, z - d], [x - a, y + b, z - d], [x - a, y + b, z + d], [x - a, y - b, z + d],
      [x + a, y - b, z - d], [x + a, y + b, z - d], [x + a, y + b, z + d], [x + a, y - b, z + d]], cols);
  }

  /** An oriented box: centre and three half-axis vectors. */
  obox(c: P, ex: P, ey: P, ez: P, cols: C | readonly C[]): void {
    const at = (sx: number, sy: number, sz: number): P => [c[0] + ex[0] * sx + ey[0] * sy + ez[0] * sz, c[1] + ex[1] * sx + ey[1] * sy + ez[1] * sz, c[2] + ex[2] * sx + ey[2] * sy + ez[2] * sz];
    this.hexa([at(-1, -1, -1), at(-1, 1, -1), at(-1, 1, 1), at(-1, -1, 1), at(1, -1, -1), at(1, 1, -1), at(1, 1, 1), at(1, -1, 1)], cols);
  }

  /** A box along x from x0 to x1, centred on (y, z), half sizes (hy, hz) at x0, scaled by `taper` at x1 and moved by
   *  `lift` up there (a wedge, a nose, a bridge). */
  taper(x0: number, x1: number, y: number, z: number, hy: number, hz: number, cols: C | readonly C[], taper = 1, lift = 0, taperZ = taper): void {
    const ring = (x: number, sy: number, sz: number, dy: number): P[] => [[x, y - hy * sy + dy, z - hz * sz], [x, y + hy * sy + dy, z - hz * sz], [x, y + hy * sy + dy, z + hz * sz], [x, y - hy * sy + dy, z + hz * sz]];
    this.hexa([...ring(x0, 1, 1, 0), ...ring(x1, taper, taperZ, lift)], cols);
  }

  /** A frustum (a cylinder when r0 = r1) from `a` to `b`, `sides` faces, radius r0 at a and r1 at b, turned by `phase`
   *  (radians) about its axis. `capA`, `capB`: colours of the end faces (null: open). `side`: the side's colour, or a
   *  function of the face index (stripes). */
  prism(a: P, b: P, r0: number, r1: number, sides: number, side: C | ((i: number) => C), capA: C | null = null, capB: C | null = null, phase = 0): void {
    const d = nrm(sub(b, a)), ref: P = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u = nrm(crs(d, ref)), w = crs(d, u);
    const ring = (c: P, r: number): P[] => Array.from({ length: sides }, (_, i) => {
      const t = phase + i / sides * 2 * Math.PI, cs = Math.cos(t) * r, sn = Math.sin(t) * r;
      return [c[0] + u[0] * cs + w[0] * sn, c[1] + u[1] * cs + w[1] * sn, c[2] + u[2] * cs + w[2] * sn];
    });
    const A = ring(a, r0), B = ring(b, r1), mid: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    this.part([...A, ...B]);
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides, col = typeof side === 'function' ? side(i) : side;
      if (r0 > 0 && r1 > 0) this.quad4(A[i], A[j], B[j], B[i], col, mid);
      else if (r0 > 0) this.tri(A[i], A[j], b, col, mid);
      else this.tri(B[i], B[j], a, col, mid);
    }
    const back = add(a, sub(a, b), 0.01), front = add(b, sub(b, a), 0.01);
    if (capA && r0 > 0) for (let i = 1; i + 1 < sides; i++) this.tri(A[0], A[i], A[i + 1], capA, front);
    if (capB && r1 > 0) for (let i = 1; i + 1 < sides; i++) this.tri(B[0], B[i], B[i + 1], capB, back);
  }

  /** A ring about the x axis at `x`: centre radius R, half width along x `hw`, half thickness across `ht`, in `segs`
   *  segments, each a small block; `col(seg, face)` with face 0 front (-x end... as hexa: 0 inner-low, see below). */
  ring(x: number, R: number, hw: number, ht: number, segs: number, col: (seg: number) => C | readonly C[], phase = 0): void {
    for (let s = 0; s < segs; s++) {
      const t0 = phase + s / segs * 2 * Math.PI, t1 = phase + (s + 1) / segs * 2 * Math.PI;
      const at = (t: number, r: number, dx: number): P => [x + dx, Math.cos(t) * r, Math.sin(t) * r];
      // end 0 at t0, end 1 at t1; corners: inner -x, outer -x, outer +x, inner +x
      this.hexa([at(t0, R - ht, -hw), at(t0, R + ht, -hw), at(t0, R + ht, hw), at(t0, R - ht, hw),
        at(t1, R - ht, -hw), at(t1, R + ht, -hw), at(t1, R + ht, hw), at(t1, R - ht, hw)], col(s));
    }
  }

  done(): Built {
    const vol = (this.hi[0] - this.lo[0]) * (this.hi[1] - this.lo[1]) * (this.hi[2] - this.lo[2]) || 1;
    return { pos: new Float32Array(this.pos), nrm: new Float32Array(this.nrm), col: new Float32Array(this.col), tris: this.pos.length / 9,
      parts: this.nParts, min: [...this.lo] as unknown as P, max: [...this.hi] as unknown as P, biggest: this.bigVol / vol };
  }
}

/** A colour scaled (panel tones). */
export const tone = (c: C, k: number): C => [c[0] * k, c[1] * k, c[2] * k];
