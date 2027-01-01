/** What a finished scan shows (blueprint A8 "scan card", M4 D2): a corner panel in the panels' style with the world drawn
 *  in characters (a small shaded disc by kind and colour, bands for a gas giant, a ring where the body has one), its
 *  catalogue name, temperature, radius, composition, the data it gave and the system's survey; and one or two lines at
 *  the top centre (the toast, the news of a system fully surveyed). The disc is made once per scan (cold path); the
 *  painter makes nothing. Pure: cells only, no graphics. */
import { COLOUR, type CellCanvas, Pri, type Rgb, Role } from './dogCells';
import { FLAGS, MARGIN, border } from './flightHud';
import type { ScanReport } from './scan';
import { STYLE } from './uiPanel';
import { FAR_LOOK } from './bodyLook';
import { SITE_GLYPH, SITE_RGB } from './sites';
import { BannerLanes, Lane, Prio, Src } from './bannerLanes';

/** Seconds the card stays, the last second fading; the toast and the news. */
export const CARD_S = 9, FADE_S = 1, TOAST_S = 5, NEWS_S = 9, RADIO_S = 6;
export const DISC_RX = 9, DISC_RY = 4;
/** The card's inner picture: wide enough for a ring round the disc. */
export const PIC_W = 25, PIC_H = 2 * DISC_RY + 1;
/** Text columns of the card (inside the box, 2 cells in from each side). */
export const TEXT_W = 26;
export const CARD_W = TEXT_W + 4;

/** The disc's cells, offsets from its centre (dy up). */
export interface Disc { n: number; dx: Int8Array; dy: Int8Array; glyph: string[]; rgb: Rgb[] }

function hash(a: number, b: number, c: number): number {
  let h = Math.imul(a | 0, 0x27d4eb2f) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

const GAS_A: Rgb = [0.95, 0.66, 0.38], GAS_B: Rgb = [0.62, 0.38, 0.22], RING_RGB: Rgb = [0.85, 0.65, 0.4];
const OCEAN: Rgb = [0.12, 0.3, 0.8], LAND: Rgb = [0.2, 0.62, 0.28];

/** The picture of a site: its glyph at the middle of rings of dots, as a signal is drawn (`site`: its Poi kind). */
export function siteDisc(site: number, glyphOf?: string, rgbOf?: Rgb): Disc {
  const dx: number[] = [], dy: number[] = [], glyph: string[] = [], rgb: Rgb[] = [];
  const c = rgbOf ?? SITE_RGB[site] ?? SITE_RGB[10], g = glyphOf ?? SITE_GLYPH[site] ?? '?';
  for (let y = DISC_RY; y >= -DISC_RY; y--) for (let x = -DISC_RX; x <= DISC_RX; x++) {
    const r = Math.hypot(x / DISC_RX, y / DISC_RY);
    if (x === 0 && y === 0) { dx.push(0); dy.push(0); glyph.push(g); rgb.push(c); continue; }
    const band = r * 3;
    if (r > 1.0001 || Math.abs(band - Math.round(band)) > 0.18 || Math.round(band) === 0) continue;
    const k = 1.1 - 0.3 * Math.round(band);
    dx.push(x); dy.push(y); glyph.push('·'); rgb.push([c[0] * k * 0.6, c[1] * k * 0.6, c[2] * k * 0.6]);
  }
  return { n: dx.length, dx: Int8Array.from(dx), dy: Int8Array.from(dy), glyph, rgb };
}

/** The picture of a world: shading from the upper left, texture by kind. */
export function discOf(kind: ScanReport['kind'], ring: boolean, seed: number, site = -1): Disc {
  if (kind === 'site') return siteDisc(site);
  const dx: number[] = [], dy: number[] = [], glyph: string[] = [], rgb: Rgb[] = [];
  const put = (x: number, y: number, g: string, c: Rgb, k: number): void => { dx.push(x); dy.push(y); glyph.push(g); rgb.push([c[0] * k, c[1] * k, c[2] * k]); };
  const base = FAR_LOOK[kind].col, s1 = hash(seed, 1, 7) * 6.28, s2 = hash(seed, 2, 7) * 6.28;
  const RINGX = 11, RINGY = 2.4;
  const ringAt = (x: number, y: number): boolean => {
    const f = (x / RINGX) ** 2 + (y / RINGY) ** 2;
    return f <= 1 && f >= 0.55;
  };
  for (let y = DISC_RY; y >= -DISC_RY; y--) for (let x = -RINGX; x <= RINGX; x++) {
    const nx = x / DISC_RX, ny = y / DISC_RY, r2 = nx * nx + ny * ny, inside = r2 <= 1.0001;
    // a ring: its back half (above the disc's middle) is hidden by the disc, its front half (below) is over it
    const onRing = ring && ringAt(x, y) && (!inside || y < 0);
    if (onRing) { put(x, y, y < 0 ? '=' : '-', RING_RGB, 0.9); continue; }
    if (!inside) continue;
    const z = Math.sqrt(Math.max(0, 1 - r2)), lum = Math.max(0, -0.5 * nx + 0.5 * ny + 0.7 * z), k = 0.3 + 1.4 * lum;
    const n = hash(x + 40, y + 40, seed);
    if (kind === 'gas') {
      const band = Math.sin(ny * 5.5 + s1) + 0.5 * Math.sin(ny * 13 + s2);
      put(x, y, band > 0.4 ? '=' : band > -0.5 ? '-' : '≈', band > 0 ? GAS_A : GAS_B, k);
    } else if (kind === 'terran') {
      const land = Math.sin(nx * 3.2 + s1) + Math.cos(ny * 4 + s2) + (n - 0.5) * 1.2 > 0.5;
      put(x, y, land ? '#' : '≈', land ? LAND : OCEAN, k * (land ? 1.1 : 1));
    } else if (kind === 'ice') {
      put(x, y, n > 0.78 ? '*' : n > 0.35 ? ':' : '.', base, k * 1.1);
    } else if (kind === 'desert') {
      put(x, y, n > 0.7 ? ':' : n > 0.3 ? '.' : ',', [0.95, 0.62, 0.34], k);
    } else if (kind === 'lava') {
      const crack = n > 0.82;
      put(x, y, crack ? '~' : n > 0.4 ? '%' : '#', crack ? [2.2, 0.8, 0.2] : [0.5, 0.22, 0.14], crack ? 1 : k);
    } else {
      put(x, y, n > 0.9 ? 'o' : n > 0.45 ? '.' : ':', [0.62, 0.6, 0.57], k);   // a moon: grey, pitted
    }
  }
  return { n: dx.length, dx: Int8Array.from(dx), dy: Int8Array.from(dy), glyph, rgb };
}

/** Words wrapped to `width` columns (no word cut unless longer than a line). */
export function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const w of text.split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + w.length > width) { out.push(line); line = w; } else line = line ? line + ' ' + w : w;
  }
  if (line) out.push(line);
  return out.map(l => l.length > width ? l.slice(0, width) : l);
}

const clip = (s: string, n: number): string => s.length > n ? s.slice(0, n) : s;

/** The card's lines of text, top to bottom: name, body, then temperature, radius, composition, data and survey. */
export function cardLines(r: ScanReport): string[] {
  const out = [clip(r.name, TEXT_W), clip(r.body, TEXT_W)];
  if (r.kind === 'site') {
    out.push('SITE OF INTEREST', `+${r.value} DATA   SURVEY ${Math.round(r.survey * 100)}%`);
    return out;
  }
  out.push(`TEMPERATURE ${r.temp} K`, `RADIUS ${r.km.toLocaleString('en-US')} KM`, ...wrap(r.comp, TEXT_W));
  out.push(`+${r.value} DATA   SURVEY ${Math.round(r.survey * 100)}%`);
  return out;
}

/** The double-line box of the cluster blocks (flightHud.ts paintBox), at columns x to x + w - 1 and rows y to y + h - 1. */
function box(canvas: CellCanvas, x: number, y: number, w: number, h: number): void {
  const b = border, P = Pri.Hud, R = Role.Hud, top = y + h - 1;
  canvas.put(x, top, '╔', P, R, b, 1, 0, FLAGS); canvas.put(x + w - 1, top, '╗', P, R, b, 1, 0, FLAGS);
  canvas.put(x, y, '╚', P, R, b, 1, 0, FLAGS); canvas.put(x + w - 1, y, '╝', P, R, b, 1, 0, FLAGS);
  for (let i = 1; i < w - 1; i++) { canvas.put(x + i, top, '═', P, R, b, 1, 0, FLAGS); canvas.put(x + i, y, '═', P, R, b, 1, 0, FLAGS); }
  for (let j = 1; j < h - 1; j++) { canvas.put(x, y + j, '║', P, R, b, 1, 0, FLAGS); canvas.put(x + w - 1, y + j, '║', P, R, b, 1, 0, FLAGS); }
}

export class ScanDisplay {
  /** P15a: the banner lanes (bannerLanes.ts): the toast, the news and the radio line share the NEWS lane, one at a time. */
  lanes: BannerLanes | null = null;
  private report: ScanReport | null = null;
  private disc: Disc | null = null;
  private lines: string[] = [];
  private age = 0;
  private toastText = ''; private toastAge = 0;
  /** P12b phone: the cluster's height below which free lines go (0: the desktop's places) and the band between block and radar (cell x, width). */
  below = 0; bandX = 0; bandW = 0; roomW = 0;
  /** P12b phone: the card goes under the radar (rows) and clear of the menu buttons (columns). */
  dropY = 0; dropX = 0;
  private newsText = ''; private newsAge = 0;
  private radioText = ''; private radioAge = RADIO_S;

  get showing(): boolean { return this.report !== null; }
  get card(): ScanReport | null { return this.report; }
  get cardText(): readonly string[] { return this.lines; }
  get toast(): string { return this.toastAge < TOAST_S ? this.toastText : ''; }
  get news(): string { return this.newsAge < NEWS_S ? this.newsText : ''; }

  /** A scan has finished: the card, and the toast under the hints. */
  show(r: ScanReport): void {
    this.report = r; this.age = 0;
    this.disc = r.rgb ? siteDisc(r.site, undefined, r.rgb as Rgb) : discOf(r.kind, r.ring, r.seed, r.site);
    this.lines = cardLines(r);
    this.toastText = `SCANNED ${r.name}   +${r.value} DATA   SURVEY ${Math.round(r.survey * 100)}%`; this.toastAge = 0;
  }
  /** A surface find collected (surfaceSignals.ts): a card in the scan card's frame, `lines` of text after the name and the
   *  body, a picture of rings round `glyph`, and the toast. */
  showFind(name: string, body: string, lines: readonly string[], glyph: string, rgb: Rgb, toast: string): void {
    this.report = { name, body, kind: 'site', site: -1, ring: false, seed: 0, value: 0, temp: 0, comp: '', km: 0, survey: 0, fully: false };
    this.age = 0; this.disc = siteDisc(-1, glyph, rgb);
    this.lines = [clip(name, TEXT_W), clip(body, TEXT_W), ...lines.flatMap(l => wrap(l, TEXT_W))];
    this.toastText = toast; this.toastAge = 0;
  }
  announce(text: string): void { this.newsText = text; this.newsAge = 0; }
  /** The news line goes now (a fight started: "LAUNCHED FROM ..." and the like are stale). */
  dismissNews(): void { this.newsAge = NEWS_S; this.lanes?.drop(Src.News); }
  /** A ship's radio line (trafficRadio.ts): a third, dim line under the toast and the news, for RADIO_S seconds. */
  radio(text: string): void { this.radioText = text; this.radioAge = 0; }
  /** Any of the toast, the news or the radio line is up (the phone holds the tips and the radio back for one another, P14a). */
  get busy(): boolean { return this.toastAge < TOAST_S || this.newsAge < NEWS_S || this.radioAge < RADIO_S; }
  get radioLine(): string { return this.radioAge < RADIO_S ? this.radioText : ''; }
  clear(): void {
    this.report = null; this.disc = null; this.toastAge = TOAST_S; this.newsAge = NEWS_S; this.radioAge = RADIO_S;
    const l = this.lanes; if (l) { l.drop(Src.Toast); l.drop(Src.News); l.drop(Src.Radio); }
  }

  update(dt: number): void {
    if (this.report) { this.age += dt; if (this.age >= CARD_S) { this.report = null; this.disc = null; } }
    if (this.toastAge < TOAST_S) this.toastAge += dt;
    if (this.newsAge < NEWS_S) this.newsAge += dt;
    if (this.radioAge < RADIO_S) this.radioAge += dt;
    const l = this.lanes;   // the claims: a scan's toast first, then the news, the radio last
    if (l) {
      if (this.toastAge < TOAST_S && this.toastText) l.post(Lane.News, Src.Toast, Prio.Arrival, TOAST_S - this.toastAge); else l.drop(Src.Toast);
      if (this.newsAge < NEWS_S && this.newsText) l.post(Lane.News, Src.News, Prio.Objective, NEWS_S - this.newsAge); else l.drop(Src.News);
      if (this.radioAge < RADIO_S) l.post(Lane.News, Src.Radio, Prio.Tip, RADIO_S - this.radioAge); else l.drop(Src.Radio);
    }
  }

  /** The card height in cells, box included. */
  get rows(): number { return this.lines.length + PIC_H + 3; }

  /** The card in the top right corner and the lines at the top centre. `navRows`: the navigation cluster's height at the
   *  bottom right, which the card keeps clear of (the card is left out when the screen has no room). */
  paint(canvas: CellCanvas, navRows: number): void {
    const P = Pri.Hud, R = Role.Hud, { cols, rows } = canvas;
    // the one line of the NEWS lane under the key hints (row rows - 2): the toast, the news or the radio, whichever holds the lane;
    // on a phone (P12b) in the band between the block and the radar, or below them when too wide for it
    const L = this.lanes, who = L ? L.owner(Lane.News) : -1, tb = this.below > 0;
    const radio = who === Src.Radio || (!L && !this.toast && !this.news);
    let t = who === Src.Toast || (!L && this.toast) ? this.toast : who === Src.News || (!L && this.news) ? this.news : radio ? this.radioLine : '';
    if (t) {
      const room = tb ? Math.max(0, this.roomW - 2) : cols - 2;
      let inBand = tb && this.bandW >= 24 && t.length <= this.bandW;
      if (radio) t = '~ ' + t;
      if (rows >= 6 && (tb || t.length <= room)) {
        if (t.length > room) t = t.slice(0, Math.max(0, room - 3)) + '...';
        const y = tb && !inBand ? rows - this.below - 2 : rows - 2;
        const x0 = inBand ? this.bandX + ((this.bandW - t.length) >> 1) : tb ? Math.max(2, Math.min((cols - t.length) >> 1, this.roomW - t.length)) : (cols - t.length) >> 1;
        const k = radio ? 0.72 * Math.min(1, (RADIO_S - this.radioAge) / 1.0) : 1;
        canvas.text(x0, y, t, P, R, radio ? STYLE.row : who === Src.Toast || (!L && this.toast) ? COLOUR.hudSel : STYLE.sel, k, FLAGS);
        for (let j = -1; j <= t.length; j++) canvas.gap(x0 + j, y, P, R, FLAGS);
      }
    }
    const r = this.report, d = this.disc;
    if (!r || !d) return;
    // the picture too where there is room for it; else the text alone (a larger UI SIZE leaves fewer rows)
    const w = CARD_W, pic = rows >= this.rows + 2 + navRows, h = pic ? this.rows : this.lines.length + 2;
    if (cols < w + 2 + MARGIN || rows < h + 2 + navRows) return;
    const k = Math.min(1, (CARD_S - this.age) / FADE_S), x0 = cols - w - MARGIN - this.dropX, y0 = rows - h - this.dropY;   // the corner, a column in from the edge
    box(canvas, x0, y0, w, h);
    if (pic) { // the picture, centred over the text
      const cx = x0 + (w >> 1), cy = y0 + h - 2 - DISC_RY;
      for (let i = 0; i < d.n; i++) {
        canvas.put(cx + d.dx[i], cy + d.dy[i], d.glyph[i], P, R, d.rgb[i], k, 0, FLAGS);
      }
    }
    // the lines, from the top
    let y = y0 + h - 2 - (pic ? 1 + PIC_H : 0);
    for (let i = 0; i < this.lines.length; i++, y--) {
      const rgb = i === 0 ? STYLE.title : i === 1 ? STYLE.sel : STYLE.row;
      canvas.text(x0 + 2, y, this.lines[i], P, R, rgb, k, FLAGS);
    }
    // every empty cell inside is a solid gap, so nothing of the world shows through
    for (let y = 1; y < h - 1; y++) for (let x = x0 + 1; x < x0 + w - 1; x++) canvas.gap(x, y0 + y, P, R, FLAGS);
  }
}
