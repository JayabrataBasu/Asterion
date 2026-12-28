import { describe, expect, it } from 'vitest';
import { Galaxy } from '../src/sim/galaxy';
import { type Quat, type Vec3, qAxisAngle, qIdentity, qMul, v3 } from './math';
import { shipBasis, sizeTraffic } from './props';
import { FOV_Y } from './render';
import { placeSites } from './sites';
import { LAUNCH_OUT, stationOf } from './stations';
import { makeSystem } from './system';
import { Mode, Role, TRAFFIC_CAP, Traffic, buildPlan, newShipPose, poseAt } from './traffic';

/** L1: the ambient ships move and are drawn without a jump: place, speed, heading, the hull's up, size and lean change a little a
 *  frame, whatever the camera does. */
const TAN = Math.tan(FOV_Y / 2), ROWS = 60, DT = 1 / 60;
const fac = { faction: 'THE ASH CONCORD', factionIndex: 1 };
const F = v3(), U = v3(), R = v3(), a1 = v3(), a2 = v3();
const upOf = (tr: Traffic, k: number, t: number): Vec3 => { shipBasis(tr.fwd[k], tr.role[k], tr.def(k)?.seed ?? k, t, F, U, R, a1, a2, tr.bank[k] + tr.roll[k], tr.upv[k]); return U; };
const angle = (a: Readonly<Vec3>, b: Readonly<Vec3>): number => Math.acos(Math.min(1, Math.max(-1, a.x * b.x + a.y * b.y + a.z * b.z)));

interface Worst { accel: number; turn: number; up: number; rows: number; slide: number; pop: number; gone: number; who: Record<string, string> }
/** Flies `secs` seconds at 60 frames a second and keeps the worst of every ship within 25k: the change of its velocity a second (over a
 *  half-second window it is not a jump), the heading's and the up's turn a frame (rad), the size's change a frame (rows), the angle
 *  between its way and its nose, and the ships that came or went in sight. */
function watch(seed: number, sysN: number, T: number, secs: number, at: (t: number, st: NonNullable<ReturnType<typeof stationOf>>) => Vec3, vel: Vec3): Worst {
  const info = new Galaxy(seed).systems.filter(s => stationOf(makeSystem(s, seed)))[sysN], sys = makeSystem(info, seed), st = stationOf(sys)!;
  const tr = new Traffic(); tr.configure(buildPlan(sys, st, { wealth: 0.6, piracy: 0.3, ...fac }), sys.bodies, placeSites(sys)); tr.enabled = true;
  const w: Worst = { accel: 0, turn: 0, up: 0, rows: 0, slide: 0, pop: 0, gone: 0, who: {} }, q = qIdentity();
  const last = Array.from({ length: TRAFFIC_CAP }, () => ({ on: 0, name: '', p: v3(), v: v3(), f: v3(), u: v3(), rows: 0, d: 0, n: 0 }));
  const note = (key: 'accel' | 'turn' | 'up' | 'rows' | 'slide', x: number, k: number, t: number): void => { if (x > w[key]) { w[key] = x; const d = tr.def(k)!; w.who[key] = `${tr.name[k]} mode${d.mode} role${d.role} t${(t - T).toFixed(2)} v${tr.speed[k].toFixed(0)} st${tr.state[k]} d${last[k].d.toFixed(0)}`; } };
  for (let i = 0; i <= secs * 60; i++) {
    const t = T + i * DT, p = at(t - T, st), dt = DT;
    tr.step(t, dt, p, { vel, nose: v3(st.axis.x, st.axis.y, st.axis.z), up: v3(0, 1, 0) }); tr.look(v3());
    sizeTraffic(tr, p, q, ROWS, TAN, t);
    for (let k = 0; k < TRAFFIC_CAP; k++) {
      const L = last[k], on = tr.isShown(k) ? 1 : 0, s = tr.sys[k], d = Math.hypot(s.x - p.x, s.y - p.y, s.z - p.z), same = L.on && on && L.name === tr.name[k];
      const rows = tr.boost[k] * tr.len[k] * ROWS / (d * 2 * TAN);
      if (i > 60 && on && !same && d < 25_000 && rows > 3) { w.pop++; w.who.pop = `${tr.name[k]} mode${tr.def(k)!.mode} t${(t - T).toFixed(2)} d${d.toFixed(0)}`; }
      if (i > 60 && L.on && !same && L.d < 25_000 && L.rows > 3) { w.gone++; w.who.gone = `${L.name} t${(t - T).toFixed(2)} d${L.d.toFixed(0)}`; }
      if (!on) { L.on = 0; continue; }
      const u = upOf(tr, k, t), f = tr.fwd[k];
      if (same) {
        const vx = (s.x - L.p.x) / dt, vy = (s.y - L.p.y) / dt, vz = (s.z - L.p.z) / dt, sp = Math.hypot(vx, vy, vz);
        if (L.n > 1 && d < 25_000) {
          note('accel', Math.hypot(vx - L.v.x, vy - L.v.y, vz - L.v.z) - 0.004 * sp, k, t);   // (into and out of cruise it gains more)
          note('turn', angle(f, L.f), k, t); if (tr.speed[k] < 1_000) note('rows', Math.abs(rows - L.rows), k, t);
          if (tr.role[k] !== Role.Drifter) note('up', angle(u, L.u), k, t);
          if (tr.speed[k] > 60 && d > 1_500) note('slide', angle(f, { x: vx / sp, y: vy / sp, z: vz / sp }), k, t);
        }
        L.v.x = vx; L.v.y = vy; L.v.z = vz; L.n++;
      } else L.n = 0;
      L.on = 1; L.name = tr.name[k]; L.rows = rows; L.d = d; Object.assign(L.p, s); Object.assign(L.f, f); Object.assign(L.u, u);
    }
  }
  return w;
}
const show = (label: string, w: Worst): void => { (globalThis as unknown as { process: { stdout: { write(s: string): void } } }).process.stdout.write(`${label}: dv ${w.accel.toFixed(1)} u/s a frame, turn ${(w.turn * 57.3).toFixed(2)} deg a frame, up ${(w.up * 57.3).toFixed(2)} deg, size ${w.rows.toFixed(3)} rows, slide ${(w.slide * 57.3).toFixed(0)} deg, came ${w.pop}, went ${w.gone} ${JSON.stringify(w.who)}\n`); };

const launch = (_t: number, st: NonNullable<ReturnType<typeof stationOf>>): Vec3 => v3(st.pos.x + st.axis.x * LAUNCH_OUT, st.pos.y + st.axis.y * LAUNCH_OUT, st.pos.z + st.axis.z * LAUNCH_OUT);
const cases: [string, number, number, number, (t: number, st: NonNullable<ReturnType<typeof stationOf>>) => Vec3, Vec3][] = [];
for (const [seed, n] of [[1, 0], [1, 5], [2, 3], [3, 7]] as const) {
  cases.push([`station ${seed}/${n}`, seed, n, 100 + 77 * n, launch, v3()]);
  cases.push([`lane ${seed}/${n}`, seed, n, 400 + 77 * n, (t, st) => { const l = launch(t, st); l.x += 206 * t; return l; }, v3(206, 0, 0)]);
  cases.push([`open space ${seed}/${n}`, seed, n, 600, () => v3(90_000, 3_000, -60_000), v3()]);
}

describe('ambient ships are continuous over minutes of the Voyage clock (L1)', () => {
  it.each(cases)('%s', (label, seed, n, T, at, vel) => {
    const w = watch(seed, n, T, 200, at, vel); show(label, w);
    expect(w.accel, 'velocity step ' + w.who.accel).toBeLessThan(10);
    expect(w.turn * 57.3, 'heading step ' + w.who.turn).toBeLessThan(1.5);
    expect(w.up * 57.3, 'roll step ' + w.who.up).toBeLessThan(2.5);
    expect(w.rows, 'size step ' + w.who.rows).toBeLessThan(0.5);
    expect(w.slide * 57.3, 'slide ' + w.who.slide).toBeLessThan(70);   // (the old turn loops are tight for P2's speeds: its new paths take their place) pushed aside it drifts a little across its nose
    expect(w.pop, 'popped in ' + w.who.pop).toBe(0); expect(w.gone, 'popped out ' + w.who.gone).toBe(0);
  }, 60_000);
});

describe('a ship keeps its size and lean while the camera turns (L1: the pulsating)', () => {
  it('swept, pitched and rolled past every ship at 1.5k to 10k, neither changes', () => {
    const sys = makeSystem(), st = stationOf(sys)!, tr = new Traffic();
    tr.configure(buildPlan(sys, st, { wealth: 0.6, piracy: 0.1, ...fac }), sys.bodies); tr.enabled = true;
    const P = launch(0, st); for (let i = 0; i < 200; i++) tr.step(100 + i * DT, DT, P, null); tr.look(v3());
    let worst = 0, lean = 0;
    for (const dist of [1_500, 3_000, 5_000, 10_000]) for (let k = 0; k < TRAFFIC_CAP; k++) {
      if (!tr.isShown(k)) continue;
      const cam = v3(tr.sys[k].x + dist * 0.6, tr.sys[k].y + dist * 0.2, tr.sys[k].z + dist * 0.7746);
      let lo = Infinity, hi = 0, l0 = Infinity, l1 = -Infinity;
      for (let i = 0; i <= 60; i++) {
        const u = i / 60, q: Quat = qIdentity(), d = qIdentity();
        qMul(q, qAxisAngle(d, v3(0, 1, 0), 0.65 + (u - 0.5) * 0.8), qAxisAngle(qIdentity(), v3(0, 0, 1), u * 1.2));
        sizeTraffic(tr, cam, q, ROWS, TAN, 103);
        lo = Math.min(lo, tr.boost[k]); hi = Math.max(hi, tr.boost[k]); l0 = Math.min(l0, tr.roll[k]); l1 = Math.max(l1, tr.roll[k]);
      }
      worst = Math.max(worst, hi / lo); lean = Math.max(lean, l1 - l0);
    }
    expect(worst, 'largest over smallest size').toBeLessThan(1.001); expect(lean).toBeLessThan(1e-6);
  });
  it('the lean has no flip as the camera passes under, over or ahead of a ship', () => {
    const sys = makeSystem(), st = stationOf(sys)!, tr = new Traffic();
    tr.configure(buildPlan(sys, st, { wealth: 0.6, piracy: 0.1, ...fac }), sys.bodies); tr.enabled = true;
    const P = launch(0, st); for (let i = 0; i < 200; i++) tr.step(100 + i * DT, DT, P, null); tr.look(v3());
    let step = 0;
    for (let k = 0; k < TRAFFIC_CAP; k++) if (tr.isShown(k) && tr.role[k] !== Role.Drifter) for (const axis of [0, 1, 2]) {
      let last = NaN;
      for (let i = 0; i <= 720; i++) {
        const a = i / 360 * Math.PI, c = Math.cos(a) * 5_000, s = Math.sin(a) * 5_000, o = axis === 0 ? v3(60, c, s) : axis === 1 ? v3(c, 60, s) : v3(c, s, 60);
        sizeTraffic(tr, v3(tr.sys[k].x + o.x, tr.sys[k].y + o.y, tr.sys[k].z + o.z), qIdentity(), ROWS, TAN, 103);
        if (!Number.isNaN(last)) step = Math.max(step, Math.abs(tr.roll[k] - last)); last = tr.roll[k];
      }
    }
    expect(step * 57.3, 'degrees of lean for half a degree round the ship').toBeLessThan(3);
  });
});

describe('the paths themselves (L1)', () => {
  it('no ship turns round on the spot, slides or changes speed at once, over every plan', () => {
    const a = newShipPose(), b = newShipPose(), c = newShipPose(); let pivot = 0, slide = 0, dv = 0; const who = { pivot: '', slide: '', dv: '' };
    for (const seed of [1, 2]) for (const info of new Galaxy(seed).systems.slice(0, 12)) {
      const sys = makeSystem(info, seed), st = stationOf(sys);
      for (const d of buildPlan(sys, st, { wealth: 0.7, piracy: 0.4, ...fac })) for (let t = 0; t < 5_000; t += 1.7) {
        if (!poseAt(d, t, a) || !poseAt(d, t + 0.1, b) || !poseAt(d, t + 0.2, c)) continue;
        const v1 = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / 0.1, v2 = Math.hypot(c.x - b.x, c.y - b.y, c.z - b.z) / 0.1, turn = Math.acos(Math.min(1, a.fx * b.fx + a.fy * b.fy + a.fz * b.fz)) / 0.1;
        const id = `${seed}/${info.id} ${d.name} mode${d.mode} ${d.centreName} t${t.toFixed(1)}`;
        if (v1 < 1 && turn > pivot) { pivot = turn; who.pivot = id; }
        if (v1 > 5) { const s = Math.acos(Math.min(1, ((b.x - a.x) * a.fx + (b.y - a.y) * a.fy + (b.z - a.z) * a.fz) / (v1 * 0.1))); if (s > slide) { slide = s; who.slide = id; } }
        if (d.mode !== Mode.Line && Math.abs(v2 - v1) > dv) { dv = Math.abs(v2 - v1); who.dv = id; }
      }
    }
    (globalThis as unknown as { process: { stdout: { write(s: string): void } } }).process.stdout.write(`paths: pivot ${(pivot * 57.3).toFixed(1)} deg/s at rest, slide ${(slide * 57.3).toFixed(1)} deg, speed step ${dv.toFixed(1)} u/s in 0.1 s ${JSON.stringify(who)}\n`);
    expect(pivot * 57.3, who.pivot).toBeLessThan(6); expect(slide * 57.3, who.slide).toBeLessThan(8); expect(dv, who.dv).toBeLessThan(60);
  }, 60_000);
});
