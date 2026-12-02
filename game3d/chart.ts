/** The galaxy chart (blueprint A6, M3 T3): the 40 systems of a Voyage's galaxy on their seeded chart, drawn in cells in
 *  the style of uiPanel.ts and systemMap.ts, with fog (visited, known, unknown), a selected system and its info, the
 *  jump range ring round the current system, a news line and the ENGAGE row. Pure: no DOM, no graphics. Lay out again
 *  when the data, the selection, the note or the grid changes; painting makes nothing.
 *  Numbers are the 2D chart's (src/main.ts drawChart): fog by `Galaxy.known` (18 of a visited system), range and fuel
 *  of the Wren (src/sim/ships.ts), cost `Galaxy.jumpFuel`. Zoom, routes, filters and shading wait for M8. */
import { CHART, Galaxy, Poi, STAR_NAME } from '../src/sim/galaxy';
import { WREN } from '../src/sim/ships';
import { reserveTarget } from './hyperdrive';
import { bodiesIn, surveyOf } from './scan';
import { makeSystem } from './system';
import { STATION_GLYPH, STATION_RGB, hasStation, nameOf, stationTypeOf } from './stations';
import { type Box, type Painted, type PanelKey, type Rgb, type Run, STYLE, UI } from './uiPanel';
import type { Voyage } from './voyage';
import { MODS } from './shipMods';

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
}

/** The chart of a Voyage as it stands (the Wren's range and burn). Changes nothing in it. */
export function galaxyChartOf(voyage: Voyage): GalaxyChart {
  const g = voyage.galaxy, here = g.st.current, range = WREN.jumpRange;
  const links = wormLinksKnown(g), worm = (id: number): number => links.find(l => l[0] === id)?.[1] ?? -1;
  const systems = g.systems.map((s): ChartSystem => {
    const fog = g.known(s.id), d = g.dist(here, s.id);
    const seen = fog === 2;
    return {
      id: s.id, fog, x: s.x, y: s.y,
      name: seen ? s.name : '', star: seen ? STAR_NAME[s.star] : '', faction: seen ? g.factions[s.faction] : '',
      distance: d, cost: Galaxy.jumpFuel(d, WREN.fuelBurn), inRange: d <= range,
      piracy: g.st.sys[s.id].piracy,
      surveyed: seen ? surveyOf(g, s.id, bodiesIn(makeSystem(s, g.seed))) : 0,
      sites: seen ? s.pois.length : 0, unresolved: seen ? unresolvedIn(g, s.id) : 0, worm: worm(s.id),
      station: seen && hasStation(g.seed, s.id) ? nameOf(s, stationTypeOf(g.seed, s.id)) : '',
    };
  });
  const news = g.st.news.length ? g.st.news[g.st.news.length - 1] : null;
  return { systems, current: here, range, fuel: voyage.fuel, fuelMax: MODS.fuelMax, news, links, scrap: voyage.scrap };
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
  const sc = g.st.scanned[id] ?? [];
  let n = 0;
  for (let i = 0; i < g.systems[id].pois.length; i++) if (!sc.includes(-1000 - i)) n++;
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
  maxWidth: 110, maxHeight: 40, info: 34,
  here: [0.4, 2.0, 1.4], visited: [0.5, 1.4, 1.6], far: [0.25, 0.7, 0.8], signal: [0.5, 0.6, 0.65], ring: [0.15, 0.4, 0.4],
  bad: [2.0, 0.9, 0.5], sites: [0.7, 1.8, 1.6], worm: [1.6, 0.7, 2.1],
} as const satisfies Record<string, Rgb | number>;

/** The mark of a visited system with sites to resolve. */
export const SIGNAL = '¤';

export interface ChartHit extends Box { readonly system: number }
export interface Cell { readonly x: number; readonly y: number }

export interface ChartLayout extends Painted {
  readonly chart: GalaxyChart;
  readonly cols: number; readonly rows: number;
  readonly selected: number;
  /** Each shown system's cell (screen, rows from the top); null for an unknown one. */
  readonly cells: readonly (Cell | null)[];
  readonly hits: readonly ChartHit[];
  /** The mouse can be on the ENGAGE row. */
  readonly engage: Box | null;
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const bar = (v: number): string => { const n = clamp(Math.round(v * 10), 0, 10); return '#'.repeat(n) + '.'.repeat(10 - n); };

export function layoutChart(chart: GalaxyChart, selected: number, cols: number, rows: number, note = ''): ChartLayout {
  cols = Math.max(0, Math.floor(cols) || 0); rows = Math.max(0, Math.floor(rows) || 0);
  const n = chart.systems.length;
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
  const top = box.y + 2, under = 2, mapH = Math.max(0, h - 2 - 1 - under);
  const bottom = top + mapH; // the legend row

  if (w >= 2 && h >= 2) {
    const line = '═'.repeat(w - 2);
    runs.push({ x: box.x, y: box.y, text: `╔${line}╗`, rgb: STYLE.border });
    runs.push({ x: box.x, y: box.y + h - 1, text: `╚${line}╝`, rgb: STYLE.border });
    for (let y = box.y + 1; y < box.y + h - 1; y++) {
      runs.push({ x: box.x, y, text: '║', rgb: STYLE.border });
      runs.push({ x: box.x + w - 1, y, text: '║', rgb: STYLE.border });
      if (showInfo && y < box.y + h - 2) runs.push({ x: split, y, text: '║', rgb: STYLE.border });
    }
  }
  const title = 'GALAXY CHART';
  if (h > 2) put(mapLeft + Math.max(0, (mapW - title.length) >> 1), box.y + 1, title.slice(0, mapW), STYLE.title);

  // ---- the map: chart coordinates onto the cells, y up, cells twice as tall as wide
  const cells: (Cell | null)[] = new Array(n).fill(null);
  const mx = (x: number): number => mapLeft + 1 + Math.round(x / CHART * Math.max(0, mapW - 3));
  const my = (y: number): number => top + Math.round((CHART - y) / CHART * Math.max(0, mapH - 1));
  const inMap = (x: number, y: number): boolean => x >= mapLeft && x < mapLeft + mapW && y >= top && y < top + mapH;
  const cur = chart.systems[chart.current];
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
    if (s.fog === 0 || mapH <= 0 || mapW <= 2) continue;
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
  chart.systems.forEach((s, i) => {
    const c = cells[i];
    if (!c || !shown.has(i)) return;
    const mk = i === chart.current ? '@' : s.fog === 2 ? '◆' : s.inRange ? '*' : '?';
    const rgb = i === selected ? STYLE.sel : i === chart.current ? CH.here : s.fog === 2 ? (s.inRange ? CH.visited : CH.far) : CH.signal;
    put(c.x, c.y, mk, rgb);
    hits.push({ system: i, x: c.x - 1, y: c.y, w: 3, h: 1 });
  });
  // the signal mark: a visited system with sites not yet resolved, over its mark where that cell is free
  chart.systems.forEach((s, i) => {
    const c = cells[i];
    if (!c || !shown.has(i) || s.fog !== 2 || s.unresolved <= 0) return;
    mark(c.x, c.y - 1, SIGNAL, CH.sites);
  });
  // the station mark: a visited system with a station, under its mark where that cell is free
  chart.systems.forEach((s, i) => {
    const c = cells[i];
    if (!c || !shown.has(i) || !s.station) return;
    mark(c.x, c.y + 1, STATION_GLYPH, STATION_RGB);
  });
  if (sc) { mark(sc.x - 1, sc.y, '[', STYLE.sel); mark(sc.x + 1, sc.y, ']', STYLE.sel); }
  // the names of visited systems, to the right of their marks where the room is free
  chart.systems.forEach((s, i) => {
    const c = cells[i];
    if (!c || s.fog !== 2 || !s.name) return;
    const len = s.name.length, x = c.x + 2;
    for (let k = 0; k <= len; k++) if (!free(x + k - 0, c.y) && k < len) return;
    if (x + len > mapLeft + mapW) return;
    for (let k = 0; k <= len; k++) used.add(c.y * 4096 + x + k);
    put(x, c.y, s.name, i === selected ? STYLE.sel : STYLE.text);
    hits.push({ system: i, x, y: c.y, w: len, h: 1 });
  });
  // known wormhole links: a winding line of their own from end to end, on free cells (a far end may be unknown: its
  // place is shown, not its name)
  for (const [a, b] of chart.links ?? []) {
    const A = chart.systems[a], B = chart.systems[b];
    if (!A || !B || mapH <= 0 || mapW <= 2) continue;
    const x0 = mx(A.x), y0 = my(A.y), x1 = mx(B.x), y1 = my(B.y), n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    for (let k = 1; k < n; k++) mark(Math.round(x0 + (x1 - x0) * k / n), Math.round(y0 + (y1 - y0) * k / n), '~', CH.worm);
    if (!cells[b]) mark(x1, y1, '@', CH.worm);
  }
  if (cur && mapH > 0 && mapW > 0) {
    // the range ring: points of the circle round the current system, only on free cells
    const rx = chart.range / CHART * Math.max(0, mapW - 3), ry = chart.range / CHART * Math.max(0, mapH - 1);
    for (let j = 0; j < 96; j++) {
      const a = j / 96 * Math.PI * 2;
      mark(Math.round(mx(cur.x) + Math.cos(a) * rx), Math.round(my(cur.y) - Math.sin(a) * ry), '·', CH.ring);
    }
  }
  if (h > under + 3) {
    const legend = ` @ you  ◆ visited  ${SIGNAL} sites  ${STATION_GLYPH} station  * known in range  ? signal  · jump range ${chart.links?.length ? ' ~ wormhole ' : ''}`.slice(0, Math.max(0, mapW));
    put(mapLeft + Math.max(0, (mapW - legend.length) >> 1), bottom, legend, STYLE.footer);
  }

  // ---- the info panel
  let engage: Box | null = null;
  if (showInfo && h > 6) {
    const s = chart.systems[selected], x = split + 2, iw = infoW - 3;
    let y = box.y + 1;
    const line = (text: string, rgb: Rgb = STYLE.row): void => { if (y < box.y + h - 2) put(x, y, text.slice(0, iw), rgb); y++; };
    if (s) {
      const here = s.id === chart.current, seen = s.fog === 2;
      line(seen ? s.name : 'UNKNOWN SIGNAL', STYLE.title);
      line(seen ? s.star : '', STYLE.row);
      line(seen ? s.faction : '', STYLE.row);
      line('');
      if (here) line('YOU ARE HERE', CH.here);
      else line(`DISTANCE ${s.distance.toFixed(1)} LY   ${s.inRange ? 'IN RANGE' : 'OUT OF RANGE'}`, s.inRange ? STYLE.row : CH.bad);
      line(`RANGE    ${chart.range.toFixed(0)} LY`);
      line(here ? 'FUEL COST -' : `FUEL COST ${s.cost}   HAVE ${Math.floor(chart.fuel)} OF ${chart.fuelMax}`,
        !here && chart.fuel < s.cost ? CH.bad : STYLE.row);
      line(seen ? `SURVEYED ${bar(s.surveyed)} ${Math.round(s.surveyed * 100)}%` : 'SURVEYED --');
      line(seen ? `PIRACY   ${bar(s.piracy)}` : 'PIRACY   --');
      line(seen ? `SITES    ${s.sites}   ${s.unresolved} UNRESOLVED` : 'SITES    --', seen && s.unresolved > 0 ? CH.sites : STYLE.row);
      if (s.worm >= 0) line(`WORMHOLE > ${chart.systems[s.worm]?.name || 'UNKNOWN'}`, CH.worm);
      line(seen ? `STATION  ${s.station || 'NONE'}` : 'STATION  --', s.station ? STATION_RGB : STYLE.row);
      line('');
    }
    line(chart.news ? `NEWS: ${chart.news}` : 'NEWS: NOTHING YET', STYLE.text);
    if (chart.news && chart.news.length + 6 > iw) y++; // a long item takes no second line: it is cut
    if (note) line(note, CH.bad);
    const ey = box.y + h - 3;
    if (ey > y - 1 && s) {
      const ok = engageRefusal(chart, selected) === null;
      put(x, ey, '> ENGAGE HYPERDRIVE', ok ? STYLE.sel : STYLE.text);
      engage = { x, y: ey, w: Math.min(19, iw), h: 1 };
    }
  } else if (note && h > 3) put(mapLeft, box.y + h - 3, note.slice(0, mapW), CH.bad);

  const foot = 'Arrows select   Enter engage   M or Tab close   Esc back';
  const fy = box.y + h - 2;
  if (fy > box.y + 1) put(box.x + 1 + Math.max(0, (w - 2 - foot.length) >> 1), fy, foot.slice(0, Math.max(0, w - 2)), STYLE.footer);

  return { chart, cols, rows, box, runs, selected, cells, hits, engage };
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
