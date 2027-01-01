/** The station and the ambient ships as meshes (M5c G2): which mesh, where and turned how, each frame, for the
 *  renderer's props pass (propLayer.ts), which draws them like the player's ship and the raiders (the ships' target at
 *  4x8 samples per cell, then the glyph matching). Pure and allocation-free per frame: `Props` holds fixed arrays,
 *  `addStation` and `addTraffic` fill them.
 *
 *  - The station: its still hull along its pose (x the bay's axis, y its up), and the Depot's ring turning about the
 *    axis at SPIN (the hull no longer turns: the slot stays put). Drawn within STATION_LIVE once it is over 1.2 cells on
 *    screen; smaller, the cell painter's knot and marker stand for it. Its bay's glow follows the docking (`glow`).
 *  - The ships: each role's variant by its seed, scaled to the role's length, nose along its heading (`fwd`), level
 *    with the system's up; a drifter tumbles slowly about a seeded axis. Over 0.9 cells; smaller, the painter's speck.
 *    The livery is the faction's colour; the engines glow with the thrust. */
import type { Built } from './hullKit';
import type { Vec3 } from './math';
import { FACTION_RGB, SHIP_SHAPES, lengthOf, shipShape, variantOf } from './shipShapes';
import { SPIN, STATION_LIVE } from './stationDraw';
import { lookOfDef } from './stationLook';
import { SHAPES } from './stationShape';
import { BASE_SHAPES, shapeOfDef } from './baseShape';
import type { Station } from './stations';
import { Role, TRAFFIC_CAP, type Traffic } from './traffic';
import { sizeBoost } from './trafficLife';
import { BULK_K, FOE_FLOOR, ROLE_K, leanOf, silBoost } from './trafficSize';
import type { Quat } from './math';
import { FOE_CAP, type Foes } from './foes';
import { FOE_SHAPES, PIRATE_RGB, foeLength } from './foeShapes';
import { FOES, FoeKind } from './foeTable';

/** Every mesh the props pass can draw, in this order: the two station hulls (Depot, Armory), the Depot's ring, then the ships by role
 *  and variant. */
export const PROP_MESHES: readonly Built[] = [SHAPES[0].hull, SHAPES[1].hull, SHAPES[0].spin!, ...SHIP_SHAPES.flat().map(s => s.mesh), ...FOE_SHAPES.map(s => s.mesh), ...BASE_SHAPES.map(s => s.hull), BASE_SHAPES[2].spin!];
export const RING_MESH = 2;
export const shipMesh = (role: number, variant: number): number => 3 + role * 2 + variant;
/** The hostile kinds' meshes (foeShapes.ts) come after the traffic's. */
/** The home base's hulls (level 1-3) and its level 3 crown come last. */
export const baseMesh = (level: number): number => 3 + SHIP_SHAPES.flat().length + FOE_SHAPES.length + Math.min(3, level) - 1;
export const BASE_CROWN = 3 + SHIP_SHAPES.flat().length + FOE_SHAPES.length + 3;
export const foeMesh = (kind: number): number => 3 + SHIP_SHAPES.flat().length + kind;
/** A frame's most props: the station's two parts, every traffic slot and every foe. */
export const PROP_CAP = 2 + TRAFFIC_CAP + FOE_CAP;
/** On-screen size (cells) under which the painters' knot (station) or speck (ship) stands in for the mesh. */
export const STATION_MIN_PX = 1.2, SHIP_MIN_PX = 0.9;
/** The drifter's tumble, radians a second (slowest .. fastest by seed). */
export const TUMBLE = [0.18, 0.45] as const;

export class Props {
  n = 0;
  readonly mesh = new Uint8Array(PROP_CAP);
  /** Where, in the frame's coordinates (as the camera's). */
  readonly pos = new Float64Array(PROP_CAP * 3);
  /** The mesh's x, y and z axes in the world, scaled: 9 per prop, column by column. */
  readonly rot = new Float32Array(PROP_CAP * 9);
  /** Livery colour (0..1), and the glow level of the `pulse` parts. */
  readonly livery = new Float32Array(PROP_CAP * 3);
  readonly glow = new Float32Array(PROP_CAP);
  /** How much the lit parts are lifted out of the dark (0 the station; 1 a ship, so its hull reads against the sky, M6 J1). */
  readonly lift = new Float32Array(PROP_CAP);

  clear(): void { this.n = 0; }

  private put(mesh: number, c: Readonly<Vec3>, x: Readonly<Vec3>, y: Readonly<Vec3>, z: Readonly<Vec3>, s: number, rgb: readonly number[], glow: number, lift = 0, top = 0.85): void {
    if (this.n >= PROP_CAP) return;
    const i = this.n++, r = this.rot, o = i * 9;
    this.lift[i] = lift;
    this.mesh[i] = mesh;
    this.pos[i * 3] = c.x; this.pos[i * 3 + 1] = c.y; this.pos[i * 3 + 2] = c.z;
    r[o] = x.x * s; r[o + 1] = x.y * s; r[o + 2] = x.z * s; r[o + 3] = y.x * s; r[o + 4] = y.y * s; r[o + 5] = y.z * s;
    r[o + 6] = z.x * s; r[o + 7] = z.y * s; r[o + 8] = z.z * s;
    const m = Math.max(rgb[0], rgb[1], rgb[2], 1e-3), k = top / Math.max(m, top);
    this.livery[i * 3] = rgb[0] * k; this.livery[i * 3 + 1] = rgb[1] * k; this.livery[i * 3 + 2] = rgb[2] * k;
    this.glow[i] = glow;
  }

  private readonly a = { x: 0, y: 0, z: 0 }; private readonly b = { x: 0, y: 0, z: 0 }; private readonly c = { x: 0, y: 0, z: 0 };
  private readonly d = { x: 0, y: 0, z: 0 }; private readonly e = { x: 0, y: 0, z: 0 };

  /** The station `st` at clock `t` (seconds) for a camera at `cam` (`rows` and `tanY` of the scene grid); `glow` 0..1
   *  the bay's (the docking glide, docked). */
  addStation(st: Station, cam: Readonly<Vec3>, rows: number, tanY: number, t: number, glow = 0): void {
    const d = st.def;
    if (!d || !st.shown) return;
    const c = st.rel, dist = Math.hypot(c.x - cam.x, c.y - cam.y, c.z - cam.z), S = shapeOfDef(d);
    if (dist > STATION_LIVE || S.reach * rows / (Math.max(dist, 1) * 2 * tanY) < STATION_MIN_PX) return;
    const A = d.axis, U = d.up, V = this.a;
    V.x = A.y * U.z - A.z * U.y; V.y = A.z * U.x - A.x * U.z; V.z = A.x * U.y - A.y * U.x;
    const accent = lookOfDef(d).accent, g = 1 + 1.4 * glow;
    this.put(d.base > 0 ? baseMesh(d.base) : d.type, c, A, U, V, 1, accent, g);
    if (S.spin) {
      const th = t * SPIN, cs = Math.cos(th), sn = Math.sin(th), Y = this.b, Z = this.c;
      Y.x = U.x * cs + V.x * sn; Y.y = U.y * cs + V.y * sn; Y.z = U.z * cs + V.z * sn;
      Z.x = -U.x * sn + V.x * cs; Z.y = -U.y * sn + V.y * cs; Z.z = -U.z * sn + V.z * cs;
      this.put(d.base > 0 ? BASE_CROWN : RING_MESH, c, A, Y, Z, 1, accent, g);
    }
  }

  /** Every shown ship of `tr` at the page's clock `t`, each at the size and lean `sizeTraffic` gave it this frame. */
  addTraffic(tr: Traffic, t: number): void {
    if (!tr.enabled) return;
    for (let k = 0; k < TRAFFIC_CAP; k++) {
      if (!tr.isShown(k)) continue;
      const boost = tr.boost[k];
      if (boost <= 0) continue;   // the painter's speck
      const c = tr.rel[k], role = tr.role[k], length = tr.len[k], def = tr.def(k), seed = def?.seed ?? k;
      const F = this.a, U = this.b, R = this.c;
      shipBasis(tr.fwd[k], role, seed, t, F, U, R, this.d, this.e, tr.bank[k] + tr.roll[k], tr.upv[k]);
      const thrust = thrustOf(tr.speed[k]);
      const faction = def?.faction ?? 0;
      this.put(shipMesh(role, variantOf(seed, role)), c, F, U, R, boost * length / lengthOf(shipShape(role, seed)), FACTION_RGB[faction % FACTION_RGB.length], 1.1 + 1.1 * thrust + 1.4 * burnOf(tr.launch[k]), 1, 1.15);
    }
  }

  /** Every live foe of `fs` (their `rel` and `fwd` set): its kind's mesh in the pirates' livery (a patrol: the traffic's
   *  patrol hull in its faction's), banked into its turns, blown up when far as the traffic is (and a red bracket marks it),
   *  flashing white when hit, the engines glowing with its speed. */
  addFoes(fs: Foes, cam: Readonly<Vec3>, rows: number, tanY: number, t: number): void {
    if (!fs.enabled) return;
    for (let i = 0; i < FOE_CAP; i++) {
      if (!fs.live[i]) continue;
      const k = fs.kind[i], c = fs.rel[i], length = FOES[k].length, dist = Math.hypot(c.x - cam.x, c.y - cam.y, c.z - cam.z);
      const boost = foeBoost(fs, i, length, dist, rows, tanY);
      if (length * boost * rows / (Math.max(dist, 1) * 2 * tanY) < SHIP_MIN_PX) continue;
      const F = this.a, U = this.b, R = this.c;
      const patrol = k === FoeKind.Patrol, seed = fs.seedOf[i];
      shipBasis(fs.fwd[i], Role.Patrol, seed, t, F, U, R, this.d, this.e, fs.bank[i] + fs.roll[i], fs.upv[i]);
      const v = fs.vel[i], sp = Math.hypot(v.x, v.y, v.z), thrust = Math.min(1, 0.3 + sp / Math.max(1, FOES[k].sprint));
      const mesh = patrol ? shipMesh(Role.Patrol, variantOf(seed, Role.Patrol)) : foeMesh(k);
      const built = patrol ? lengthOf(shipShape(Role.Patrol, seed)) : foeLength(FOE_SHAPES[k]);
      const fl = fs.flash[i], base = patrol ? FACTION_RGB[Math.max(0, fs.owner[i]) % FACTION_RGB.length] : PIRATE_RGB;
      const rgb = this.flashRgb; rgb[0] = base[0] + (2.2 - base[0]) * fl; rgb[1] = base[1] + (2.2 - base[1]) * fl; rgb[2] = base[2] + (2.2 - base[2]) * fl;
      this.put(mesh, c, F, U, R, boost * length / built, rgb, 0.8 + 1.4 * thrust + 1.5 * fl, 1);
    }
  }
  private readonly flashRgb: number[] = [0, 0, 0];
}

const sF = { x: 0, y: 0, z: 0 }, sU = { x: 0, y: 0, z: 0 }, sR = { x: 0, y: 0, z: 0 }, s1 = { x: 0, y: 0, z: 0 }, s2 = { x: 0, y: 0, z: 0 }, sRel = { x: 0, y: 0, z: 0 };
/** The engines' level from the speed (the same formula at rest and under way: it does not jump when a ship sets off), and the extra burn of a launch
 *  `age` seconds old (-1: none): up in half a second, then away. */
export const thrustOf = (speed: number): number => Math.min(1, 0.25 + speed / 150);
export const burnOf = (age: number): number => age < 0 || age >= 4 ? 0 : Math.min(1, age / 0.5) * (1 - age / 4);
/** The distances over which the lean toward the camera (trafficSize.ts leanOf) comes in (nearer a ship flies as it is). */
export const ROLL_NEAR = 1_500, ROLL_FAR = 3_500;
/** The ambient ships' share of that lean (P2b: a hull leant over by all of it looked slid sideways across the sky). */
export const LEAN = 0.35;

/** Each shown ship's size and lean for this frame (M6 J1), for the painter and the props alike: `tr.roll` leans a far ship
 *  about its heading so its top (wings, deck, containers) turns toward the camera; `tr.boost` blows it up (shape kept) so its
 *  typical box is at least trafficSize.ts's floor (0 beyond MESH_FAR: the speck), less while it comes or goes (`tr.fade`). Both follow the camera's
 *  place (`cam`) only, never the way it is turned (`_q`): aiming at a ship must not change it (L1). Allocates nothing. */
export function sizeTraffic(tr: Traffic, cam: Readonly<Vec3>, _q: Readonly<Quat>, rows: number, tanY: number, t: number): void {
  if (!tr.enabled) return;
  for (let k = 0; k < TRAFFIC_CAP; k++) {
    if (!tr.isShown(k)) continue;
    const c = tr.rel[k], role = tr.role[k], length = tr.len[k], seed = tr.def(k)?.seed ?? k, shape = shipShape(role, seed);
    sRel.x = c.x - cam.x; sRel.y = c.y - cam.y; sRel.z = c.z - cam.z;
    const dist = Math.hypot(sRel.x, sRel.y, sRel.z) || 1;
    // the lean: the direction to the camera, square to the heading, measured from the ship's level up toward its port side
    shipBasis(tr.fwd[k], role, seed, t, sF, sU, sR, s1, s2, 0, tr.upv[k]);
    let roll = 0;
    if (role !== Role.Drifter && dist > ROLL_NEAR) {
      const cx = -sRel.x / dist, cy = -sRel.y / dist, cz = -sRel.z / dist, a = cx * sU.x + cy * sU.y + cz * sU.z, b = cx * sR.x + cy * sR.y + cz * sR.z;
      const w = Math.min(1, (dist - ROLL_NEAR) / (ROLL_FAR - ROLL_NEAR));
      roll = LEAN * leanOf(a, b) * w * w * (3 - 2 * w);
    }
    tr.roll[k] = roll;
    const m = shape.mesh;
    if (tr.fade[k] < 1e-3) { tr.boost[k] = 0; continue; }   // out of sight (trafficPlace.ts): not a speck either
    tr.boost[k] = silBoost(length > 1_000 ? BULK_K : ROLE_K[role], length, m.min, m.max, length / lengthOf(shape), dist, rows, tanY) * tr.fade[k];
  }
}

/** A hostile's lean toward the camera: this share of the traffic's within FOE_ROLL_NEAR (it is fought there, and still leans a
 *  little so its wings show), all of it from ROLL_FAR. Its size floor: the traffic's (trafficSize.ts), in full from FOE_FLOOR_FAR,
 *  none within FOE_TRUE (where it is shot at, the hull is drawn at its true size: the hits are measured on it), eased between. */
export const FOE_ROLL_NEAR = 0.6, FOE_TRUE = 600, FOE_FLOOR_FAR = 1_500;
/** The size floor's factor: a dreadnought reads as a hauler does, the rest as a patrol. */
const FOE_K = 1.15, DREAD_K = 1.7;
/** The most a hostile is blown up: a drone is 40 long, so reaching the floor at 25 km takes several hundred times. */
export const FOE_MAX_BOOST = 600;

/** Each live hostile's size and lean for this frame (as sizeTraffic, for the mesh, the lights and the brackets alike): `fs.roll`
 *  and `fs.boost` (0 beyond MESH_FAR: the far rule, sizeBoost's, then holds). Camera at `cam`, whichever way it is turned; allocates nothing. */
export function sizeFoes(fs: Foes, cam: Readonly<Vec3>, _q: Readonly<Quat>, rows: number, tanY: number, t: number): void {
  if (!fs.enabled) return;
  for (let i = 0; i < FOE_CAP; i++) {
    if (!fs.live[i]) continue;
    const k = fs.kind[i], c = fs.rel[i], length = FOES[k].length, patrol = k === FoeKind.Patrol, seed = fs.seedOf[i];
    sRel.x = c.x - cam.x; sRel.y = c.y - cam.y; sRel.z = c.z - cam.z;
    const dist = Math.hypot(sRel.x, sRel.y, sRel.z) || 1;
    shipBasis(fs.fwd[i], Role.Patrol, seed, t, sF, sU, sR, s1, s2, 0, fs.upv[i]);
    const cx = -sRel.x / dist, cy = -sRel.y / dist, cz = -sRel.z / dist, a = cx * sU.x + cy * sU.y + cz * sU.z, b = cx * sR.x + cy * sR.y + cz * sR.z;
    const w = Math.min(1, Math.max(0, (dist - ROLL_NEAR) / (ROLL_FAR - ROLL_NEAR))), lean = FOE_ROLL_NEAR + (1 - FOE_ROLL_NEAR) * w * w * (3 - 2 * w);
    fs.roll[i] = leanOf(a, b) * lean;
    const m = patrol ? shipShape(Role.Patrol, seed).mesh : FOE_SHAPES[k].mesh, built = patrol ? lengthOf(shipShape(Role.Patrol, seed)) : foeLength(FOE_SHAPES[k]);
    const sil = silBoost(patrol ? ROLE_K[Role.Patrol] : k === FoeKind.Dreadnought ? DREAD_K : FOE_K, length, m.min, m.max, length / built, dist, rows, tanY, FOE_MAX_BOOST, FOE_FLOOR);
    const e = Math.min(1, Math.max(0, (dist - FOE_TRUE) / (FOE_FLOOR_FAR - FOE_TRUE)));
    fs.boost[i] = sil <= 0 ? 0 : 1 + (sil - 1) * e * e * (3 - 2 * e);
  }
}

/** A hostile's drawn size factor at `dist`: the floor sizeFoes set, never under the far rule's (sizeBoost: at least a few rows). */
export function foeBoost(fs: Foes, i: number, length: number, dist: number, rows: number, tanY: number): number {
  return Math.max(fs.boost[i], sizeBoost(length, dist, rows, tanY)) * fs.fade[i];
}

/** A ship's frame: ahead `F` along `fwd`, `U` up (level with the system's +y; +x when heading near vertical), `R` to
 *  starboard (F x U); with `up` (a ship's own, carried along with its nose: shipMotion.ts carryUp) that instead; a drifter's turned about a seeded axis by its tumble at clock `t`. `t1`, `t2`: scratch. */
export function shipBasis(fwd: Readonly<Vec3>, role: number, seed: number, t: number, F: Vec3, U: Vec3, R: Vec3, t1: Vec3, t2: Vec3, bank = 0, up: Readonly<Vec3> | null = null): void {
  const fl = Math.hypot(fwd.x, fwd.y, fwd.z) || 1;
  F.x = fwd.x / fl; F.y = fwd.y / fl; F.z = fwd.z / fl;
  if (up) { R.x = F.y * up.z - F.z * up.y; R.y = F.z * up.x - F.x * up.z; R.z = F.x * up.y - F.y * up.x; }
  if (up && R.x * R.x + R.y * R.y + R.z * R.z > 1e-4) { /* its own */ } else if (Math.abs(F.y) < 0.96) { R.x = -F.z; R.y = 0; R.z = F.x; } else { R.x = 1; R.y = 0; R.z = 0; }
  const rl = Math.hypot(R.x, R.y, R.z) || 1; R.x /= rl; R.y /= rl; R.z /= rl;
  U.x = R.y * F.z - R.z * F.y; U.y = R.z * F.x - R.x * F.z; U.z = R.x * F.y - R.y * F.x;
  if (role !== Role.Drifter) {
    if (bank !== 0) {   // the lean: the wings roll about the heading, port down for a turn to port
      const cs = Math.cos(bank), sn = Math.sin(bank), ux = U.x, uy = U.y, uz = U.z;
      U.x = ux * cs - R.x * sn; U.y = uy * cs - R.y * sn; U.z = uz * cs - R.z * sn;
      R.x = R.x * cs + ux * sn; R.y = R.y * cs + uy * sn; R.z = R.z * cs + uz * sn;
    }
    return;
  }
  // the tumble: about an axis fixed by the seed, at a rate fixed by it (Rodrigues on each column)
  const ax = t1; ax.x = hs(seed, 1) - 0.5; ax.y = hs(seed, 2) - 0.2; ax.z = hs(seed, 3) - 0.5;
  const al = Math.hypot(ax.x, ax.y, ax.z) || 1; ax.x /= al; ax.y /= al; ax.z /= al;
  const th = t * (TUMBLE[0] + (TUMBLE[1] - TUMBLE[0]) * hs(seed, 4)) + hs(seed, 5) * 6.28, cs = Math.cos(th), sn = Math.sin(th);
  turn(F, ax, cs, sn, t2); turn(U, ax, cs, sn, t2); turn(R, ax, cs, sn, t2);
}

const hs = (seed: number, n: number): number => { let x = Math.imul((seed | 0) ^ n, 0x27d4eb2d); x ^= x >>> 15; x = Math.imul(x, 0x85ebca6b); x ^= x >>> 13; return (x >>> 0) / 4294967296; };
function turn(v: Vec3, ax: Readonly<Vec3>, cs: number, sn: number, t2: Vec3): void {
  const d = ax.x * v.x + ax.y * v.y + ax.z * v.z;
  t2.x = ax.y * v.z - ax.z * v.y; t2.y = ax.z * v.x - ax.x * v.z; t2.z = ax.x * v.y - ax.y * v.x;
  v.x = v.x * cs + t2.x * sn + ax.x * d * (1 - cs); v.y = v.y * cs + t2.y * sn + ax.y * d * (1 - cs); v.z = v.z * cs + t2.z * sn + ax.z * d * (1 - cs);
}
