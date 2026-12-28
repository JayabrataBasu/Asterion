/** How a ship flies its way (P2), pure: what each kind can do (LIMITS), its speed along the way (`Profile`: eased changes between steady speeds, so
 *  s(t) is a formula in t, never a sum over frames), whole journeys made of such ways with hidden times between them (`Route`), and the pose at an
 *  instant (`routePose`): place, velocity, nose, bank and thrust, all from the clock alone and the same bit for bit in whatever order they are asked.
 *
 *  The nose is the way it goes: a formation's sidestep is part of the place, and the velocity is the place's own rate of change. The bank answers the
 *  sideways acceleration averaged over a short window set a little ahead of now (the way ahead is known), so a ship begins to roll before it turns, as
 *  a flown one does. Nothing here allocates once a route is made. */
import type { Vec3 } from './math';
import { type NpcPath, PATH_Q, PATH_S, buildPath, newPathPoint, pathAt, pathReg, sharpest } from './npcPath';

/** What a kind of ship can do: units a second and a second squared; `roll` seconds from level to a full turn's bank; `jerk` how fast its thrust may change. */
export interface Limits { readonly name: string; readonly vMax: number; readonly vMin: number; readonly aFwd: number; readonly aBrake: number; readonly aLat: number; readonly roll: number; readonly jerk: number }
const lim = (name: string, vMax: number, aFwd: number, aBrake: number, aLat: number, roll: number, jerk: number): Limits => ({ name, vMax, vMin: 0.3 * vMax, aFwd, aBrake, aLat, roll, jerk });
export const enum Kin { Hauler = 0, Shuttle = 1, Patrol = 2, Drifter = 3, Bulk = 4 }
export const LIMITS: readonly Limits[] = [
  lim('hauler', 170, 12, 14, 12, 4.5, 8), lim('shuttle', 260, 35, 40, 45, 1.6, 40), lim('patrol', 300, 50, 55, 90, 1.2, 80), lim('drifter', 240, 20, 22, 25, 2.6, 15), lim('bulk', 90, 4, 4.5, 4, 8, 2),
];
/** Ways are laid for this share of the sideways limit, so a formation's outer ship and a small error stay inside it. */
export const TURN_SHARE = 0.8;
/** The bank for a sideways acceleration: atan(a / BANK_G), at most BANK_MAX. */
export const BANK_G = 60, BANK_MAX = 1.1;
export const bankOf = (a: number): number => Math.max(-BANK_MAX, Math.min(BANK_MAX, Math.atan(a / BANK_G)));

// ------------------------------------------------------------------ speed along the way

/** Steady speeds joined by eased changes: piece i lasts D[i] s from t0[i], from speed v0[i] to v1[i], starting s0[i] along the way. */
export interface Profile { readonly n: number; readonly T: number; readonly len: number; readonly t0: Float64Array; readonly s0: Float64Array; readonly v0: Float64Array; readonly v1: Float64Array; readonly D: Float64Array }
/** A stretch of the way flown at `v` at most; `wait` seconds at rest at its start (a berth: v 0, no length). */
export interface Zone { len: number; v: number; wait?: number }

/** Seconds an eased change from a to b takes within the limits: its acceleration is 6u(1-u) (b-a)/D (at most 1.5 of the mean), its jerk at most 6(b-a)/D^2. */
export function changeTime(a: number, b: number, l: Limits): number {
  const d = Math.abs(b - a); if (d < 1e-9) return 0;
  return Math.max(1.5 * d / (b > a ? l.aFwd : l.aBrake), Math.sqrt(6 * d / l.jerk));
}
const changeWay = (a: number, b: number, l: Limits): number => (a + b) / 2 * changeTime(a, b, l);

/** The profile through `zones`: each change of speed is made in the faster of the two stretches (it has slowed down before a slow one begins, and
 *  speeds up only once it is out of it); where a stretch is too short to reach its speed and slow again, its speed is lowered. `vIn` and `vOut`: the
 *  speeds at the ends (NaN: the stretch's own); `loop`: the end runs on into the start. */
export function makeProfile(zones: readonly Zone[], l: Limits, vIn = NaN, vOut = NaN, loop = false): Profile {
  const Z: Zone[] = [];
  for (const z of zones) { const q = Z[Z.length - 1]; if (q && !z.wait && !q.wait && Math.abs(q.v - z.v) < 1e-6) q.len += z.len; else if (z.len > 1e-9 || z.wait) Z.push({ ...z }); }
  const n = Z.length, before = (i: number): number => i > 0 ? Z[i - 1].v : loop ? Z[n - 1].v : Number.isNaN(vIn) ? Z[0].v : vIn, after = (i: number): number => i < n - 1 ? Z[i + 1].v : loop ? Z[0].v : Number.isNaN(vOut) ? Z[n - 1].v : vOut;
  const need = (v: number, a: number, b: number): number => (a < v ? changeWay(a, v, l) : 0) + (b < v ? changeWay(v, b, l) : 0);
  for (let round = 0, moved = true; moved && round < 200; round++) {
    moved = false;
    for (let i = 0; i < n; i++) {
      const z = Z[i], a = before(i), b = after(i); if (z.wait) continue;
      if (need(z.v, a, b) <= z.len + 1e-9) continue;
      let lo = Math.min(a, b, z.v), hi = z.v;
      for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (need(m, a, b) <= z.len) lo = m; else hi = m; }
      if (z.v - lo > 1e-7) { z.v = lo; moved = true; }
    }
  }
  const t0: number[] = [], s0: number[] = [], v0: number[] = [], v1: number[] = [], D: number[] = []; let t = 0, s = 0;
  const put = (a: number, b: number, d: number): void => { if (d <= 1e-9) return; t0.push(t); s0.push(s); v0.push(a); v1.push(b); D.push(d); t += d; s += (a + b) / 2 * d; };
  for (let i = 0; i < n; i++) {
    const z = Z[i], a = before(i), b = after(i), s1 = s;
    if (z.wait) { put(0, 0, z.wait); continue; }
    if (a < z.v) put(a, z.v, changeTime(a, z.v, l));
    const left = z.len - (s - s1) - (b < z.v ? changeWay(z.v, b, l) : 0);
    if (left > 1e-9 && z.v > 1e-9) put(z.v, z.v, left / z.v);
    if (b < z.v) put(z.v, b, changeTime(z.v, b, l));
  }
  return { n: D.length, T: t, len: s, t0: Float64Array.from(t0), s0: Float64Array.from(s0), v0: Float64Array.from(v0), v1: Float64Array.from(v1), D: Float64Array.from(D) };
}
/** `profReg`'s way in (seconds) and its answer: the way gone, the speed, the acceleration (typed arrays: see npcPath.ts PATH_S). */
const PT = new Float64Array(1), PV = new Float64Array(3);
function profReg(p: Profile): void {
  let t = PT[0]; if (t <= 0) t = 0; else if (t >= p.T) t = p.T;
  let lo = 0, hi = p.n - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (p.t0[m] <= t) lo = m; else hi = m - 1; }
  const D = p.D[lo], u = Math.min(1, (t - p.t0[lo]) / D), a = p.v0[lo], d = p.v1[lo] - a;
  if (d === 0) { PV[0] = p.s0[lo] + a * u * D; PV[1] = a; PV[2] = 0; return; }
  PV[0] = p.s0[lo] + D * (a * u + d * u * u * u * (1 - u / 2)); PV[1] = a + d * u * u * (3 - 2 * u); PV[2] = d * 6 * u * (1 - u) / D;
}
/** The way gone, the speed and the acceleration `t` seconds in. */
export function profileAt(p: Profile, t: number, out: { s: number; v: number; a: number }): void { PT[0] = t; profReg(p); out.s = PV[0]; out.v = PV[1]; out.a = PV[2]; }

// ------------------------------------------------------------------ journeys

/** What a ship is about: under way, circling in a holding pattern, on the run in to (or out of) the slot, at a berth being served. */
export const enum Act { Way = 0, Hold = 1, Dock = 2, Service = 3 }
/** How a leg begins and ends: at the station's slot (at rest, hidden in it), out of cruise (or into it) with a streak, or joined to itself (a round without end). */
export const enum End { Slot = 0, Warp = 1, Loop = 2 }
export interface Leg {
  readonly path: NpcPath; readonly prof: Profile; readonly from: End; readonly to: End;
  /** Seconds out of sight after it (docked, or away at cruise). */
  hid: number;
  /** Where on the way (from, to, in units) it does something else than fly on, three numbers each: from, to, Act. */
  readonly acts: Float64Array;
  /** Where it is bound, for the scan card. */
  readonly words: string;
}
export interface Route { legs: readonly Leg[]; cycle: number; phase: number; /** Flown once from this clock on (a visit), else round and round. */ once: boolean; t0: number }

/** One stretch asked for between waypoints when a leg is laid. */
export interface LegPlan {
  readonly pts: readonly Readonly<Vec3>[];
  /** The speed wanted by stretch between waypoints (one for all, or one a waypoint: from it on), and the speed laid out for in the corners. */
  readonly v: number | readonly number[];
  readonly from: End; readonly to: End; readonly words: string; readonly hid?: number;
  /** Widest a corner may be made (see npcPath.ts), and the least radius (a formation's outer ship). */
  readonly wide?: number; readonly rMin?: number;
  /** Between these waypoints (indices) it holds; the run to the slot is found by itself. A berth: at rest for `wait` s at this waypoint (on a straight). */
  readonly hold?: readonly [number, number]; readonly berth?: { readonly at: number; readonly wait: number };
}
/** The part of a leg next to the slot that counts as docking (units). */
export const DOCK_RUN = 2_600;

/** How far along the path the waypoint `p` is passed (its nearest point, from `from` on). */
function along(path: NpcPath, p: Readonly<Vec3>, from: number): number {
  const q = newPathPoint(); let best = Infinity, at = from; const step = Math.max(20, path.len / 1_500);
  for (let s = from; s <= path.len + step; s += step) { pathAt(path, s, q); const d = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z); if (d < best - 1e-6) { best = d; at = Math.min(s, path.len); } else if (d > best + 500 && best < 2_500) break; }   // (the first time round, not a later lap)
  for (let h = step / 2; h > 0.01; h /= 2) for (const s of [at - h, at + h]) { if (s < from || s > path.len) continue; pathAt(path, s, q); const d = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z); if (d < best) { best = d; at = s; } }
  return at;
}

export function makeLeg(p: LegPlan, l: Limits): Leg {
  const vs = typeof p.v === 'number' ? null : p.v, top = vs ? Math.max(...vs) : p.v as number;
  const slow = vs ? Math.min(...vs.filter(x => x > 0)) : top, ref = Math.max(slow, 0.55 * top);   // corners laid for the slower stretches; the fast ones slow down for them or find them wide
  const R = Math.max(p.rMin ?? 0, ref * ref / (TURN_SHARE * l.aLat)), closed = p.from === End.Loop;
  const path = buildPath(p.pts, { R, ramp: Math.min(ref * l.roll, 1.2 * R), closed, wide: p.wide ?? 2.5 });
  const marks: number[] = [0];
  if (vs || p.hold || p.berth) for (let i = 1; i < p.pts.length; i++) marks.push(along(path, p.pts[i], marks[i - 1]));
  const vAt = (s: number): number => { if (!vs) return top; let i = 0; while (i < marks.length - 1 && marks[i + 1] <= s + 1e-6) i++; return vs[Math.min(i, vs.length - 1)]; };
  // the stretches: cut where a piece of the path or a speed begins, each at the least of what is wanted and what its curvature allows
  const cuts = [0, path.len]; for (let i = 0; i < path.n; i++) cuts.push(path.s0[i]); if (vs) cuts.push(...marks);
  const bs = p.berth ? marks[p.berth.at] : -1; if (bs >= 0) cuts.push(bs);
  cuts.sort((a, b) => a - b);
  const zones: Zone[] = []; let i = 0;
  for (let c = 0; c + 1 < cuts.length; c++) {
    const a = cuts[c], b = cuts[c + 1];
    if (p.berth && a === bs && !zones.some(z => z.wait)) zones.push({ len: 0, v: 0, wait: p.berth.wait });
    if (b - a < 1e-6) continue;
    const m = (a + b) / 2; while (i < path.n - 1 && path.s0[i + 1] <= m) i++;
    const k = sharpest(path, i);
    zones.push({ len: b - a, v: Math.min(vAt(m), k > 0 ? Math.sqrt(TURN_SHARE * l.aLat / k) * 1.0001 : Infinity) });
  }
  const prof = makeProfile(zones, l, p.from === End.Slot ? 0 : NaN, p.to === End.Slot ? 0 : NaN, closed);
  const acts: number[] = [];
  if (p.from === End.Slot) acts.push(0, Math.min(DOCK_RUN, path.len), Act.Dock);
  if (p.hold) acts.push(closed ? 0 : marks[p.hold[0]], closed ? path.len : marks[p.hold[1]], Act.Hold);
  // the berth: from where it brakes for it to where it is up to speed again
  if (p.berth) { let a = bs, b = bs; for (let q = 0; q < prof.n; q++) if (prof.v1[q] === 0 && prof.v0[q] > 0 && Math.abs(prof.s0[q] - bs) < 6_000) a = prof.s0[q]; else if (prof.v0[q] === 0 && prof.v1[q] > 0 && prof.s0[q] >= bs - 1) { b = prof.s0[q] + prof.v1[q] / 2 * prof.D[q]; break; } acts.push(a, b, Act.Service); }
  if (p.to === End.Slot) acts.push(Math.max(0, path.len - DOCK_RUN), path.len, Act.Dock);
  return { path, prof, from: p.from, to: p.to, hid: p.hid ?? 0, acts: Float64Array.from(acts), words: p.words };
}
/** An unending round along a closed path (an orbit), at speed `v`. */
export function loopLeg(path: NpcPath, v: number, l: Limits, words: string, hold = false): Leg {
  const k = path.n > 0 ? Math.max(...Array.from({ length: path.n }, (_, i) => sharpest(path, i))) : 0;
  return { path, prof: makeProfile([{ len: path.len, v: Math.min(v, k > 0 ? Math.sqrt(TURN_SHARE * l.aLat / k) : v) }], l, NaN, NaN, true), from: End.Loop, to: End.Loop, hid: 0, acts: Float64Array.from(hold ? [0, path.len, Act.Hold] : []), words };
}
export function makeRoute(legs: readonly Leg[], phase = 0): Route { let c = 0; for (const g of legs) c += g.prof.T + g.hid; return { legs, cycle: c, phase, once: false, t0: 0 }; }
/** Works the cycle out again after a leg's hidden time was changed. */
export function retime(r: Route): void { let c = 0; for (const g of r.legs) c += g.prof.T + g.hid; r.cycle = c; }

// ------------------------------------------------------------------ the pose

/** A formation's place: seconds behind the leader (negative: ahead), units to starboard and up. */
export interface Slotting { readonly lag: number; readonly side: number; readonly lift: number }
/** A ship's place and motion at an instant (system coordinates). `state` 0 gone (docked, or away at cruise), 1 under way, 2 at rest at a berth. `speed`
 *  along the nose (fx, fy, fz); `acc` speeding up (+) or braking; `turn` its turn rate, `bank` the lean, both + to port; `act` what it is about; `launch`:
 *  seconds since it left the slot while that is under 4, else -1; `fade`: the share of its size it is drawn at as it comes and goes; `warp`: 1 to 0, the
 *  streak and flash as it drops out of cruise or goes into it; `lane`: 0, up to 1 at the slot on the run in or out. */
export interface Pose { x: number; y: number; z: number; fx: number; fy: number; fz: number; speed: number; acc: number; turn: number; bank: number; state: 0 | 1 | 2; act: Act; launch: number; fade: number; warp: number; lane: number }
export const newShipPose = (): Pose => ({ x: 0, y: 0, z: 0, fx: 1, fy: 0, fz: 0, speed: 0, acc: 0, turn: 0, bank: 0, state: 1, act: Act.Way, launch: -1, fade: 1, warp: 0, lane: 0 });

/** Seconds of the streak out of cruise and into it, and of coming out of the slot's shadow. */
export const WARP_S = 0.8, SLOT_FADE = 2.5;
/** Over how much of the way from the slot a formation opens out (units: single file to begin with). */
const FILE = 1_800, OPEN = 3_200;

const smooth = (u: number): number => u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u);
/** Place and velocity PT[0] seconds into a leg, into M (x y z vx vy vz); A1 the sideways acceleration's window. */
const M = new Float64Array(6), A1 = new Float64Array(6);
function place(g: Leg, f: Slotting | null): void {
  if (g.from === End.Loop) PT[0] -= Math.floor(PT[0] / g.prof.T) * g.prof.T;
  profReg(g.prof); PATH_S[0] = PV[0]; pathReg(g.path);
  const Q = PATH_Q, s = PV[0], v = PV[1], tx = Q[3], ty = Q[4], tz = Q[5];
  M[0] = Q[0]; M[1] = Q[1]; M[2] = Q[2]; M[3] = tx * v; M[4] = ty * v; M[5] = tz * v;
  if (!f || (f.side === 0 && f.lift === 0)) return;
  // beside the leader's way: out to starboard (level) and up; the offset turns with the way, and opens out from (and closes to) single file at a slot
  let e = 1, de = 0;
  if (g.from === End.Slot) { const u = (s - FILE) / OPEN; if (u <= 0) e = 0; else if (u < 1) { e = u * u * (3 - 2 * u); de = 6 * u * (1 - u) / OPEN; } }
  if (g.to === End.Slot) { const u = (g.path.len - s - FILE) / OPEN; if (u <= 0) e = 0; else if (u < 1) { e = u * u * (3 - 2 * u); de = -6 * u * (1 - u) / OPEN; } }
  const h2 = tx * tx + tz * tz || 1, h = Math.sqrt(h2), nx = -tz / h, nz = tx / h, w = (tx * Q[8] - tz * Q[6]) / h2;   // w: the level turn a unit of way
  M[0] += nx * f.side * e; M[1] += f.lift * e; M[2] += nz * f.side * e;
  // starboard turns with the way by -w (tx, tz)/h: the outer ship flies faster, the inner slower
  M[3] += v * f.side * (nx * de - tx / h * w * e); M[4] += v * f.lift * de; M[5] += v * f.side * (nz * de - tz / h * w * e);
}

/** The pose at clock `clock` of a ship on route `r`, `f` its place in a formation; false when it is out of sight (then `out` holds where it went). */
export function routePose(r: Route, f: Slotting | null, l: Limits, clock: number, out: Pose): boolean {
  out.launch = -1; out.fade = 1; out.warp = 0; out.lane = 0; out.act = Act.Way; out.state = 1;
  let t = clock - (f ? f.lag : 0), i = 0; const n = r.legs.length;
  if (r.once) { t -= r.t0; if (t < 0 || n === 0 || t > r.legs[0].prof.T) { out.state = 0; out.speed = out.acc = out.turn = out.bank = 0; return false; } }
  else {
    t = (t + r.phase) % r.cycle; if (t < 0) t += r.cycle;
    while (i < n - 1 && t >= r.legs[i].prof.T + r.legs[i].hid) { t -= r.legs[i].prof.T + r.legs[i].hid; i++; }
  }
  const g = r.legs[i], T = g.prof.T, live = t <= T || g.from === End.Loop, loop = g.from === End.Loop;
  // the bank's window: centred `ahead` of now, half the roll time wide either way, inside the leg
  const wide = 0.18 * l.roll, ahead = 0.22 * l.roll;
  if (live) {
    const a = loop ? t + ahead - wide : Math.max(0, Math.min(T - 0.01, t + ahead - wide)), b = loop ? t + ahead + wide : Math.min(T, Math.max(a + 0.01, t + ahead + wide));
    PT[0] = a; place(g, f); for (let k = 3; k < 6; k++) A1[k] = M[k];
    PT[0] = b; place(g, f); for (let k = 3; k < 6; k++) A1[k] = (M[k] - A1[k]) / (b - a);
  }
  PT[0] = live ? t : T; place(g, f);
  const s = PV[0], acc = PV[2]; let vx = M[3], vy = M[4], vz = M[5]; const v = Math.sqrt(vx * vx + vy * vy + vz * vz);   // (Math.hypot boxes its numbers)
  out.x = M[0]; out.y = M[1]; out.z = M[2];
  if (v > 1e-6) { vx /= v; vy /= v; vz /= v; } else { vx = PATH_Q[3]; vy = PATH_Q[4]; vz = PATH_Q[5]; }
  out.fx = vx; out.fy = vy; out.fz = vz; out.speed = v; out.acc = acc;
  if (!live) { out.state = 0; out.speed = out.acc = out.turn = out.bank = 0; return false; }
  // sideways: the acceleration along the ship's level starboard
  const h = Math.sqrt(vx * vx + vz * vz) || 1, aR = (-vz * A1[3] + vx * A1[5]) / h;
  out.bank = -bankOf(aR); out.turn = v > 1 ? -aR / v : 0;
  for (let k = 0; k < g.acts.length; k += 3) if (s >= g.acts[k] - 1e-6 && s <= g.acts[k + 1] + 1e-6) out.act = g.acts[k + 2] as Act;
  if (out.act === Act.Service && v < 0.5) out.state = 2;
  if (g.from === End.Slot) { out.fade = smooth(t / SLOT_FADE); if (t < 4) out.launch = t; out.lane = 1 - smooth(s / DOCK_RUN); }
  else if (g.from === End.Warp && t < WARP_S) { out.warp = 1 - t / WARP_S; out.fade = smooth(t / WARP_S + 0.05); }
  if (g.to === End.Slot) { out.fade = Math.min(out.fade, smooth((T - t) / SLOT_FADE)); out.lane = Math.max(out.lane, 1 - smooth((g.path.len - s) / DOCK_RUN)); }
  else if (g.to === End.Warp && T - t < WARP_S) { out.warp = Math.max(out.warp, 1 - (T - t) / WARP_S); out.fade = Math.min(out.fade, smooth((T - t) / WARP_S + 0.05)); }
  return true;
}
/** The leg a ship is on at `clock` (a cold path: words). */
export function legAt(r: Route, lag: number, clock: number): { leg: Leg; hidden: boolean } {
  let t = clock - lag, i = 0;
  if (r.once) return { leg: r.legs[0], hidden: false };
  t = (t + r.phase) % r.cycle; if (t < 0) t += r.cycle;
  while (i < r.legs.length - 1 && t >= r.legs[i].prof.T + r.legs[i].hid) { t -= r.legs[i].prof.T + r.legs[i].hid; i++; }
  return { leg: r.legs[i], hidden: t > r.legs[i].prof.T && r.legs[i].from !== End.Loop };
}
