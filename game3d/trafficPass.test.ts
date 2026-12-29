import { describe, expect, it } from 'vitest';
import { Galaxy } from '../src/sim/galaxy';
import { type Vec3, v3 } from './math';
import { LAUNCH_OUT, stationOf } from './stations';
import { makeSystem } from './system';
import { Role, TRAFFIC_CAP, Traffic, buildPlan, newShipPose, poseAt, type ShipDef } from './traffic';
import { PASS_EVERY, PASS_HALF, PASS_NEAR, latchPass, newPass, passPose, passTime, passWindow } from './trafficPass';

const fac = { faction: 'THE ASH CONCORD', factionIndex: 1 };
type St = NonNullable<ReturnType<typeof stationOf>>;
/** Every system with a station of three galaxies' first 40, poor, middling and rich. */
function eachSystem(f: (pl: ShipDef[], st: St, sys: ReturnType<typeof makeSystem>) => void): number {
  let n = 0;
  for (const seed of [1, 2, 3]) {
    const g = new Galaxy(seed);
    for (const info of g.systems.slice(0, 40)) {
      const sys = makeSystem(info, seed), st = stationOf(sys); if (!st) continue;
      for (const w of [0.2, 0.5, 0.9]) f(buildPlan(sys, st, { wealth: w, piracy: 0.1, ...fac }), st, sys);
      n++;
    }
  }
  return n;
}
const launchOf = (st: St): Vec3 => v3(st.pos.x + st.axis.x * LAUNCH_OUT, st.pos.y + st.axis.y * LAUNCH_OUT, st.pos.z + st.axis.z * LAUNCH_OUT);
/** Whether `p` is on screen for a pilot at the launch point facing out of the bay (up the station's up): inside the
 *  horizontal half-angle 44 deg and the vertical 27 deg (the view's are 48 and 30 at 16:9). */
function inView(st: St, L: Vec3, p: Vec3): boolean {
  const a = st.axis, u = st.up, s = v3(a.y * u.z - a.z * u.y, a.z * u.x - a.x * u.z, a.x * u.y - a.y * u.x);
  const dx = p.x - L.x, dy = p.y - L.y, dz = p.z - L.z, f = dx * a.x + dy * a.y + dz * a.z;
  if (f <= 0) return false;
  const h = dx * s.x + dy * s.y + dz * s.z, v = dx * u.x + dy * u.y + dz * u.z;
  return Math.abs(h) / f < Math.tan(44 * Math.PI / 180) && Math.abs(v) / f < Math.tan(27 * Math.PI / 180);
}

describe('trafficPass: placement at undock (M6 J1)', () => {
  it('whenever the pilot undocks, for the next 60 s a ship is 1-8k away and on screen, and 3 or more for half of it', () => {
    const q = newShipPose(); let all = 0, three = 0, pat = 0;
    const n = eachSystem((pl, st) => {
      const L = launchOf(st);
      for (const T of [0, 47, 133, 288, 517, 1201]) for (let t = T; t <= T + 60; t += 5) {
        let seen = 0, patrol = 0;
        for (const d of pl) if (poseAt(d, t, q)) {
          const p = v3(q.x, q.y, q.z), r = Math.hypot(p.x - L.x, p.y - L.y, p.z - L.z);
          if (r >= 1_000 && r <= 8_000 && inView(st, L, p)) { seen++; if (d.role === Role.Patrol) patrol++; }
        }
        all++; if (seen >= 3) three++; if (patrol > 0) pat++; expect(seen, `undock ${T} at ${t}`).toBeGreaterThanOrEqual(1);
      }
    });
    expect(n).toBeGreaterThan(30); say(`undock: 3 or more on screen ${(100 * three / all).toFixed(0)}%, a patrol ${(100 * pat / all).toFixed(0)}%`);
    expect(three / all).toBeGreaterThan(0.5); expect(pat / all).toBeGreaterThan(0.75);
  });
});
const say = (s: string): void => { (globalThis as unknown as { process: { stdout: { write(s: string): void } } }).process.stdout.write(s + '\n'); };

describe('trafficPass: the fly-by schedule', () => {
  it('windows: every PASS_EVERY s, alternating between two ships whose lives never overlap; the same for the same clock and seed', () => {
    for (const seed of [1, 77, 123456]) {
      for (let n = 0; n < 50; n++) {
        const t0 = passTime(n, seed); expect(t0).toBeGreaterThanOrEqual(n * PASS_EVERY); expect(t0).toBeLessThan((n + 1) * PASS_EVERY);
        expect(passTime(n + 2, seed) - PASS_HALF).toBeGreaterThan(t0 + PASS_HALF);   // the same slot's next one starts after
        expect(passWindow(t0, seed, n % 2)).toBe(n); expect(passWindow(t0 + PASS_HALF - 0.01, seed, n % 2)).toBe(n);
      }
      expect(passWindow(500, seed, 0)).toBe(passWindow(500, seed, 0));
    }
  });
  it('a straight-flying or standing pilot is passed within PASS_NEAR (never nearer), and the ship starts and ends with a cruise streak (no pop-in)', () => {
    const q = newShipPose(), P = v3(1e5, 2e3, -3e4), up = v3(0, 1, 0);
    for (const vel of [v3(0, 0, 0), v3(206, 0, 0), v3(-120, 30, 140), v3(0, 0, -390)]) for (let n = 3; n < 40; n++) {
      const ps = newPass(), t0 = passTime(n, 9) - PASS_HALF, nose = Math.hypot(vel.x, vel.y, vel.z) > 0 ? vel : v3(0, 0, -1);
      latchPass(n, 9, t0, P, vel, nose, up, 140, ps);
      let best = Infinity;
      for (let t = t0; t <= t0 + 2 * PASS_HALF; t += 0.25) {
        expect(passPose(ps, t, q)).toBe(true);
        const px = P.x + vel.x * (t - t0), py = P.y + vel.y * (t - t0), pz = P.z + vel.z * (t - t0), r = Math.hypot(q.x - px, q.y - py, q.z - pz);
        best = Math.min(best, r);
        if (t === t0) { expect(q.warp).toBeGreaterThan(0.9); expect(q.fade).toBeLessThan(0.1); }   // out of cruise with a streak
      }
      expect(best).toBeGreaterThanOrEqual(PASS_NEAR[0] * 0.95); expect(best).toBeLessThanOrEqual(1_700);
      expect(passPose(ps, t0 + 2 * PASS_HALF + 1, q)).toBe(false);
    }
  });
  it('cruising, there is no fly-by that window', () => {
    const ps = newPass(); latchPass(5, 9, 0, v3(), v3(5_000, 0, 0), v3(1, 0, 0), v3(0, 1, 0), 140, ps);
    expect(passPose(ps, passTime(5, 9), newShipPose())).toBe(false);
  });
});

describe('trafficPass: fly-bys in play (Traffic stepped with the pilot)', () => {
  /** Steps a system's traffic for `secs` from clock T with the pilot at `at(t)` moving `vel`, nose `nose`; returns, per 45 s
   *  window, the nearest any shown ship came, and the nearest overall. */
  function fly(pl: ShipDef[], sys: ReturnType<typeof makeSystem>, st: St, T: number, secs: number, at: (t: number) => Vec3, vel: Vec3, nose: Vec3): { windows: number[]; least: number; who: string } {
    const tr = new Traffic(); tr.enabled = true; tr.configure(pl, sys.bodies, [], st);
    const windows: number[] = [], up = v3(0, 1, 0);
    let least = Infinity, win = Infinity, who = '';
    for (let t = T; t <= T + secs; t += 0.25) {
      const p = at(t);
      tr.step(t, 0.25, p, { vel, nose, up });
      for (let k = 0; k < TRAFFIC_CAP; k++) if (tr.ship[k] >= 0 && tr.visible[k]) { const s = tr.sys[k], r = Math.hypot(s.x - p.x, s.y - p.y, s.z - p.z); win = Math.min(win, r); if (r < least) { least = r; const q2 = newShipPose(); poseAt(tr.def(k)!, t, q2); who = `${tr.name[k]} st${tr.state[k]} v${tr.speed[k].toFixed(0)} t${t} mode${tr.def(k)?.mode} poseD ${Math.hypot(q2.x - p.x, q2.y - p.y, q2.z - p.z).toFixed(0)} off ${Math.hypot(s.x - q2.x, s.y - q2.y, s.z - q2.z).toFixed(0)} f ${q2.fx.toFixed(2)},${q2.fy.toFixed(2)},${q2.fz.toFixed(2)} vel ${vel.x.toFixed(0)},${vel.y.toFixed(0)},${vel.z.toFixed(0)}`; } }
      if ((t - T) % 45 === 0 && t > T) { windows.push(win); win = Infinity; }
    }
    return { windows, least, who };
  }
  it('standing near the station a ship passes within 3k every 45 s, flying its lane toward a world in half of them (P2b: fewer out there); none nearer than two and a half patrol lengths', () => {
    let systems = 0, met = 0, legs = 0;
    eachSystem((pl, st, sys) => {
      systems++;
      if (systems % 3 !== 1) return;   // one climate a system keeps it quick
      const L = launchOf(st), stand = fly(pl, sys, st, 100 + systems * 7, 270, () => L, v3(), st.axis);
      for (const w of stand.windows) expect(w, 'standing').toBeLessThanOrEqual(3_000);
      // the lane: from the launch point toward the busiest other world at the Wren's top speed
      const b = sys.bodies.find(x => Math.hypot(x.pos.x - st.pos.x, x.pos.y - st.pos.y, x.pos.z - st.pos.z) > 50_000) ?? sys.bodies[0];
      const dl = Math.hypot(b.pos.x - L.x, b.pos.y - L.y, b.pos.z - L.z), h = v3((b.pos.x - L.x) / dl, (b.pos.y - L.y) / dl, (b.pos.z - L.z) / dl), V = v3(h.x * 206, h.y * 206, h.z * 206), T = 300 + systems * 11;
      const go = fly(pl, sys, st, T, 270, t => v3(L.x + V.x * (t - T), L.y + V.y * (t - T), L.z + V.z * (t - T)), V, h);
      met += go.windows.filter(w => w <= 2_500).length; legs += go.windows.length;
      expect(Math.min(stand.least, go.least), stand.who + ' / ' + go.who).toBeGreaterThan(230);
    });
    expect(systems).toBeGreaterThan(30); say(`flying the lane: met in ${(100 * met / legs).toFixed(0)}% of the 45 s windows`); expect(met / legs).toBeGreaterThan(0.45);
  }, 30_000);   // many hours of flight in long steps (each steered in short ones): seconds on a busy machine
  it('the same clock and pilot give the same fly-bys (no per-frame chance)', () => {
    const sys = makeSystem(), st = stationOf(sys)!, pl = () => buildPlan(sys, st, { wealth: 0.6, piracy: 0.1, ...fac });
    const run = (): string => { const tr = new Traffic(); tr.enabled = true; tr.configure(pl(), [], [], st); const p = launchOf(st), up = v3(0, 1, 0); let s = '';
      for (let t = 200; t < 320; t += 0.5) { tr.step(t, 0.5, p, { vel: v3(), nose: st.axis, up }); if (t % 10 === 0) for (let k = 0; k < TRAFFIC_CAP; k++) if (tr.ship[k] >= 0) s += `${tr.name[k]}:${tr.sys[k].x.toFixed(1)};`; }
      return s; };
    expect(run()).toBe(run());
  });
});
