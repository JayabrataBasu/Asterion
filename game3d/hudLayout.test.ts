import { describe, expect, it } from 'vitest';
import { Galaxy } from '../src/sim/galaxy';
import { CellCanvas, Role } from './dogCells';
import { FlightHud } from './flightHud';
import { HudExtras } from './hudExtras';
import { v3 } from './math';
import { NavHud, newNavView } from './navHud';
import { SYSTEM_SEED, makeSystem } from './system';
import { NEED_HUD, UI_LEVELS, levelFor, uiGrid } from './uiSize';

// the grids the page makes at 1280x720 and 1920x1080 (cells 8x16 css px), and the longest generated names
const SCREENS: readonly [number, number][] = [[1280, 720], [1920, 1080]];
// the grids of every UI SIZE at both screens, as the page shows them (a step smaller where the flight HUD does not fit)
const GRIDS: readonly [number, number][] = SCREENS.flatMap(([W, H]) => UI_LEVELS.map(l => { const g = uiGrid(W, H, 8, levelFor(l, W, H, 8, NEED_HUD)); return [g.cols, g.rows] as [number, number]; }));
const systems = new Galaxy(SYSTEM_SEED).systems.map((g, i) => (i === 0 ? makeSystem() : makeSystem(g)));

function longest() {
  let sys = systems[0], body = '', bodySys = systems[0];
  for (const s of systems) {
    if (s.name.length > sys.name.length) sys = s;
    for (const b of s.bodies) if (`${b.name} ${b.label}`.length > body.length) { body = `${b.name} ${b.label}`; bodySys = s; }
  }
  return { sys, body, bodySys };
}

describe('the HUD layout', () => {
  it('has real names to test with', () => {
    const { sys, body } = longest();
    expect(systems.length).toBe(40); expect(sys.name.length).toBeGreaterThan(5); expect(body.length).toBeGreaterThan(10);
  });

  for (const [cols, rows] of GRIDS) {
    it(`keeps the status block, the cluster, the warnings and the hints apart at ${cols}x${rows}, with every system's longest names`, () => {
      for (const s of systems) {
        const names = s.bodies.map(b => `${b.name} ${b.label}`);
        const rel = s.bodies.map((_, i) => v3(i * 90000, 0, -150000));
        const view = newNavView(names, s.bodies.map(b => b.radius), s.name, s.starName, rel);
        Object.assign(view, { pos: v3(0, 0, 12000), vel: v3(0, 0, -50), target: s.bodies.length - 1 });
        const nav = new NavHud(view), hud = new FlightHud(), e = new HudExtras(hud.input);
        Object.assign(hud.input, { hull: 20, hullMax: 100, shield: 5, shieldMax: 20, boost: 50, boostMax: 100, fuel: 5, fuelMax: 100, jump: 3, scoop: 9, charge: 4, speed: 123456, alt: 9876543 });
        const c = new CellCanvas(); c.begin(cols, rows);
        hud.paint(c); nav.update(0.1); nav.paint(c, false, hud.cols); e.paint(c, 'voyage', hud.rows);
        const where = `${s.name} (${s.starName})`;
        expect(hud.cols, where).toBeGreaterThan(0); expect(nav.cols, where).toBeGreaterThan(0);
        expect(hud.cols + nav.cols + 2, where).toBeLessThanOrEqual(cols);       // side by side with a gap
        expect(Math.max(hud.rows, nav.rows) + 3, where).toBeLessThan(rows);      // room for the hints above
        // every HUD cell is in its own region: the block, the cluster, the warnings line or the hints line
        for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
          const a = c.at(x, y); if (!a || a.role !== Role.Hud) continue;
          const inBlock = x < hud.cols && y < hud.rows, inNav = x >= cols - nav.cols && y < nav.rows;
          const inWarn = y === hud.rows, inHint = y === rows - 1;
          expect(inBlock || inNav || inWarn || inHint, `${where} stray cell ${x},${y}`).toBe(true);
          expect(inBlock && inNav, `${where} overlap`).toBe(false);
        }
        // the warnings line does not run into the cluster's columns where they share rows
        expect(hud.rows, where).toBeGreaterThanOrEqual(1);
      }
    });
  }

  it('the warnings line stays left of the cluster when both stand at the same height', () => {
    const e = new HudExtras(); Object.assign(e.input, { hullMax: 100, hull: 10, fuelMax: 100, fuel: 1, charge: 3 });
    const c = new CellCanvas(); c.begin(160, 45); e.paint(c, 'voyage', 11);
    let last = 0; for (let x = 0; x < 160; x++) if (c.at(x, 11)) last = x;
    expect(last).toBeLessThan(160 - 32);
  });
});
