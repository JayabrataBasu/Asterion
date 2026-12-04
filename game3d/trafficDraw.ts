/** The ambient ships (M5b F5, traffic.ts) in characters, painted into the page's cell canvas as the sites' and the
 *  station are (hazardDraw.ts). Each role has its own small silhouette, a wireframe in line glyphs that follow their
 *  slope on screen: the hauler a long boxy hull with a cab and a stack of cargo boxes, the shuttle a small stubby
 *  diamond with wing stubs, the patrol an arrowhead with a fin, the drifter a lump with a long ion tail. The hull takes
 *  its colour from the system's faction. Running lights: red to port, green to starboard, a white strobe and the engine's
 *  glow (warm, cyan, blue-white, ion blue) that swells with the ship's speed. From far away a ship is a blinking light.
 *  Meshes are made once; a frame makes nothing and takes at most BUDGET cells. */
import { CRISP, type CellCanvas, Pri, type Projector, Role as CellRole, type Rgb } from './dogCells';
import { HazardPainter } from './hazardDraw';
import { type Vec3, v3 } from './math';
import { ROLES, Role, TRAFFIC_CAP, type Traffic } from './traffic';

/** The most cells a frame's traffic takes (the scene canvas holds 8192). */
export const TRAFFIC_BUDGET = 2_400;
/** Hull colours by faction (the galaxy has four), and what each role adds. */
export const FACTION_RGB: readonly Rgb[] = [[0.75, 1.0, 1.45], [1.35, 0.95, 0.6], [0.8, 1.4, 0.85], [1.3, 0.85, 1.4]];
const ENGINE: readonly Rgb[] = [[2.4, 1.3, 0.5], [0.6, 1.8, 2.4], [1.4, 1.8, 2.8], [0.8, 1.4, 3.0]];
const RED: Rgb = [3.0, 0.4, 0.35], GREEN: Rgb = [0.4, 2.8, 0.7], WHITE: Rgb = [3.2, 3.2, 3.0];
const at = { x: 0, y: 0, depth: 0 };

/** A light on a hull: where (local x ahead, y up, z to starboard) and which: 0 red, 1 green, 2 strobe, 3 engine. */
interface Light { x: number; y: number; z: number; kind: 0 | 1 | 2 | 3 }
interface Mesh { verts: Float64Array; edges: Uint8Array; keys: number; lights: Light[]; reach: number }

class Build {
  v: number[] = []; e: number[] = []; lights: Light[] = [];
  vert(x: number, y: number, z: number): number { this.v.push(x, y, z); return this.v.length / 3 - 1; }
  edge(a: number, b: number): void { this.e.push(a, b); }
  /** A box's eight corners, twelve edges (`top`: the front ring and the posts only, for boxes sitting on others). */
  box(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, top = false): number[] {
    const i: number[] = [];
    for (const sx of [1, -1]) for (const sy of [1, -1]) for (const sz of [1, -1]) i.push(this.vert(cx + sx * hx, cy + sy * hy, cz + sz * hz));
    // index = (sx<0)*4 + (sy<0)*2 + (sz<0)
    const ring = [[0, 1], [1, 3], [3, 2], [2, 0]], post = [[0, 4], [1, 5], [2, 6], [3, 7]], back = [[4, 5], [5, 7], [7, 6], [6, 4]];
    for (const [a, b] of post) this.edge(i[a], i[b]);
    for (const [a, b] of ring) this.edge(i[a], i[b]);
    if (!top) for (const [a, b] of back) this.edge(i[a], i[b]);
    return i;
  }
  light(x: number, y: number, z: number, kind: 0 | 1 | 2 | 3): void { this.lights.push({ x, y, z, kind }); }
  done(keys: number, reach: number): Mesh { return { verts: Float64Array.from(this.v), edges: Uint8Array.from(this.e), keys, lights: this.lights, reach }; }
}

/** The hauler: a long boxy hull, a cab at the bow, two stacks of cargo boxes on its back, the engine plate at the stern. */
function hauler(): Mesh {
  const b = new Build();
  const s0 = b.vert(-100, 0, 0), s1 = b.vert(98, 0, 0); b.edge(s0, s1);
  b.box(-10, 0, 0, 75, 14, 16);
  b.box(80, 3, 0, 17, 10, 10);
  b.box(-45, 25, 0, 26, 10, 13, true); b.box(8, 25, 0, 20, 10, 13, true);
  const p = [b.vert(-98, 9, -12), b.vert(-98, 9, 12), b.vert(-98, -9, 12), b.vert(-98, -9, -12)];
  for (let i = 0; i < 4; i++) b.edge(p[i], p[(i + 1) % 4]);
  b.light(63, 0, -17, 0); b.light(63, 0, 17, 1); b.light(-5, 37, 0, 2); b.light(-102, 0, 0, 3);
  return b.done(13, 100);
}
/** The shuttle: a stubby diamond with two wing stubs. */
function shuttle(): Mesh {
  const b = new Build();
  const n = b.vert(36, 0, 0), t = b.vert(-30, 0, 0), m = [b.vert(5, 10, 0), b.vert(5, 0, 12), b.vert(5, -6, 0), b.vert(5, 0, -12)];
  for (let i = 0; i < 4; i++) { b.edge(n, m[i]); b.edge(t, m[i]); b.edge(m[i], m[(i + 1) % 4]); }
  const wl = b.vert(-8, 0, -26), wr = b.vert(-8, 0, 26); b.edge(m[3], wl); b.edge(wl, t); b.edge(m[1], wr); b.edge(wr, t);
  b.light(-8, 0, -26, 0); b.light(-8, 0, 26, 1); b.light(-6, 10, 0, 2); b.light(-33, 0, 0, 3);
  return b.done(8, 36);
}
/** The patrol: an arrowhead, swept wings, a fin and engine nacelles. */
function patrol(): Mesh {
  const b = new Build();
  const n = b.vert(56, 0, 0), wl = b.vert(-46, -3, -52), wr = b.vert(-46, -3, 52), t = b.vert(-36, 0, 0), f = b.vert(-34, 17, 0);
  b.edge(n, wl); b.edge(n, wr); b.edge(wl, t); b.edge(wr, t); b.edge(n, f); b.edge(f, t); b.edge(n, t); b.edge(f, wl); b.edge(f, wr);
  const nl = b.vert(-62, -3, -52), nr = b.vert(-62, -3, 52); b.edge(wl, nl); b.edge(wr, nr);
  b.light(-46, -3, -52, 0); b.light(-46, -3, 52, 1); b.light(-34, 19, 0, 2); b.light(-64, -3, -52, 3); b.light(-64, -3, 52, 3);
  return b.done(7, 58);
}
/** The drifter: a lump of a hull, uneven, a bright core. */
function drifter(): Mesh {
  const b = new Build();
  const a = b.vert(32, 2, 0), t = b.vert(-30, -2, 0), m = [b.vert(2, 15, 3), b.vert(0, 0, 13), b.vert(4, -11, -2), b.vert(-3, 3, -17)];
  for (let i = 0; i < 4; i++) { b.edge(a, m[i]); b.edge(t, m[i]); b.edge(m[i], m[(i + 1) % 4]); }
  b.light(3, 14, 3, 2); b.light(-32, -2, 0, 3);
  return b.done(6, 32);
}
export const MESHES: readonly Mesh[] = [hauler(), shuttle(), patrol(), drifter()];
const MAXV = 40;
/** The length of a mesh as built, so each role's scale follows its table. */
const NOMINAL = [200, 70, 108, 62];

export class TrafficPainter extends HazardPainter {
  private readonly F = v3(); private readonly U = v3(); private readonly R = v3(); private readonly o = v3();
  private readonly wv = new Float64Array(MAXV * 3);
  private readonly sx = new Float64Array(MAXV); private readonly sy = new Float64Array(MAXV); private readonly ok = new Uint8Array(MAXV);
  /** Ships painted in the last frame (the harness reads it). */
  drawn = 0;

  constructor() { super(); this.budget = TRAFFIC_BUDGET; }

  /** A line glyph for a screen direction (y up; a cell is twice as tall as wide). */
  private static slope(dx: number, dy: number): string {
    const ax = Math.abs(dx), ay = Math.abs(dy) * 2;
    if (ay < ax * 0.45) return '─';
    if (ax < ay * 0.45) return '│';
    return (dx > 0) === (dy > 0) ? '╱' : '╲';
  }

  /** Paints every shown ship of `tr` (the ships' `rel` and `fwd` are set) for the camera `proj` holds, at the page's clock `t`. */
  paintTraffic(canvas: CellCanvas, proj: Projector, tr: Traffic, t: number): void {
    this.c = canvas; this.p = proj; this.used = 0; this.drawn = 0;
    this.cols = proj.cols; this.rows = proj.rows; this.tanY = proj.tanY;
    if (!tr.enabled) return;
    const cam = proj.camPos;
    for (let k = 0; k < TRAFFIC_CAP; k++) {
      if (!tr.isShown(k)) continue;
      const c = tr.rel[k], dist = Math.hypot(c.x - cam.x, c.y - cam.y, c.z - cam.z), role = tr.role[k], info = ROLES[role], seed = tr.def(k)?.seed ?? k;
      const faction = tr.def(k)?.faction ?? 0;
      this.ship(c, tr.fwd[k], dist, role, info.length, faction, tr.speed[k], tr.state[k], t, seed, k);
      this.drawn++;
    }
  }

  private ship(c: Vec3, f: Vec3, dist: number, role: number, length: number, faction: number, speed: number, state: number, t: number, seed: number, slot: number): void {
    const m = MESHES[role], k = length / NOMINAL[role], px = length * this.rows / (dist * 2 * this.tanY);
    const hull = FACTION_RGB[faction % FACTION_RGB.length], eng = ENGINE[role];
    // a strobe's blink: a short flash every 1.4 s, each ship out of step
    const ph = ((t + (seed % 97) * 0.0151 + slot * 0.37) % 1.4) / 1.4, strobe = ph < 0.1 ? 1 : 0, pulse = 0.75 + 0.25 * Math.sin(t * 3 + seed);
    // a speck: a blinking light only
    if (px < 0.9) {
      if (!this.p.project(c, at)) return;
      const lit = strobe ? 2.6 : 0.9;
      this.put(at.x, at.y, strobe ? '✦' : '·', strobe ? WHITE : eng, lit, at.depth, Pri.Hull, CellRole.Flare, CRISP);
      return;
    }
    // the hull's frame: ahead, up, to starboard
    const F = this.F, U = this.U, R = this.R, o = this.o;
    F.x = f.x; F.y = f.y; F.z = f.z;
    // R = F x up (up = +y; when ahead is near vertical, +x), U = R x F
    if (Math.abs(F.y) < 0.96) { R.x = -F.z; R.y = 0; R.z = F.x; } else { R.x = 1; R.y = 0; R.z = 0; }
    const rl = Math.hypot(R.x, R.y, R.z) || 1; R.x /= rl; R.y /= rl; R.z /= rl;
    U.x = R.y * F.z - R.z * F.y; U.y = R.z * F.x - R.x * F.z; U.z = R.x * F.y - R.y * F.x;
    // the mesh in the world
    const nv = Math.min(MAXV, m.verts.length / 3), wv = this.wv;
    for (let i = 0; i < nv; i++) {
      const x = m.verts[i * 3] * k, y = m.verts[i * 3 + 1] * k, z = m.verts[i * 3 + 2] * k;
      o.x = c.x + F.x * x + U.x * y + R.x * z; o.y = c.y + F.y * x + U.y * y + R.y * z; o.z = c.z + F.z * x + U.z * y + R.z * z;
      wv[i * 3] = o.x; wv[i * 3 + 1] = o.y; wv[i * 3 + 2] = o.z;
      this.ok[i] = this.p.project(o, at) ? 1 : 0; this.sx[i] = at.x; this.sy[i] = at.y;
    }
    const edges = m.edges, ne = edges.length >> 1, ee = px < 3 ? Math.min(ne, m.keys) : ne, shade = 0.55 + 0.45 * Math.min(1, px / 6);
    for (let e = 0; e < ee; e++) {
      const a = edges[e * 2], b = edges[e * 2 + 1];
      const g = this.ok[a] && this.ok[b] ? TrafficPainter.slope(this.sx[b] - this.sx[a], this.sy[b] - this.sy[a]) : '█';
      // the spine and the first lines carry the faction's colour a little brighter
      this.line(wv[a * 3], wv[a * 3 + 1], wv[a * 3 + 2], wv[b * 3], wv[b * 3 + 1], wv[b * 3 + 2], g, g, hull, (e < 4 ? 1.25 : 0.95) * shade, (e < 4 ? 1.25 : 0.95) * shade, Pri.Hull, CellRole.Smoke, CRISP, false);
    }
    // the engine's exhaust: a short line behind, longer the faster it goes
    const thrust = state === 2 ? 0.25 : Math.min(1, 0.35 + speed / 160);
    // lights
    for (let i = 0; i < m.lights.length; i++) {
      const L = m.lights[i], x = L.x * k, y = L.y * k, z = L.z * k;
      o.x = c.x + F.x * x + U.x * y + R.x * z; o.y = c.y + F.y * x + U.y * y + R.y * z; o.z = c.z + F.z * x + U.z * y + R.z * z;
      if (!this.p.project(o, at)) continue;
      if (L.kind === 3) {
        this.blob(o, 14 * k * (0.7 + thrust), 2, '▓', '▒', eng, (0.8 + 0.5 * thrust) * pulse, Pri.Hull, CellRole.Flare, CRISP);
        if (px >= 3) {
          const l = (60 + 220 * thrust) * k, bx = o.x - F.x * l, by = o.y - F.y * l, bz = o.z - F.z * l;
          this.line(o.x, o.y, o.z, bx, by, bz, '·', ' ', eng, 1.0 * thrust, 0.05, Pri.Trail, CellRole.Trail, CRISP, false);
        }
      } else if (L.kind === 2) {
        if (strobe) this.put(at.x, at.y, '✦', WHITE, 2.8, at.depth, Pri.Hull, CellRole.Flare, CRISP);
        else this.put(at.x, at.y, '·', WHITE, 0.6, at.depth, Pri.Hull, CellRole.Flare, CRISP);
      } else this.put(at.x, at.y, '●', L.kind === 0 ? RED : GREEN, 1.7, at.depth, Pri.Hull, CellRole.Flare, CRISP);
    }
    // the drifter's tail: long and faint, away from its heading
    if (role === Role.Drifter) {
      const l = 1_100;
      this.line(c.x - F.x * 40, c.y - F.y * 40, c.z - F.z * 40, c.x - F.x * l, c.y - F.y * l, c.z - F.z * l, '*', '·', eng, 1.5, 0.12, Pri.Trail, CellRole.Trail, CRISP, true);
    }
  }
}
