import { describe, expect, it } from 'vitest';
import { Galaxy } from '../src/sim/galaxy';
import { Act, BANK_G, LIMITS, Kin, newShipPose } from './npcPose';
import { stationOf } from './stations';
import { makeSystem } from './system';
import { type ShipDef, buildPlan, countNear, limitsOf, poseAt } from './traffic';

/** P2: every ship of the traffic flies: no slipping, nothing beyond what its kind can do, over an hour of the Voyage clock. */
const fac = { faction: 'THE ASH CONCORD', factionIndex: 1 }, DT = 1 / 60, HOUR = 3_600;
const NAMES = ['hauler', 'shuttle', 'patrol', 'drifter', 'bulk'];
/** The plans of 20 systems with a station, five galaxies. */
const plans: { pl: ShipDef[]; st: NonNullable<ReturnType<typeof stationOf>>; id: string }[] = [];
for (let seed = 1; seed <= 5; seed++) { let n = 0; for (const info of new Galaxy(seed).systems) { const sys = makeSystem(info, seed), st = stationOf(sys); if (!st || n >= 4) continue; n++; plans.push({ pl: buildPlan(sys, st, { wealth: 0.3 + 0.15 * n, piracy: 0.1 * n, ...fac }), st, id: `${seed}/${info.id}` }); } }

interface Worst { slip: number; turn: number; fwd: number; brake: number; lat: number; step: number; slow: number; bank: number; roll: number; who: Record<string, string> }
function fly(d: ShipDef, T: number, secs: number, w: Worst, id: string): void {
  const l = limitsOf(d), a = newShipPose(), b = newShipPose(); let on = false;
  const note = (k: Exclude<keyof Worst, 'who'>, x: number, t: number): void => { if (x > w[k]) { w[k] = x; w.who[k] = `${id} ${d.name} ${d.centreName} t${t.toFixed(2)} v${b.speed.toFixed(0)} act${b.act}`; } };
  for (let i = 0; i <= secs * 60; i++) {
    const t = T + i * DT, live = poseAt(d, t, b);
    if (live && b.act !== Act.Dock && b.act !== Act.Service) note('slow', 0.3 * l.vMax / Math.max(1e-3, b.speed), t);
    if (on && live && a.warp === 0 && b.warp === 0) {
      const x = b.x - a.x, y = b.y - a.y, z = b.z - a.z, d2 = Math.hypot(x, y, z), mx = (a.fx + b.fx) / 2, my = (a.fy + b.fy) / 2, mz = (a.fz + b.fz) / 2, v = (a.speed + b.speed) / 2;
      if (d2 > 0.05) note('slip', Math.acos(Math.min(1, (x * mx + y * my + z * mz) / (d2 * Math.hypot(mx, my, mz)))) * 57.296, t);
      if (v > 3) note('step', Math.abs(d2 / DT / v - 1), t);
      const cx = a.fy * b.fz - a.fz * b.fy, cy = a.fz * b.fx - a.fx * b.fz, cz = a.fx * b.fy - a.fy * b.fx, om = Math.asin(Math.min(1, Math.hypot(cx, cy, cz))) / DT, dv = (b.speed - a.speed) / DT;
      if (v > 3) note('turn', om * v / l.aLat, t);
      note('lat', om * v / l.aLat, t); note('fwd', dv / l.aFwd, t); note('brake', -dv / l.aBrake, t);
      note('roll', Math.abs(b.bank - a.bank) / DT, t);
      // a lasting turn: the bank answers it (sign and size)
      const port = -cy / DT;   // + to port
      if (om * v > 0.5 * l.aLat && Math.abs(cy) > 0.9 * Math.hypot(cx, cy, cz) && Math.abs(a.turn - port) < 0.03 * Math.abs(port)) note('bank', 0.6 * Math.atan(om * v / BANK_G) / Math.max(1e-6, -b.bank * Math.sign(cy)), t);
    }
    on = live; Object.assign(a, b);
  }
}
const say = (s: string): void => { (globalThis as unknown as { process: { stdout: { write(s: string): void } } }).process.stdout.write(s + '\n'); };

describe('the traffic flies within what it can do (P2)', () => {
  it.each([Kin.Hauler, Kin.Shuttle, Kin.Patrol, Kin.Drifter, Kin.Bulk])('kind %i: an hour of the clock, 20 systems, 60 frames a second', kin => {
    const w: Worst = { slip: 0, turn: 0, fwd: 0, brake: 0, lat: 0, step: 0, slow: 0, bank: 0, roll: 0, who: {} }; let ships = 0;
    plans.forEach(({ pl, id }, s) => {
      const of = pl.filter(d => d.kin === kin); if (of.length === 0) return;
      // the hour shared among the kind's ships of the system, each its own part of the clock, so every route is flown
      const part = HOUR / of.length; of.forEach((d, i) => { fly(d, s * 911 + i * part, part, w, id); ships++; });
    });
    say(`${NAMES[kin]}: ${ships} ships, slip ${w.slip.toFixed(3)} deg, turn ${w.turn.toFixed(3)} of aLat/v, accel ${w.fwd.toFixed(3)} brake ${w.brake.toFixed(3)} of limit, step ${(100 * w.step).toFixed(3)}%, slowest ${(0.3 / w.slow).toFixed(3)} of cruise, bank rate ${w.roll.toFixed(2)} rad/s ${JSON.stringify(w.who)}`);
    if (ships === 0) return;
    expect(w.slip, w.who.slip).toBeLessThanOrEqual(3); expect(w.turn, w.who.turn).toBeLessThanOrEqual(1.05); expect(w.fwd, w.who.fwd).toBeLessThanOrEqual(1.05); expect(w.brake, w.who.brake).toBeLessThanOrEqual(1.05);
    expect(w.step, w.who.step).toBeLessThanOrEqual(0.01); expect(w.slow, w.who.slow).toBeLessThanOrEqual(1.0001); expect(w.bank, w.who.bank).toBeLessThanOrEqual(1);
    expect(w.roll, w.who.roll).toBeLessThan(2.2 / LIMITS[kin].roll);
  }, 120_000);
  it('a formation keeps its places: outside turns a follower is within half its spacing of its slot', () => {
    let worst = 0, who = '', n = 0; const a = newShipPose(), b = newShipPose();
    for (const { pl, id } of plans) for (const d of pl) if (d.follow >= 0) for (let t = 0; t < HOUR; t += 1.3) {
      const L = pl[d.follow]; if (!poseAt(L, t, a) || !poseAt(d, t, b) || a.act === Act.Dock || b.act === Act.Dock || Math.abs(a.turn) > 0.004 || Math.abs(b.turn) > 0.004 || Math.abs(a.acc) > 0.5 || Math.abs(b.acc) > 0.5) continue;
      const back = d.lag * a.speed, h = Math.hypot(a.fx, a.fz), x = a.x - a.fx * back - a.fz / h * d.side, y = a.y - a.fy * back + d.lift, z = a.z - a.fz * back + a.fx / h * d.side;
      if (a.fx * b.fx + a.fy * b.fy + a.fz * b.fz < 0.999) continue;   // one of them is still in the turn between them
      const e = Math.hypot(b.x - x, b.y - y, b.z - z) / Math.hypot(back, d.side, d.lift); n++;
      if (e > worst) { worst = e; who = `${id} ${d.name} behind ${L.name} t${t}`; }
    }
    expect(n).toBeGreaterThan(5_000); expect(worst, who).toBeLessThanOrEqual(0.5);
  }, 60_000);
  it('4 to 7 ships within 8 km of the station for at least 75% of the hour', () => {
    const got: number[] = [];
    for (const { pl, st } of plans) { let ok = 0, all = 0; for (let t = 0; t < HOUR; t += 3) { const n = countNear(pl, st.pos, t, 8_000); all++; if (n >= 4 && n <= 7) ok++; } got.push(ok / all); }
    say(`4-7 ships near the station: ${got.map(x => (100 * x).toFixed(0)).join(' ')} % of the hour`);
    for (const x of got) expect(x).toBeGreaterThanOrEqual(0.75);
  }, 60_000);
  it('10,000 poses cost little and make nothing', () => {
    const { pl } = plans[0], q = newShipPose(), g = globalThis as unknown as { process: { memoryUsage(): { heapUsed: number } }; gc?: () => void };
    for (let i = 0; i < 40_000; i++) poseAt(pl[i % 14], i * 0.37, q);   // warmed up
    let least = Infinity;
    for (let k = 0; k < 6; k++) { const h0 = g.process.memoryUsage().heapUsed; for (let i = 0; i < 10_000; i++) poseAt(pl[i % 14], i * 0.37, q); least = Math.min(least, Math.abs(g.process.memoryUsage().heapUsed - h0)); }
    say(`10,000 poses: ${least} bytes`);
    expect(least).toBeLessThan(250_000);   // the clock's number boxed by this loop's own call (16 bytes a call) and nothing more: the pose makes nothing
  });
});
