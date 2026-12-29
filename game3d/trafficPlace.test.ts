import { describe, expect, it } from 'vitest';
import { Galaxy } from '../src/sim/galaxy';
import { qIdentity, v3, type Vec3 } from './math';
import { sizeTraffic } from './props';
import { Act, LIMITS, Kin, newShipPose, routePose, makeRoute } from './npcPose';
import { keepOut, placeSites } from './sites';
import { type StationDef, stationOf } from './stations';
import { makeSystem } from './system';
import { CEIL } from './terrain/sample';
import { TRAFFIC_CAP, Traffic, buildPlan } from './traffic';
import { LANDER_LOW, Place, SURFACE_K, SURFACE_MIN, landerRoute, newWhere, placeAt } from './trafficPlace';

type Sys = ReturnType<typeof makeSystem>;
const each = (f: (sys: Sys, st: StationDef, seed: number) => void, every = 6): void => { let n = 0; for (const seed of [1, 2, 3]) for (const info of new Galaxy(seed).systems.slice(0, 40)) { const sys = makeSystem(info, seed), st = stationOf(sys); if (st && n++ % every === 0) f(sys, st, seed); } };
const made = (sys: Sys, st: StationDef, piracy = 0.1): Traffic => { const tr = new Traffic(); tr.configure(buildPlan(sys, st, { wealth: 0.6, piracy, faction: 'THE ASH CONCORD', factionIndex: 1 }), sys.bodies, placeSites(sys), st, piracy); tr.enabled = true; return tr; };
const pilot = { vel: v3(), nose: v3(0, 0, -1), up: v3(0, 1, 0) };
/** Pixels an angle covers on a screen 1080 high (60 degrees). */
const PX = 540 / Math.tan(Math.PI / 6);

describe('where the traffic belongs (P2b)', () => {
  it('low over every world and its moon it is the surface, and no ship but a lander is shown there, whatever the clock', () => {
    let landers = 0, windows = 0;
    each((sys, st) => {
      for (const b of sys.bodies) for (const [dx, dy, dz] of [[0, 1, 0], [0.6, 0.64, -0.48]]) {
        const tr = made(sys, st), h = b.radius + 124, p = v3(b.pos.x + dx * h, b.pos.y + dy * h, b.pos.z + dz * h);
        for (let t = 0; t < 900; t += 1) {
          tr.step(t, 1, p, pilot); expect(tr.where.place).toBe(Place.Surface);
          let n = 0; for (let k = 0; k < TRAFFIC_CAP; k++) if (tr.isShown(k)) { n++; expect(tr.def(k)!.lander, tr.def(k)!.centreName).toBe(true); expect(b.index).toBe(st.anchor); }
          expect(n).toBeLessThanOrEqual(1); if (b.index === st.anchor) { windows++; landers += n; }
        }
      }
    });
    expect(landers).toBeGreaterThan(0); expect(landers / windows).toBeLessThan(0.3);
    const sys = makeSystem(), st = stationOf(sys)!, tr = made(sys, st), b = sys.bodies[0], m = tr.moon; m.x = b.pos.x + 3 * b.radius; m.y = b.pos.y; m.z = b.pos.z; m.r = 1_200;
    for (let t = 0; t < 600; t++) { tr.step(t, 1, v3(m.x, m.y + m.r + 100, m.z), pilot); expect(tr.where.place).toBe(Place.Surface); expect(tr.shown).toBe(0); }
  }, 60_000);
  it('going down into the air the traffic dwindles, and coming up again it is back, never at once', () => {
    const sys = makeSystem(), st = stationOf(sys)!, tr = made(sys, st), b = sys.bodies[st.anchor], d = v3(st.pos.x - b.pos.x, st.pos.y - b.pos.y, st.pos.z - b.pos.z), l = Math.hypot(d.x, d.y, d.z);
    let last = -1, seen = 0;
    for (let i = 0; i < 60 * 80; i++) {
      const h = b.radius + Math.abs(40 - i / 60) * 100 + 100; tr.step(300 + i / 60, 1 / 60, v3(b.pos.x + d.x / l * h, b.pos.y + d.y / l * h, b.pos.z + d.z / l * h), pilot);
      if (last >= 0) expect(Math.abs(tr.veil - last)).toBeLessThan(0.03); last = tr.veil; if (i === 2400) expect(tr.veil).toBeLessThan(0.05); if (tr.shown > 0) seen++;
    }
    expect(last).toBeGreaterThan(0.9); expect(seen).toBeGreaterThan(1_000);
  });
  it('no ship is ever shown below the least height over a world\'s ground (its highest ground is 500), but a lander, and that never under LANDER_LOW over it', () => {
    each((sys, st) => {
      for (const b of sys.bodies) for (const k of [1.6, 2.4]) {
        const tr = made(sys, st), p = v3(b.pos.x + k * b.radius, b.pos.y, b.pos.z);
        for (let t = 0; t < 600; t += 1) { tr.step(t, 1, p, pilot); for (let s = 0; s < TRAFFIC_CAP; s++) if (tr.isShown(s)) for (const w of sys.bodies) expect(Math.hypot(tr.sys[s].x - w.pos.x, tr.sys[s].y - w.pos.y, tr.sys[s].z - w.pos.z) - w.radius, tr.def(s)!.centreName).toBeGreaterThan(tr.def(s)!.lander ? CEIL + 50 : Math.max(SURFACE_MIN, SURFACE_K * w.radius) * 0.99); }
      }
    }, 9);
    const q = newShipPose();
    each((sys, st) => { const b = sys.bodies[st.anchor]; for (const up of [true, false]) for (const [x, y, z] of [[1, 0, 0], [0, -1, 0], [0.6, 0, 0.8]]) for (const side of [1, -1]) {
      const h = b.radius + 124, r = makeRoute([landerRoute(b, CEIL, v3(b.pos.x + x * h, b.pos.y + y * h, b.pos.z + z * h), st.pos, up, side, 1_400, 220, LIMITS[Kin.Shuttle], 'X')]); r.once = true;
      let first = NaN, end = 0, still = Infinity; for (let t = 0; t <= r.legs[0].prof.T; t += 0.5) { routePose(r, null, LIMITS[Kin.Shuttle], t, q); const a = Math.hypot(q.x - b.pos.x, q.y - b.pos.y, q.z - b.pos.z) - b.radius; expect(a).toBeGreaterThan(CEIL + LANDER_LOW - 60); if (Number.isNaN(first)) first = a; end = a; still = Math.min(still, q.speed); }
      expect(up ? end - first : first - end).toBeGreaterThan(4_000); expect(still).toBeGreaterThan(60); expect(r.legs[0].prof.T).toBeLessThan(110);
    } }, 9);
  }, 60_000);
  it('places: the station, its lanes, a world\'s orbits, and space that is the pirates\' where piracy is high', () => {
    each((sys, st) => {
      const w = newWhere(), c = (piracy: number) => ({ bodies: sys.bodies, sites: placeSites(sys), station: st.pos, piracy }), b = sys.bodies.find(x => x.index !== st.anchor)!, at = (p: Vec3, y = 0): Place => placeAt(p, c(y), null, w).place;
      expect(at(v3(st.pos.x + 3_000, st.pos.y, st.pos.z))).toBe(Place.Station); expect(at(v3(b.pos.x, b.pos.y + 1.8 * b.radius, b.pos.z))).toBe(Place.LowOrbit); expect(at(v3(b.pos.x, b.pos.y + keepOut(b) + 5_000 + b.radius, b.pos.z))).toBe(Place.HighOrbit);
      expect(at(v3((st.pos.x + b.pos.x) / 2, (st.pos.y + b.pos.y) / 2, (st.pos.z + b.pos.z) / 2), 0.9)).not.toBe(Place.Pirate);
      expect(at(v3(0, 300_000, 0))).toBe(Place.Space); expect(at(v3(0, 300_000, 0), 0.9)).toBe(Place.Pirate);
    }, 1);
  });
});

describe('no ship stands still (P2b)', () => {
  it('seen from a pilot at rest, every ship drawn (but one on its last run to or from the slot) moves on screen, or grows or shrinks, by 2 pixels in any 3 seconds, over many systems and places', () => {
    let windows = 0, bad = 0, who = '';
    each((sys, st) => {
      const b = sys.bodies[st.anchor], o = sys.bodies.find(x => x.index !== st.anchor)!;
      for (const p of [v3(st.pos.x + 6_000 * st.axis.x, st.pos.y + 6_000 * st.axis.y + 700, st.pos.z + 6_000 * st.axis.z), v3(b.pos.x, b.pos.y + 1.8 * b.radius, b.pos.z), v3(b.pos.x, b.pos.y + b.radius + 200, b.pos.z), v3(o.pos.x, o.pos.y + keepOut(o) + 6_000, o.pos.z), v3(0, 40_000, 0)]) {
        const tr = made(sys, st), was = Array.from({ length: TRAFFIC_CAP }, () => ({ n: '', x: 0, y: 0, z: 0, d: 1, s: 0, most: 0 }));
        for (let t = 200; t < 700; t += 0.5) {
          tr.step(t, 0.5, p, pilot); tr.look(v3()); sizeTraffic(tr, p, qIdentity(), 62, Math.tan(Math.PI / 6), t);
          const start = (t - 200) % 3 === 0;
          for (let k = 0; k < TRAFFIC_CAP; k++) {
            const w = was[k], s = tr.sys[k], x = s.x - p.x, y = s.y - p.y, z = s.z - p.z, d = Math.hypot(x, y, z), on = tr.isShown(k) && tr.fade[k] > 0.15 && tr.act[k] !== Act.Dock, size = tr.len[k] * tr.boost[k] / d * PX;
            if (!on || w.n !== tr.name[k]) w.n = '';   // it went, or another is here: this window does not count
            else {
              w.most = Math.max(w.most, Math.acos(Math.min(1, (x * w.x + y * w.y + z * w.z) / (d * w.d))) * PX, Math.abs(size - w.s));
              if (start) { windows++; if (w.most < 2) { bad++; who = `${tr.name[k]} ${tr.def(k)!.centreName} d${d.toFixed(0)} v${tr.speed[k].toFixed(0)} fade ${tr.fade[k].toFixed(2)} moved ${w.most.toFixed(2)}`; } }
            }
            if (start) { w.n = on ? tr.name[k] : ''; w.x = x; w.y = y; w.z = z; w.d = d; w.s = size; w.most = 0; }
          }
        }
      }
    }, 5);
    expect(windows).toBeGreaterThan(5_000); expect(bad, `${bad} of ${windows}; ${who}`).toBe(0);
  }, 120_000);
  it('the place and the veil make nothing per frame', () => {
    const sys = makeSystem(), st = stationOf(sys)!, c = { bodies: sys.bodies, sites: placeSites(sys), station: st.pos, piracy: 0.2 }, w = newWhere(), p = v3(1e5, 0, 1e5), g = globalThis as unknown as { process: { memoryUsage(): { heapUsed: number } } };
    for (let i = 0; i < 40_000; i++) placeAt(p, c, null, w);
    let least = Infinity; for (let k = 0; k < 6; k++) { const h = g.process.memoryUsage().heapUsed; for (let i = 0; i < 10_000; i++) placeAt(p, c, null, w); least = Math.min(least, Math.abs(g.process.memoryUsage().heapUsed - h)); }
    expect(least).toBeLessThan(250_000);   // (the answer's own number, 16 bytes a call, and nothing more)
  });
});
