/** The galaxy chart (blueprint A6, M3 T3): the 40 systems of a Voyage's galaxy on their seeded chart, drawn in cells in
 *  the style of uiPanel.ts and systemMap.ts, with fog (visited, known, unknown), a selected system and its info, the
 *  jump range ring round the current system, a news line and the ENGAGE row. Pure: no DOM, no graphics. Lay out again
 *  when the data, the selection, the note or the grid changes; painting makes nothing.
 *  Numbers are the 2D chart's (src/main.ts drawChart): fog by `Galaxy.known` (18 of a visited system), range and fuel
 *  of the Wren (src/sim/ships.ts), cost `Galaxy.jumpFuel`. M5b F6: star classes in colour with a legend, the range ring
 *  with reachable systems lit and the rest dimmed, hop costs, a side panel of what is known of the selected system,
 *  markers (visited, scanned, station type, wormhole, danger, home, you), the filters, and a multi-hop route (chartRoute.ts).
 *  Zoom and territory shading are not on the chart. */
import { touch } from './mobile';
import { CHART, COMMODITIES, Galaxy, Poi, POI_NAME, STAR_NAME } from '../src/sim/galaxy';
import { repLabel } from '../src/game/contracts';
import { JOB_DELIVER, JOB_HUNT } from './jobSave';
import { reserveTarget } from './hyperdrive';
import { bodiesIn, surveyOf } from './scan';
import { makeSystem } from './system';
import { stateFrom, vanishesWhenDone } from './sites';
import { STATION_GLYPH, STATION_RGB, hasStation, nameOf, stationTypeOf } from './stations';
import { lookOf, standingRgb } from './stationLook';
import { BASE_PRICE, midPrice } from './economy';
import { type Filter, type Route, FILTERS, FILTER_LABEL, isDanger, passes } from './chartRoute';
import { type Box, type Painted, type PanelKey, type Rgb, type Run, STYLE, UI } from './uiPanel';
import type { Voyage } from './voyage';
import { DRIVE, MODS } from './shipMods';

/** 0 unknown, 1 known (a signal), 2 visited. */
export type Fog = 0 | 1 | 2;

export interface ChartSystem {
  readonly id: number; readonly fog: Fog;
  /** Chart coordinates, 0..CHART, y up. */
  readonly x: number; readonly y: number;
  /** Name, star and faction: only for visited systems. */
  readonly name: string; readonly star: string; readonly faction: string;
  /** Light-years from the current system. */
  readonly distance: number;
  readonly cost: number;
  readonly inRange: boolean;
  /** 0..1, shown only for visited systems. */
  readonly piracy: number; readonly surveyed: number;
  /** Sites in the system and those not yet resolved (reached): only for visited systems (0 otherwise). */
  readonly sites: number; readonly unresolved: number;
  /** The system a known wormhole of this one leads to (D7: scanned or flown through, either end), else -1. */
  readonly worm: number;
  /** Its station's name (stations.ts), '' for none or not known (only visited systems' are). */
  readonly station: string;
  /** The station's type (stations.ts StationType) when its name shows, else -1. */
  readonly stationType: number;
  /** The star's class index (galaxy.ts STAR_NAME), -1 while unvisited; the faction's index, -1 while unvisited. */
  readonly starIdx: number; readonly factionIdx: number;
  /** The standing with its faction (contracts.ts repLabel), '' while unvisited. */
  readonly standing: string;
  /** 0..1, only for visited systems. */
  readonly wealth: number; readonly stability: number;
  /** The active contract that ends here (P14a): 'DELIVER 6 FOOD', 'CHART X'; absent or '' for none. Its system's name shows even unvisited. */
  readonly contract?: string;
  /** The home system. */
  readonly home: boolean;
  /** Known hazard sites (pulsar, ion storm, comet, nomad fleet) in a visited system: how many, and their names. */
  readonly hazards: number; readonly hazardText: string;
  /** Prices known in a visited system: the good cheapest and dearest against its base price, '' until visited. */
  readonly cheap: string; readonly dear: string;
}

export interface GalaxyChart {
  readonly systems: readonly ChartSystem[];
  readonly current: number;
  readonly range: number; readonly fuel: number; readonly fuelMax: number;
  readonly news: string | null;
  /** The scrap held: a reserve jump costs it (economy.ts reserveJumpCost). */
  readonly scrap?: number;
  /** Known wormhole links, [from, to] (from the system the wormhole is in). */
  readonly links: readonly (readonly [number, number])[];
  /** The drive's fuel burn factor (the Wren's), for route fuel. */
  readonly burn?: number;
}

/** Hazard sites: a pulsar, ion storm, comet and nomad fleet. */
const HAZARD_KINDS: readonly number[] = [Poi.Pulsar, Poi.IonStorm, Poi.Comet, Poi.Nomads];
const goodWord = (com: number, g: Galaxy, id: number): string => `${COMMODITIES[com]} ${Math.round(midPrice(g, com, id))}`;
/** The good cheapest and the good dearest in a system, each against its base price. */
function hintsOf(g: Galaxy, id: number): { cheap: string; dear: string } {
  let lo = 0, hi = 0, loK = Infinity, hiK = -Infinity;
  for (let c = 0; c < COMMODITIES.length; c++) {
    const k = midPrice(g, c, id) / BASE_PRICE[c];
    if (k < loK) { loK = k; lo = c; }
    if (k > hiK) { hiK = k; hi = c; }
  }
  return { cheap: goodWord(lo, g, id), dear: goodWord(hi, g, id) };
}

/** The chart of a Voyage as it stands (the Wren's range and burn). Changes nothing in it. */
export function galaxyChartOf(voyage: Voyage): GalaxyChart {
  const g = voyage.galaxy, here = g.st.current, range = DRIVE.range;
  const links = wormLinksKnown(g), worm = (id: number): number => links.find(l => l[0] === id)?.[1] ?? -1;
  const contract = (id: number): string => {
    for (const j of voyage.jobs) if (j.to === id && j.kind !== JOB_HUNT) return j.kind === JOB_DELIVER ? `DELIVER ${j.units} ${COMMODITIES[j.com] ?? 'GOODS'}` : `CHART ${j.bodyName}`;
    return '';
  };
  const systems = g.systems.map((s): ChartSystem => {
    const fog = g.known(s.id), d = g.dist(here, s.id);
    const seen = fog === 2, job = contract(s.id);
    return {
      id: s.id, fog, x: s.x, y: s.y, ...(job ? { contract: job } : {}),
      name: seen || job ? s.name : '', star: seen ? STAR_NAME[s.star] : '', faction: seen ? g.factions[s.faction] : '',
      distance: d, cost: Galaxy.jumpFuel(d, DRIVE.burn), inRange: d <= range,
      piracy: g.st.sys[s.id].piracy,
      surveyed: seen ? surveyOf(g, s.id, bodiesIn(makeSystem(s, g.seed))) : 0,
      sites: seen ? standingIn(g, s.id) : 0, unresolved: seen ? unresolvedIn(g, s.id) : 0, worm: worm(s.id),
      station: seen && hasStation(g.seed, s.id) ? nameOf(s, stationTypeOf(g.seed, s.id)) : '',
      stationType: seen && hasStation(g.seed, s.id) ? stationTypeOf(g.seed, s.id) : -1,
      starIdx: seen ? s.star : -1, factionIdx: seen ? s.faction : -1,
      standing: seen ? repLabel(voyage.rep[s.faction] ?? 0) : '',
      wealth: seen ? g.st.sys[s.id].wealth : 0, stability: seen ? g.st.sys[s.id].stability : 0,
      home: s.id === 0,
      hazards: seen ? s.pois.filter(p => HAZARD_KINDS.includes(p.kind)).length : 0,
      hazardText: seen ? [...new Set(s.pois.filter(p => HAZARD_KINDS.includes(p.kind)).map(p => POI_NAME[p.kind]))].join(', ') : '',
      ...(seen ? hintsOf(g, s.id) : { cheap: '', dear: '' }),
    };
  });
  const news = g.st.news.length ? g.st.news[g.st.news.length - 1] : null;
  return { systems, current: here, range, fuel: voyage.fuel, fuelMax: MODS.fuelMax, news, links, scrap: voyage.scrap, burn: DRIVE.burn };
}

/** The wormhole links a Voyage knows: a wormhole scanned or flown through (its scan list's -1 - i or -1000 - i). */
export function wormLinksKnown(g: Galaxy): [number, number][] {
  const out: [number, number][] = [];
  for (const s of g.systems) {
    const sc = g.st.scanned[s.id];
    if (!sc) continue;
    s.pois.forEach((p, i) => {
      if (p.kind === Poi.Wormhole && p.link >= 0 && p.link !== s.id && (sc.includes(-1 - i) || sc.includes(-1000 - i))) out.push([s.id, p.link]);
    });
  }
  return out;
}

/** Sites of system `id` the Voyage has not resolved (2D: -1000 - i in its scan list). */
export function unresolvedIn(g: Galaxy, id: number): number {
  const sc = g.st.scanned[id] ?? [], pois = g.systems[id].pois;
  let n = 0;
  for (let i = 0; i < pois.length; i++) if (stateFrom(pois[i].kind, i, sc, true, pois[i].seed) !== 'resolved') n++;
  return n;
}

/** Sites of system `id` still out there: a finished distress beacon or derelict is gone (M5d H1), so it is not counted. */
export function standingIn(g: Galaxy, id: number): number {
  const sc = g.st.scanned[id] ?? [], pois = g.systems[id].pois;
  let n = 0;
  for (let i = 0; i < pois.length; i++) if (!(vanishesWhenDone(pois[i].kind) && stateFrom(pois[i].kind, i, sc, true, pois[i].seed) === 'resolved')) n++;
  return n;
}

/** Why an engage is refused, or null when it is accepted: in range, known, fuel enough. */
export function engageRefusal(chart: GalaxyChart, id: number): string | null {
  const bad = plainRefusal(chart, id);
  if (bad && chartReserve(chart) === id && id !== chart.current && chart.systems[id]?.fog) return null;
  return bad && chartReserve(chart) !== null && /FUEL|RANGE/.test(bad) ? `${bad} - RESERVE JUMP TO NEAREST SIGNAL AVAILABLE` : bad;
}

/** The system a reserve jump (slow, free) reaches, when no system can be jumped to; else null. */
export function chartReserve(chart: GalaxyChart): number | null { return reserveTarget(chart.systems, chart.current, chart.fuel); }
/** Whether ENGAGE on `id` would be the reserve jump (it is the reserve target and the plain jump is not possible). */
export function isReserveJump(chart: GalaxyChart, id: number): boolean { return plainRefusal(chart, id) !== null && chartReserve(chart) === id; }

function plainRefusal(chart: GalaxyChart, id: number): string | null {
  const s = chart.systems[id];
  if (!s) return 'NO SUCH SYSTEM';
  if (id === chart.current) return 'ALREADY HERE';
  if (s.fog === 0) return 'NO FIX ON THAT SYSTEM';
  if (!s.inRange) return `OUT OF RANGE (${s.distance.toFixed(1)} OF ${chart.range.toFixed(0)} LY)`;
  if (chart.fuel < s.cost) return `NOT ENOUGH FUEL (${s.cost} NEEDED)`;
  return null;
}

// ------------------------------------------------------------------ layout

export const CH = {
  maxWidth: 110, maxHeight: 40, info: 38,
  here: [0.4, 2.0, 1.4], visited: [0.5, 1.4, 1.6], far: [0.25, 0.7, 0.8], signal: [0.5, 0.6, 0.65], ring: [0.15, 0.4, 0.4],
  bad: [2.0, 0.9, 0.5], sites: [0.7, 1.8, 1.6], worm: [1.6, 0.7, 2.1],
  home: [2.2, 1.9, 0.6], danger: [2.3, 0.45, 0.4], route: [0.7, 2.0, 0.8], hop: [1.6, 1.5, 0.5],
} as const satisfies Record<string, Rgb | number>;

/** The mark of a visited system with sites to resolve. */
export const SIGNAL = '¤';
/** The home system's mark, a danger's, a scanned system's, a wormhole's. */
export const CONTRACT = '▶';
export const HOME = '☆', DANGER = '!', SCANNED = '◉', VISITED = '◆', WORMHOLE = '≈';
/** A system is shown as scanned when this much of it is surveyed. */
export const SCANNED_AT = 0.5;
/** The map shows at least this many light-years across. */
const MIN_SPAN = 30;

/** The class of each star (galaxy.ts STAR_NAME order: yellow dwarf, red dwarf, blue giant, white star, orange giant): its
 *  letter (the spectral class), a short word, and its colour on the chart. */
export const STAR_CLASS: readonly string[] = ['G', 'M', 'B', 'A', 'K'];
export const STAR_SHORT: readonly string[] = ['YEL', 'RED', 'BLU', 'WHT', 'ORG'];
export const STAR_RGB: readonly Rgb[] = [[2.2, 1.9, 0.5], [2.3, 0.55, 0.45], [0.55, 1.0, 2.5], [1.8, 1.85, 2.1], [2.3, 1.25, 0.35]];
const starRgb = (i: number): Rgb => STAR_RGB[i] ?? CH.visited;

export interface ChartHit extends Box { readonly system: number }
export interface Cell { readonly x: number; readonly y: number }

/** What the chart shows besides the data and the selection: the filter and the route plotted (chartRoute.ts). */
export interface ChartView { readonly filter?: Filter; readonly route?: Route | null }

export interface ChartLayout extends Painted {
  readonly chart: GalaxyChart;
  readonly cols: number; readonly rows: number;
  readonly selected: number;
  readonly filter: Filter;
  readonly route: Route | null;
  /** Each shown system's cell (screen, rows from the top); null for an unknown one. */
  readonly cells: readonly (Cell | null)[];
  readonly hits: readonly ChartHit[];
  /** The mouse can be on the ENGAGE row. */
  readonly engage: Box | null;
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const bar = (v: number): string => { const n = clamp(Math.round(v * 10), 0, 10); return '#'.repeat(n) + '.'.repeat(10 - n); };
const shade = (c: Rgb, k: number): Rgb => [c[0] * k, c[1] * k, c[2] * k];

/** One line of a legend: a glyph, its colour, and its word at three lengths (full, short, none). */
export interface Key { readonly glyph: string; readonly rgb: Rgb; readonly words: readonly [string, string] }
const MARKER_KEYS: readonly Key[] = [
  { glyph: '@', rgb: CH.here, words: ['you', 'you'] }, { glyph: HOME, rgb: CH.home, words: ['home', 'hm'] },
  { glyph: VISITED, rgb: CH.visited, words: ['visited', 'vis'] }, { glyph: SCANNED, rgb: CH.visited, words: ['scanned', 'scn'] },
  { glyph: STATION_GLYPH, rgb: STATION_RGB, words: ['station', 'dock'] }, { glyph: SIGNAL, rgb: CH.sites, words: ['sites', 'site'] },
  { glyph: DANGER, rgb: CH.danger, words: ['danger', 'risk'] }, { glyph: WORMHOLE, rgb: CH.worm, words: ['wormhole', 'worm'] },
  { glyph: '*', rgb: CH.signal, words: ['signal', 'sig'] }, { glyph: '·', rgb: CH.ring, words: ['jump range', 'rng'] },
];
const CLASS_KEYS: readonly Key[] = STAR_CLASS.map((c, i): Key => ({ glyph: VISITED, rgb: STAR_RGB[i], words: [`${c} ${['yellow', 'red', 'blue', 'white', 'orange'][i]}`, `${c} ${STAR_SHORT[i].toLowerCase()}`] }));
/** The legend keys that fit `width` columns: each tier's words, else glyphs alone (cut to what fits). */
export function legendKeys(keys: readonly Key[], width: number): { text: string; rgb: Rgb }[][] {
  for (const tier of [0, 1, -1]) {
    const parts = keys.map(k => [k.glyph, tier < 0 ? '' : ` ${k.words[tier]}`] as const);
    const total = parts.reduce((a, p) => a + p[0].length + p[1].length, 0) + parts.length - 1;
    if (total <= width || tier < 0) {
      const out: { text: string; rgb: Rgb }[][] = [];
      let used = 0;
      keys.forEach((k, i) => {
        const t = parts[i][0] + parts[i][1], room = width - used;
        if (room <= 0) return;
        out.push([{ text: t.slice(0, room), rgb: k.rgb }]);
        used += t.length + 1;
      });
      return out;
    }
  }
  return [];
}

export function layoutChart(chart: GalaxyChart, selected: number, cols: number, rows: number, note = '', view: ChartView = {}): ChartLayout {
  cols = Math.max(0, Math.floor(cols) || 0); rows = Math.max(0, Math.floor(rows) || 0);
  const n = chart.systems.length, filter = view.filter ?? 'all', route = view.route ?? null;
  selected = clamp(Math.floor(selected) || 0, 0, Math.max(0, n - 1));
  const w = Math.min(cols, CH.maxWidth);
  const h = Math.min(rows, CH.maxHeight, Math.floor(UI.maxCells / Math.max(1, w)));
  const box: Box = { x: (cols - w) >> 1, y: (rows - h) >> 1, w, h };
  const runs: Run[] = [], hits: ChartHit[] = [];
  const put = (x: number, y: number, text: string, rgb: Rgb): void => {
    const from = Math.max(x, box.x + 1), to = Math.min(x + text.length, box.x + w - 1);
    if (to > from && y > box.y && y < box.y + h - 1) runs.push({ x: from, y, text: text.slice(from - x, to - x), rgb });
  };

  // the map takes the left, the info panel the right (when there is room; else the map alone)
  const showInfo = w >= 70, infoW = showInfo ? CH.info : 0;
  const split = box.x + w - 1 - infoW; // the column of the divider
  const mapLeft = box.x + 1, mapW = Math.max(0, (showInfo ? split : box.x + w - 1) - mapLeft);
  // rows from the bottom: border, keys, filters, then (with room) two legend rows under the map
  const full = h >= 20, under = full ? 4 : 2;
  const top = box.y + 2, mapH = Math.max(0, h - 2 - 1 - under);
  const bottom = top + mapH; // the first legend row

  if (w >= 2 && h >= 2) {
    const line = '═'.repeat(w - 2);
    runs.push({ x: box.x, y: box.y, text: `╔${line}╗`, rgb: STYLE.border });
    runs.push({ x: box.x, y: box.y + h - 1, text: `╚${line}╝`, rgb: STYLE.border });
    for (let y = box.y + 1; y < box.y + h - 1; y++) {
      runs.push({ x: box.x, y, text: '║', rgb: STYLE.border });
      runs.push({ x: box.x + w - 1, y, text: '║', rgb: STYLE.border });
      if (showInfo && y < box.y + h - 3) runs.push({ x: split, y, text: '║', rgb: STYLE.border });
    }
  }
  const tank = `FUEL ${Math.floor(chart.fuel)}/${chart.fuelMax}  RANGE ${chart.range.toFixed(0)} LY`;
  const title = mapW >= 12 + 2 + tank.length ? `GALAXY CHART  ${tank}` : 'GALAXY CHART';
  if (h > 2) put(mapLeft + Math.max(0, (mapW - title.length) >> 1), box.y + 1, title.slice(0, mapW), STYLE.title);

  // ---- the map: chart coordinates onto the cells, y up, cells twice as tall as wide
  const cells: (Cell | null)[] = new Array(n).fill(null);
  const cur = chart.systems[chart.current];
  // the view fits what is known: the systems with a fix and the range ring, the same scale both ways (a cell is twice as
  // tall as wide), centred; at least MIN_SPAN light-years across
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  const take = (x: number, y: number): void => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); };
  for (const s of chart.systems) if (s.fog > 0) take(s.x, s.y);
  if (cur) { take(cur.x - chart.range, cur.y - chart.range); take(cur.x + chart.range, cur.y + chart.range); }
  if (!(x1 >= x0)) { x0 = 0; x1 = CHART; y0 = 0; y1 = CHART; }
  const pad = 2, cw0 = Math.max(1, mapW - 3), ch0 = Math.max(1, mapH - 1);
  const perCol = Math.max((x1 - x0 + 2 * pad) / cw0, (y1 - y0 + 2 * pad) / (2 * ch0), MIN_SPAN / cw0);
  const midX = (x0 + x1) / 2, midY = (y0 + y1) / 2;
  const mx = (x: number): number => mapLeft + 1 + Math.round(cw0 / 2 + (x - midX) / perCol);
  const my = (y: number): number => top + Math.round(ch0 / 2 - (y - midY) / (2 * perCol));
  const inMap = (x: number, y: number): boolean => x >= mapLeft && x < mapLeft + mapW && y >= top && y < top + mapH;
  const used = new Set<number>();
  const free = (x: number, y: number): boolean => inMap(x, y) && !used.has(y * 4096 + x);
  const mark = (x: number, y: number, text: string, rgb: Rgb): void => {
    for (let i = 0; i < text.length; i++) {
      if (!free(x + i, y)) continue;
      used.add(y * 4096 + x + i); put(x + i, y, text[i], rgb);
    }
  };
  // the marks first (each system's cell is its own), then the brackets, the names and the ring on what is free
  for (let i = 0; i < n; i++) {
    const s = chart.systems[i];
    if ((s.fog === 0 && !s.contract) || mapH <= 0 || mapW <= 2) continue;
    const x = clamp(mx(s.x), mapLeft + 1, mapLeft + mapW - 2), y = clamp(my(s.y), top, top + mapH - 1);
    cells[i] = { x, y };
  }
  // the selected, then the one flown from, then the rest; on a grid too small for them, a system on a cell taken stays unmarked
  const sc = cells[selected];
  const first = [selected, chart.current, ...chart.systems.map((_, i) => i)];
  const shown = new Set<number>();
  for (const i of first) {
    const c = cells[i];
    if (!c || shown.has(i) || used.has(c.y * 4096 + c.x)) continue;
    shown.add(i); used.add(c.y * 4096 + c.x);
  }
  /** Whether a system is lit: passes the filter (the current one and the selected always do). */
  const lit = (i: number): boolean => i === chart.current || i === selected || passes(filter, chart.systems[i]);
  /** A system's colour: its class if visited, dimmed out of range and by the filter. */
  const tint = (i: number): Rgb => {
    const s = chart.systems[i];
    if (i === selected) return STYLE.sel;
    if (i === chart.current) return CH.here;
    const base = s.fog === 2 ? starRgb(s.starIdx) : CH.signal;
    return shade(base, (s.inRange ? 1 : 0.5) * (lit(i) ? 1 : 0.4));
  };
  chart.systems.forEach((s, i) => {
    const c = cells[i];
    if (!c || !shown.has(i)) return;
    const mk = i === chart.current ? '@' : s.fog === 2 ? (s.surveyed >= SCANNED_AT ? SCANNED : VISITED) : s.inRange ? '*' : '?';
    put(c.x, c.y, mk, tint(i));
    hits.push({ system: i, x: c.x - 1, y: c.y, w: 3, h: 1 });
  });
  // the markers round a system's mark, each on a cell that is free: above, home, sites to resolve and danger; below,
  // wormhole and the station of its type
  chart.systems.forEach((s, i) => {
    const c = cells[i];
    if (!c || !shown.has(i) || !lit(i)) return;
    if (s.home) mark(c.x - 1, c.y - 1, HOME, CH.home);
    if (s.contract) mark(c.x + 1, c.y + 1, CONTRACT, CH.route);
    if (s.fog === 2 && s.unresolved > 0) mark(c.x, c.y - 1, SIGNAL, CH.sites);
    if (s.fog === 2 && isDanger(s)) mark(c.x + 1, c.y - 1, DANGER, CH.danger);
    if (s.worm >= 0) mark(c.x - 1, c.y + 1, WORMHOLE, CH.worm);
    if (s.station) mark(c.x, c.y + 1, lookOf(s.stationType).glyph, lookOf(s.stationType).tag);
  });
  if (sc) { mark(sc.x - 1, sc.y, '[', STYLE.sel); mark(sc.x + 1, sc.y, ']', STYLE.sel); }
  // the names of visited systems that are lit, to the right of their marks where the room is free, else to the left
  const nameAt = (i: number): void => {
    const s = chart.systems[i], c = cells[i];
    if (!c || (s.fog !== 2 && !s.contract) || !s.name || !shown.has(i) || (!lit(i) && !s.contract)) return;
    const len = s.name.length;
    for (const x of [c.x + 2, c.x - 1 - len]) {
      let ok = x >= mapLeft && x + len <= mapLeft + mapW;
      for (let k = 0; ok && k < len; k++) if (!free(x + k, c.y)) ok = false;
      if (!ok) continue;
      for (let k = 0; k < len; k++) used.add(c.y * 4096 + x + k);
      put(x, c.y, s.name, i === selected ? STYLE.sel : shade(STYLE.text, s.inRange || i === chart.current ? 1 : 0.7));
      hits.push({ system: i, x, y: c.y, w: len, h: 1 });
      return;
    }
  };
  nameAt(selected);
  chart.systems.forEach((_, i) => { if (i !== selected) nameAt(i); });

  // the hops: the route plotted (each hop's fuel at its middle), else the jump to the selected system when it is in range
  const hopLine = (a: number, b: number, glyph: string, rgb: Rgb, cost: number): void => {
    const A = chart.systems[a], B = chart.systems[b];
    if (!A || !B || mapH <= 0 || mapW <= 2) return;
    const x0 = mx(A.x), y0 = my(A.y), x1 = mx(B.x), y1 = my(B.y), steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    const label = `-${cost}`, mid = Math.round(steps / 2);
    const lx = Math.round(x0 + (x1 - x0) * mid / Math.max(1, steps)) - (label.length >> 1), ly = Math.round(y0 + (y1 - y0) * mid / Math.max(1, steps)) - 1;
    const fits = (y: number): boolean => { for (let k = 0; k < label.length; k++) if (!free(lx + k, y)) return false; return true; };
    if (fits(ly)) mark(lx, ly, label, CH.hop); else if (fits(ly + 2)) mark(lx, ly + 2, label, CH.hop);
    for (let k = 1; k < steps; k++) mark(Math.round(x0 + (x1 - x0) * k / steps), Math.round(y0 + (y1 - y0) * k / steps), glyph, rgb);
  };
  if (route) route.hops.forEach(hp => hopLine(hp.from, hp.to, '•', CH.route, hp.cost));
  else if (selected !== chart.current && chart.systems[selected]?.fog && chart.systems[selected].inRange) {
    hopLine(chart.current, selected, '·', STYLE.sel, chart.systems[selected].cost);
  }
  // known wormhole links: a winding line of their own from end to end, on free cells (a far end may be unknown: its
  // place is shown, not its name)
  for (const [a, b] of chart.links ?? []) {
    const A = chart.systems[a], B = chart.systems[b];
    if (!A || !B || mapH <= 0 || mapW <= 2) continue;
    const x0 = mx(A.x), y0 = my(A.y), x1 = mx(B.x), y1 = my(B.y), steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    for (let k = 1; k < steps; k++) mark(Math.round(x0 + (x1 - x0) * k / steps), Math.round(y0 + (y1 - y0) * k / steps), '~', CH.worm);
    if (!cells[b]) mark(x1, y1, '@', CH.worm);
  }
  if (cur && mapH > 0 && mapW > 0) {
    // the range ring: points of the circle round the current system, only on free cells
    const rx = chart.range / perCol, ry = chart.range / (2 * perCol);
    for (let j = 0; j < 120; j++) {
      const a = j / 120 * Math.PI * 2;
      mark(Math.round(mx(cur.x) + Math.cos(a) * rx), Math.round(my(cur.y) - Math.sin(a) * ry), '·', CH.ring);
    }
  }
  // the legends: the star classes, then the markers
  const legend = (y: number, keys: readonly Key[], lead: string): void => {
    const parts = legendKeys(keys, Math.max(0, mapW - lead.length - 1));
    let x = mapLeft + 1;
    if (lead) { put(x, y, lead, STYLE.footer); x += lead.length; }
    for (const p of parts) { for (const seg of p) { put(x, y, seg.text, seg.rgb); x += seg.text.length; } x++; }
  };
  if (full) {
    legend(bottom, CLASS_KEYS, 'STAR ');
    legend(bottom + 1, MARKER_KEYS, '');
  } else if (h > under + 3) legend(bottom, MARKER_KEYS, '');

  // ---- the info panel
  let engage: Box | null = null;
  const lastRow = box.y + h - (full ? 4 : 3); // the engage row
  if (showInfo && h > 6) {
    const s = chart.systems[selected], x = split + 2, iw = infoW - 3;
    type Seg = readonly [string, Rgb];
    interface Line { readonly segs: readonly Seg[]; readonly prio: number }
    const lines: Line[] = [];
    const add = (prio: number, text: string, rgb: Rgb = STYLE.row): void => { lines.push({ segs: [[text, rgb]], prio }); };
    const addSegs = (prio: number, ...segs: Seg[]): void => { lines.push({ segs, prio }); };
    if (s) {
      const here = s.id === chart.current, seen = s.fog === 2;
      add(0, seen || s.contract ? s.name : 'UNKNOWN SIGNAL', STYLE.title);
      if (s.contract) add(0, `CONTRACT  ${s.contract}`, CH.route);
      if (seen) addSegs(0, [VISITED, starRgb(s.starIdx)], [` ${STAR_CLASS[s.starIdx] ?? '?'}  ${s.star}`, STYLE.row]);
      else add(0, 'NO STAR DATA', STYLE.text);
      if (seen) {
        add(1, s.faction.slice(0, iw), STYLE.row);
        addSegs(1, ['STANDING ', STYLE.text], [s.standing, standingRgb(s.standing)]);
      }
      add(9, '');
      add(2, seen ? `WEALTH   ${bar(s.wealth)} ${Math.round(s.wealth * 100)}%` : 'WEALTH   --');
      add(2, seen ? `DANGER   ${bar(s.piracy)}` : 'DANGER   --', seen && isDanger(s) ? CH.danger : STYLE.row);
      if (seen && s.hazards > 0) add(3, `HAZARDS  ${DANGER} ${s.hazardText}`, CH.danger);
      if (seen) addSegs(2, ['STATIONS ', STYLE.row], s.station
        ? [`${lookOf(s.stationType).glyph} ${s.station}`.slice(0, iw - 9), lookOf(s.stationType).tag] : ['NONE', STYLE.text]);
      else add(2, 'STATIONS --');
      add(3, seen ? `SCANNED  ${bar(s.surveyed)} ${Math.round(s.surveyed * 100)}%` : 'SCANNED  --');
      add(3, seen ? `SITES    ${s.sites} KNOWN  ${s.unresolved} TO RESOLVE` : 'SITES    --', seen && s.unresolved > 0 ? CH.sites : STYLE.row);
      if (s.worm >= 0) add(4, `WORMHOLE ${WORMHOLE} ${chart.systems[s.worm]?.name || 'UNKNOWN'}`, CH.worm);
      if (seen && s.cheap) { add(5, `LOW  ${s.cheap}`, STYLE.row); add(5, `HIGH ${s.dear}`, STYLE.row); }
      add(9, '');
      if (here) add(0, 'YOU ARE HERE', CH.here);
      else {
        const need = route && route.path[route.path.length - 1] === selected ? route : null;
        add(0, `DISTANCE ${s.distance.toFixed(1)} LY  RANGE ${chart.range.toFixed(0)}`);
        const short = s.inRange && chart.fuel < s.cost;
        add(0, `JUMP COST ${s.cost} FUEL  HAVE ${Math.floor(chart.fuel)}`, short ? CH.bad : STYLE.row);
        add(0, s.fog === 0 ? 'NO FIX ON THAT SYSTEM' : !s.inRange ? 'OUT OF RANGE' : short ? 'IN RANGE, NOT ENOUGH FUEL' : 'IN RANGE: JUMP OK', s.inRange && !short ? CH.route : CH.bad);
        if (need) {
          add(1, `ROUTE ${need.hops.length} HOP${need.hops.length === 1 ? '' : 'S'}  ${need.fuel} FUEL  ${need.dist.toFixed(1)} LY`, CH.route);
          add(1, need.enough ? 'G GOES: FUEL ENOUGH' : `FUEL SHORT AT HOP ${need.short + 1}`, need.enough ? CH.route : CH.bad);
        } else if (!s.inRange && s.fog > 0) add(1, 'R PLOTS A ROUTE', STYLE.text);
        else if (s.fog > 0) add(8, 'R PLOTS A ROUTE', STYLE.text);
      }
    }
    add(6, chart.news ? `NEWS: ${chart.news}`.slice(0, iw) : 'NEWS: NOTHING YET', STYLE.text);
    if (note) add(0, note, CH.bad);
    // too many for the rows: drop the least important, the last of them first
    const room = Math.max(0, lastRow - (box.y + 1));
    while (lines.length > room) {
      let drop = -1;
      lines.forEach((l, k) => { if (drop < 0 || l.prio >= lines[drop].prio) drop = k; });
      lines.splice(drop, 1);
    }
    lines.forEach((l, k) => {
      let cx = x;
      for (const [t, rgb] of l.segs) { const part = t.slice(0, Math.max(0, split + 1 + infoW - 1 - cx)); put(cx, box.y + 1 + k, part, rgb); cx += part.length; }
    });
    if (s && lastRow > box.y + 1) {
      const ok = engageRefusal(chart, selected) === null;
      put(x, lastRow, '> ENGAGE HYPERDRIVE', ok ? STYLE.sel : STYLE.text);
      engage = { x, y: lastRow, w: Math.min(19, iw), h: 1 };
    }
  } else if (note && h > 3) put(mapLeft, box.y + h - 3, note.slice(0, mapW), CH.bad);

  // the footer: the filters (the one on lit), then the keys
  const fy = box.y + h - 2, filterY = fy - 1;
  const keys = touch.on ? 'Tap a system   PREV NEXT   ROUTE   GO   OK engages   BACK' : w >= 96 ? 'Arrows select  N P next prev  R route  G go  Enter engage  Home here  M close'
    : w >= 76 ? 'Arrows N P select  R route  G go  Enter engage  M close' : 'Arrows select  Enter engage  M close';
  if (fy > box.y + 1) put(box.x + 1 + Math.max(0, (w - 2 - keys.length) >> 1), fy, keys.slice(0, Math.max(0, w - 2)), STYLE.footer);
  if (filterY > box.y + 1 && full) {
    const tiers = [(f: Filter, i: number) => `${i + 1} ${FILTER_LABEL[f]}`, (f: Filter, i: number) => `${i + 1}${FILTER_LABEL[f].slice(0, 3)}`];
    const lead = 'SHOW  ';
    const pick = tiers.find(t => lead.length + FILTERS.map(t).join('  ').length <= w - 2) ?? tiers[1];
    const widthAll = lead.length + FILTERS.map(pick).join('  ').length;
    let x = box.x + 1 + Math.max(0, (w - 2 - widthAll) >> 1);
    put(x, filterY, lead, STYLE.footer); x += lead.length;
    FILTERS.forEach((f, i) => { const t = pick(f, i); put(x, filterY, t, f === filter ? STYLE.sel : STYLE.footer); x += t.length + 2; });
  }

  return { chart, cols, rows, box, runs, selected, filter, route, cells, hits, engage };
}

// ------------------------------------------------------------------ input

export interface ChartResult { selected: number; event: 'engage' | 'back' | null }

const TOWARDS: Readonly<Record<'left' | 'right' | 'up' | 'down', readonly [number, number]>> = {
  left: [-1, 0], right: [1, 0], up: [0, 1], down: [0, -1], // chart y is up
};

/** The known system that way on the chart: the nearest, distance off the line counted double (2D's rule). */
export function neighbour(chart: GalaxyChart, from: number, [dx, dy]: readonly [number, number]): number {
  const a = chart.systems[from];
  let best = from, least = Infinity;
  for (const s of chart.systems) {
    if (s.id === from || s.fog === 0) continue;
    const ex = s.x - a.x, ey = s.y - a.y, along = ex * dx + ey * dy;
    if (along <= 0) continue;
    const score = along + 2 * Math.abs(ex * dy - ey * dx);
    if (score < least) { best = s.id; least = score; }
  }
  return best;
}

export function pressChart(layout: ChartLayout, key: PanelKey): ChartResult {
  const { selected, chart } = layout;
  if (key === 'back') return { selected, event: 'back' };
  if (key === 'enter') return { selected, event: 'engage' };
  return { selected: neighbour(chart, selected, TOWARDS[key]), event: null };
}

/** A click: a system is selected; the selected one again, or the ENGAGE row, engages. */
export function clickChart(layout: ChartLayout, col: number, row: number): ChartResult {
  const { selected, engage } = layout;
  if (engage && col >= engage.x && col < engage.x + engage.w && row === engage.y) return { selected, event: 'engage' };
  const hit = layout.hits.find(h => col >= h.x && col < h.x + h.w && row >= h.y && row < h.y + h.h);
  if (!hit) return { selected, event: null };
  return hit.system === selected ? { selected, event: 'engage' } : { selected: hit.system, event: null };
}
