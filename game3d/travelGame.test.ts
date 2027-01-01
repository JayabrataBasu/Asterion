import { describe, expect, it } from 'vitest';
import { DT } from '../src/sim/sim';
import { Controls } from './controls';
import { type DogParams, parseDog } from './dogConfig';
import { Game } from './game';
import type { GameRenderer } from './gameRenderer';
import { len, v3 } from "./math";

import type { Frame3 } from './render';



const options = (): DogParams => parseDog(new URLSearchParams('scene=dogfight&foes=3'))!;
function fake() {
  const renderer = {
    cols: 160, rows: 45, rockDir: v3(), uiCols: 160, uiRows: 45, uiCwPx: 8, uiChPx: 16, uiOx: 0, uiOy: 0, cwPx: 8, chPx: 16, W: 1280, H: 720, ui: 'normal', setUi() {},
    setWorld() {}, setSystem() {}, changeWorld() {}, prepare() { return Promise.resolve(); }, render(_f: Frame3) {}, resetHistory() {}, resize() {},
  };
  return renderer as unknown as GameRenderer;
}
import { KEEP_OUT } from './stations';
import { STATION_STOP } from './travel';

/** A Game in a Voyage's own system with the station on, the ship `d` from the station's centre (on its bay axis side), at rest. */
function at(d: number) {
  const controls = new Controls(); controls.resume();
  const g = new Game(fake(), controls, options(), 'home', null);
  g.sites.enabled = true; g.station.enabled = true;
  const st = g.station.def!, o = g.flight.origin, s = g.session.ship;
  s.pos.x = st.pos.x - o.x + st.axis.x * d; s.pos.y = st.pos.y - o.y + st.axis.y * d; s.pos.z = st.pos.z - o.z + st.axis.z * d;
  Object.assign(s.prevPos, s.pos); s.vel.x = s.vel.y = s.vel.z = 0; g.session.moved();
  g.tick(DT);
  return { g, controls, st };
}
const dist = (g: Game): number => { const r = g.station.rel, p = g.session.ship.pos; return len({ x: r.x - p.x, y: r.y - p.y, z: r.z - p.z }); };

describe('the travel autopilot in the game', () => {
  it('flies to the station target, keeps out of its keep-out, and stops at the hand-over distance', () => {
    const { g } = at(60_000);
    g.target.index = g.target.first = g.stationIndex;
    g.act('travel', 0);
    expect(g.travel.on).toBe(true);
    let nearest = Infinity, fastNear = 0;
    for (let i = 0; i < 60 * 240 && g.travel.on; i++) {
      g.tick(DT);
      const d = dist(g); nearest = Math.min(nearest, d);
      if (d < 8_000) fastNear = Math.max(fastNear, len(g.session.ship.vel));
    }
    expect(g.travel.state).toBe('arrived');
    expect(nearest).toBeGreaterThan(KEEP_OUT);
    expect(dist(g)).toBeGreaterThan(STATION_STOP - 600); expect(dist(g)).toBeLessThan(STATION_STOP + 700);
    expect(fastNear).toBeLessThan(170);   // the station's safe speed near it
    expect(len(g.session.ship.vel)).toBeLessThan(35);
  });
  it('a control takes it back with a notice; so does a hostile close by, and a shot', () => {
    for (const how of ['key', 'hostile', 'fire'] as const) {
      const { g, controls } = at(60_000);
      g.target.index = g.target.first = g.stationIndex;
      g.act('travel', 0);
      for (let i = 0; i < 30; i++) g.tick(DT);
      expect(g.travel.on, how).toBe(true);
      if (how === 'key') controls.keyDown('KeyA');
      else if (how === 'hostile') { g.foes.enabled = true; g.foes.hostiles = 1; g.foes.nearest = 4_000; }
      else controls.keyDown('Space');
      for (let i = 0; i < 20; i++) g.tick(DT);
      expect(g.travel.on, how).toBe(false);
      expect(g.travel.state, how).toBe('cancelled');
      if (how !== 'fire') expect(g.scanned.news, how).toMatch(/AUTOPILOT OFF/);
    }
  });
  it('wants a target, refuses a ship, and a second press stops it', () => {
    const { g, controls } = at(30_000);
    g.act('travel', 0);
    expect(g.scanned.news).toMatch(/PICK A TARGET/); expect(g.travel.on).toBe(false);
    g.target.index = g.target.first = g.stationIndex;
    controls.pause(); g.act('travel', 0); expect(g.travel.on).toBe(false);   // a menu is up (the map pans with I)
    controls.resume();
    g.act('travel', 0); expect(g.travel.on).toBe(true);
    g.act('travel', 0); expect(g.travel.on).toBe(false);
  });
  it('Free flight: the same autopilot works without a Voyage (no fuel, no jobs)', () => {
    const controls = new Controls(); controls.resume();
    const g = new Game(fake(), controls, options(), 'home', null);
    g.target.index = g.target.first = 1;
    g.tick(DT); g.act('travel', 0);
    expect(g.travel.on).toBe(true);
    for (let i = 0; i < 60 * 240 && g.travel.on; i++) g.tick(DT);
    expect(g.travel.state).toBe('arrived');
  });
});
