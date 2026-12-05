import { describe, expect, it } from 'vitest';
import { Galaxy } from '../src/sim/galaxy';
import { CellCanvas, Projector } from './dogCells';
import { qIdentity, type Vec3, v3 } from './math';
import { placeSites } from './sites';
import { stationOf } from './stations';
import { makeSystem } from './system';
import { MIN_DEFS, Mode, ROLES, SEP_K, SPECIAL_SLOTS, TRAFFIC_CAP, Traffic, buildPlan, newShipPose, poseAt, type ShipDef } from './traffic';
import { TRAIL_CELLS, TrafficPainter } from './trafficDraw';
import { TRAIL_DT } from './trafficLife';

const fac = { faction: 'THE ASH CONCORD', factionIndex: 1 };
type Sys = ReturnType<typeof makeSystem>;
/** Every system with a station of three galaxies' first 40 (120 systems), with a wealth and piracy that vary by system. */
function eachSystem(f: (pl: ShipDef[], st: NonNullable<ReturnType<typeof stationOf>>, sys: Sys, i: number) => void): number {
  let n = 0;
  for (const seed of [1, 2, 3]) {
    const g = new Galaxy(seed);
    for (const info of g.systems.slice(0, 40)) {
      const sys = makeSystem(info, seed), st = stationOf(sys); if (!st) continue;
      const w = 0.15 + 0.7 * ((n * 37) % 100) / 100, p = 0.05 + 0.6 * ((n * 53) % 100) / 100;
      f(buildPlan(sys, st, { wealth: w, piracy: p, ...fac }), st, sys, n); n++;
    }
  }
  return n;
}
const periodOf = (d: ShipDef): number => d.roam ? d.roam.period : d.mode === Mode.Orbit ? 2 * Math.PI / Math.abs(d.w) : 0;

describe('traffic spread over the system (M6 J2)', () => {
  it('the station lanes hold at most a third of the plan, and a third at most of the ships\' time within 30k of the station', () => {
    let share = 0, cnt = 0;
    const n = eachSystem((pl, st) => {
      expect(MIN_DEFS / pl.length).toBeLessThanOrEqual(1 / 3 + 1e-9);
      const q = newShipPose(); let near = 0, all = 0;
      for (let t = 0; t < 3000; t += 100) for (const d of pl) if (poseAt(d, t, q) || q.state !== 0) { all++; if (Math.hypot(q.x - st.pos.x, q.y - st.pos.y, q.z - st.pos.z) < 30_000) near++; }
      share += near / Math.max(1, all); cnt++;
    });
    expect(n).toBeGreaterThanOrEqual(50);   // the systems with a station
    expect(share / cnt).toBeLessThan(0.36);
  });
  it('the mix differs by system: belts draw prospectors, ringed worlds haulers, gas giants tankers, piracy patrols', () => {
    const words = new Set<string>();
    eachSystem(pl => { for (const d of pl) if (d.index >= MIN_DEFS) words.add(d.centreName.split(' ')[0]); });
    for (const w of ['HAULING', 'TANKER', 'PROSPECTING', 'SLOW', 'COURIER', 'IN', 'STOPPED']) expect(words.has(w), w).toBe(true);
  });
  it('routes vary: many distinct speeds and headings, and no two ships in one system run the same way at the same speed', () => {
    const q = newShipPose(), r = newShipPose();
    eachSystem(pl => {
      const roam = pl.filter(d => d.index >= MIN_DEFS), sp = new Set<number>(), hd = new Set<number>();
      const seen: { s: number; a: number; n: string }[] = [];
      for (const d of roam) {
        if (!poseAt(d, 300, q) || q.speed < 5 || d.mode === Mode.Orbit) continue;   // (orbiters of one world can pass through the same heading)
        sp.add(Math.round(q.speed / 10)); hd.add(Math.round(Math.atan2(q.fx, q.fz) / (Math.PI / 6)));
        const a = Math.atan2(q.fx, q.fz);
        for (const o of seen) { const da = Math.abs(((a - o.a + Math.PI * 3) % (2 * Math.PI)) - Math.PI); 
          expect(Math.abs(q.speed - o.s) < 0.3 && da < 0.01, d.centreName + ' | ' + o.n + ' ' + q.speed).toBe(false); }
        seen.push({ s: q.speed, a, n: d.centreName });
      }
      expect(sp.size).toBeGreaterThanOrEqual(5); expect(hd.size).toBeGreaterThanOrEqual(4);
    });
    void r;
  });
  it('each cycling ship comes back to the same place after its period, and the periods differ', () => {
    const a = newShipPose(), b = newShipPose();
    eachSystem((pl, _st, _sys, i) => {
      if (i % 5) return;   // a fifth of the systems
      const per: number[] = [];
      for (const d of pl) {
        const P = periodOf(d); if (P <= 0) continue;
        per.push(Math.round(P));
        for (const t of [10, 777, 2500]) {
          const l1 = poseAt(d, t, a), l2 = poseAt(d, t + P, b);
          expect(l1).toBe(l2);
          if (l1) { expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(60); expect(a.state).toBe(b.state); }
        }
      }
      expect(per.length).toBeGreaterThanOrEqual(24);
      expect(new Set(per).size / per.length).toBeGreaterThan(0.85);   // periods differ ship to ship
    });
  });
  it('some cycles are circuits through three stops with waits, and some ships come in from the edge or a wormhole', () => {
    let circuits = 0, hidden = 0;
    eachSystem(pl => { for (const d of pl) if (d.roam) { if (d.roam.closed && d.roam.dw.some(x => x > 30)) circuits++; if (d.roam.hidA || d.roam.hidB) hidden++; } });
    expect(circuits).toBeGreaterThan(100); expect(hidden).toBeGreaterThan(20);
  });
  it('is the same from the clock and the seed: a plan, and ships stepped in small steps or all at once (a reload)', () => {
    const n = eachSystem((_pl, st, sys, i) => {
      if (i % 10) return;
      const again = buildPlan(sys, st, { wealth: 0.5, piracy: 0.2, ...fac }), other = buildPlan(sys, st, { wealth: 0.5, piracy: 0.2, ...fac });
      expect(again.map(d => d.name)).toEqual(other.map(d => d.name));
      const A = poseAt, a = newShipPose(), b = newShipPose();
      for (let k = 0; k < again.length; k++) { A(again[k], 913.5, a); A(other[k], 913.5, b); expect(a.x).toBe(b.x); expect(a.z).toBe(b.z); }
      const t1 = new Traffic(), t2 = new Traffic(), sites = placeSites(sys), P = v3(st.pos.x + 20_000, 0, st.pos.z);
      for (const tr of [t1, t2]) { tr.configure(again, sys.bodies, sites); tr.enabled = true; }
      const pilot = { vel: v3(), nose: v3(0, 0, -1), up: v3(0, 1, 0) };
      for (let t = 0; t <= 400; t += 0.5) t1.step(t, 0.5, P, pilot);
      t2.step(400, 0.5, P, pilot);
      for (let k = 0; k < TRAFFIC_CAP; k++) if (t2.ship[k] >= 0 && t2.ship[k] >= t2.count - SPECIAL_SLOTS) {
        const j = t1.ship.indexOf(t2.ship[k]); expect(j).toBeGreaterThanOrEqual(0);
        expect(Math.hypot(t2.sys[k].x - t1.sys[j].x, t2.sys[k].z - t1.sys[j].z)).toBeLessThan(3_000);   // the same place but for the sidestep
      }
    });
    expect(n).toBeGreaterThan(50);
  });
});

describe('ships around the pilot wherever they are (M6 J2)', () => {
  const places = (sys: Sys, st: NonNullable<ReturnType<typeof stationOf>>): Vec3[] => {
    const out: Vec3[] = [v3(st.pos.x + 5_000, st.pos.y, st.pos.z), v3(0, 0, 0), v3(-st.pos.x * 0.8, 0, -st.pos.z * 0.8)];
    const belt = placeSites(sys).find(s => s.kind === 6);
    out.push(belt ? v3(belt.pos.x, belt.pos.y, belt.pos.z) : v3(60_000, 0, 90_000));
    const gas = sys.bodies.find(b => b.kind === 'gas') ?? sys.bodies[1] ?? sys.bodies[0];
    out.push(v3(gas.pos.x + gas.radius * 2.5, gas.pos.y, gas.pos.z)); out.push(v3(sys.bodies[0].pos.x + 40_000, sys.bodies[0].pos.y, sys.bodies[0].pos.z));
    return out;
  };
  it('2 to 4 ships within 25k of a pilot standing at six places, most of three minutes; never overlapping', () => {
    let systems = 0;
    eachSystem((_pl, st, sys, i) => {
      if (i % 6) return; systems++;
      const sites = placeSites(sys);
      for (const P of places(sys, st)) {
        const tr = new Traffic(); tr.configure(_pl, sys.bodies, sites); tr.enabled = true;
        const pilot = { vel: v3(), nose: v3(0, 0, -1), up: v3(0, 1, 0) };
        let ok = 0, tot = 0, sum = 0, minSep = Infinity, bad = 0;
        for (let t = 600; t <= 780; t += 0.5) {
          tr.step(t, 0.5, P, pilot);
          if (t < 660) continue;   // let the first windows open
          let n = 0;
          for (let k = 0; k < TRAFFIC_CAP; k++) if (tr.isShown(k) && Math.hypot(tr.sys[k].x - P.x, tr.sys[k].y - P.y, tr.sys[k].z - P.z) <= 25_000) n++;
          tot++; sum += n; if (n >= 2) ok++;
          let worst = Infinity;
          for (let a = 0; a < TRAFFIC_CAP; a++) for (let b = a + 1; b < TRAFFIC_CAP; b++) {
            if (!tr.isShown(a) || !tr.isShown(b)) continue;
            const d = Math.hypot(tr.sys[a].x - tr.sys[b].x, tr.sys[a].y - tr.sys[b].y, tr.sys[a].z - tr.sys[b].z), s = SEP_K * (ROLES[tr.role[a]].length + ROLES[tr.role[b]].length) / 2;
            minSep = Math.min(minSep, d / s); worst = Math.min(worst, d / s);
          }
          if (worst < 0.6) bad++;
        }
        expect(ok / tot, `at ${P.x | 0},${P.z | 0}`).toBeGreaterThan(0.85); expect(sum / tot).toBeLessThan(7);
        expect(bad / tot, 'samples with a pair under 0.6 of the standoff').toBeLessThan(0.05); expect(minSep).toBeGreaterThan(0.2);
      }
    });
    expect(systems).toBeGreaterThanOrEqual(9);
  }, 120_000);
});

describe('trails (M6 J2): short, thin, only near and moving slowly', () => {
  function painted(dist: number, speed: number, boost: number): number {
    const sys = makeSystem(), st = stationOf(sys)!;
    const tr = new Traffic(); tr.configure(buildPlan(sys, st, { wealth: 0.9, piracy: 0.05, ...fac }), []); tr.enabled = true; tr.step(100, 0.016, v3(9e7, 0, 0));
    const proj = new Projector(); proj.set(v3(0, 0, 0), qIdentity(), 240, 67, Math.tan(Math.PI / 6));
    const count = (withTrail: boolean): number => {
      tr.trails.reset(0);
      // a long straight history behind the ship: 14 places a second apart, fast ones far apart
      if (withTrail) for (let i = 13; i >= 0; i--) tr.trails.push(0, 100 - i * TRAIL_DT, tr.org.x - 0 + i * speed * TRAIL_DT, 0, -dist);
      tr.ship[0] = 0; tr.visible[0] = 1; tr.role[0] = 0; tr.rel[0].x = 0; tr.rel[0].y = 0; tr.rel[0].z = -dist; tr.fwd[0].x = -1; tr.fwd[0].y = 0; tr.fwd[0].z = 0; tr.speed[0] = speed; tr.state[0] = 1; tr.boost[0] = boost;
      const cv = new CellCanvas(); cv.begin(240, 67); const pa = new TrafficPainter(); pa.paintTraffic(cv, proj, tr, 12.3); cv.finish(); return pa.taken;
    };
    return count(true) - count(false);
  }
  it('a trail is at most TRAIL_CELLS rows long however fast the ship or big its blow-up', () => {
    for (const [dist, speed, boost] of [[3_000, 140, 1], [3_000, 400, 1], [9_000, 160, 6], [9_000, 160, 40]] as const) expect(painted(dist, speed, boost), `${dist} ${speed} ${boost}`).toBeLessThanOrEqual(TRAIL_CELLS * 4);
  });
  it('no trail for a ship beyond 10k or one cruising in or out', () => {
    expect(painted(14_000, 140, 6)).toBe(0); expect(painted(3_000, 3_000, 1)).toBe(0);
  });
});
