import { rememberPrices } from './priceMemory';
import { describe, expect, it } from 'vitest';
import { Galaxy, N_SYS } from '../src/sim/galaxy';
import { BeaconKind, beaconKindOf } from './sites';
import { CHARSET } from '../src/gfx/atlas';
import { CellCanvas } from './dogCells';
import {
  type ChartLayout, type GalaxyChart, chartReserve, clickChart, engageRefusal, isReserveJump, galaxyChartOf, layoutChart, neighbour, pressChart,
  wormLinksKnown, standingIn, unresolvedIn,
} from './chart';
import { Poi } from '../src/sim/galaxy';
import { UI, paintPanel } from './uiPanel';
import { newVoyage } from './voyage';

const SIZES: readonly (readonly [number, number])[] = [[80, 22], [80, 25], [100, 37], [160, 45], [240, 67], [384, 108]];

const voyage = newVoyage(1);
const fresh = galaxyChartOf(voyage);
const near = fresh.systems.filter(s => s.fog === 1).map(s => s.id);

function painted(l: ChartLayout): CellCanvas { const c = new CellCanvas(); c.begin(l.cols, l.rows); paintPanel(c, l); return c; }
const text = (l: ChartLayout): string => {
  const c = painted(l);
  return Array.from({ length: l.box.h }, (_, j) => Array.from({ length: l.box.w },
    (_, i) => c.at(l.box.x + i, c.rows - 1 - (l.box.y + j))?.glyph ?? '.').join('')).join('\n');
};
function sound(l: ChartLayout, where: string): void {
  const { box, cols, rows } = l;
  expect(box.x >= 0 && box.y >= 0 && box.x + box.w <= cols && box.y + box.h <= rows, where).toBe(true);
  expect(box.w * box.h, where).toBeLessThanOrEqual(UI.maxCells);
  const taken = new Set<number>();
  for (const r of l.runs) {
    expect(r.x >= box.x && r.x + r.text.length <= box.x + box.w && r.y >= box.y && r.y < box.y + box.h, `${where} "${r.text}"`).toBe(true);
    for (let i = 0; i < r.text.length; i++) {
      expect(CHARSET.includes(r.text[i]), `${where} "${r.text[i]}"`).toBe(true);
      if (r.text[i] === ' ') continue;
      const k = r.y * cols + r.x + i;
      expect(taken.has(k), `${where} "${r.text}" over another at ${r.x + i},${r.y}`).toBe(false);
      taken.add(k);
    }
  }
}

describe('the chart of a voyage', () => {
  it('has all 40 systems, home current, only home visited at the start', () => {
    expect(fresh.systems).toHaveLength(N_SYS);
    expect(fresh.current).toBe(0);
    expect(fresh.systems.filter(s => s.fog === 2).map(s => s.id)).toEqual([0]);
    expect(fresh.systems[0].name).toBe('HELIX');
    expect(fresh.systems[0].star).toBe('YELLOW DWARF');
  });

  it('fogs by the 2D rule: known within 18 of a visited system, else unknown, and names only for visited', () => {
    const g = voyage.galaxy;
    for (const s of fresh.systems) {
      const d = g.dist(0, s.id);
      expect(s.fog).toBe(s.id === 0 ? 2 : d < 18 ? 1 : 0);
      expect(s.name !== '').toBe(s.fog === 2);
    }
    expect(near.length).toBeGreaterThan(0);
  });

  it('visiting a system shows it and reveals its neighbours', () => {
    const v = newVoyage(1);
    const far = v.galaxy.systems.find(s => v.galaxy.dist(0, s.id) > 30 && v.galaxy.known(s.id) === 0)!;
    v.galaxy.arrive(far.id);
    const c = galaxyChartOf(v);
    expect(c.current).toBe(far.id);
    expect(c.systems[far.id].fog).toBe(2);
    expect(c.systems[far.id].name).toBe(far.name);
    expect(c.systems[far.id].distance).toBe(0);
    expect(c.systems[0].distance).toBeCloseTo(v.galaxy.dist(0, far.id));
  });

  it('range, cost and fuel are the 2D numbers (Wren range 14, Galaxy.jumpFuel, tank 100)', () => {
    expect(fresh.range).toBe(14);
    expect(fresh.fuel).toBe(100);
    const s = fresh.systems[near[0]];
    expect(s.cost).toBe(Math.ceil(s.distance * 1.6 * (0.6 + 0.25 * 1.6)));
    expect(s.inRange).toBe(s.distance <= 14);
  });
});

describe('engage', () => {
  const inRange = fresh.systems.find(s => s.id !== 0 && s.fog > 0 && s.inRange)!;
  const out = fresh.systems.find(s => s.fog === 1 && !s.inRange)!;
  const unknown = fresh.systems.find(s => s.fog === 0)!;

  it('is accepted only in range, known and with fuel enough', () => {
    expect(engageRefusal(fresh, inRange.id)).toBeNull();
    expect(engageRefusal(fresh, 0)).toMatch(/HERE/);
    expect(engageRefusal(fresh, out.id)).toMatch(/RANGE/);
    expect(engageRefusal(fresh, unknown.id)).toMatch(/NO FIX/);
    const far = fresh.systems.filter(x => x.id !== 0 && x.fog > 0 && x.inRange).sort((a, b) => b.cost - a.cost)[0];
    expect(engageRefusal({ ...fresh, fuel: far.cost - 1 }, far.id)).toMatch(/FUEL/);
    expect(engageRefusal({ ...fresh, fuel: inRange.cost }, inRange.id)).toBeNull();
    expect(engageRefusal(fresh, 99)).not.toBeNull();
  });

  it('with no system affordable, the nearest signal is a reserve jump (free, slow); not before', () => {
    expect(chartReserve(fresh)).toBeNull();
    const dry = { ...fresh, fuel: 0 };
    const nearest = dry.systems.filter(s => s.id !== 0 && s.fog > 0).sort((a, b) => a.distance - b.distance)[0];
    expect(chartReserve(dry)).toBe(nearest.id);
    expect(engageRefusal(dry, nearest.id)).toBeNull();
    expect(isReserveJump(dry, nearest.id)).toBe(true);
    expect(isReserveJump(fresh, inRange.id)).toBe(false);
    const other = dry.systems.find(s => s.id !== 0 && s.id !== nearest.id && s.fog > 0)!;
    expect(engageRefusal(dry, other.id)).toMatch(/RESERVE JUMP/);
  });
});

describe('the layout', () => {
  it('is sound at every window size, for every selection', () => {
    for (const [c, r] of SIZES) for (const sel of [0, ...near.slice(0, 3)]) {
      sound(layoutChart(fresh, sel, c, r), `${c}x${r} sel ${sel}`);
    }
  });

  it('is sound with every system visited', () => {
    const v = newVoyage(1);
    for (let i = 0; i < N_SYS; i++) v.galaxy.arrive(i);
    v.galaxy.arrive(0);
    const all = galaxyChartOf(v);
    for (const [c, r] of SIZES) for (const sel of [0, 7, 39]) sound(layoutChart(all, sel, c, r, 'NOTE'), `all ${c}x${r} sel ${sel}`);
  });

  it('is sound on grids too small to hold it', () => {
    for (const [c, r] of [[0, 0], [1, 1], [5, 3], [30, 10], [69, 20]]) sound(layoutChart(fresh, 0, c, r), `${c}x${r}`);
  });

  it('shows the player, visited and signals, never an unknown system, and its own cell for each shown', () => {
    const l = layoutChart(fresh, 0, 120, 45);
    const t = text(l);
    for (const g of ['@', 'HELIX', 'GALAXY CHART', 'ENGAGE']) expect(t).toContain(g);
    l.chart.systems.forEach((s, i) => expect(l.cells[i] !== null).toBe(s.fog > 0));
    const cells = l.cells.filter(c => c);
    expect(new Set(cells.map(c => `${c!.x},${c!.y}`)).size).toBe(cells.length);
  });

  it('shows the info of the selected system: star, faction, distance, fuel, range, piracy, surveyed, news', () => {
    const t = text(layoutChart(fresh, 0, 120, 45));
    for (const s of ['YELLOW DWARF', fresh.systems[0].faction, 'YOU ARE HERE', 'RANGE', 'DANGER', 'SCANNED', 'WEALTH', 'STANDING', 'NEWS']) expect(t).toContain(s);
    const sel = near[0], u = fresh.systems[sel];
    const t2 = text(layoutChart(fresh, sel, 120, 45));
    expect(t2).toContain('UNKNOWN SIGNAL');
    expect(t2).toContain(`DISTANCE ${u.distance.toFixed(1)} LY`);
    expect(t2).toContain(`JUMP COST ${u.cost}`);
    expect(t2).not.toContain(`DANGER   #`);
  });

  it('puts the note and the news in the picture', () => {
    const c: GalaxyChart = { ...fresh, news: 'PIRATE ACTIVITY RISING' };
    const t = text(layoutChart(c, 0, 120, 45, 'CHARGING'));
    expect(t).toContain('NEWS: PIRATE ACTIVITY RISING');
    expect(t).toContain('CHARGING');
  });

  it('draws the range ring round the current system', () => {
    const l = layoutChart(fresh, 0, 160, 45);
    const dots = l.runs.filter(r => r.text === '·').length;
    expect(dots).toBeGreaterThan(20);
  });
});

describe('input', () => {
  const l = (sel: number): ChartLayout => layoutChart(fresh, sel, 120, 45);

  it('arrows move the selection among known systems only', () => {
    for (const k of ['left', 'right', 'up', 'down'] as const) {
      const r = pressChart(l(0), k);
      expect(fresh.systems[r.selected].fog).toBeGreaterThan(0);
      expect(r.event).toBeNull();
    }
    const there = near.map(() => neighbour(fresh, 0, [1, 0]));
    expect(new Set(there).size).toBe(1);
    // walking one way never reaches an unknown system, from any known one
    for (const s of fresh.systems.filter(s => s.fog > 0)) {
      for (const d of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) expect(fresh.systems[neighbour(fresh, s.id, d)].fog).toBeGreaterThan(0);
    }
  });

  it('up moves up the chart (greater y), right moves right', () => {
    const from = fresh.systems[0];
    const up = fresh.systems[pressChart(l(0), 'up').selected], right = fresh.systems[pressChart(l(0), 'right').selected];
    if (up.id !== 0) expect(up.y).toBeGreaterThan(from.y);
    if (right.id !== 0) expect(right.x).toBeGreaterThan(from.x);
  });

  it('Enter engages, Esc goes back', () => {
    expect(pressChart(l(near[0]), 'enter')).toEqual({ selected: near[0], event: 'engage' });
    expect(pressChart(l(0), 'back').event).toBe('back');
  });

  it('a click selects a system, the same again or the ENGAGE row engages, elsewhere nothing', () => {
    const lay = l(0), c = lay.cells[near[0]]!;
    expect(clickChart(lay, c.x, c.y)).toEqual({ selected: near[0], event: null });
    const sel = l(near[0]);
    expect(clickChart(sel, c.x, c.y)).toEqual({ selected: near[0], event: 'engage' });
    const e = lay.engage!;
    expect(clickChart(lay, e.x, e.y).event).toBe('engage');
    expect(clickChart(lay, 0, 0)).toEqual({ selected: 0, event: null });
  });
});

describe('no soft lock', () => {
  it('every system of every seed has a reserve jump with an empty tank', () => {
    for (const seed of [1, 2, 3]) {
      for (let id = 0; id < N_SYS; id++) {
        const v = newVoyage(seed);
        v.galaxy.arrive(id);
        v.galaxy.st.visited = [id];
        v.fuel = 0;
        expect(chartReserve(galaxyChartOf(v)), `seed ${seed} system ${id}`).not.toBeNull();
      }
    }
  });
});

describe('wormhole links on the chart (D7)', () => {
  it('a wormhole scanned or flown through is a known link, drawn as ~ and named in the info panel', () => {
    const v = newVoyage(1), g = v.galaxy;
    expect(wormLinksKnown(g)).toEqual([]);
    expect(galaxyChartOf(v).links).toEqual([]);
    const s = g.systems.find(x => x.pois.some(p => p.kind === Poi.Wormhole))!, i = s.pois.findIndex(p => p.kind === Poi.Wormhole);
    g.arrive(s.id); g.recordScan(-1 - i);
    expect(wormLinksKnown(g)).toEqual([[s.id, s.pois[i].link]]);
    const c = galaxyChartOf(v);
    expect(c.systems[s.id].worm).toBe(s.pois[i].link);
    const l = layoutChart(c, s.id, 160, 45), t = text(l);
    expect(t).toContain('~');
    expect(t).toContain('WORMHOLE ≈');
    sound(l, 'links');
    // resolved (flown through) counts too
    const w = newVoyage(1); w.galaxy.arrive(s.id); w.galaxy.recordScan(-1000 - i);
    expect(wormLinksKnown(w.galaxy)).toEqual([[s.id, s.pois[i].link]]);
  });
});

// ------------------------------------------------------------------ M5b F6: the upgraded chart

import { uiGrid, levelFor, UI_LEVELS } from './uiSize';
import { NEED } from './uiSize';
import { planRoute } from './chartRoute';
import { STAR_RGB, STAR_CLASS, HOME, DANGER } from './chart';

/** A galaxy mostly explored, so that the chart has everything on it. */
function explored(seed = 1): GalaxyChart {
  const v = newVoyage(seed), g = v.galaxy;
  for (const id of [0, 3, 5, 9, 14, 20, 27]) { g.arrive(id); rememberPrices(v); }
  g.arrive(0);
  return galaxyChartOf(v);
}

describe('chart data (F6)', () => {
  const c = explored();
  it('has class, standing, wealth, home, station type and price hints for visited systems only', () => {
    for (const s of c.systems) {
      if (s.fog === 2) {
        expect(s.starIdx).toBeGreaterThanOrEqual(0);
        expect(['ALLIED', 'FRIENDLY', 'NEUTRAL', 'WARY', 'HOSTILE']).toContain(s.standing);
        expect(s.cheap).not.toBe(''); expect(s.dear).not.toBe('');
        expect(s.wealth).toBeGreaterThan(0);
      } else {
        expect(s.starIdx).toBe(-1); expect(s.standing).toBe(''); expect(s.cheap).toBe(''); expect(s.stationType).toBe(-1);
      }
    }
    expect(c.systems.filter(s => s.home).map(s => s.id)).toEqual([0]);
    expect(c.systems.filter(s => s.station).every(s => s.stationType >= 0 && s.stationType <= 2)).toBe(true);
  });
  it('has a colour and a letter for every star class', () => {
    expect(STAR_RGB).toHaveLength(5); expect(STAR_CLASS).toHaveLength(5);
    expect(new Set(STAR_RGB.map(r => r.join())).size).toBe(5);
  });
});

describe('the upgraded layout (F6)', () => {
  const c = explored();
  const plain = (l: ChartLayout): string => l.runs.map(r => r.text).join('\n');
  it('shows the legend of star classes and markers, the filters and the keys', () => {
    const t = plain(layoutChart(c, 0, 120, 45));
    for (const s of ['STAR ', 'yellow', 'orange', 'you', 'risk', 'SHOW  ', '1 ALL', '2 STATIONS', '3 UNVISITED', '4 DANGER', 'R route', 'G go']) expect(t, s).toContain(s);
  });
  it('shows the markers: home, danger, station type, scanned/visited', () => {
    const t = plain(layoutChart(c, 0, 160, 45));
    expect(t).toContain(HOME);
    const some = c.systems.find(s => s.fog === 2 && s.id !== 0 && (s.piracy >= 0.5 || s.hazards > 0));
    if (some) expect(t).toContain(DANGER);
    expect(t).toContain('◆');
  });
  it('colours visited systems by star class and dims those out of range', () => {
    const l = layoutChart(c, 0, 160, 45);
    const near2 = c.systems.find(s => s.fog === 2 && s.id !== 0 && s.inRange), far2 = c.systems.find(s => s.fog === 2 && !s.inRange);
    const colourAt = (id: number) => { const p = l.cells[id]!; return l.runs.find(r => r.y === p.y && r.x === p.x && r.text.length === 1)?.rgb; };
    if (near2) expect(colourAt(near2.id)).toEqual(STAR_RGB[near2.starIdx]);
    if (far2 && l.cells[far2.id]) { const d = colourAt(far2.id)!, base = STAR_RGB[far2.starIdx]; expect(d[0]).toBeLessThan(base[0]); }
  });
  it('shows the selected system: faction, standing, wealth, stations, hazards, trade hints, jump cost and the verdict', () => {
    const s = c.systems.find(x => x.fog === 2 && x.id !== 0 && x.inRange)!;
    const t = plain(layoutChart(c, s.id, 160, 45));
    for (const w of [s.name, s.star, s.faction, s.standing, 'WEALTH', 'DANGER', 'STATIONS', 'SCANNED', 'SITES', `JUMP COST ${s.cost}`, 'IN RANGE', s.cheap, s.dear]) expect(t, w).toContain(w);
    const u = c.systems.find(x => x.fog === 1 && !x.inRange);
    if (u) expect(plain(layoutChart(c, u.id, 160, 45))).toContain('OUT OF RANGE');
  });
  it('says not enough fuel in range', () => {
    const s = c.systems.find(x => x.fog === 2 && x.id !== 0 && x.inRange)!;
    const poor: GalaxyChart = { ...c, fuel: s.cost - 1 };
    expect(plain(layoutChart(poor, s.id, 160, 45))).toContain('NOT ENOUGH FUEL');
  });
  it('shows the cost of each hop of a route and its total', () => {
    const far = c.systems.filter(x => x.fog > 0 && !x.inRange).map(x => planRoute(c, x.id)).find(r => r && r.hops.length >= 2);
    if (!far) return;
    const to = far.path[far.path.length - 1];
    const l = layoutChart(c, to, 160, 45, '', { route: far }), t = text(l);
    expect(plain(l)).toContain(`ROUTE ${far.hops.length} HOPS  ${far.fuel} FUEL`);
    expect(t).toContain(`-${far.hops[0].cost}`);
    expect(t).toContain('•');
  });
  it('dims a system the filter hides and keeps its name off', () => {
    const named = (f: 'all' | 'stations') => plain(layoutChart(c, 0, 160, 45, '', { filter: f }));
    const noStation = c.systems.find(x => x.fog === 2 && !x.station && x.id !== 0 && x.id !== 99)!;
    expect(named('all')).toContain(noStation.name);
    expect(named('stations')).not.toContain(noStation.name);
  });
});

describe('the chart at the three UI sizes with the longest names (F6)', () => {
  const longest = (c: GalaxyChart): GalaxyChart => ({
    ...c, news: 'A VERY LONG NEWS ITEM THAT GOES ON AND ON PAST THE END OF ANY PANEL',
    systems: c.systems.map(s => (s.fog === 2 ? { ...s, name: 'WWWWWWWWWWWWWWWWWWWW', faction: 'THE COMPACT OF THULE AND ALL ITS DOMINIONS', hazardText: 'PULSAR, ION STORM, COMET, NOMAD FLEET', station: 'WWWWWWWWWWWW BLACK MARKET', cheap: 'FUEL CELLS 1234', dear: 'LUXURIES 9876' } : s)),
  });
  const c = longest(explored());
  for (const [W, H] of [[1280, 720], [1920, 1080], [2560, 1440]]) for (const chosen of UI_LEVELS) {
    it(`${W}x${H} ${chosen}`, () => {
      const level = levelFor(chosen, W, H, 8, NEED.chart), g = uiGrid(W, H, 8, level);
      for (const sel of [0, c.systems.find(s => s.fog === 2 && s.id)!.id, c.systems.find(s => s.fog === 1)!.id]) {
        const route = planRoute(c, sel);
        sound(layoutChart(c, sel, g.cols, g.rows, 'NOTE THAT IS QUITE LONG TOO', { filter: 'stations', route }), `${W}x${H} ${chosen} sel ${sel}`);
      }
    });
  }
  it('the smallest grid the chart needs still draws without overlap', () => {
    sound(layoutChart(c, 0, NEED.chart.cols, NEED.chart.rows), 'need');
    for (const [cols, rows] of SIZES) sound(layoutChart(c, 3, cols, rows, '', { filter: 'danger' }), `${cols}x${rows}`);
  });
});

describe('finished beacons leave the counts (M5d H1)', () => {
  it('a SIGNAL beacon scanned and a SALVAGE beacon salvaged are no longer counted as sites or left to resolve', () => {
    const g = new Galaxy(1), sys = g.systems.find(s => s.pois.filter(p => p.kind === Poi.Beacon).length >= 1)!;
    const bi = sys.pois.findIndex(p => p.kind === Poi.Beacon), bk = beaconKindOf(sys.pois[bi].seed);
    const before = standingIn(g, sys.id), open = unresolvedIn(g, sys.id);
    expect(before).toBe(sys.pois.length);
    if (bk !== BeaconKind.Salvage) g.recordScan(-1 - bi);
    if (bk !== BeaconKind.Signal) g.recordScan(-3000 - bi);
    expect(standingIn(g, sys.id)).toBe(before - 1); expect(unresolvedIn(g, sys.id)).toBe(open - 1);
  });
});
