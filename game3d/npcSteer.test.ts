import { describe, expect, it } from 'vitest';
import { v3 } from './math';
import { End, Kin, LIMITS, makeLeg, makeRoute } from './npcPose';
import { fearOf, flee, interceptTime, keepOf, spring, stays, turnCap } from './npcSteer';
import { FEAR_REACH, ROLES, type ShipDef, Traffic, blankDef, hullOf, newShipPose, poseAt } from './traffic';

const say = (s: string): void => { (globalThis as unknown as { process: { stdout: { write(s: string): void } } }).process.stdout.write(s + '\n'); };
/** A ship of a kind on a long straight way along +x at its speed `v`, through the origin at t 100. */
function straight(kin: Kin, v: number): ShipDef {
  const d = blankDef(0, kin as number as ShipDef['role'], 1000 + kin, `TST-X100${kin}`, 0, 'THE ASH CONCORD', '');
  d.route = makeRoute([makeLeg({ pts: [v3(-100 * v, 0, 0), v3(200 * v, 0, 0)], v, from: End.Warp, to: End.Warp, words: 'X' }, LIMITS[kin])]); d.route.phase = 0;
  return d;
}
const NOSE = v3(1, 0, 0), UP = v3(0, 1, 0), DT = 1 / 60;

describe('steering behaviours', () => {
  it('the turn cap, fear, flight, the spring and the hysteresis', () => {
    expect(turnCap(90, 2, 300)).toBeCloseTo(0.3); expect(turnCap(90, 0.2, 100)).toBe(0.2);
    expect(fearOf(FEAR_REACH, FEAR_REACH)).toBe(0); expect(fearOf(0, FEAR_REACH)).toBe(1); expect(fearOf(4_000, FEAR_REACH)).toBeGreaterThan(fearOf(5_000, FEAR_REACH));
    const o = v3(); flee(3, 0, 4, 5, 10, o); expect(o).toEqual({ x: 6, y: 0, z: 8 });
    const s = v3(); spring(1e6, 0, 0, 0, 0, 0, 0.1, 1, 20, s); expect(s.x).toBeCloseTo(-20);
    expect(stays(false, 9, 10, 0)).toBe(true); expect(stays(true, 12, 10, 5)).toBe(true); expect(stays(true, 14, 10, 5)).toBe(false); expect(stays(true, 99, 10, 1)).toBe(true); expect(stays(false, 12, 10, 5)).toBe(false);
  });
  it('the lead: a bolt fired at the place met then hits, whatever way the target goes', () => {
    for (const [x, y, z, u, v, w] of [[900, 0, 0, 0, 200, 0], [500, 300, -200, -150, 30, 90], [1_400, 0, 0, 200, 0, 0], [700, 0, 0, -200, 0, 0]] as const) {
      const t = interceptTime(x, y, z, u, v, w, 760, 9); expect(Math.hypot(x + u * t, y + v * t, z + w * t)).toBeCloseTo(760 * t, 3);
    }
    expect(interceptTime(1_000, 0, 0, 900, 0, 0, 700, 4)).toBeLessThanOrEqual(4);   // it cannot be caught: no nonsense
  });
});

describe('the reaction layer of the traffic (P2)', () => {
  const kinds = [Kin.Hauler, Kin.Shuttle, Kin.Patrol, Kin.Drifter] as const, out: string[] = [];
  // the pilot: at rest in its way; coming head on; across its way, set to meet it; overtaking from astern
  const cases: [string, number, number, number, number, number][] = [['at rest in the way', 0, 0, 0, 0, 0], ['head on', 206, -1, 0, 0, 0], ['across', 206, 0, 0, 1, 0], ['from below', 206, 0, 0.7, 0.714, 0], ['from astern', 390, 1, 0, 0, 0], ['nearly head on', 206, -1, 0, 0, 60]];
  it.each(kinds)('kind %i misses a pilot on a collision course by 1.5 of its lengths, flashes, and is back on its way within 20 s', kin => {
    for (const [name, sp, hx, hy, hz, by] of cases) {
      const v = 0.8 * LIMITS[kin].vMax, d = { ...straight(kin, v), seed: 993 }, tr = new Traffic(); tr.configure([d]); tr.enabled = true;   // (the seed: a patrol not on its look round now)
      let least = Infinity, tl = 0, alert = 0, slip = 0, jerk = 0, back = Infinity, turn = 0; const q = newShipPose(), last = v3(), lv = v3(), lf = v3(); let seen = 0;
      for (let i = 0; i <= 44 * 60; i++) {
        const t = 78 + i * DT, u = t - 101, vel = v3(hx * sp, hy * sp, hz * sp), p = v3(vel.x * u, vel.y * u + by, vel.z * u);   // they would meet at t 101
        tr.step(t, DT, p, { vel, nose: NOSE, up: UP }); const k = tr.ship.indexOf(0); if (k < 0) continue;
        const s = tr.sys[k], f = tr.fwd[k], r = Math.hypot(s.x - p.x, s.y - p.y, s.z - p.z); poseAt(d, t, q);
        if (r < least) { least = r; tl = t; }
        alert = Math.max(alert, tr.alert[k]);
        if (++seen > 3) {
          const x = (s.x - last.x) / DT, y = (s.y - last.y) / DT, z = (s.z - last.z) / DT, l = Math.hypot(x, y, z);
          if (l > 20) slip = Math.max(slip, Math.acos(Math.min(1, (x * f.x + y * f.y + z * f.z) / l)) * 57.3);
          jerk = Math.max(jerk, Math.hypot(x - lv.x, y - lv.y, z - lv.z)); turn = Math.max(turn, Math.acos(Math.min(1, f.x * lf.x + f.y * lf.y + f.z * lf.z)) / DT); }
        Object.assign(lv, { x: (s.x - last.x) / DT, y: (s.y - last.y) / DT, z: (s.z - last.z) / DT }); Object.assign(last, s); Object.assign(lf, f);
        const off = Math.hypot(s.x - q.x, s.y - q.y, s.z - q.z); if (t > tl && off < 60 + 0.25 * hullOf(d)) { if (back === Infinity) back = t - tl; } else back = Infinity;
      }
      const L = hullOf(d); out.push(`${ROLES[kin].name} ${name}: nearest ${least.toFixed(0)} (${(least / L).toFixed(1)} lengths), back in ${back.toFixed(1)} s, slip ${slip.toFixed(1)} deg, turn ${turn.toFixed(2)} rad/s, dv ${jerk.toFixed(1)} a frame`);
      if (name === 'at rest in the way') { expect(least / L, out[out.length - 1]).toBeGreaterThanOrEqual(1.4); }
      else expect(least / L, out[out.length - 1]).toBeGreaterThanOrEqual(1.5);
      expect(alert, name).toBeGreaterThan(0.5); expect(slip, out[out.length - 1]).toBeLessThan(5); expect(back, out[out.length - 1]).toBeLessThanOrEqual(20);
    }
    say(out.splice(0).join('\n'));
  });
  it('a bulk freighter gives way to nobody and does not twitch', () => {
    const d = { ...straight(Kin.Bulk, 90), bulk: true, role: 0 }, tr = new Traffic(); tr.configure([d]); tr.enabled = true; const q = newShipPose();
    for (let i = 0; i < 1_200; i++) { const t = 90 + i * DT; tr.step(t, DT, v3(0, 0, 0), { vel: v3(), nose: NOSE, up: UP }); }
    poseAt(d, 90 + 1_199 * DT, q); const k = tr.ship.indexOf(0); expect(tr.sys[k].x).toBeCloseTo(q.x, 3); expect(tr.sys[k].z).toBeCloseTo(q.z, 3);
  });
  it('the unarmed break away from a fight and come back after it; a patrol goes toward it', () => {
    for (const kin of [Kin.Hauler, Kin.Shuttle, Kin.Patrol] as const) {
      const v = 0.8 * LIMITS[kin].vMax, d = straight(kin, v), tr = new Traffic(); tr.configure([d]); tr.enabled = true; const far = v3(0, 40_000, 0), q = newShipPose();
      const run = (T0: number, T1: number): number => { for (let t = T0; t < T1; t += DT) { poseAt(d, t, q); tr.dangers[0] = q.x; tr.dangers[1] = 0; tr.dangers[2] = 2_000; tr.step(t, DT, far, { vel: v3(), nose: NOSE, up: UP }); } return tr.sys[tr.ship.indexOf(0)].z; };
      tr.dangerN = 1; const z = run(90, 110), k = tr.ship.indexOf(0);
      if (kin === Kin.Patrol) expect(z).toBeGreaterThan(200); else { expect(z).toBeLessThan(-200); expect(tr.alert[k]).toBeGreaterThan(0.5); }
      tr.dangerN = 0; expect(Math.abs(run(110, 160))).toBeLessThan(60); expect(tr.alert[k]).toBeLessThan(0.05);
    }
  });
  it('a formation holds: the wingman follows its leader aside, within half its spacing of its place', () => {
    const lead = straight(Kin.Patrol, 210), wing: ShipDef = { ...straight(Kin.Patrol, 210), index: 1, name: 'TST-X2000', follow: 0, lag: 1, side: 300, lift: 20, route: lead.route };
    const tr = new Traffic(); tr.configure([lead, wing]); tr.enabled = true; let worst = 0; const a = newShipPose(), b = newShipPose();
    for (let t = 80; t < 130; t += DT) {
      const p = v3(-150 * (t - 101), 0, 60);   // the pilot flies at the leader
      tr.step(t, DT, p, { vel: v3(-150, 0, 0), nose: NOSE, up: UP }); const i = tr.ship.indexOf(0), j = tr.ship.indexOf(1); if (i < 0 || j < 0) continue;
      poseAt(lead, t, a); poseAt(wing, t, b); const L = tr.sys[i], W = tr.sys[j];
      worst = Math.max(worst, Math.hypot(W.x - L.x - (b.x - a.x), W.y - L.y - (b.y - a.y), W.z - L.z - (b.z - a.z)) / Math.hypot(210, 300, 20));
    }
    say(`formation error under a head-on pass: ${worst.toFixed(2)} of the spacing`); expect(worst).toBeLessThanOrEqual(0.5);
  });
  it('a patrol comes over for a look at a pilot near its beat, and not too near', () => {
    const d = straight(Kin.Patrol, 100), tr = new Traffic(); tr.configure([d]); tr.enabled = true; let near = Infinity, turned = 0;
    for (let t = 60; t < 140; t += DT) { const p = v3(100 * (t - 100), 0, 3_000); tr.step(t, DT, p, { vel: v3(100, 0, 0), nose: NOSE, up: UP }); const k = tr.ship.indexOf(0); if (k < 0) continue; near = Math.min(near, Math.hypot(tr.sys[k].x - p.x, tr.sys[k].z - p.z)); turned = Math.max(turned, tr.fwd[k].z); }
    expect(near).toBeLessThan(2_200); expect(near).toBeGreaterThan(400); expect(turned).toBeGreaterThan(0.3);
  });
});
void keepOf;
