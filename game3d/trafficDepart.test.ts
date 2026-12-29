import { describe, expect, it } from 'vitest';
import { Galaxy } from '../src/sim/galaxy';
import { v3 } from './math';
import { placeSites } from './sites';
import { LAUNCH_OUT, stationOf } from './stations';
import { makeSystem } from './system';
import { TRAFFIC_CAP, Traffic, buildPlan } from './traffic';

/** P3: a ship that gives its slot up for a nearer one (it is well behind the pilot's back) flies off and dwindles instead of vanishing in sight. */
describe('a ship making room flies off', () => {
  it('its speed rises away from its way, it dwindles to nothing before the slot is let go, and it is not given a slot again at once', () => {
    let departures = 0, worstFade = 0, speedUp = 0, sawAgain = 0;
    for (const [seed, n] of [[1, 0], [1, 5], [2, 3], [3, 7]] as const) {
      const info = new Galaxy(seed).systems.filter(s => stationOf(makeSystem(s, seed)))[n], sys = makeSystem(info, seed), st = stationOf(sys)!;
      const tr = new Traffic(); tr.configure(buildPlan(sys, st, { wealth: 0.6, piracy: 0.3, faction: 'THE ASH CONCORD', factionIndex: 1 }), sys.bodies, placeSites(sys), st); tr.enabled = true;
      const last = Array.from({ length: TRAFFIC_CAP }, () => ({ leave: -1, fade: 1, name: '', defs: -1 })), gone = new Map<string, number>();
      for (let i = 0; i < 260 * 60; i++) {
        const t = 400 + 77 * n + i / 60, p = v3(st.pos.x + st.axis.x * LAUNCH_OUT + 206 * (t - 400 - 77 * n), st.pos.y + st.axis.y * LAUNCH_OUT, st.pos.z + st.axis.z * LAUNCH_OUT);
        tr.step(t, 1 / 60, p, { vel: v3(206, 0, 0), nose: v3(st.axis.x, st.axis.y, st.axis.z), up: v3(0, 1, 0) });
        for (let k = 0; k < TRAFFIC_CAP; k++) {
          const L = last[k], now = tr.leaveT[k];
          if (now >= 0 && L.leave < 0) departures++;
          if (L.leave >= 0 && tr.ship[k] !== L.defs) { worstFade = Math.max(worstFade, L.fade); gone.set(L.name, t); }   // let go: how faint was it
          if (tr.ship[k] >= 0 && tr.leaveT[k] < 0 && gone.has(tr.name[k]) && t - gone.get(tr.name[k])! < 20) sawAgain++;
          if (now > 1.5) speedUp = Math.max(speedUp, Math.hypot(tr.vel[k].x, tr.vel[k].y, tr.vel[k].z));
          L.leave = now; L.fade = tr.fade[k]; L.name = tr.name[k]; L.defs = tr.ship[k];
        }
      }
    }
    expect(departures).toBeGreaterThan(0);
    expect(worstFade).toBeLessThan(0.03);
    expect(sawAgain).toBe(0);
    expect(speedUp).toBeGreaterThan(300);
  }, 60_000);
});
