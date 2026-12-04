import { describe, expect, it } from 'vitest';
import { CHARSET } from '../src/gfx/atlas';
import { Galaxy } from '../src/sim/galaxy';
import { ASSIST_LINES } from './approach';
import { APPROACH_RANGE, ellipsis, forTarget, ALIGN_IN, ALIGN_OUT, ApproachHud, ApproachModel, PANEL_H, PANEL_W, STATE_LINE, FAR_SIDE, approachSpot, assistHint, newApproachInput, putDist, readApproach, safeSpeed } from './approachHud';
import { CellCanvas, Role } from './dogCells';
import { FlightHud, MARGIN } from './flightHud';
import { HudExtras } from './hudExtras';
import { qFromBasis, v3 } from './math';
import { NavHud, newNavView } from './navHud';
import { DOCK_SPEED, Station, StationType, nameOf, stationOf } from './stations';
import { makeSystem } from './system';
import { NEED_HUD, UI_LABEL, UI_LEVELS, levelFor, uiGrid } from './uiSize';

const inp = (o: Partial<ReturnType<typeof newApproachInput>> = {}) => ({ ...newApproachInput(), distance: 5_000, speed: 100, closing: 100, along: 0.9, off: 5, ...o });

describe('approach panel: the state', () => {
  it('hidden far, when leaving, or not shown; DOCK when the station allows it', () => {
    const m = new ApproachModel();
    expect(m.update(inp({ distance: APPROACH_RANGE + 1 }), true, false, false)).toBe('hidden');
    expect(m.update(inp({ closing: -60 }), true, true, false)).toBe('hidden');
    expect(m.update(inp(), false, false, false)).toBe('hidden');
    expect(m.update(inp({ distance: 3_000 }), true, true, false)).toBe('dock');
    expect(m.line).toBe('DOCK: E');
  });
  it('TOO FAST past the safe speed, back only well under it; the safe speed rises far out', () => {
    const m = new ApproachModel();
    expect(m.update(inp({ speed: DOCK_SPEED + 5 }), true, false, false)).toBe('fast');
    expect(m.update(inp({ speed: DOCK_SPEED - 2 }), true, false, false)).toBe('fast');
    expect(m.update(inp({ speed: DOCK_SPEED - 20 }), true, false, false)).toBe('approach');
    expect(safeSpeed(9_000)).toBeGreaterThan(DOCK_SPEED);
    expect(safeSpeed(3_000)).toBe(DOCK_SPEED);
    expect(m.update(inp({ speed: 400 }), true, false, true)).not.toBe('fast');   // a cruise brakes by itself
  });
  it('ALIGN when the nose is off the slot (hysteresis) or the bay is on the far side', () => {
    const m = new ApproachModel();
    expect(m.update(inp({ off: ALIGN_OUT + 1 }), true, false, false)).toBe('align');
    expect(m.update(inp({ off: (ALIGN_IN + ALIGN_OUT) / 2 }), true, false, false)).toBe('align');
    expect(m.update(inp({ off: ALIGN_IN - 1 }), true, false, false)).toBe('approach');
    expect(m.update(inp({ off: (ALIGN_IN + ALIGN_OUT) / 2 }), true, false, false)).toBe('approach');
    expect(m.update(inp({ along: -0.5 }), true, false, false)).toBe('align');
    expect(m.line).toBe(FAR_SIDE);
  });
  it('the lines fit the panel: state lines in its text column, assist lines across it', () => {
    for (const l of [...Object.values(STATE_LINE), FAR_SIDE]) expect(l.length, l).toBeLessThanOrEqual(PANEL_W - 15);
    for (const l of Object.values(ASSIST_LINES)) expect(l.length, l).toBeLessThanOrEqual(PANEL_W - 4);
    expect(assistHint('off', 3_000)).toContain('X');
    expect(assistHint('fly', 3_000)).toBe(ASSIST_LINES.fly);
  });
});

describe('approach panel: the figures', () => {
  const def = stationOf(makeSystem())!, st = new Station(def); st.enabled = true; st.look(v3());
  it('nose on the bay from out along the axis: closing, slot on the nose; turned away: off 180', () => {
    const pos = v3(def.pos.x + def.axis.x * 5_000, def.pos.y + def.axis.y * 5_000, def.pos.z + def.axis.z * 5_000);
    const back = v3(def.axis.x, def.axis.y, def.axis.z), up = def.up, right = v3(up.y * back.z - up.z * back.y, up.z * back.x - up.x * back.z, up.x * back.y - up.y * back.x);
    const q = qFromBasis(right, v3(up.x, up.y, up.z), back);
    const vel = v3(-def.axis.x * 100, -def.axis.y * 100, -def.axis.z * 100);
    const o = readApproach(newApproachInput(), pos, vel, q, st);
    expect(o.distance).toBeCloseTo(5_000, 0);
    expect(o.closing).toBeCloseTo(100, 3);
    expect(o.along).toBeCloseTo(1, 5);
    expect(o.off).toBeLessThan(1);
    const q2 = qFromBasis(v3(-right.x, -right.y, -right.z), v3(up.x, up.y, up.z), v3(-back.x, -back.y, -back.z));
    const o2 = readApproach(newApproachInput(), pos, vel, q2, st);
    expect(o2.behind).toBe(true); expect(o2.off).toBeGreaterThan(170);
  });
  it('distances read short: 850, 3.4k, 12.5k, 245k', () => {
    const c = new CellCanvas(); c.begin(40, 3);
    const read = (m: number) => { c.begin(40, 3); const w = putDist(c, 0, 1, m, [1, 1, 1]); let s = ''; for (let x = 0; x < w; x++) s += c.at(x, 1)?.glyph ?? ' '; return s; };
    expect(read(850)).toBe('850'); expect(read(3_420)).toBe('3.4k'); expect(read(12_480)).toBe('12.5k'); expect(read(245_000)).toBe('245k');
  });
});

describe('approach panel: layout at every UI size', () => {
  const s = makeSystem();
  const names: string[] = [];
  for (const seed of [1, 2, 3, 7, 11, 42]) for (const sys of new Galaxy(seed).systems) for (const t of [StationType.Depot, StationType.Armory, StationType.BlackMarket]) names.push(nameOf(sys, t));
  const longest = names.reduce((a, b) => (b.length > a.length ? b : a));
  it(`the longest station name (${longest.length}) fits the title`, () => { expect(longest.length).toBeLessThanOrEqual(PANEL_W - 8); });
  for (const [W, H] of [[1280, 720], [1920, 1080]] as const) for (const level of UI_LEVELS) {
    it(`placed apart from the status block, radar, warnings and hints at ${UI_LABEL[level]}, ${W}x${H}`, () => {
      const eff = levelFor(level, W, H, 8, NEED_HUD), { cols, rows } = uiGrid(W, H, 8, eff);
      const nv = newNavView(s.bodies.map(b => `${b.name} ${b.label}`), s.bodies.map(b => b.radius), s.name, s.starName, s.bodies.map((_, i) => v3(i * 90000, 0, -150000)));
      Object.assign(nv, { pos: v3(0, 0, 12000), vel: v3(0, 0, -50), target: 1, legend: true });
      const nav = new NavHud(nv), hud = new FlightHud(), e = new HudExtras(hud.input);
      Object.assign(hud.input, { hull: 100, hullMax: 100, shield: 20, shieldMax: 20, boost: 50, boostMax: 100, fuel: 50, fuelMax: 100, speed: 145, alt: 3000, data: 12, scrap: 99, cargo: 2, cargoCap: 20, alert: `${longest} - E TO DOCK`, alertLevel: 'low' });
      const c = new CellCanvas(); c.begin(cols, rows);
      hud.paint(c); nav.update(0.1); nav.paint(c, false, hud.cols); e.paint(c, 'voyage', hud.rows);
      const spot = approachSpot(cols, rows, hud.cols, hud.rows, nav.cols, nav.rows);
      const where = `${level}->${eff} ${cols}x${rows}`;
      expect(spot, where).not.toBeNull();
      const { x, y } = spot!;
      expect(x >= MARGIN && x + PANEL_W <= cols - MARGIN && y >= 0 && y + PANEL_H <= rows - 3, where).toBe(true);
      // nothing of the HUD under it, the warnings line included
      for (let yy = y; yy < y + PANEL_H; yy++) for (let xx = x; xx < x + PANEL_W; xx++) expect(c.at(xx, yy), `${where} ${xx},${yy}`).toBeNull();
      // painted: inside its box, atlas glyphs only, solid
      const p = new ApproachHud(), st = new Station({ ...stationOf(s)!, name: longest }); st.enabled = true;
      Object.assign(p.input, { distance: 3_400, speed: 210, closing: 200, along: 0.9, right: 12, up: -6, off: 13, behind: false });
      p.model.update(p.input, true, false, false);
      const c2 = new CellCanvas(); c2.begin(cols, rows);
      p.paint(c2, st, 'off', hud.cols, hud.rows, nav.cols, nav.rows);
      let cells = 0;
      for (let yy = 0; yy < rows; yy++) for (let xx = 0; xx < cols; xx++) {
        const a = c2.at(xx, yy); if (!a) continue;
        cells++;
        expect(xx >= x && xx < x + PANEL_W && yy >= y && yy < y + PANEL_H, `${where} ${xx},${yy}`).toBe(true);
        expect(CHARSET.includes(a.glyph), a.glyph).toBe(true);
        expect(a.role).toBe(Role.Hud);
      }
      expect(cells).toBe(PANEL_W * PANEL_H);
      let text = '';
      for (let yy = rows - 1; yy >= 0; yy--) { for (let xx = 0; xx < cols; xx++) text += c2.at(xx, yy)?.glyph ?? ' '; text += '\n'; }
      expect(text).toContain(longest);
      expect(text).toContain('TOO FAST');
      expect(text).toContain('3.4k');
      expect(text).toContain('HOLD X');
      expect(text).toMatch(/│ +\+ *■ *│/);   // the slot-view: the nose's cross and the slot right of it
    });
  }
  it('costs well under half a millisecond a frame', () => {
    const p = new ApproachHud(), st = new Station(stationOf(s)!); st.enabled = true;
    Object.assign(p.input, { distance: 3_400, speed: 150, closing: 140, along: 0.9, right: 2, up: 1, off: 2.2, behind: false });
    p.model.update(p.input, true, true, false);
    const c = new CellCanvas();
    const t0 = performance.now();
    for (let i = 0; i < 2000; i++) { c.begin(160, 41); p.input.speed = i % 300; p.paint(c, st, 'fly', 44, 13, 47, 24); }
    expect((performance.now() - t0) / 2000).toBeLessThan(0.5);
  });
});

describe('approach panel: only for the station, lines that never run together', () => {
  it('shows for the station or with no target, not while another target is selected', () => {
    expect(forTarget(5, 5)).toBe(true);
    expect(forTarget(-1, 5)).toBe(true);
    expect(forTarget(2, 5)).toBe(false);
    expect(forTarget(2, -1)).toBe(false);
  });
  it('ellipsis cuts to the width with three dots', () => {
    expect(ellipsis('SHORT', 10)).toBe('SHORT');
    expect(ellipsis('ABCDEFGHIJKL', 10)).toBe('ABCDEFG...');
    expect(ellipsis('ABCDEFGHIJKL', 12)).toBe('ABCDEFGHIJKL');
    expect(ellipsis('ABCDEFGHIJKL', 2)).toBe('AB');
  });
  const s = makeSystem(), tooLong = 'THE VERY LONG NAMED STATION OF THE FAR OUTER REACHES OF NOWHERE';
  for (const [W, H] of [[1280, 720], [1920, 1080]] as const) for (const level of UI_LEVELS) {
    it(`every row stays in its own columns: a name of ${tooLong.length} letters, huge figures, every state, ${UI_LABEL[level]} ${W}x${H}`, () => {
      const eff = levelFor(level, W, H, 8, NEED_HUD), { cols, rows } = uiGrid(W, H, 8, eff);
      const p = new ApproachHud(), st = new Station({ ...stationOf(s)!, name: tooLong }); st.enabled = true;
      for (const assist of ['off', 'far', 'swing', 'turn', 'fly', 'ready', 'cancelled'] as const)
        for (const [speed, dist, behind, canDock] of [[99999, 9_999, true, false], [0, 3, false, true], [210, 3_400, false, false]] as const) {
          Object.assign(p.input, { distance: dist, speed, closing: 200, along: -0.9, right: 123, up: -88, off: 179.6, behind });
          p.model.update(p.input, true, canDock, false);
          const c = new CellCanvas(); c.begin(cols, rows);
          p.paint(c, st, assist, 44, 13, 47, 24);
          const b = p.box, where = `${assist} ${speed} ${dist}`;
          expect(b.w, where).toBe(PANEL_W);
          for (let yy = 0; yy < rows; yy++) for (let xx = 0; xx < cols; xx++) {
            if (!c.at(xx, yy)) continue;
            expect(xx >= b.x && xx < b.x + b.w && yy >= b.y && yy < b.y + b.h, `${where} stray ${xx},${yy}`).toBe(true);
          }
          const row = (y: number) => { let t = ''; for (let xx = b.x; xx < b.x + b.w; xx++) t += c.at(xx, y)?.glyph ?? ' '; return t; };
          const top = row(b.y + b.h - 1);
          expect(top, where).toContain('...');
          expect(top.endsWith('╗'), where).toBe(true);
          // the text column: the first six cells of rows 1..4 below the title are the labels, left of them the scope
          const labels = ['DIST  ', 'SPEED ', '', 'SLOT  ', ''];
          for (let r = 0; r < 5; r++) {
            const t = row(b.y + b.h - 2 - r);
            expect(t.slice(0, 13), `${where} scope row ${r}`).toMatch(/^║ [┌│└─ ■+▲▼◀▶┐┘]{9} ?/);
            if (labels[r]) expect(t.slice(13, 19), `${where} row ${r}`).toBe(labels[r]);
            expect(t.endsWith('║'), `${where} row ${r}`).toBe(true);
          }
        }
    });
  }
});
