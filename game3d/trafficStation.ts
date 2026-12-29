/** The ships about a station (P2): who comes and goes, waits, is served and guards, as smooth journeys (npcPose.ts). A lone hauler and a shuttle go in
 *  and out of the slot, a convoy of three haulers nose to tail with its escort does so less often, a hauler and a shuttle go by on the
 *  lane between two worlds, a hauler is towed slowly past the ring, a patrol pair keeps a beat across the way out of the bay and another
 *  sweeps the lane toward the busiest world. All of it lies in the station's own frame: `o` out along the bay's axis, `l` to one side, `h` up. In a
 *  system without a station the same life goes on at an anchorage over the first world, with nothing to dock at. Pure: made once a visit. */
import { type Vec3, cross, v3 } from './math';
import { Kin, LIMITS, type Leg, type LegPlan, End, makeLeg, makeRoute, retime, type Route } from './npcPose';
import { placeDocks } from './trafficLife';

/** The frame the ships' ways are laid in: a centre, out, side and up, and how far out the slot is (NaN: none). */
export interface Frame { readonly c: Readonly<Vec3>; readonly a: Readonly<Vec3>; readonly l: Readonly<Vec3>; readonly u: Readonly<Vec3>; readonly slot: number; /** 1 or -1: the side the way in lies on. */ readonly g: number }
export function frameOf(c: Readonly<Vec3>, axis: Readonly<Vec3>, up: Readonly<Vec3>, slot: number, g: number): Frame {
  const l = cross(v3(), axis, up), n = Math.hypot(l.x, l.y, l.z) || 1; l.x /= n; l.y /= n; l.z /= n;
  return { c, a: axis, l, u: up, slot, g };
}
/** A point of the frame. */
export const at = (f: Frame, o: number, l: number, h: number): Vec3 => { const k = l * f.g; return v3(f.c.x + f.a.x * o + f.l.x * k + f.u.x * h, f.c.y + f.a.y * o + f.l.y * k + f.u.y * h, f.c.z + f.a.z * o + f.l.z * k + f.u.z * h); };

/** A holding oval's corners in the frame, `laps` times round: middle (o, l), half length along the axis, half width, height; sense `sg`. */
export function oval(o: number, l: number, halfO: number, halfL: number, laps: number, sg = 1): [number, number][] {
  const out: [number, number][] = [];
  for (let k = 0; k < laps; k++) out.push([o + halfO, l - sg * halfL], [o + halfO, l + sg * halfL], [o - halfO, l + sg * halfL], [o - halfO, l - sg * halfL]);
  return out;
}

const leg = (kin: Kin, p: LegPlan): Leg => makeLeg(p, LIMITS[kin]);
/** Height between two levels of the stack. */
export const LEVEL = 420;

/** In and out of the slot: out to `far` on the free side, away at cruise, back out of cruise, a wait of `laps` ovals, and in along the axis. */
export function dockRoute(f: Frame, kin: Kin, r: () => number, words: { out: string; home: string }, laps: number, dwell: number): Route {
  const V = LIMITS[kin].vMax, slow = 0.62 * V, dock = !Number.isNaN(f.slot), s0 = dock ? f.slot : 2_600, big = kin === Kin.Hauler;
  const W = big ? 1_350 : 1_100, far = 13_500 + 2_500 * r(), up = 350 + 300 * r();
  const outPts = [at(f, s0, 0, 0), at(f, s0 + 3_000, 0, 0), at(f, s0 + 6_600, -2_700, up), at(f, far, -4_600 - 1_500 * r(), up + 300)];
  const out = leg(kin, { pts: outPts, v: [slow, slow, V, V], from: dock ? End.Slot : End.Warp, to: End.Warp, words: words.out, hid: 30 });
  // in on the free side; `laps` rounds of an oval whose near side is the way in; then across to the axis and straight down it
  const inPts = [at(f, far, 5_400, -500)], iv = [V], HO = big ? 1_500 : 1_300, o = 8_300, l = 2_900, h = -300;
  for (let k = 0; k < laps; k++) { inPts.push(at(f, o + HO, l + W, h), at(f, o - HO, l + W, h), at(f, o - HO, l - W, h), at(f, o + HO, l - W, h)); iv.push(0.45 * V, 0.45 * V, 0.45 * V, 0.45 * V); }
  const b = inPts.length;
  if (laps > 0) { inPts.push(at(f, o + HO, l + W, h), at(f, o - HO + 200, l + W, h)); iv.push(slow, slow); } else { inPts.push(at(f, 8_600, 3_300, h)); iv.push(slow); }
  inPts.push(at(f, s0 + 3_500, 0, 0), at(f, s0, 0, 0)); iv.push(slow, slow);
  const inn = leg(kin, { pts: inPts, v: iv, from: End.Warp, to: dock ? End.Slot : End.Warp, words: words.home, hid: dwell, hold: laps > 0 ? [1, b] : undefined });
  return makeRoute([out, inn]);
}
/** The clock into the cycle at which a docking route's ship goes into the slot, and at which it comes out (0). */
export const inTime = (r: Route): number => r.legs[0].prof.T + r.legs[0].hid + r.legs[1].prof.T;

/** The lane past the station, from one world to another (P2b): out of cruise ahead of the bay, down beside the station and away behind it, and the other way on
 *  the far side of the lane, at level `level`. */
export function laneRoute(f: Frame, kin: Kin, level: number, words: { on: string; back: string }): Route {
  const V = LIMITS[kin].vMax, h = 1_000 + LEVEL * level, l = -500 * level, v = [V, 0.62 * V, 0.8 * V, V];
  const down = [at(f, 9_800, l - 1_300, h + 300), at(f, 4_800, l - 1_900, h), at(f, -2_500, l - 2_700, h), at(f, -8_500, l - 4_500, h + 300)];
  const up = [at(f, -8_500, l - 5_600, h + 600), at(f, -2_500, l - 3_600, h + 350), at(f, 4_800, l - 2_700, h + 350), at(f, 10_500, l - 3_400, h + 900)];
  return makeRoute([leg(kin, { pts: down, v, from: End.Warp, to: End.Warp, words: words.on, hid: 6, wide: 4 }), leg(kin, { pts: up, v: [V, 0.8 * V, 0.62 * V, V], from: End.Warp, to: End.Warp, words: words.back, hid: 6, wide: 4 })]);
}

/** Towed slowly past the ring, a tug at its flank: in from astern of the station, by at TOW_K of its speed, and on past the bay. It never stops. */
export const TOW_K = 0.49;
export function slowRoute(f: Frame, kin: Kin, words: string): Route {
  const V = LIMITS[kin].vMax, l = 2_500;
  const pts = [at(f, -8_500, l + 1_500, 400), at(f, -4_200, l, 0), at(f, 3_800, l + 100, 0), at(f, 9_500, l + 3_600, 700)];
  return makeRoute([leg(kin, { pts, v: [0.8 * V, TOW_K * V, 0.7 * V, V], from: End.Warp, to: End.Warp, words, hid: 12, rMin: 900, wide: 4 })]);
}

/** The pair's beat across the way out of the bay. `side`: how far out to the side the wingman flies. */
export function beatRoute(f: Frame, side: number, words: string): Route {
  const h = -1_000, V = LIMITS[Kin.Patrol].vMax, o = 5_900, W = 1_300, H = 2_900;
  return makeRoute([leg(Kin.Patrol, { pts: [at(f, o - W, -H, h), at(f, o - W, H, h), at(f, o + W, H, h - 260), at(f, o + W, -H, h - 260)], v: 0.68 * V, from: End.Loop, to: End.Loop, words, rMin: 4 * side, wide: 1.1 })]);
}

/** The lane pair's sweep: out along the lane toward `to` on one side, back on the other, `len` long. */
export function sweepRoute(f: Frame, to: Readonly<Vec3>, len: number, off: number, side: number, words: string): Route {
  const d = v3(to.x - f.c.x, to.y - f.c.y, to.z - f.c.z), dl = Math.hypot(d.x, d.y, d.z) || 1; d.x /= dl; d.y /= dl; d.z /= dl;
  const h = Math.hypot(d.x, d.z) || 1, nx = -d.z / h, nz = d.x / h, p = (s: number, n: number, y: number): Vec3 => v3(f.c.x + d.x * s + nx * n, f.c.y + d.y * s + y, f.c.z + d.z * s + nz * n);
  return makeRoute([leg(Kin.Patrol, { pts: [p(9_500, -off, 900), p(len, -off * 0.8, 500), p(len, off * 1.4, 500), p(9_500, off * 1.4, 900)], v: 0.8 * LIMITS[Kin.Patrol].vMax, from: End.Loop, to: End.Loop, words, rMin: 4 * side, wide: 1.3 })]);
}

/** One docking route on the timetable: the ships that fly it (seconds behind the first), how often it comes round in a period, and when it would like
 *  to go in; `leave` says the wish is for coming out instead. */
export interface DockTurn { readonly route: Route; readonly lags: readonly number[]; readonly times: number; readonly pref: number; readonly leave?: boolean }
/** Puts the docking routes on one timetable of period `P`: each route's time away at cruise is stretched to its share of the period, and its phase set
 *  so that no two ships use the slot (in or out) within DOCK_GAP of each other, a convoy's own following on. */
export function scheduleSlot(turns: readonly DockTurn[], least: number): number {
  let P = least;
  for (const t of turns) P = Math.max(P, Math.ceil((t.route.cycle + t.lags[t.lags.length - 1]) * t.times / 30) * 30);
  const items = turns.map(t => {
    const r = t.route; r.legs[0].hid += P / t.times - r.cycle; retime(r);
    const dw = r.legs[1].hid, offsets = [...t.lags, ...t.lags.map(x => x + dw)];
    return { pref: t.leave ? t.pref - dw : t.pref, offsets, times: t.times };
  });
  const when = placeDocks(P, items);
  turns.forEach((t, i) => { const c = t.route.cycle, ph = inTime(t.route) - when[i]; t.route.phase = ((ph % c) + c) % c; });
  return P;
}
