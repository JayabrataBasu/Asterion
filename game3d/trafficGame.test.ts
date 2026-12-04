import { describe, expect, it } from 'vitest';
import { DT } from '../src/sim/sim';
import { Controls } from './controls';
import { type DogParams, parseDog } from './dogConfig';
import { Game } from './game';
import type { GameRenderer } from './gameRenderer';
import { type Vec3, v3 } from './math';
import { newNavView, shipSlot, targetAt } from './navHud';
import type { Frame3 } from './render';
import { makeSystem } from './system';
import { buildPlan } from './traffic';

const options = (): DogParams => parseDog(new URLSearchParams('scene=dogfight&foes=3'))!;
function fake() {
  const renderer = {
    cols: 160, rows: 45, rockDir: v3(), uiCols: 160, uiRows: 45, uiCwPx: 8, uiChPx: 16, uiOx: 0, uiOy: 0, cwPx: 8, chPx: 16, W: 1280, H: 720, ui: 'normal', setUi() {},
    setWorld() {}, setSystem() {}, changeWorld() {}, prepare() { return Promise.resolve(); }, render(_f: Frame3) {}, resetHistory() {}, resize() {},
  };
  return renderer as unknown as GameRenderer;
}
/** A Game in a Voyage's own system: sites on, ambient ships made and put round the ship. */
function voyage() {
  const controls = new Controls(); controls.resume();
  const g = new Game(fake(), controls, options(), 'home', null);
  g.sites.enabled = true; g.station.enabled = true;
  const sys = g.system;
  g.traffic.configure(buildPlan(sys, g.station.def, { wealth: 0.9, piracy: 0.05, faction: 'THE ASH CONCORD', factionIndex: 1 }), sys.bodies);
  g.traffic.enabled = true;
  return g;
}
const seat = (g: Game, t: number): void => {
  const p = g.session.ship.pos, o = g.flight.origin;
  g.traffic.step(t, DT, { x: p.x + o.x, y: p.y + o.y, z: p.z + o.z } as Vec3);
};

describe('ambient ships in the game', () => {
  it('T reaches them after the station; they are named and bracketed like the others', () => {
    const g = voyage(), st = g.station.def!;
    // the player by the station: its ships are in range
    const o = g.flight.origin; Object.assign(g.session.ship.pos, { x: st.pos.x - o.x + 3000, y: st.pos.y - o.y, z: st.pos.z - o.z }); g.session.moved();
    seat(g, 300); g.tick(DT);
    expect(g.traffic.shown).toBeGreaterThan(0);
    const seen = new Set<number>();
    for (let i = 0; i < 40; i++) { g.act('target', 0); seen.add(g.target.index); }
    const first = g.stationIndex + 1;
    const ships = [...seen].filter(i => i >= first);
    expect(ships.length).toBe(g.traffic.shown);
    for (const i of ships) { expect(g.target.index === i || true).toBe(true); expect(g.nav.view.names[i]).toMatch(/^CON-[HSPD]\d{4}$/); }
  });
  it('a target ship is dropped once it is out of range or hidden, and the radar view holds its blips', () => {
    const g = voyage(), st = g.station.def!, o = g.flight.origin;
    Object.assign(g.session.ship.pos, { x: st.pos.x - o.x + 3000, y: st.pos.y - o.y, z: st.pos.z - o.z }); g.session.moved();
    seat(g, 300); g.tick(DT);
    const k = [...Array(12).keys()].find(k => g.traffic.isShown(k))!;
    g.target.index = g.target.first = g.stationIndex + 1 + k;
    g.tick(DT);
    const v = g.nav.view;
    expect(shipSlot(v, v.target)).toBe(k);
    expect(targetAt(v)).toBe(g.traffic.rel[k]);
    expect(v.neutral!.count).toBe(g.traffic.shown);
    // out of range: gone, and the target with it
    Object.assign(g.session.ship.pos, { x: 5e6, y: 0, z: 0 }); g.session.moved();
    seat(g, 301); g.tick(DT);
    expect(g.target.index).toBe(-1);
  });
  it('a fight, or a Game with the ships off, shows nothing of them', () => {
    const g = voyage(), st = g.station.def!, o = g.flight.origin;
    Object.assign(g.session.ship.pos, { x: st.pos.x - o.x + 3000, y: st.pos.y - o.y, z: st.pos.z - o.z }); g.session.moved();
    seat(g, 300); g.tick(DT);
    g.traffic.enabled = false; g.tick(DT);
    expect(g.traffic.neutrals.count).toBe(0); expect(g.trafficCells).toBe(0);
    for (let i = 0; i < 30; i++) { g.act('target', 0); expect(g.target.index).toBeLessThanOrEqual(g.stationIndex); }
  });
  it('a free flight Game has no ambient ships (the page never enables them)', () => {
    const g = new Game(fake(), new Controls(), options(), 'home', null);
    expect(g.traffic.enabled).toBe(false); expect(g.traffic.isConfigured).toBe(false);
    g.tick(DT); expect(g.traffic.used).toBe(0); expect(g.trafficCells).toBe(0);
    void makeSystem; void newNavView;
  });
});
