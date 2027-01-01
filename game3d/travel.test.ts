import { describe, expect, it } from 'vitest';
import { Controls } from './controls';
import type { Input } from './flight';
import { len, sub, v3 } from './math';
import { PACE, TRAVEL_PACE } from './shipMods';
import { makeSystem } from './system';
import { SystemFlight } from './systemFlight';
import { Travel, newTravelWorld, clearOf, STAR_CLEAR } from './travel';
import { placeAtStart } from './session';

/** Flies the real flight rules from body `from` to body `to` with the autopilot; returns what happened. */
function fly(from: number, to: number, opts: { limit?: number; manualAt?: number; threatAt?: number } = {}) {
  const was = PACE.k; PACE.k = TRAVEL_PACE;
  try {
    const system = makeSystem(), bodies = system.bodies;
    const hooks: { beforeStep?: (s: unknown, i: Input) => void } = {};
    const flight = new SystemFlight(system, from, undefined, hooks as never);
    const controls = new Controls(); controls.resume();
    const ship = flight.session.ship, w = newTravelWorld(bodies.length);
    bodies.forEach((b, i) => { (w.clear as number[])[i] = clearOf(b); });
    const tr = new Travel();
    w.body = to; w.stop = bodies[to].radius * 1.5 + 1500;
    tr.engage(to, bodies[to].name);
    let t = 0, minClear = Infinity, sunMin = Infinity, ended = '';
    hooks.beforeStep = (_s, i) => {
      for (let k = 0; k < bodies.length; k++) sub(w.rel[k], bodies[k].pos, flight.origin);
      const o = flight.origin; w.sun.x = -o.x; w.sun.y = -o.y; w.sun.z = -o.z;
      w.to.x = w.rel[to].x; w.to.y = w.rel[to].y; w.to.z = w.rel[to].z;
      i.cruise = i.thrust = i.brake = i.boost = false; i.roll = i.strafeX = i.strafeY = 0;
      const manual = opts.manualAt !== undefined && t > opts.manualAt;
      const threat = opts.threatAt !== undefined && t > opts.threatAt ? 'HOSTILE CLOSE' : '';
      tr.step(w, ship, i, 1 / 60, manual, threat);
    };
    const start = flight.session.ship;
    void start; void placeAtStart;
    while (t < (opts.limit ?? 900) && (tr.on)) {
      flight.session.advance(1 / 60, controls); t += 1 / 60;
      const o = flight.origin;
      for (let k = 0; k < bodies.length; k++) {
        const d = len(sub(v3(), bodies[k].pos, { x: ship.pos.x + o.x, y: ship.pos.y + o.y, z: ship.pos.z + o.z }));
        if (k !== to) minClear = Math.min(minClear, d / bodies[k].radius);
      }
      sunMin = Math.min(sunMin, Math.hypot(ship.pos.x + o.x, ship.pos.y + o.y, ship.pos.z + o.z));
    }
    ended = tr.state;
    const toC = flight.rel[to];
    return { t, ended, minClear, sunMin, note: tr.note, speed: len(ship.vel), left: len(sub(v3(), toC, ship.pos)) - w.stop, bodies };
  } finally { PACE.k = was; }
}

describe('travel autopilot', () => {
  const n = makeSystem().bodies.length;
  it('flies between every pair of bodies without touching another body or the star, and stops at the stop distance', () => {
    for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
      if (a === b) continue;
      const r = fly(a, b);
      const msg = `${a}->${b} ${JSON.stringify({ ...r, bodies: 0 })}`;
      expect(r.ended, msg).toBe('arrived');
      expect(r.minClear, msg).toBeGreaterThan(1.6);
      expect(r.sunMin, msg).toBeGreaterThan(STAR_CLEAR * 0.5);
      expect(Math.abs(r.left), msg).toBeLessThan(1200);
      expect(r.speed, msg).toBeLessThan(60);
    }
  }, 120_000);
  it('hands back on a control', () => {
    const r = fly(0, n - 1, { manualAt: 3 });
    expect(r.ended).toBe('cancelled'); expect(r.note).toMatch(/CONTROLS/); expect(r.t).toBeLessThan(5);
  });
  it('hands back on a fight alert', () => {
    const r = fly(0, n - 1, { threatAt: 3 });
    expect(r.ended).toBe('cancelled'); expect(r.note).toMatch(/HOSTILE/);
  });
});
