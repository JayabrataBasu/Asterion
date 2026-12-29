import { describe, expect, it } from 'vitest';
import { Galaxy, Poi } from '../src/sim/galaxy';
import { CellCanvas, Projector } from './dogCells';
import { qIdentity, type Vec3, v3 } from './math';
import { keepOut, placeSites } from './sites';
import { stationOf } from './stations';
import { makeSystem } from './system';
import { MIN_DEFS, SPECIAL_SLOTS, TRAFFIC_CAP, Traffic, buildPlan, newShipPose, poseAt, sepOf, type ShipDef } from './traffic';
import { DENSITY } from './trafficPlace';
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
const periodOf = (d: ShipDef): number => d.route ? d.route.cycle : 0;

describe('traffic spread over the system (M6 J2)', () => {
  it('the ships are where there is something to see (P2 N2): at least 60% of the time in sight within 15k of the station, a world (its keep-out), or a site', () => {
    let least = 1, sum = 0, cnt = 0, away = 0, tot = 0;
    const n = eachSystem((pl, st, sys) => {
      expect(MIN_DEFS / pl.length).toBeLessThanOrEqual(0.4);
      const q = newShipPose(), sites = placeSites(sys); let near = 0, all = 0;
      for (let t = 0; t < 3000; t += 100) for (const d of pl) {
        tot++; if (!poseAt(d, t, q)) { away++; continue; }
        all++; const by = (p: { x: number; y: number; z: number }): number => Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
        if (by(st.pos) < 15_000 || sites.some(s => by(s.pos) < 15_000) || sys.bodies.some(b => by(b.pos) - keepOut(b) < 15_000)) near++;
      }
      least = Math.min(least, near / all); sum += near / all; cnt++;
    });
    (globalThis as unknown as { process: { stdout: { write(s: string): void } } }).process.stdout.write(`ship-time within 15k of a place: mean ${(100 * sum / cnt).toFixed(0)}%, least ${(100 * least).toFixed(0)}%; out of sight (docked, cruising) ${(100 * away / tot).toFixed(0)}%\n`);
    expect(n).toBeGreaterThanOrEqual(50); expect(least).toBeGreaterThanOrEqual(0.6);
  });
  it('the mix differs by system: belts draw prospectors, ringed worlds haulers, gas giants tankers, piracy patrols', () => {
    const words = new Set<string>();
    eachSystem(pl => { for (const d of pl) if (d.index >= MIN_DEFS) words.add(d.centreName.split(' ')[0]); });
    for (const w of ['HAULING', 'TANKER', 'PROSPECTING', 'SLOW', 'COURIER', 'IN', 'STOPPED']) expect(words.has(w), w).toBe(true);
  });
  it('routes vary: many distinct speeds and headings, and no two ships in one system run the same way at the same speed', () => {
    const q = newShipPose(), r = newShipPose();
    eachSystem(pl => {
      const roam = pl.filter(d => d.index >= MIN_DEFS && !d.centreName.startsWith('IN ORBIT') && !d.centreName.startsWith('SLOW')), sp = new Set<number>(), hd = new Set<number>();
      const seen: { s: number; a: number; n: string }[] = [];
      for (const d of roam) {
        if (!poseAt(d, 300, q) || q.speed < 5 ) continue;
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
      expect(new Set(per).size / per.length).toBeGreaterThan(0.7);   // periods differ ship to ship (a formation shares its leader's)
    });
  });
  it('some cycles call at three places, and some ships come in from the edge or a wormhole', () => {
    let circuits = 0, edge = 0;
    eachSystem(pl => { for (const d of pl) if (d.route) { if (d.route.legs.length >= 3) circuits++; if (/EDGE|ARRIVING/.test(d.centreName)) edge++; } });
    expect(circuits).toBeGreaterThan(60); expect(edge).toBeGreaterThan(20);
  });
  it('is the same from the clock and the seed: a plan, and ships stepped in small steps or all at once (a reload)', () => {
    let matched = 0, missed = 0;
    const n = eachSystem((_pl, st, sys, i) => {
      if (i % 10) return;
      const again = buildPlan(sys, st, { wealth: 0.5, piracy: 0.2, ...fac }), other = buildPlan(sys, st, { wealth: 0.5, piracy: 0.2, ...fac });
      expect(again.map(d => d.name)).toEqual(other.map(d => d.name));
      const A = poseAt, a = newShipPose(), b = newShipPose();
      for (let k = 0; k < again.length; k++) { A(again[k], 913.5, a); A(other[k], 913.5, b); expect(a.x).toBe(b.x); expect(a.z).toBe(b.z); }
      const t1 = new Traffic(), t2 = new Traffic(), sites = placeSites(sys), P = v3(st.pos.x + 20_000, 0, st.pos.z);
      for (const tr of [t1, t2]) { tr.configure(again, sys.bodies, sites, st); tr.enabled = true; }
      const pilot = { vel: v3(), nose: v3(0, 0, -1), up: v3(0, 1, 0) };
      for (let t = 0; t <= 400; t += 0.5) t1.step(t, 0.5, P, pilot);
      t2.step(400, 0.5, P, pilot);
      for (let k = 0; k < TRAFFIC_CAP; k++) if (t2.ship[k] >= 0 && t2.ship[k] >= t2.count - SPECIAL_SLOTS) {
        const j = t1.ship.indexOf(t2.ship[k]); if (j < 0) { missed++; continue; }   // (held back while a crowd was about, which the reload did not see)
        matched++;
        expect(Math.hypot(t2.sys[k].x - t1.sys[j].x, t2.sys[k].z - t1.sys[j].z)).toBeLessThan(3_000);   // the same place but for the sidestep
      }
    });
    expect(n).toBeGreaterThan(50); expect(matched).toBeGreaterThan(missed);
  });
});

describe('ships around the pilot, by place (M6 J2, P2b)', () => {
  it('as many as belong there: some at the station nearly always, fewer at a belt, over a world and in open space, none low over a world; never overlapping', () => {
    const sums = new Map<string, number[]>(), overlap: number[] = [];
    eachSystem((pl, st, sys, i) => {
      if (i % 4) return;
      const sites = placeSites(sys), b = sys.bodies[0], gas = sys.bodies.find(x => x.kind === 'gas'), belt = sites.find(s => s.kind === Poi.OreBelt), gate = sites.find(s => s.kind === Poi.Wormhole);
      const spots: [string, Vec3, number][] = [['station', v3(st.pos.x + 5_000, st.pos.y, st.pos.z), 0.1], ['open space', v3(0, 120_000, 0), 0.1], ['pirate space', v3(0, 120_000, 0), 0.9], ['surface', v3(b.pos.x, b.pos.y + b.radius + 124, b.pos.z), 0.1],
        ['low orbit', v3(b.pos.x, b.pos.y + 1.7 * b.radius, b.pos.z), 0.1], ['high orbit', v3(b.pos.x, b.pos.y + keepOut(b) + 5_000 + b.radius, b.pos.z), 0.1]];
      if (belt) spots.push(['belt', v3(belt.pos.x, belt.pos.y, belt.pos.z), 0.1]); if (gate) spots.push(['gate', v3(gate.pos.x, gate.pos.y, gate.pos.z), 0.1]); if (gas) spots.push(['low orbit', v3(gas.pos.x, gas.pos.y + 1.7 * gas.radius, gas.pos.z), 0.1]);
      for (const [name, P, piracy] of spots) {
        const tr = new Traffic(); tr.configure(pl, sys.bodies, sites, st, piracy); tr.enabled = true;
        const pilot = { vel: v3(), nose: v3(0, 0, -1), up: v3(0, 1, 0) }; let sum = 0, tot = 0, bad = 0, seen = 0;
        for (let t = 600; t <= 1_200; t += 0.5) {
          tr.step(t, 0.5, P, pilot); if (t < 660) continue;
          let n = 0; for (let k = 0; k < TRAFFIC_CAP; k++) if (tr.isShown(k) && Math.hypot(tr.sys[k].x - P.x, tr.sys[k].y - P.y, tr.sys[k].z - P.z) <= 25_000) { n++; if (name === 'surface') expect(tr.def(k)!.lander, tr.def(k)!.centreName).toBe(true); }
          tot++; sum += n; if (n) seen++; let worst = Infinity;
          for (let a = 0; a < TRAFFIC_CAP; a++) for (let c = a + 1; c < TRAFFIC_CAP; c++) {
            if (!tr.isShown(a) || !tr.isShown(c) || (tr.def(a)!.route && tr.def(a)!.route === tr.def(c)!.route)) continue;   // (a formation keeps its own places)
            worst = Math.min(worst, Math.hypot(tr.sys[a].x - tr.sys[c].x, tr.sys[a].y - tr.sys[c].y, tr.sys[a].z - tr.sys[c].z) / sepOf(tr.len[a], tr.len[c]));
          }
          if (worst < 0.6) bad++;
        }
        expect(DENSITY[tr.where.place].name, `${sys.id}`).toBe(name); overlap.push(bad / tot); if (name === 'station') expect(seen / tot).toBeGreaterThan(0.95);
        if (!sums.has(name)) sums.set(name, []); sums.get(name)!.push(sum / tot);
      }
    });
    const mean = (n: string): number => { const a = sums.get(n)!; return a.reduce((x, y) => x + y, 0) / a.length; };
    (globalThis as unknown as { process: { stdout: { write(s: string): void } } }).process.stdout.write(`ships within 25k by place: ${[...sums.keys()].map(k => `${k} ${mean(k).toFixed(2)}`).join(', ')}\n`);
    expect(mean('station')).toBeGreaterThan(4); expect(mean('station')).toBeLessThan(11); expect(mean('surface')).toBeLessThan(0.3); expect(mean('open space')).toBeLessThan(2.5); expect(mean('pirate space')).toBeLessThan(mean('open space'));
    expect(mean('low orbit')).toBeLessThan(mean('high orbit') + 0.5); expect(mean('high orbit')).toBeLessThan(mean('station')); expect(mean('belt')).toBeLessThan(mean('station'));
    for (const x of overlap) expect(x).toBeLessThan(0.08);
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
