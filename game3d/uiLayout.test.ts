/** UI SIZE (uiSize.ts): every screen at every size at 1280x720 and 1920x1080, with the longest names. */
import { describe, expect, it } from 'vitest';
import { CHARSET } from '../src/gfx/atlas';
import { Galaxy } from '../src/sim/galaxy';
import { CellCanvas, Role } from './dogCells';
import { parseDog } from './dogConfig';
import { ROOM } from './dogTypes';
import { FlightHud, MARGIN } from './flightHud';
import { galaxyChartOf, layoutChart } from './chart';
import type { MenuView, PanelScreen } from './gameScreens';
import { panelOf } from './gameScreens';
import { HudExtras } from './hudExtras';
import { v3 } from './math';
import { FULL, NavHud, newNavView } from './navHud';
import { type ScanReport } from './scan';
import { ScanDisplay } from './scanCard';
import { SYSTEM_SEED, makeSystem } from './system';
import { SystemFlight } from './systemFlight';
import { chartOf, layoutMap } from './systemMap';
import { UI, layoutPanel, newState, paintPanel } from './uiPanel';
import { NEED, NEED_HUD, UI_LABEL, UI_LEVELS, type UiLevel, fontPx, levelFor, uiCell, uiGrid } from './uiSize';
import { newVoyage } from './voyage';

const SCREENS: readonly (readonly [number, number])[] = [[1280, 720], [1920, 1080]];
const CW = 8;   // the scene's cell at 1x (render.ts)
const ALL_SCREENS: readonly PanelScreen[] = ['title', 'pause', 'places', 'options', 'help', 'erase', 'nochart', 'destroyed', 'docked', 'sell', 'modules',
  'modbuy', 'trade', 'tradegood', 'jobs', 'jobview', 'codex', 'entry', 'naming', 'nocodex', 'lore'];
const systems = new Galaxy(SYSTEM_SEED).systems.map((g, i) => (i === 0 ? makeSystem() : makeSystem(g)));
const view = (): MenuView => ({ here: { dest: 'home', start: 'orbit' }, pick: { dest: 'home', start: 'space' },
  options: parseDog(new URLSearchParams('scene=dogfight'))!, fighting: false, refused: true, chart: () => chartOf(new SystemFlight(makeSystem(), 'home', 'valley'), -1) });

/** [level, W, H] for every size at both screens. */
const CASES = SCREENS.flatMap(([W, H]) => UI_LEVELS.map(l => [l, W, H] as const));

function inside(l: { box: { x: number; y: number; w: number; h: number }; runs: readonly { x: number; y: number; text: string }[] }, cols: number, rows: number, where: string): void {
  const { box } = l;
  expect(box.x >= 0 && box.y >= 0 && box.x + box.w <= cols && box.y + box.h <= rows, `${where} box ${JSON.stringify(box)} in ${cols}x${rows}`).toBe(true);
  expect(box.w * box.h, where).toBeLessThanOrEqual(UI.maxCells);
  for (const r of l.runs) {
    expect(r.x >= box.x && r.x + r.text.length <= box.x + box.w && r.y >= box.y && r.y < box.y + box.h, `${where} "${r.text}"`).toBe(true);
    for (const ch of r.text) expect(CHARSET.includes(ch), `${where} "${ch}"`).toBe(true);
  }
}
const words = (s: string): string[] => s.split(/[\s\n]+/).filter(w => w.length > 0);

describe('UI SIZE: the panels', () => {
  for (const [level, W, H] of CASES) {
    it(`every screen fits and is whole at ${UI_LABEL[level]}, ${W}x${H}`, () => {
      for (const screen of ALL_SCREENS) {
        const v = view();
        const panel = panelOf(screen, v, screen === 'docked' ? 'docked' : 'pause');
        const need = (() => { const b = layoutPanel(panel, newState(), 999, 999).box; return { cols: Math.min(NEED.panelCols, b.w), rows: Math.min(NEED.panelRows, b.h) }; })();
        const eff = levelFor(level, W, H, CW, need), g = uiGrid(W, H, CW, eff);
        const l = layoutPanel(panel, newState(), g.cols, g.rows);
        const where = `${screen} ${level}->${eff}`;
        inside(l, g.cols, g.rows, where);
        expect(g.cols >= need.cols && g.rows >= need.rows || eff === 'normal', where).toBe(true);
        // nothing is cut where it all shows: every word of every row is on screen
        if (l.view === l.lines) {
          const shown = words(l.runs.map(r => r.text).join(' '));
          for (const r of panel.rows) for (const w of words(r.kind === 'text' ? r.text : r.label)) expect(shown.some(s => s.includes(w)), `${where} lost "${w}"`).toBe(true);
        }
      }
    });
  }

  it('shrinks one step where a panel cannot be shown whole, never past Normal', () => {
    const panel = panelOf('help', view(), 'pause');
    const b = layoutPanel(panel, newState(), 999, 999).box;
    const need = { cols: Math.min(NEED.panelCols, b.w), rows: Math.min(NEED.panelRows, b.h) };
    expect(need.rows).toBe(NEED.panelRows);
    const at = (l: UiLevel, W: number, H: number) => levelFor(l, W, H, CW, need);
    expect(at('large', 1920, 1080)).toBe('large');
    expect(at('xl', 1920, 1080)).toBe('xl');
    expect(at('xl', 1280, 720)).toBe('xl');   // 91 x 25 holds a 72 x 24 panel...
    expect(levelFor('xl', 1280, 720, CW, NEED.chart)).toBe('large');   // ...not the chart (76 x 26)
    expect(levelFor('xl', 1280, 720, CW, NEED_HUD)).toBe('large');   // nor the flight HUD (72 x 28)
    expect(at('large', 640, 360)).toBe('normal');
  });

  it('a long panel is the menu cap and no more cells than a busy HUD leaves in ROOM.cells', () => {
    for (const [level, W, H] of CASES) {
      const g = uiGrid(W, H, CW, level), c = new CellCanvas();
      c.begin(g.cols, g.rows);
      const long = { title: 'LONG', rows: Array.from({ length: 200 }, (_, i) => ({ kind: 'action' as const, id: 'r' + i, label: 'ROW ' + 'W'.repeat(60) + i })) };
      const l = layoutPanel(long, newState(), g.cols, g.rows);
      paintPanel(c, l);
      expect(l.box.w * l.box.h).toBeLessThanOrEqual(UI.maxCells);
      expect(c.used).toBeLessThanOrEqual(UI.maxCells);
      expect(UI.maxCells + 1200).toBeLessThan(ROOM.cells);   // the HUD's cells (status ~200, cluster ~600) beside it
    }
  });
});

describe('UI SIZE: the chart and the system map, with the longest names', () => {
  const voyage = newVoyage(1), chart = galaxyChartOf(voyage);
  const longestSys = systems.reduce((a, s) => (s.name.length + s.starName.length > a.name.length + a.starName.length ? s : a), systems[0]);
  for (const [level, W, H] of CASES) {
    it(`fit at ${UI_LABEL[level]}, ${W}x${H}`, () => {
      const ce = levelFor(level, W, H, CW, NEED.chart), cg = uiGrid(W, H, CW, ce);
      const cl = layoutChart(chart, chart.systems.find(s => s.fog === 1)?.id ?? 0, cg.cols, cg.rows);
      inside(cl, cg.cols, cg.rows, `chart ${level}->${ce}`);
      expect(cl.runs.map(r => r.text).join('\n')).toContain('GALAXY CHART');
      const me = levelFor(level, W, H, CW, NEED.map), mg = uiGrid(W, H, CW, me);
      for (const s of [systems[0], longestSys]) {
        const flight = new SystemFlight(s, 0, 'orbit');
        const ml = layoutMap(chartOf(flight, -1), 0, mg.cols, mg.rows);
        inside(ml, mg.cols, mg.rows, `map ${s.name} ${level}->${me}`);
        const text = ml.runs.map(r => r.text).join('\n');
        expect(text, `${s.name} ${level}->${me}`).toContain(s.name.slice(0, 12));
      }
    });
  }
});

describe('UI SIZE: the flight HUD', () => {
  const report = (): ScanReport => ({ name: 'KAPPA-ERIDANI-417 [AB42]', body: 'KAPPA-ERIDANI I TERRAN', kind: 'terran', site: -1, ring: true, seed: 3, value: 45, temp: 288,
    comp: 'N2 78% O2 21% AR 1% OCEANS AND ICE CAPS', km: 4940, survey: 0.25, fully: false });
  for (const [level, W, H] of CASES) {
    it(`status block, cluster, warnings, hints and a scan card keep apart at ${UI_LABEL[level]}, ${W}x${H}`, () => {
      const eff = levelFor(level, W, H, CW, NEED_HUD), g = uiGrid(W, H, CW, eff), { cols, rows } = g;
      for (const s of systems) {
        const names = s.bodies.map(b => `${b.name} ${b.label}`);
        const nv = newNavView(names, s.bodies.map(b => b.radius), s.name, s.starName, s.bodies.map((_, i) => v3(i * 90000, 0, -150000)));
        Object.assign(nv, { pos: v3(0, 0, 12000), vel: v3(0, 0, -50), target: s.bodies.length - 1, legend: true });
        const nav = new NavHud(nv), hud = new FlightHud(), e = new HudExtras(hud.input), card = new ScanDisplay();
        Object.assign(hud.input, { hull: 20, hullMax: 100, shield: 5, shieldMax: 20, boost: 50, boostMax: 100, fuel: 5, fuelMax: 100, jump: 3, scoop: 9, charge: 4, speed: 123456, alt: 9876543, data: 1234, scrap: 99, relics: 3, alert: 'LANTERN DEPOT - E TO DOCK', alertLevel: 'low' });
        card.show(report());
        const c = new CellCanvas(); c.begin(cols, rows);
        hud.paint(c); nav.update(0.1); nav.paint(c, false, hud.cols); e.paint(c, 'voyage', hud.rows); card.paint(c, nav.rows);
        const where = `${s.name} ${level}->${eff} ${cols}x${rows}`;
        expect(hud.cols + nav.cols + 2, where).toBeLessThanOrEqual(cols);
        expect(Math.max(hud.rows, nav.rows) + 3, where).toBeLessThan(rows);
        expect(nav.rows, where).toBeGreaterThan(8);
        // the full radar with its legend where the grid is as wide as Large at 1280x720 or more; nothing touches the screen's edges
        if (cols >= hud.cols + FULL.w + MARGIN + 2 && rows >= 30) { expect(nav.cols, where).toBe(FULL.w + MARGIN); expect(nav.legendShown, where).toBe(true); }
        for (let y = 0; y < rows; y++) for (const x of [0, cols - 1]) expect(c.at(x, y)?.role === Role.Hud && c.at(x, y)!.glyph !== ' ', `${where} edge ${x},${y}`).toBe(false);
        // the scan card is there (with its picture where there is room) and is not on the cluster
        let cardCells = 0;
        for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
          const a = c.at(x, y); if (!a || a.role !== Role.Hud) continue;
          if (x >= cols - 30 && y >= rows - 12) cardCells++;
        }
        expect(cardCells, `${where} scan card`).toBeGreaterThan(30);
        expect(c.used, where).toBeLessThan(ROOM.cells / 2);
      }
    });
  }
});

describe('UI SIZE: cost', () => {
  for (const [level, W, H] of [['normal', 1920, 1080], ['large', 1920, 1080], ['xl', 1920, 1080]] as const) {
    it(`the status block, the cluster and the panel cost under 0.5 ms each, a frame at ${UI_LABEL[level]}`, () => {
      const g = uiGrid(W, H, CW, level), s = systems[0], c = new CellCanvas();
      const nv = newNavView(s.bodies.map(b => `${b.name} ${b.label}`), s.bodies.map(b => b.radius), s.name, s.starName, s.bodies.map((_, i) => v3(i * 90000, 0, -150000)));
      Object.assign(nv, { pos: v3(0, 0, 12000), vel: v3(0, 0, -50), target: 2 });
      const nav = new NavHud(nv), hud = new FlightHud(), e = new HudExtras(hud.input);
      Object.assign(hud.input, { hull: 20, hullMax: 100, shield: 5, shieldMax: 20, boost: 50, boostMax: 100, fuel: 5, fuelMax: 100, speed: 1234, alt: 98765 });
      const layout = layoutPanel(panelOf('help', view(), 'pause'), newState(), g.cols, g.rows);
      // the best of 6 short batches: other test files running alongside only ever add time, so the least is the cost itself
      const time = (f: () => void): number => {
        for (let i = 0; i < 300; i++) f();
        let best = Infinity;
        for (let b = 0; b < 6; b++) { const t0 = performance.now(); for (let i = 0; i < 350; i++) f(); best = Math.min(best, (performance.now() - t0) / 350); }
        return best;
      };
      const frame = () => { c.begin(g.cols, g.rows); };
      expect(time(() => { frame(); hud.input.speed++; hud.paint(c); })).toBeLessThan(0.5);
      expect(time(() => { frame(); nav.update(0.016); nav.paint(c, false, 40); })).toBeLessThan(0.5);
      expect(time(() => { frame(); e.paint(c, 'voyage', 12); })).toBeLessThan(0.5);
      expect(time(() => { frame(); paintPanel(c, layout); })).toBeLessThan(0.5);
      expect(time(() => { frame(); paintPanel(c, layout); c.finish(); })).toBeLessThan(0.5);   // and the instances for the graphics chip
    });
  }
});

describe('UI SIZE: pixels', () => {
  it('states the font and cell sizes at 1280x720 and 1920x1080 for each level, the smallest text at least 14 px at Large', () => {
    const table: Record<string, string> = {};
    for (const [W, H] of SCREENS) for (const l of UI_LEVELS) {
      const c = uiCell(CW, l), g = uiGrid(W, H, CW, l);
      table[`${W}x${H} ${l}`] = `cell ${c.cw}x${c.ch} font ${fontPx(c.ch)} px grid ${g.cols}x${g.rows}`;
    }
    expect(table).toEqual({
      '1280x720 normal': 'cell 8x16 font 12 px grid 160x45', '1280x720 large': 'cell 10x20 font 16 px grid 128x36', '1280x720 xl': 'cell 14x28 font 22 px grid 91x25',
      '1920x1080 normal': 'cell 8x16 font 12 px grid 240x67', '1920x1080 large': 'cell 10x20 font 16 px grid 192x54', '1920x1080 xl': 'cell 14x28 font 22 px grid 137x38',
    });
    expect(fontPx(uiCell(CW, 'large').ch)).toBe(16);
  });
  it('the HTML overlays scale with the same factor: no px size left over in game.html', () => {
    const { readFileSync } = (globalThis as unknown as { process: { getBuiltinModule(n: string): { readFileSync(p: URL, e: 'utf8'): string } } }).process.getBuiltinModule('node:fs');
    const html = readFileSync(new URL('./game.html', import.meta.url), 'utf8');
    const sizes = [...html.matchAll(/font(?:-size)?:[^;}]*\d+px[^;}]*/g)].map(m => m[0]);
    for (const s of sizes) if (!s.includes('var(--ui') && !s.includes('14px/14px')) throw new Error(`unscaled: ${s}`);
    expect(html).toContain('--ui');
  });
});
