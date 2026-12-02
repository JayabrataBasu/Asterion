/** The system map (blueprint A6): the star system seen from above, the star in the middle, +x right and +z down, with
 *  every body, the home moon, the ship and its heading, and the course; a body is selected there and set as the
 *  target T uses. A character panel in the style of uiPanel.ts, painted by its `paintPanel`. Pure: no DOM, no
 *  graphics. Lay out again when the chart, the selection or the grid changes; painting makes nothing. */
import { type Vec3, qRotate, v3 } from './math';
import type { BodyKind } from './system';
import type { SystemFlight } from './systemFlight';
import { SITE_GLYPH, SITE_RGB, type Sites } from './sites';
import { STATION_GLYPH, STATION_RGB, type Station } from './stations';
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
  readonly station?: { readonly name: string; readonly x: number; readonly z: number };
}

export interface ChartSite { readonly index: number; readonly kind: number; readonly x: number; readonly z: number; readonly glyph: string; readonly dim: boolean }

const NOSE: Readonly<Vec3> = v3(0, 0, -1);

/** The chart of a flight as it stands. Changes nothing in it. */
export function chartOf(flight: SystemFlight, course: number, given: readonly string[] = [], sites: Sites | null = null, station: Station | null = null): Chart {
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
      index: st.index, kind: st.kind, x: st.pos.x, z: st.pos.z, glyph: SITE_GLYPH[st.kind] ?? '?', dim: st.state === 'resolved',
    })),
    ...(station?.def ? { station: { name: station.def.name, x: station.def.pos.x, z: station.def.pos.z } } : {}),
  };
}

// ------------------------------------------------------------------ layout

/** The largest box; the cells kept beside the system for the names; the colours of its own. */
export const MAP = {
  maxWidth: 96, maxHeight: 40, names: 23,
  star: [2.4, 1.8, 0.7], you: [2.2, 2.2, 2.2], course: [0.6, 2.0, 0.9],
} as const;
/** A nose with less than this of itself in the plane shows no heading. */
const FLAT = 0.2;

export interface Cell { readonly x: number; readonly y: number }
/** What the mouse can be on: a body's mark or name, or (`body` -1) the set course row. */
export interface MapHit extends Box { readonly body: number }

export interface MapLayout extends Painted {
  readonly chart: Chart;
  readonly cols: number; readonly rows: number;
  readonly selected: number;
  /** The cells (rows from the top) of the star, each body's middle, the moon and the ship. */
  readonly star: Cell; readonly bodies: readonly Cell[]; readonly moon: Cell | null; readonly you: Cell;
  readonly hits: readonly MapHit[];
}

/** The eight ways from a cell, from east round by south: a step, and the mark of a heading that way. */
const WAYS: readonly (readonly [number, number, string])[] = [
  [1, 0, '▶'], [1, 1, '╲'], [0, 1, '▼'], [-1, 1, '╱'], [-1, 0, '◀'], [-1, -1, '╲'], [0, -1, '▲'], [1, -1, '╱'],
];
const wayOf = (x: number, z: number): number => (Math.round(Math.atan2(z, x) / (Math.PI / 4)) + 8) % 8;
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

export function layoutMap(chart: Chart, selected: number, cols: number, rows: number): MapLayout {
  cols = Math.max(0, Math.floor(cols) || 0); rows = Math.max(0, Math.floor(rows) || 0);
  const n = chart.bodies.length;
  selected = clamp(Math.floor(selected) || 0, 0, n - 1);
  const w = Math.min(cols, MAP.maxWidth);
  const most = Math.min(rows, MAP.maxHeight, Math.floor(UI.maxCells / Math.max(1, w)));
  // border, title, (blank), map, legend, name, set course, footer, border
  const mapTop = most >= 28 ? 3 : 2, under = 5;
  const inner = Math.max(0, w - 2);

  // the system, scaled to the room beside the names: the same scale both ways (a cell is twice as tall as wide)
  let farX = 1, farZ = 1;
  for (const b of chart.bodies) { farX = Math.max(farX, Math.abs(b.x)); farZ = Math.max(farZ, Math.abs(b.z)); }
  for (const t of chart.sites ?? []) { farX = Math.max(farX, Math.abs(t.x)); farZ = Math.max(farZ, Math.abs(t.z)); }
  const half = Math.max(0, (inner - 1) / 2), across = Math.max(half - MAP.names, half * 0.4);
  const perRow = Math.max(0, Math.min((most - mapTop - under - 1) / 2 / farZ, across / (2 * farX)));
  const mapH = Math.max(0, Math.min(most - mapTop - under, 2 * Math.ceil(farZ * perRow) + 3));
  const h = Math.min(most, mapTop + mapH + under);
  const box: Box = { x: (cols - w) >> 1, y: (rows - h) >> 1, w, h };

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
  const sep = box.y + h - under;
  if (w >= 2 && h >= 2) {
    const line = '═'.repeat(w - 2), bar = h > under + 1;
    runs.push({ x: box.x, y: box.y, text: `╔${line}╗`, rgb: STYLE.border });
    runs.push({ x: box.x, y: box.y + h - 1, text: `╚${line}╝`, rgb: STYLE.border });
    for (let y = box.y + 1; y < box.y + h - 1; y++) {
      const joint = bar && y === sep;
      runs.push({ x: box.x, y, text: joint ? '╠' : '║', rgb: STYLE.border });
      runs.push({ x: box.x + w - 1, y, text: joint ? '╣' : '║', rgb: STYLE.border });
    }
    if (bar) {
      const legend = ` ★ ${chart.star.toLowerCase()}   ○ moon   @▶ you   ··· course${chart.sites?.length ? '   ! ? sites' : ''}${chart.station ? `   ${STATION_GLYPH} station` : ''} `.slice(0, Math.max(0, w - 4));
      const lead = (w - 2 - legend.length) >> 1;
      put(box.x + 1, sep, '═'.repeat(lead), STYLE.border);
      put(box.x + 1 + lead, sep, legend, STYLE.footer);
      put(box.x + 1 + lead + legend.length, sep, '═'.repeat(w - 2 - lead - legend.length), STYLE.border);
    }
  }
  if (h > 2) centred(box.y + 1, `SYSTEM MAP: ${chart.system}`.slice(0, inner), STYLE.title);

  // ---- the map
  const top = box.y + mapTop, left = box.x + 1;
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
  const cx = box.x + (w - 1) / 2, cy = top + (mapH - 1) / 2, perCol = 2 * perRow;
  const colOf = (x: number): number => cx + x * perCol, rowOf = (z: number): number => cy + z * perRow;

  const star: Cell = { x: Math.round(cx), y: Math.round(cy) };
  mark(star.x, star.y, '★', MAP.star);

  // the bodies, each with room for the selection's brackets
  const wide = chart.bodies.map(b => (b.ring ? 1 : 0));
  const bodies = chart.bodies.map((b, i): Cell => {
    const edge = wide[i] + 1;
    return {
      x: clamp(Math.round(colOf(b.x)), left + edge, left + inner - 1 - edge),
      y: clamp(Math.round(rowOf(b.z)), top, top + mapH - 1),
    };
  });
  chart.bodies.forEach((b, i) => {
    const { x, y } = bodies[i], e = wide[i];
    const rgb = i === selected ? STYLE.sel : i === chart.course ? MAP.course : STYLE.row;
    if (i === selected) { mark(x - e - 1, y, '[', STYLE.sel); mark(x + e + 1, y, ']', STYLE.sel); }
    mark(x - e, y, b.ring ? '(●)' : b.kind === 'gas' ? '◉' : '●', rgb);
    for (let d = -e - 1; d <= e + 1; d++) claim(x + d, y);
    hits.push({ body: i, x: x - e - 1, y, w: 2 * e + 3, h: 1 });
  });

  // the sites known: each kind's glyph where it is (a cell already taken: the next free one beside it)
  for (const t of chart.sites ?? []) {
    const x = clamp(Math.round(colOf(t.x)), left, left + inner - 1), y = clamp(Math.round(rowOf(t.z)), top, top + mapH - 1);
    const c = SITE_RGB[t.kind] ?? SITE_RGB[10], k = t.dim ? 0.45 : 0.9, rgb: Rgb = [c[0] * k, c[1] * k, c[2] * k];
    const at = [0, 1, -1, 2, -2].map(d => x + d).find(xx => free(xx, y));
    if (at !== undefined) mark(at, y, t.glyph, rgb);
  }

  // the station: its glyph where it is (a cell taken: the next free one beside it)
  if (chart.station) {
    const x = clamp(Math.round(colOf(chart.station.x)), left, left + inner - 1), y = clamp(Math.round(rowOf(chart.station.z)), top, top + mapH - 1);
    const at = [0, 1, -1, 2, -2].map(d => x + d).find(xx => free(xx, y));
    if (at !== undefined) mark(at, y, STATION_GLYPH, STATION_RGB);
  }

  // the moon: beside its planet, on the side it is on (the next side round if that is taken)
  let moon: Cell | null = null;
  if (chart.moon) {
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
    if (Math.abs(wantX - p.x) > wide[i] + 2.5 || Math.abs(wantY - p.y) > 1) continue;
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
    const rgb = i === selected ? STYLE.sel : i === chart.course ? MAP.course : STYLE.row;
    for (let k = -1; k <= len; k++) claim(at.x + k, at.y);
    put(at.x, at.y, text, rgb);
    hits.push({ body: i, x: at.x, y: at.y, w: len, h: 1 });
  });

  // the course: dots from the ship to the body, past whatever is in the way
  const to = chart.course >= 0 ? bodies[chart.course] : undefined;
  if (to) {
    const steps = Math.max(Math.abs(to.x - you.x), Math.abs(to.y - you.y));
    for (let k = 1; k < steps; k++) {
      mark(Math.round(you.x + (to.x - you.x) * k / steps), Math.round(you.y + (to.y - you.y) * k / steps), '·', MAP.course);
    }
  }

  // ---- the selected body, the set course row and the footer
  const at = chart.bodies[selected], infoY = sep + 1, setY = sep + 2, footY = sep + 3;
  if (at && infoY > box.y + 1) centred(infoY, `${at.given ?? at.name}   ${at.label}   distance ${at.distance}`.slice(0, inner), STYLE.sel);
  if (at && setY > box.y + 1) {
    const label = at.here ? '[ you are here ]' : selected === chart.course ? '[ course set ]' : '[ set course ]';
    centred(setY, label.slice(0, inner), at.here ? STYLE.text : selected === chart.course ? MAP.course : STYLE.sel);
    hits.push({ body: -1, x: box.x + 1, y: setY, w: inner, h: 1 });
  }
  if (footY > box.y + 1) {
    const full = 'Arrows or WASD select   Enter set course   Tab close   Esc pause menu';
    centred(footY, (full.length <= inner ? full : 'Enter set course   Esc pause menu').slice(0, inner), STYLE.footer);
  }

  return { chart, cols, rows, box, runs, selected, star, bodies, moon, you, hits };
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
