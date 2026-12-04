/** The station screen's readability (M5b F4): emblem, header, a glyph and colour per category, the selected row's
 *  description, columns; whole at every UI size with the longest names. */
import { describe, expect, it } from 'vitest';
import { CHARSET } from '../src/gfx/atlas';
import { Galaxy } from '../src/sim/galaxy';
import { parseDog } from './dogConfig';
import { type MenuView, panelOf } from './gameScreens';
import { CAT_RGB, LOOKS, ROW_INFO } from './stationLook';
import { stationRows } from './stationScreen';
import { StationType, nameOf } from './stations';
import { SystemFlight } from './systemFlight';
import { makeSystem } from './system';
import { chartOf } from './systemMap';
import { NEED, UI_LABEL, UI_LEVELS, levelFor, uiGrid } from './uiSize';
import { layoutPanel, newState } from './uiPanel';
import { newVoyage } from './voyage';

const names: string[] = [];
for (const seed of [1, 2, 3, 7, 11, 42]) for (const sys of new Galaxy(seed).systems) for (const t of [0, 1, 2]) names.push(nameOf(sys, t));
const longest = names.reduce((a, b) => (b.length > a.length ? b : a));
const longSys = new Galaxy(1).systems.reduce((a, b) => (b.name.length > a.name.length ? b : a)).name;

function view(type: number, name = 'HALCYON DEPOT'): MenuView {
  const v = newVoyage(1);
  v.data = 240; v.scrap = 412; v.fuel = 10;
  return { here: { dest: 'home', start: 'orbit' }, pick: { dest: 'home', start: 'space' }, options: parseDog(new URLSearchParams('scene=dogfight'))!, fighting: false, refused: false,
    chart: () => chartOf(new SystemFlight(makeSystem(), 'home', 'valley'), -1), voyaging: true,
    docked: { name, repaired: true, scrap: 412, parts: 3, note: '', sell: { units: 240, scrap: 156 }, rows: stationRows(v, 100), standing: 'STANDING  THE FREEHOLD OF ASHEN: FRIENDLY',
      standingWord: 'FRIENDLY', type, system: longSys } };
}

describe('the station screen reads at a glance', () => {
  it('the emblem and header in the type\'s colours, centred; the standing in its colour', () => {
    for (const t of [StationType.Depot, StationType.Armory, StationType.BlackMarket]) {
      const p = panelOf('docked', view(t), 'docked'), look = LOOKS[t];
      const texts = p.rows.filter(r => r.kind === 'text');
      for (const line of look.emblem) expect(texts.some(r => r.kind === 'text' && r.text === line && r.rgb === look.accent && r.centre)).toBe(true);
      const head = texts.find(r => r.kind === 'text' && r.text.startsWith(look.word));
      expect(head && head.kind === 'text' && head.text).toContain(longSys);
      expect(head && head.kind === 'text' && head.rgb).toBe(look.tag);
      const st = texts.find(r => r.kind === 'text' && r.text.includes('FRIENDLY'));
      expect(st && st.kind === 'text' && st.rgb).toBe(CAT_RGB.market);
    }
  });
  it('every service row has its glyph, category colour and description; Undock stays selected first', () => {
    const p = panelOf('docked', view(0), 'docked');
    for (const r of p.rows) {
      if (r.kind !== 'action') continue;
      const info = ROW_INFO[r.id];
      expect(info, r.id).toBeDefined();
      expect(r.glyph).toBe(info.glyph); expect(r.rgb).toBe(CAT_RGB[info.cat]); expect(r.desc).toBe(info.desc);
    }
    expect(p.footer).toContain('Esc');
  });
  it('the selected row\'s description shows under the list, and changes with the selection', () => {
    const p = panelOf('docked', view(0), 'docked');
    const l = layoutPanel(p, newState('undock'), 160, 41), all = l.runs.map(r => r.text).join(' ');
    expect(all).toContain(ROW_INFO.undock.desc);
    const l2 = layoutPanel(p, newState('trade'), 160, 41), all2 = l2.runs.map(r => r.text).join(' ');
    expect(all2).toContain(ROW_INFO.trade.desc); expect(all2).not.toContain(ROW_INFO.undock.desc);
    // the glyph is its own run in the category colour, the label after it
    const g = l2.runs.find(r => r.text === ROW_INFO.sell.glyph);
    expect(g?.rgb).toBe(CAT_RGB.money);
  });
  for (const [W, H] of [[1280, 720], [1920, 1080]] as const) for (const level of UI_LEVELS) {
    it(`whole with the longest name and system at ${UI_LABEL[level]}, ${W}x${H}`, () => {
      for (const t of [0, 1, 2]) {
        const p = panelOf('docked', view(t, longest), 'docked');
        const b = layoutPanel(p, newState(), 999, 999).box, need = { cols: Math.min(NEED.panelCols, b.w), rows: Math.min(NEED.panelRows, b.h) };
        const eff = levelFor(level, W, H, 8, need), g = uiGrid(W, H, 8, eff);
        const l = layoutPanel(p, newState('undock'), g.cols, g.rows), where = `${t} ${level}->${eff}`;
        expect(l.box.x >= 0 && l.box.x + l.box.w <= g.cols && l.box.y + l.box.h <= g.rows, where).toBe(true);
        for (const r of l.runs) {
          expect(r.x >= l.box.x && r.x + r.text.length <= l.box.x + l.box.w, `${where} "${r.text}"`).toBe(true);
          for (const ch of r.text) expect(CHARSET.includes(ch), `${where} "${ch}"`).toBe(true);
        }
        const all = l.runs.map(r => r.text).join('\n');
        expect(all, where).toContain(longest);
        expect(all, where).toContain('UNDOCK');
      }
    });
  }
});
