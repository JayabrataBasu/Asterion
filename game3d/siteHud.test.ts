/** The sites (M4 D4) on the radar, as a target, on the system map and on the galaxy chart. */
import { describe, expect, it } from 'vitest';
import { CellCanvas } from './dogCells';
import { SIGNAL, galaxyChartOf, layoutChart, unresolvedIn } from './chart';
import { v3 } from './math';
import { NavHud, newNavView, targetAt } from './navHud';
import { SITE_GLYPH, Sites, resolvedKey } from './sites';
import { makeSystem } from './system';
import { SystemFlight } from './systemFlight';
import { chartOf, layoutMap } from './systemMap';
import { closestToNose, newTarget, nextTarget } from './target';
import { paintPanel } from './uiPanel';
import { newVoyage } from './voyage';

const sys = makeSystem();   // HELIX: a distress beacon and a quiet signal
const rel = sys.bodies.map(b => v3(b.pos.x, b.pos.y, b.pos.z));   // seen from the star

function radarWith(sites: Sites, target = -1): string {
  const names = [...sys.bodies.map(b => b.name), ...sites.names];
  const v = newNavView(names, sys.bodies.map(b => b.radius), sys.name, sys.starName, rel);
  v.sites = sites; v.target = target; v.pos = v3(0, 0, 0);
  const nav = new NavHud(v);
  nav.update(0);
  const c = new CellCanvas(); c.begin(120, 40);
  nav.paint(c);
  let out = '';
  for (let y = c.rows - 1; y >= 0; y--) { for (let x = 0; x < c.cols; x++) out += c.at(x, y)?.glyph ?? ' '; out += '\n'; }
  return out;
}

describe('the radar', () => {
  it('shows a known site\'s glyph, and none in Free flight or while hidden', () => {
    const s = new Sites(sys); s.look(v3());
    expect(radarWith(s)).not.toContain(SITE_GLYPH[0]);   // off: Free flight
    s.enabled = true;
    const r = radarWith(s);
    expect(r).toContain(SITE_GLYPH[0]);                  // the beacon
    expect(r).not.toContain(SITE_GLYPH[10]);             // the quiet signal, not heard
  });
  it('names a site target and measures to it', () => {
    const s = new Sites(sys); s.enabled = true; s.look(v3());
    const n = sys.bodies.length;
    const r = radarWith(s, n + 0);
    expect(r).toContain('DISTRESS BEACON');
    const v = newNavView([], [], '', '', rel); v.sites = s; v.target = n;
    expect(targetAt(v)).toBe(s.rel[0]);
    v.target = n + 5; expect(targetAt(v)).toBeNull();
  });
});

describe('T among bodies and sites', () => {
  it('cycles the bodies and the known sites only', () => {
    const s = new Sites(sys); s.enabled = true; s.look(v3());
    const n = sys.bodies.length, points = [...rel, ...s.rel], usable = (i: number) => i < n || s.shown(i - n);
    const t = newTarget(), seen = new Set<number>();
    const q = { x: 0, y: 0, z: 0, w: 1 };
    for (let k = 0; k < 20; k++) { nextTarget(t, points, v3(), q, -1, usable); if (t.index >= 0) seen.add(t.index); }
    expect(seen.has(n)).toBe(true);        // the beacon
    expect(seen.has(n + 1)).toBe(false);   // the hidden signal
    expect(seen.size).toBe(n + 1);
    // a site straight ahead is picked first
    const ahead = s.rel[0];
    const at = v3(ahead.x, ahead.y, ahead.z + 1000);
    expect(closestToNose(points, at, q, -1, usable)).toBe(n);
  });
});

describe('the system map', () => {
  it('marks the known sites with their glyphs', () => {
    const flight = new SystemFlight(sys, 0), s = new Sites(sys);
    s.enabled = true;
    const chart = chartOf(flight, -1, [], s);
    expect(chart.sites!.map(x => x.kind)).toEqual([0]);
    const l = layoutMap(chart, 0, 120, 40), c = new CellCanvas(); c.begin(120, 40); paintPanel(c, l);
    expect(l.runs.some(r => r.text.includes(SITE_GLYPH[0]))).toBe(true);
    expect(chartOf(flight, -1, []).sites).toEqual([]);
  });
});

describe('the galaxy chart', () => {
  it('marks a visited system with sites to resolve, and counts them in the info panel', () => {
    const v = newVoyage(1);
    expect(unresolvedIn(v.galaxy, 0)).toBe(2);
    let ch = galaxyChartOf(v);
    expect(ch.systems[0].sites).toBe(2); expect(ch.systems[0].unresolved).toBe(2);
    let l = layoutChart(ch, 0, 120, 40);
    const all = (): string => l.runs.map(r => r.text).join('|');
    expect(l.runs.filter(r => r.text === SIGNAL)).toHaveLength(1);
    expect(all()).toContain('SITES    2 KNOWN  2 TO RESOLVE');
    v.galaxy.recordScan(resolvedKey(0)); v.galaxy.recordScan(resolvedKey(1));
    ch = galaxyChartOf(v); l = layoutChart(ch, 0, 120, 40);
    expect(ch.systems[0].unresolved).toBe(0);
    expect(l.runs.filter(r => r.text === SIGNAL)).toHaveLength(0);
    expect(all()).toContain('SITES    1 KNOWN  0 TO RESOLVE');   // HELIX's beacon is finished: gone from the count (M5d H1)
  });
});
