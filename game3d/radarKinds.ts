/** The radar's vocabulary (blueprint A6 "In flight", M5b F3), pure: one glyph per kind and a colour per group, the
 *  legend line, compact distances, the arrow of a bearing, the rim point of an off-radar target, the forward cone and
 *  the neutral blips that ambient ships (M5b F5) will fill. Nothing here touches cells; navHud.ts paints it. */
import type { Rgb } from './dogCells';
import { type Vec3, v3 } from './math';
import { BEACON_RGB, SITE_GLYPH, beaconKindOf } from './sites';
import { STATION_GLYPH, STATION_RGB } from './stations';

export type Group = 'world' | 'moon' | 'star' | 'station' | 'hazard' | 'danger' | 'salvage' | 'lore' | 'gate' | 'traffic';

/** The colour of each group: hazards red (`danger`: pulsar, nomads) and orange (`hazard`: ion storm, comet), salvage
 *  green, lore violet, wormhole blue, traffic pale cyan (above 1 glows). */
export const GROUP_RGB: Readonly<Record<Group, Rgb>> = {
  world: [0.5, 1.5, 1.3], moon: [0.7, 0.9, 1.4], star: [2.2, 1.9, 0.8], station: STATION_RGB,
  danger: [2.3, 0.45, 0.4], hazard: [2.2, 1.3, 0.4], salvage: [0.6, 1.9, 0.7], lore: [1.7, 0.8, 2.3], gate: [0.5, 0.9, 2.5], traffic: [0.9, 1.5, 1.8],
};
export const GROUP_NAME: Readonly<Record<Group, string>> = {
  world: 'WORLD', moon: 'MOON', star: 'STAR', station: 'DOCK', hazard: 'STORM', danger: 'DANGER', salvage: 'SALVAGE', lore: 'LORE', gate: 'GATE', traffic: 'SHIP',
};
/** Each Poi kind's group (galaxy.ts order: beacon, derelict, pulsar, rogue planet, wormhole, ion storm, ore belt, comet,
 *  nomad fleet, megastructure, quiet signal). The glyph of each stays its own (sites.ts SITE_GLYPH). */
export const SITE_GROUP: readonly Group[] = ['salvage', 'salvage', 'danger', 'lore', 'gate', 'hazard', 'salvage', 'hazard', 'danger', 'lore', 'lore'];
export const siteGroup = (kind: number): Group => SITE_GROUP[kind] ?? 'lore';
export const siteRgb = (kind: number, seed = -1): Rgb => kind === 0 && seed >= 0 ? BEACON_RGB[beaconKindOf(seed)] : GROUP_RGB[siteGroup(kind)];
export const siteGlyph = (kind: number): string => SITE_GLYPH[kind] ?? '?';

export const GLYPH = { world: '●', moon: '○', star: '★', station: STATION_GLYPH, neutral: '∙', target: '◉', ship: '▲', far: '▪' } as const;

// ------------------------------------------------------------------ legend

export interface LegendItem { glyph: string; word: string; group: Group }
const item = (glyph: string, word: string, group: Group): LegendItem => ({ glyph, word, group });
/** Longest first: the legend takes the first whose text fits. */
export const LEGENDS: readonly (readonly LegendItem[])[] = [
  [item(GLYPH.world, 'world', 'world'), item(GLYPH.moon, 'moon', 'moon'), item(GLYPH.station, 'dock', 'station'), item(siteGlyph(2), 'risk', 'danger'),
    item(siteGlyph(1), 'loot', 'salvage'), item(siteGlyph(3), 'lore', 'lore'), item(siteGlyph(4), 'gate', 'gate')],
  [item(GLYPH.world, 'wld', 'world'), item(GLYPH.station, 'dk', 'station'), item(siteGlyph(2), 'rk', 'danger'), item(siteGlyph(1), 'lt', 'salvage'),
    item(siteGlyph(3), 'lr', 'lore'), item(siteGlyph(4), 'gt', 'gate')],
  [item(GLYPH.world, '', 'world'), item(GLYPH.station, '', 'station'), item(siteGlyph(2), '', 'danger'), item(siteGlyph(1), '', 'salvage'),
    item(siteGlyph(3), '', 'lore'), item(siteGlyph(4), '', 'gate')],
];
/** The columns a legend takes: each glyph and word, one space between items. */
export function legendWidth(items: readonly LegendItem[]): number {
  let w = 0;
  for (const i of items) w += 1 + i.word.length + (w ? 1 : 0);
  return w;
}
/** The legend that fits `inner` columns (the shortest, cut to what fits, when none does). */
export function legendFor(inner: number): readonly LegendItem[] {
  for (const l of LEGENDS) if (legendWidth(l) <= inner) return l;
  const s = LEGENDS[LEGENDS.length - 1];
  let n = s.length;
  while (n > 0 && legendWidth(s.slice(0, n)) > inner) n--;
  return s.slice(0, n);
}
/** The legend as plain text (tests, tools). */
export const legendText = (items: readonly LegendItem[]): string => items.map(i => i.glyph + i.word).join(' ');

/** Whether the legend shows: always when chosen on, never when off, and while the player has not toggled it, for the
 *  first `LEGEND_RUNS` sessions (`runs`: the sessions begun, this one counted). */
export type LegendChoice = 'auto' | 'on' | 'off';
export const LEGEND_RUNS = 3;
export const legendShown = (choice: LegendChoice, runs: number): boolean => choice === 'on' || (choice === 'auto' && runs <= LEGEND_RUNS);
export const parseLegend = (v: string | null | undefined): LegendChoice => v === 'on' || v === '1' ? 'on' : v === 'off' || v === '0' ? 'off' : 'auto';

// ------------------------------------------------------------------ scale

export const ZOOM_MIN = -3, ZOOM_MAX = 3;
/** A manual step `zoom` (each step halves or doubles the range) on the automatic range `auto`, on the ladder. */
export function zoomed(auto: number, zoom: number, nice: (x: number) => number): number {
  return zoom === 0 ? auto : nice(auto * 2 ** zoom);
}
export const stepZoom = (zoom: number, by: number): number => Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, zoom + by));

/** A distance in compact figures: `int`, then a tenth after a point when `frac` >= 0, then `unit` ('', k, M, G). */
export interface Compact { int: number; frac: number; unit: string }
const UNITS = ['', 'k', 'M', 'G'];
export function compact(out: Compact, v: number): Compact {
  let x = Math.abs(v);
  if (!(x >= 0) || !Number.isFinite(x)) { out.int = 0; out.frac = -1; out.unit = ''; return out; }
  let u = x >= 1e9 ? 3 : x >= 1e6 ? 2 : x >= 1e3 ? 1 : 0;
  x /= 1000 ** u;
  let int: number, frac = -1;
  if (u === 0) int = Math.round(x);
  else if (x < 10) {
    const t = Math.round(x * 10);
    if (t >= 100) int = 10; else { int = Math.floor(t / 10); frac = t % 10 === 0 ? -1 : t % 10; }
  } else int = Math.round(x);
  if (int >= 1000 && u < 3) { int = 1; frac = -1; u++; }
  out.int = int; out.frac = frac; out.unit = UNITS[u];
  return out;
}
const scratch: Compact = { int: 0, frac: -1, unit: '' };
export function compactText(v: number): string {
  const c = compact(scratch, v);
  return `${c.int}${c.frac >= 0 ? '.' + c.frac : ''}${c.unit}`;
}

// ------------------------------------------------------------------ directions

/** The glyph of an 8-way direction, 0 = up (ahead), turning clockwise. */
export const ARROWS = ['▲', '╱', '▶', '╲', '▼', '╱', '◀', '╲'] as const;
/** The sector (0..7, 0 = up, clockwise) of a direction x to the right, y up the radar. */
export function sectorOf(x: number, y: number): number {
  if (x === 0 && y === 0) return 0;
  return (Math.round(Math.atan2(x, y) / (Math.PI / 4)) + 8) % 8;
}
export const arrowOf = (x: number, y: number): string => ARROWS[sectorOf(x, y)];

/** Where a target at (x right, y ahead, h above) stands from the nose: the arrow's sector on the radar, the angle off the
 *  nose in degrees, and `vert` 1 when it is more than 10 degrees above the ship's plane, -1 below, else 0. */
export interface Bearing { sector: number; deg: number; vert: number }
export function bearingOf(out: Bearing, x: number, y: number, h: number): Bearing {
  const d = Math.hypot(x, y, h);
  out.sector = sectorOf(x, y);
  out.deg = d > 0 ? Math.round(Math.acos(Math.max(-1, Math.min(1, y / d))) * 180 / Math.PI) : 0;
  const el = d > 0 ? Math.asin(Math.max(-1, Math.min(1, h / d))) * 180 / Math.PI : 0;
  out.vert = el > 10 ? 1 : el < -10 ? -1 : 0;
  return out;
}

/** The cell offset on a radar rim `rx` x `ry` toward a direction (x right, y up): where the arrow of an off-radar
 *  target stands. `out.x` is to the right, `out.y` up; a zero direction gives the top. */
export function rimPoint(out: { x: number; y: number }, x: number, y: number, rx: number, ry: number): { x: number; y: number } {
  const d = Math.hypot(x, y);
  if (!(d > 0)) { out.x = 0; out.y = ry; return out; }
  out.x = Math.round(x / d * rx); out.y = Math.round(y / d * ry);
  return out;
}
/** Where a label of `len` columns sits beside an arrow at column `mx`, inside a radar centred at `cx`: toward the centre. */
export const labelAt = (mx: number, cx: number, len: number): number => mx > cx ? mx - 1 - len : mx + 2;

// ------------------------------------------------------------------ the forward cone

/** The cells of the forward cone's two edges, `half` degrees either side of ahead, from the ship out to the rim (the
 *  rim's own cells and the two nearest the ship left out). `dy` is up. */
export function coneCells(rx: number, ry: number, half: number): { dx: Int8Array; dy: Int8Array; left: Uint8Array } {
  const seen = new Set<number>(), dx: number[] = [], dy: number[] = [], left: number[] = [];
  const a = half * Math.PI / 180, steps = 4 * (rx + ry);
  for (const side of [-1, 1]) for (let k = 1; k <= steps; k++) {
    const t = k / steps, x = Math.round(side * Math.sin(a) * t * rx), y = Math.round(Math.cos(a) * t * ry);
    if (y < 2 || y >= ry || (x * x) / (rx * rx) + (y * y) / (ry * ry) > 0.92) continue;
    const key = x * 1000 + y;
    if (!seen.has(key)) { seen.add(key); dx.push(x); dy.push(y); left.push(side < 0 ? 1 : 0); }
  }
  return { dx: Int8Array.from(dx), dy: Int8Array.from(dy), left: Uint8Array.from(left) };
}

// ------------------------------------------------------------------ neutral blips (F5)

/** The most neutral ships the radar shows. */
export const NEUTRAL_CAP = 12;
/** Ambient ships' blips: grey `∙`. F5 sets each frame `count` and `rel[i]` (a ship's centre in the active body's
 *  coordinates, as `NavView.rel` is). Nothing here allocates after the constructor. */
export class Neutrals {
  count = 0;
  readonly rel: Vec3[] = Array.from({ length: NEUTRAL_CAP }, () => v3());
  set(i: number, x: number, y: number, z: number): void {
    if (i < 0 || i >= NEUTRAL_CAP) return;
    const r = this.rel[i]; r.x = x; r.y = y; r.z = z;
    if (i >= this.count) this.count = i + 1;
  }
  clear(): void { this.count = 0; }
}
