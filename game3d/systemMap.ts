/** The system map (blueprint A6): the star system seen from above, the star in the middle, +x right and +z down, with
 *  every body, the home moon, the ship and its heading, and the course; a body is selected there and set as the
 *  target T uses. A character panel in the style of uiPanel.ts, painted by its `paintPanel`. Pure: no DOM, no
 *  graphics. Lay out again when the chart, the selection or the grid changes; painting makes nothing. */
import { touch } from './mobile';
import { type Vec3, qRotate, v3 } from './math';
import type { BodyKind } from './system';
import type { SystemFlight } from './systemFlight';
import { SITE_GLYPH, SITE_RGB, type Sites, siteTint } from './sites';
import { STATION_RGB, type Station } from './stations';
import { lookOf } from './stationLook';
import { type MapView, VIEW0, cruiseEta, flyEta, fmtDist, fmtTime, niceScale, zoomK } from './mapView';
import { PULSAR_RANGE, STORM_RANGE, COMET_LONG } from './hazards';
import type { Traffic } from './traffic';
import { type Key, legendKeys } from './chart';
import { Poi } from '../src/sim/galaxy';
import { reached } from './target';
import { type Box, type Painted, type PanelKey, type Rgb, type Run, STYLE, UI } from './uiPanel';

// ------------------------------------------------------------------ the chart: what there is to show

export interface ChartBody {
  readonly name: string; readonly label: string; readonly kind: BodyKind; readonly ring: boolean;
  /** The pilot's name for it (codex.ts), which the map shows in place of the name: absent when there is none. */
  readonly given?: string;
  /** System coordinates, seen from above. */
  readonly x: number; readonly z: number;
  /** From the ship to the datum, whole units, as the target's marker reads. */
  readonly distance: number;
  /** The ship has reached it: no course can be set to it. */
  readonly here: boolean;
}

export interface Chart {
  readonly system: string; readonly star: string;
  readonly bodies: readonly ChartBody[];
  /** The moon of the first body that has one (HELIX: the home moon): the body it goes round, and where it is from that body's centre. */
  readonly moon: { readonly of: number; readonly x: number; readonly z: number } | null;
  /** The ship in system coordinates, the part of its nose's direction seen from above (a nose straight up or down has
   *  none), and the active body. */
  readonly you: { readonly x: number; readonly z: number; readonly hx: number; readonly hz: number; readonly at: number };
  /** The target body, -1 for none. */
  readonly course: number;
  /** The sites known (sites.ts), seen from above: absent or empty where none shows. */
  readonly sites?: readonly ChartSite[];
  /** The system's station (stations.ts), seen from above: absent where none shows. */
  readonly station?: { readonly name: string; readonly x: number; readonly z: number; /** Its type (stations.ts StationType), absent: a depot. */ readonly type?: number; /** The active contract ends here: its words (P14a). */ readonly job?: string };
  /** The ambient ships in range, seen from above (traffic.ts): absent or empty where none shows. */
  readonly traffic?: readonly { readonly x: number; readonly z: number }[];
}

export interface ChartSite { readonly index: number; readonly kind: number; readonly x: number; readonly z: number; readonly glyph: string; readonly dim: boolean; /** The marker's colour when it is not the kind's (a beacon's by its tasks). */ readonly rgb?: readonly [number, number, number] }

const NOSE: Readonly<Vec3> = v3(0, 0, -1);

/** The chart of a flight as it stands. Changes nothing in it. */
export function chartOf(flight: SystemFlight, course: number, given: readonly string[] = [], sites: Sites | null = null, station: Station | null = null, traffic: Traffic | null = null): Chart {
  const { system, rel, active, session } = flight, ship = session.ship, at = ship.pos;
  const nose = qRotate(v3(), ship.q, NOSE);
  const home = system.bodies.findIndex(b => b.moon), moon = home < 0 ? undefined : system.world(home).moon;
  return {
    system: system.name, star: system.starName,
    bodies: system.bodies.map((b, i): ChartBody => ({
      name: b.name, label: b.label, ...(given[i] ? { given: given[i] } : {}), kind: b.kind, ring: b.ring, x: b.pos.x, z: b.pos.z,
      distance: Math.max(0, Math.round(Math.hypot(rel[i].x - at.x, rel[i].y - at.y, rel[i].z - at.z) - b.radius)),
      here: i === active && reached(b.radius, at),
    })),
    moon: moon ? { of: home, x: moon.body.center.x, z: moon.body.center.z } : null,
    you: { x: flight.origin.x + at.x, z: flight.origin.z + at.z, hx: nose.x, hz: nose.z, at: active },
    course,
    sites: !sites ? [] : sites.list.filter((_, i) => sites.shown(i)).map(st => ({
      index: st.index, kind: st.kind, x: st.pos.x, z: st.pos.z, glyph: SITE_GLYPH[st.kind] ?? '?', dim: st.state === 'resolved', ...(st.kind === Poi.Beacon ? { rgb: siteTint(st.kind, st.seed) } : {}),
    })),
    ...(station?.def ? { station: { name: station.def.name, x: station.def.pos.x, z: station.def.pos.z, type: station.def.type } } : {}),
    ...(traffic?.enabled && traffic.used > 0 ? { traffic: trafficSpots(traffic) } : {}),
  };
}

/** The ships in a traffic slot now, in system coordinates (made when the chart is made, not per frame). */
function trafficSpots(t: Traffic): { x: number; z: number }[] {
  const out: { x: number; z: number }[] = [];
  for (let k = 0; k < t.ship.length; k++) if (t.ship[k] >= 0) out.push({ x: t.sys[k].x, z: t.sys[k].z });
  return out;
}

// ------------------------------------------------------------------ layout

/** The largest box; the colours of its own. */
export const MAP = {
  maxWidth: 110, maxHeight: 40, list: 34,
  star: [2.4, 1.8, 0.7], you: [2.2, 2.2, 2.2], course: [0.6, 2.0, 0.9],
  ruler: [1.5, 1.35, 0.5], ring: [0.14, 0.3, 0.38], scale: [0.7, 0.8, 0.9], traffic: [0.62, 0.62, 0.66],
} as const satisfies Record<string, Rgb | number>;
/** A nose with less than this of itself in the plane shows no heading. */
const FLAT = 0.2;

/** A body's colour by kind (the radar's single world colour split by what the world is). */
export const BODY_RGB: Readonly<Record<string, Rgb>> = {
  terran: [0.5, 1.6, 0.9], gas: [1.7, 1.05, 1.8], ice: [0.7, 1.5, 2.3], desert: [2.0, 1.5, 0.5], lava: [2.3, 0.6, 0.35],
};
const bodyRgb = (k: string): Rgb => BODY_RGB[k] ?? BODY_RGB.terran;
/** The hazard sites shown as shaded zones: kind (galaxy.ts Poi) and the reach of its danger, units. */
export const HAZARD_ZONE: Readonly<Record<number, number>> = { [Poi.Pulsar]: PULSAR_RANGE, [Poi.IonStorm]: STORM_RANGE, [Poi.Comet]: COMET_LONG, [Poi.OreBelt]: 20_000, [Poi.Nomads]: 30_000 };
export const ZONE = '░';

export interface Cell { readonly x: number; readonly y: number }
/** What the mouse can be on: a body's mark or name, a list row, or (`body` -1) the set course row. */
export interface MapHit extends Box { readonly body: number }

export interface MapLayout extends Painted {
  readonly chart: Chart;
  readonly cols: number; readonly rows: number;
  readonly selected: number;
  /** The cells (rows from the top) of the star, each body's middle, the moon and the ship. */
  readonly star: Cell; readonly bodies: readonly Cell[]; readonly moon: Cell | null; readonly you: Cell;
  readonly hits: readonly MapHit[];
  /** The view drawn, and the system units one column spans in it. */
  readonly view: MapView; readonly colUnits: number;
  /** The list of bodies is beside the map (up and down move through it). */
  readonly list: boolean;
}

/** The eight ways from a cell, from east round by south: a step, and the mark of a heading that way. */
const WAYS: readonly (readonly [number, number, string])[] = [
  [1, 0, '▶'], [1, 1, '╲'], [0, 1, '▼'], [-1, 1, '╱'], [-1, 0, '◀'], [-1, -1, '╲'], [0, -1, '▲'], [1, -1, '╱'],
];
const wayOf = (x: number, z: number): number => (Math.round(Math.atan2(z, x) / (Math.PI / 4)) + 8) % 8;
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const shade = (c: Rgb, k: number): Rgb => [c[0] * k, c[1] * k, c[2] * k];

export function layoutMap(chart: Chart, selected: number, cols: number, rows: number, view: MapView = VIEW0): MapLayout {
  cols = Math.max(0, Math.floor(cols) || 0); rows = Math.max(0, Math.floor(rows) || 0);
  const n = chart.bodies.length;
  selected = clamp(Math.floor(selected) || 0, 0, n - 1);
  const w = Math.min(cols, MAP.maxWidth);
  const h = Math.min(rows, MAP.maxHeight, Math.floor(UI.maxCells / Math.max(1, w)));
  const box: Box = { x: (cols - w) >> 1, y: (rows - h) >> 1, w, h };
  const showList = w >= 92, listW = showList ? MAP.list : 0;
  const split = box.x + w - 1 - listW; // the column of the divider
  const left = box.x + 1, inner = Math.max(0, (showList ? split : box.x + w - 1) - left);
  // rows from the bottom: border, footer, then the legends (wide) or the selected body's line and the set course row (narrow)
  const full = h >= 20, under = showList ? (full ? 4 : 2) : (h >= 16 ? 4 : 3);
  const top = box.y + 2, mapH = Math.max(0, h - 3 - under);
  const runs: Run[] = [], hits: MapHit[] = [];
  /** A string from a cell of the screen, kept inside the border. */
  const put = (x: number, y: number, text: string, rgb: Rgb): void => {
    const from = Math.max(x, box.x + 1), to = Math.min(x + text.length, box.x + w - 1);
    if (to > from && y > box.y && y < box.y + h - 1) runs.push({ x: from, y, text: text.slice(from - x, to - x), rgb });
  };
  const centred = (y: number, text: string, rgb: Rgb): number => {
    const x = box.x + Math.max(1, (w - text.length) >> 1);
    put(x, y, text, rgb);
    return x;
  };

  // ---- the frame
  if (w >= 2 && h >= 2) {
    const line = '═'.repeat(w - 2);
    runs.push({ x: box.x, y: box.y, text: `╔${line}╗`, rgb: STYLE.border });
    runs.push({ x: box.x, y: box.y + h - 1, text: `╚${line}╝`, rgb: STYLE.border });
    for (let y = box.y + 1; y < box.y + h - 1; y++) {
      runs.push({ x: box.x, y, text: '║', rgb: STYLE.border });
      runs.push({ x: box.x + w - 1, y, text: '║', rgb: STYLE.border });
      if (showList && y < box.y + h - 2) runs.push({ x: split, y, text: '║', rgb: STYLE.border });
    }
  }
  if (h > 2) {
    const t = `SYSTEM MAP: ${chart.system}`;
    put(left + Math.max(0, (inner - t.length) >> 1), box.y + 1, t.slice(0, Math.max(0, inner)), STYLE.title);
  }

  // ---- the scale: the whole system in the room beside the names at the first zoom, the same both ways (a cell is twice as tall as wide)
  let farX = 1, farZ = 1;
  for (const b of chart.bodies) { farX = Math.max(farX, Math.abs(b.x)); farZ = Math.max(farZ, Math.abs(b.z)); }
  for (const t of chart.sites ?? []) { farX = Math.max(farX, Math.abs(t.x)); farZ = Math.max(farZ, Math.abs(t.z)); }
  const halfCols = Math.max(0, (inner - 1) / 2), names = Math.min(18, Math.floor(halfCols * 0.45));
  const fit = Math.max(farX / Math.max(1, halfCols - names), farZ / (2 * Math.max(1, (mapH - 1) / 2 - 1)));
  const colUnits = fit / zoomK(view.zoom);
  const cx = left + (inner - 1) / 2, cy = top + (mapH - 1) / 2;
  const colOf = (x: number): number => cx + (x - view.fx) / colUnits, rowOf = (z: number): number => cy + (z - view.fz) / (2 * colUnits);

  const used = new Uint8Array(inner * mapH);
  const inMap = (x: number, y: number): boolean => x >= left && x < left + inner && y >= top && y < top + mapH;
  const free = (x: number, y: number): boolean => inMap(x, y) && !used[(y - top) * inner + x - left];
  const claim = (x: number, y: number): void => { if (inMap(x, y)) used[(y - top) * inner + x - left] = 1; };
  /** A mark on the map, only where nothing is yet. */
  const mark = (x: number, y: number, text: string, rgb: Rgb): void => {
    for (let i = 0; i < text.length; i++) {
      if (!free(x + i, y)) continue;
      claim(x + i, y); put(x + i, y, text[i], rgb);
    }
  };
  /** A cell for a body: at the first zoom held inside the map. */
  const cellOf = (x: number, z: number, edge: number): Cell => view.zoom === 0
    ? { x: clamp(Math.round(colOf(x)), left + edge, left + inner - 1 - edge), y: clamp(Math.round(rowOf(z)), top, top + mapH - 1) }
    : { x: Math.round(colOf(x)), y: Math.round(rowOf(z)) };

  // the scale bar, first: the largest nice length that is a fifth of the map's width at most
  if (mapH >= 3 && inner >= 12) {
    const s = niceScale(colUnits, Math.max(1, Math.min(12, inner >> 2)));
    if (s.cols >= 2) {
      const y = top + mapH - 1, x = left + 1;
      mark(x, y, `├${'─'.repeat(s.cols - 2)}┤`, MAP.scale);
      mark(x + s.cols + 1, y, fmtDist(s.units), MAP.scale);
    }
  }

  const star: Cell = view.zoom === 0 ? { x: Math.round(cx), y: Math.round(cy) } : { x: Math.round(colOf(0)), y: Math.round(rowOf(0)) };
  mark(star.x, star.y, '★', MAP.star);

  // the bodies, each with room for the selection's brackets; a target marker over the course body
  const wide = chart.bodies.map(b => (b.ring ? 1 : 0));
  const bodies = chart.bodies.map((b, i): Cell => cellOf(b.x, b.z, wide[i] + 1));
  const seen = chart.bodies.map((_, i) => inMap(bodies[i].x - wide[i] - 1, bodies[i].y) && inMap(bodies[i].x + wide[i] + 1, bodies[i].y));
  chart.bodies.forEach((b, i) => {
    const { x, y } = bodies[i], e = wide[i];
    if (!seen[i]) return;
    const rgb = i === selected ? STYLE.sel : i === chart.course ? MAP.course : bodyRgb(b.kind);
    if (i === selected) { mark(x - e - 1, y, '[', STYLE.sel); mark(x + e + 1, y, ']', STYLE.sel); }
    mark(x - e, y, b.ring ? '(●)' : b.kind === 'gas' ? '◉' : '●', rgb);
    if (i === chart.course) mark(x, y - 1, '▼', MAP.course);
    for (let d = -e - 1; d <= e + 1; d++) claim(x + d, y);
    hits.push({ body: i, x: x - e - 1, y, w: 2 * e + 3, h: 1 });
  });

  // the sites known: each kind's glyph where it is (a cell already taken: the next free one beside it)
  const spot = (px: number, pz: number): Cell | null => {
    const x = Math.round(colOf(px)), y = Math.round(rowOf(pz));
    const xx = [0, 1, -1, 2, -2].map(d => x + d).find(d => free(d, y));
    return xx === undefined ? null : { x: xx, y };
  };
  for (const t of chart.sites ?? []) {
    const c = t.rgb ?? SITE_RGB[t.kind] ?? SITE_RGB[10], k = t.dim ? 0.45 : 0.9, at = spot(t.x, t.z);
    if (at) mark(at.x, at.y, t.glyph, shade(c, k));
  }
  // the station: the glyph of its type where it is
  if (chart.station) {
    const at = spot(chart.station.x, chart.station.z), look = lookOf(chart.station.type ?? 0);
    if (at) { mark(at.x, at.y, look.glyph, look.tag); if (chart.station.job) mark(at.x + 1, at.y, '◆', MAP.course); }
  }
  // ambient ships: neutral grey dots
  for (const t of chart.traffic ?? []) {
    const x = Math.round(colOf(t.x)), y = Math.round(rowOf(t.z));
    if (free(x, y)) mark(x, y, '∙', MAP.traffic);
  }

  // the moon: beside its planet, on the side it is on (the next side round if that is taken)
  let moon: Cell | null = null;
  if (chart.moon && seen[chart.moon.of]) {
    const { of } = chart.moon, p = bodies[of], way = wayOf(chart.moon.x, chart.moon.z);
    for (let k = 0; k < 8 && !moon; k++) {
      const [dx, dy] = WAYS[(way + ((k & 1) ? (k + 1) >> 1 : 8 - (k >> 1))) % 8];
      const x = p.x + dx * (wide[of] + 2), y = p.y + dy;
      if (free(x, y)) moon = { x, y };
    }
    if (moon) mark(moon.x, moon.y, '○', STYLE.text);
  }

  // the ship: the free cell nearest to where it is, with room for its heading. At a body, beside it on its side.
  const { you: ship } = chart;
  let wantX = clamp(colOf(ship.x), left, left + inner - 1), wantY = clamp(rowOf(ship.z), top, top + mapH - 1);
  for (let i = 0; i < n; i++) {
    const p = bodies[i];
    if (!seen[i] || Math.abs(wantX - p.x) > wide[i] + 2.5 || Math.abs(wantY - p.y) > 1) continue;
    const dx = ship.x - chart.bodies[i].x, dz = ship.z - chart.bodies[i].z, d = Math.hypot(dx, dz);
    const ux = d > 0 ? dx / d : -1, uz = d > 0 ? dz / d : 0;
    wantX = p.x + ux * (wide[i] + 3); wantY = p.y + uz * 1.6;
    break;
  }
  const heading = Math.hypot(ship.hx, ship.hz) < FLAT ? null : WAYS[wayOf(ship.hx, ship.hz)];
  wantX = Math.round(wantX); wantY = Math.round(wantY);
  let you: Cell = { x: wantX, y: wantY }, best = Infinity;
  for (let y = top; y < top + mapH; y++) {
    for (let x = left; x < left + inner; x++) {
      const off = ((x - wantX) / 2) ** 2 + (y - wantY) ** 2;
      if (off >= best || !free(x, y) || (heading && !free(x + heading[0], y + heading[1]))) continue;
      best = off; you = { x, y };
    }
  }
  mark(you.x, you.y, '@', MAP.you);
  if (heading) mark(you.x + heading[0], you.y + heading[1], heading[2], MAP.you);

  // the names: on the side away from the star, else over, under or on the other side, further out if need be
  chart.bodies.forEach((b, i) => {
    if (!seen[i]) return;
    const text = b.given ?? `${b.name} ${b.label}`, len = text.length, p = bodies[i], e = wide[i];
    const out = b.x < 0 ? -1 : 1;
    const fits = (x: number, y: number): boolean => {
      for (let k = -1; k <= len; k++) {
        const inside = k >= 0 && k < len;
        if (inMap(x + k, y) ? !free(x + k, y) : inside) return false;
      }
      return true;
    };
    const beside = (side: number, gap: number): Cell => ({ x: side > 0 ? p.x + e + 3 + gap : p.x - e - 2 - gap - len, y: p.y });
    let at: Cell | undefined;
    for (let gap = 0; gap <= 6 && !at; gap += 2) {
      const over: Cell[] = [-1, 1].flatMap(dy => [
        { x: p.x - (len >> 1) + out * gap, y: p.y + dy },
        { x: (out > 0 ? p.x - 1 : p.x + 2 - len) + out * gap, y: p.y + dy },
        { x: (out > 0 ? p.x + 2 - len : p.x - 1) - out * gap, y: p.y + dy },
      ]);
      at = [beside(out, gap), ...over, beside(-out, gap)].find(c => fits(c.x, c.y));
    }
    if (!at) return;
    const rgb = i === selected ? STYLE.sel : i === chart.course ? MAP.course : shade(bodyRgb(b.kind), 0.8);
    for (let k = -1; k <= len; k++) claim(at.x + k, at.y);
    put(at.x, at.y, text, rgb);
    hits.push({ body: i, x: at.x, y: at.y, w: len, h: 1 });
  });

  // the lines from the ship: the course (green), and the ruler to the selected body (amber, with its distance and cruise time)
  const line = (to: Cell, rgb: Rgb, label: string): void => {
    const steps = Math.max(Math.abs(to.x - you.x), Math.abs(to.y - you.y));
    if (label && steps >= 3) {
      // the label goes over or under the line, near its middle, where the cells are free
      const spots = [0.5, 0.4, 0.6, 0.3, 0.7].flatMap(f => [-1, 1, 0].flatMap(dy => [0, 1, -1].map(side => ({ x: Math.round(you.x + (to.x - you.x) * f) - (label.length >> 1) + side * ((label.length >> 1) + 2), y: Math.round(you.y + (to.y - you.y) * f) + dy }))));
      const at = spots.find(c => label.split('').every((_, k) => free(c.x + k, c.y)));
      if (at) mark(at.x, at.y, label, rgb);
    }
    for (let k = 1; k < steps; k++) mark(Math.round(you.x + (to.x - you.x) * k / steps), Math.round(you.y + (to.y - you.y) * k / steps), '·', rgb);
  };
  const sel = chart.bodies[selected], course = chart.course >= 0 ? bodies[chart.course] : undefined;
  const ruled = sel && !sel.here ? `${fmtDist(sel.distance)} ~${fmtTime(cruiseEta(sel.distance))}` : '';
  if (course && seen[chart.course]) line(course, MAP.course, selected === chart.course ? ruled : '');
  if (sel && seen[selected] && selected !== chart.course && !sel.here) line(bodies[selected], MAP.ruler, ruled);

  // hazard zones shaded, then the orbit rings, on what is free
  for (const t of chart.sites ?? []) {
    const r = HAZARD_ZONE[t.kind];
    if (!r) continue;
    const px = colOf(t.x), py = rowOf(t.z), rx = Math.max(1.5, r / colUnits), ry = Math.max(0.75, r / (2 * colUnits));
    const c = shade(SITE_RGB[t.kind] ?? SITE_RGB[10], t.dim ? 0.18 : 0.3);
    for (let y = Math.max(top, Math.floor(py - ry)); y <= Math.min(top + mapH - 1, Math.ceil(py + ry)); y++) {
      for (let x = Math.max(left, Math.floor(px - rx)); x <= Math.min(left + inner - 1, Math.ceil(px + rx)); x++) {
        if (((x - px) / rx) ** 2 + ((y - py) / ry) ** 2 <= 1) mark(x, y, ZONE, c);
      }
    }
  }
  if (inner > 4 && mapH > 2) {
    for (const b of chart.bodies) {
      const r = Math.hypot(b.x, b.z), rx = r / colUnits, ry = r / (2 * colUnits);
      if (!(r > 0) || rx > 4 * inner) continue;
      const steps = clamp(Math.round(Math.PI * 2 * Math.max(rx, ry) * 1.2), 24, 600);
      for (let k = 0; k < steps; k++) {
        const a = k / steps * Math.PI * 2;
        mark(Math.round(colOf(0) + Math.cos(a) * rx), Math.round(rowOf(0) + Math.sin(a) * ry), '·', MAP.ring);
      }
    }
  }

  // ---- the legends under the map (wide), or the selected body's line and the set course row (narrow)
  const kinds: readonly Key[] = [
    { glyph: '●', rgb: BODY_RGB.terran, words: ['terran', 'ter'] }, { glyph: '◉', rgb: BODY_RGB.gas, words: ['gas', 'gas'] },
    { glyph: '●', rgb: BODY_RGB.ice, words: ['ice', 'ice'] }, { glyph: '●', rgb: BODY_RGB.desert, words: ['desert', 'des'] },
    { glyph: '●', rgb: BODY_RGB.lava, words: ['lava', 'lav'] }, { glyph: '○', rgb: STYLE.text, words: ['moon', 'mn'] },
  ];
  const marks: readonly Key[] = [
    { glyph: '★', rgb: MAP.star, words: [chart.star.toLowerCase(), 'star'] }, { glyph: '@', rgb: MAP.you, words: ['you', 'you'] },
    { glyph: '▼', rgb: MAP.course, words: ['target', 'tgt'] }, { glyph: lookOf(chart.station?.type ?? 0).glyph, rgb: STATION_RGB, words: ['dock', 'dk'] },
    ...(chart.sites?.length ? [{ glyph: '!', rgb: SITE_RGB[0], words: ['site', 'st'] } as Key, { glyph: ZONE, rgb: shade(SITE_RGB[2], 0.6), words: ['hazard', 'hz'] } as Key] : []),
    { glyph: '∙', rgb: MAP.traffic, words: ['ship', 'shp'] }, { glyph: '·', rgb: MAP.ring, words: ['orbit', 'orb'] },
  ];
  const legend = (y: number, keys: readonly Key[]): void => {
    let x = left + 1;
    for (const part of legendKeys(keys, Math.max(0, inner - 2))) for (const seg of part) { put(x, y, seg.text, seg.rgb); x += seg.text.length + 1; }
  };
  const footY = box.y + h - 2, setY = box.y + h - 3;
  if (showList && full) { legend(box.y + h - 5, kinds); legend(box.y + h - 4, marks); }
  else if (showList) legend(box.y + h - 3, marks);
  else if (h >= 16) legend(box.y + h - 5, marks);

  // ---- the list of bodies (cursor, distance, cruise time), the selected one's figures, the set course row
  const label = !sel ? '' : sel.here ? '[ you are here ]' : selected === chart.course ? '[ course set ]' : '[ set course ]';
  const labelRgb = !sel ? STYLE.text : sel.here ? STYLE.text : selected === chart.course ? MAP.course : STYLE.sel;
  if (showList && h > 6) {
    const x = split + 2, iw = listW - 3;
    let y = box.y + 1;
    const row = (text: string, rgb: Rgb): void => { if (y < setY) put(x, y, text.slice(0, iw), rgb); y++; };
    row(`BODIES${' '.repeat(Math.max(1, iw - 6 - 11))}DIST   FLY`.slice(0, iw), STYLE.title);
    chart.bodies.forEach((b, i) => {
      const name = (b.given ?? b.name).slice(0, iw - 14);
      const tag = `${i === selected ? '>' : ' '}${b.kind === 'gas' ? '◉' : '●'} `;
      const dist = b.here ? 'HERE' : fmtDist(b.distance), eta = b.here ? '' : fmtTime(cruiseEta(b.distance));
      const rgb = i === selected ? STYLE.sel : i === chart.course ? MAP.course : STYLE.row;
      if (y < setY) {
        put(x, y, tag.slice(0, 1), rgb); put(x + 1, y, tag.slice(1, 2), i === selected ? STYLE.sel : bodyRgb(b.kind));
        put(x + 3, y, name, rgb);
        put(x + iw - 12, y, dist.padStart(5), rgb); put(x + iw - 6, y, eta.padStart(6), rgb);
        hits.push({ body: i, x, y, w: iw, h: 1 });
      }
      y++;
    });
    y++;
    if (sel) {
      row(`${sel.given ?? sel.name}`, STYLE.sel);
      row(sel.label, STYLE.row);
      if (!sel.here) {
        row(`DISTANCE  ${fmtDist(sel.distance)} UNITS`, STYLE.row);
        row(`CRUISE    ${fmtTime(cruiseEta(sel.distance))}`, STYLE.row);
        row(`FLYING    ${fmtTime(flyEta(sel.distance))}`, STYLE.text);
      }
    }
    if (chart.station) row(`${lookOf(chart.station.type ?? 0).glyph} ${chart.station.name}`, lookOf(chart.station.type ?? 0).tag);
    if (chart.station?.job) row(`◆ CONTRACT: ${chart.station.job}`, MAP.course);
    if (chart.sites?.length) row(`${chart.sites.length} SITE${chart.sites.length === 1 ? '' : 'S'} KNOWN`, STYLE.text);
    if (chart.traffic?.length) row(`${chart.traffic.length} SHIPS IN RANGE`, MAP.traffic);
    if (sel && setY > box.y + 1) {
      put(x, setY, label.slice(0, iw), labelRgb);
      hits.push({ body: -1, x, y: setY, w: iw, h: 1 });
    }
  } else {
    const infoY = setY - 1;
    if (sel && infoY > box.y + 1) centred(infoY, `${sel.given ?? sel.name}   ${sel.label}   ${fmtDist(sel.distance)}  ~${fmtTime(cruiseEta(sel.distance))}`.slice(0, inner), STYLE.sel);
    if (sel && setY > box.y + 1) {
      centred(setY, label.slice(0, Math.max(0, w - 2)), labelRgb);
      hits.push({ body: -1, x: box.x + 1, y: setY, w: Math.max(0, w - 2), h: 1 });
    }
  }
  if (footY > box.y + 1) {
    const feet = touch.on ? ['Tap a body   OK sets course   + - zoom   BACK', 'Tap a body   OK sets course   BACK', 'OK sets course'] : ['Arrows select   Enter set course   + - zoom   I J K L pan   C centre   0 whole   Tab close   Esc pause',
      'Arrows select   Enter set course   + - zoom   Tab close   Esc pause menu', 'Enter set course   Esc pause menu'];
    const foot = feet.find(f => f.length <= w - 2) ?? feet[2];
    centred(footY, foot.slice(0, Math.max(0, w - 2)), STYLE.footer);
  }

  return { chart, cols, rows, box, runs, selected, star, bodies, moon, you, hits, view, colUnits, list: showList };
}

// ------------------------------------------------------------------ input

export interface MapResult { selected: number; event: 'course' | 'back' | null }

const TOWARDS: Readonly<Record<'left' | 'right' | 'up' | 'down', readonly [number, number]>> = {
  left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1],
};

/** The body that way on the chart: the nearest, with distance off the line counted double; `from` if none is. */
function neighbour(chart: Chart, from: number, [dx, dz]: readonly [number, number]): number {
  const a = chart.bodies[from];
  let best = from, least = Infinity;
  chart.bodies.forEach((b, i) => {
    const along = (b.x - a.x) * dx + (b.z - a.z) * dz;
    if (i === from || along <= 0) return;
    const score = along + 2 * Math.abs((b.x - a.x) * dz - (b.z - a.z) * dx);
    if (score < least) { best = i; least = score; }
  });
  return best;
}

const setCourse = (layout: MapLayout, selected: number): MapResult =>
  ({ selected, event: layout.chart.bodies[selected]?.here === false ? 'course' : null });

export function pressMap(layout: MapLayout, key: PanelKey): MapResult {
  const { selected, chart } = layout;
  if (key === 'back') return { selected, event: 'back' };
  if (key === 'enter') return setCourse(layout, selected);
  if (layout.list && (key === 'up' || key === 'down')) {
    const n = chart.bodies.length;
    return { selected: n > 0 ? (selected + (key === 'down' ? 1 : n - 1)) % n : selected, event: null };
  }
  return { selected: neighbour(chart, selected, TOWARDS[key]), event: null };
}

/** A click at a cell: a body is selected; the selected one again, or the set course row, sets the course. */
export function clickMap(layout: MapLayout, col: number, row: number): MapResult {
  const { selected } = layout;
  const hit = layout.hits.find(h => col >= h.x && col < h.x + h.w && row >= h.y && row < h.y + h.h);
  if (!hit) return { selected, event: null };
  if (hit.body < 0 || hit.body === selected) return setCourse(layout, selected);
  return { selected: hit.body, event: null };
}
