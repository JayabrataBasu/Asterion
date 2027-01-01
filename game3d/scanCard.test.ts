import { BannerLanes } from './bannerLanes';
import { describe, expect, it } from 'vitest';
import { CellCanvas } from './dogCells';
import type { ScanReport } from './scan';
import { CARD_S, CARD_W, DISC_RX, DISC_RY, PIC_H, RADIO_S, ScanDisplay, TEXT_W, TOAST_S, cardLines, discOf, wrap } from './scanCard';

const report = (over: Partial<ScanReport> = {}): ScanReport => ({
  name: 'HELIX-417 [AB42]', body: 'HELIX I TERRAN', kind: 'terran', site: -1, ring: false, seed: 7, value: 45, temp: 288,
  comp: 'N2 78% O2 21% AR 1%  OCEANS', km: 4940, survey: 0.25, fully: false, ...over,
});
const rowText = (c: CellCanvas, y: number): string => { let s = ''; for (let x = 0; x < c.cols; x++) s += c.at(x, y)?.glyph ?? ' '; return s; };
const screen = (c: CellCanvas): string => { const o: string[] = []; for (let y = c.rows - 1; y >= 0; y--) o.push(rowText(c, y)); return o.join('\n'); };

describe('the world in characters', () => {
  it('draws every kind inside its box, lit from the upper left, the same each time', () => {
    for (const kind of ['terran', 'gas', 'ice', 'desert', 'lava', 'moon'] as const) {
      const d = discOf(kind, false, 5), e = discOf(kind, false, 5);
      expect(d.glyph).toEqual(e.glyph);
      expect(d.n).toBeGreaterThan(40);
      for (let i = 0; i < d.n; i++) {
        expect(Math.abs(d.dx[i])).toBeLessThanOrEqual(DISC_RX); expect(Math.abs(d.dy[i])).toBeLessThanOrEqual(DISC_RY);
        for (const c of d.rgb[i]) expect(c).toBeGreaterThanOrEqual(0);
      }
      const lum = (left: boolean): number => { let t = 0; for (let i = 0; i < d.n; i++) if (left === d.dx[i] < 0) t += d.rgb[i][0] + d.rgb[i][1] + d.rgb[i][2]; return t; };
      expect(lum(true), kind).toBeGreaterThan(lum(false));
    }
  });
  it('gives a gas giant bands and a ringed world a ring wider than the disc', () => {
    const gas = discOf('gas', false, 3);
    const rows = new Set<string>();
    for (let i = 0; i < gas.n; i++) if (gas.dx[i] === 0) rows.add(gas.glyph[i]);
    expect(rows.size).toBeGreaterThan(1);
    const plain = discOf('terran', false, 3), ringed = discOf('terran', true, 3);
    expect(ringed.n).toBeGreaterThan(plain.n);
    expect(Math.max(...ringed.dx)).toBeGreaterThan(DISC_RX);
    expect(Math.max(...plain.dx)).toBeLessThanOrEqual(DISC_RX);
  });
  it('uses only characters the atlas has', async () => {
    const { CHARSET } = await import('../src/gfx/atlas');
    for (const kind of ['terran', 'gas', 'ice', 'desert', 'lava', 'moon'] as const) for (const g of discOf(kind, true, 9).glyph) expect(CHARSET).toContain(g);
  });
});

describe('the card', () => {
  it('wraps words to the width', () => {
    expect(wrap('N2 78% O2 21% AR 1%  OCEANS', 14)).toEqual(['N2 78% O2 21%', 'AR 1% OCEANS']);
    for (const l of wrap('H2 82% HE 15% CH4 2%  STORMS', TEXT_W)) expect(l.length).toBeLessThanOrEqual(TEXT_W);
    expect(wrap('A'.repeat(40), 10)).toEqual(['A'.repeat(10)]);
  });
  it('says name, body, temperature, radius, composition, data and survey', () => {
    const l = cardLines(report());
    expect(l[0]).toBe('HELIX-417 [AB42]'); expect(l[1]).toBe('HELIX I TERRAN');
    expect(l.join('\n')).toContain('TEMPERATURE 288 K'); expect(l.join('\n')).toContain('RADIUS 4,940 KM');
    expect(l.join('\n')).toContain('OCEANS'); expect(l.at(-1)).toBe('+45 DATA   SURVEY 25%');
    for (const x of cardLines(report({ name: 'N'.repeat(50) }))) expect(x.length).toBeLessThanOrEqual(TEXT_W);
  });
  it('paints in the top right corner and a toast at the top centre, then goes after its seconds', () => {
    const d = new ScanDisplay(), c = new CellCanvas();
    d.show(report());
    c.begin(160, 60); d.paint(c, 18);
    const t = screen(c);
    expect(t).toContain('HELIX-417 [AB42]'); expect(t).toContain('TEMPERATURE 288 K'); expect(t).toContain('SCANNED HELIX-417 [AB42]   +45 DATA   SURVEY 25%');
    expect(c.at(160 - CARD_W - 1, 59)?.glyph).toBe('╔'); expect(c.at(158, 59)?.glyph).toBe('╗');
    expect(c.at(160 - CARD_W - 1, 59 - d.rows + 1)?.glyph).toBe('╚');
    expect(d.rows).toBe(d.cardText.length + PIC_H + 3);
    for (let i = 0; i < 100; i++) d.update(0.1);
    c.begin(160, 60); d.paint(c, 18);
    expect(screen(c).trim()).toBe(''); expect(d.showing).toBe(false);
    expect(CARD_S).toBeGreaterThan(3);
  });
  it('keeps clear of the cluster: left out where the screen has no room', () => {
    const d = new ScanDisplay(); d.show(report());
    const c = new CellCanvas(); c.begin(160, 27); d.paint(c, 18);
    expect(screen(c)).not.toContain('TEMPERATURE');
    expect(screen(c)).toContain('SCANNED HELIX-417');   // the toast has no such need
    c.begin(160, 30); d.paint(c, 18);
    expect(screen(c)).toContain('TEMPERATURE');          // a larger UI SIZE: the text alone, without the picture
    c.begin(31, 60); d.paint(c, 18);
    expect(screen(c)).not.toContain('TEMPERATURE');
  });
  it('announces a system fully surveyed after the toast: the NEWS lane shows one line at a time', () => {
    const d = new ScanDisplay(), L = new BannerLanes(); d.lanes = L; d.show(report({ fully: true, survey: 1 })); d.announce('HELIX FULLY SURVEYED'); d.update(0);
    const c = new CellCanvas(); c.begin(160, 60); d.paint(c, 18);
    expect(rowText(c, 58)).toContain('SCANNED'); expect(rowText(c, 57)).not.toContain('FULLY');
    L.update(TOAST_S + 0.1); d.update(TOAST_S + 0.1); c.begin(160, 60); d.paint(c, 18);
    expect(rowText(c, 58)).toContain('HELIX FULLY SURVEYED'); expect(rowText(c, 58)).not.toContain('SCANNED');
    d.clear(); c.begin(160, 60); d.paint(c, 18);
    expect(screen(c).trim()).toBe('');
  });
  it('fits the room beside the other blocks of the screen', () => {
    const d = new ScanDisplay(); d.show(report({ kind: 'gas', ring: true, comp: 'H2 82% HE 15% CH4 2%  STORMS' }));
    const c = new CellCanvas(); c.begin(160, 60); d.paint(c, 18);
    expect(d.rows).toBeLessThanOrEqual(22);
  });
});

describe('a site\'s card', () => {
  it('shows the site\'s name, value and survey, with its glyph in the picture', () => {
    const r = report({ kind: 'site', site: 10, body: 'QUIET SIGNAL', value: 60, temp: 0, comp: '', km: 0 });
    expect(cardLines(r)).toEqual(['HELIX-417 [AB42]', 'QUIET SIGNAL', 'SITE OF INTEREST', '+60 DATA   SURVEY 25%']);
    const d = discOf('site', false, 1, 10);
    expect(d.glyph).toContain('?');
    const c = new CellCanvas(); c.begin(100, 40);
    const s = new ScanDisplay(); s.show(r); s.paint(c, 12);
    expect(screen(c)).toContain('QUIET SIGNAL');
  });
});

describe('the radio line (M6 I2)', () => {
  it('shares the NEWS lane: dim, on its own after the news, for RADIO_S seconds', () => {
    const d = new ScanDisplay(), L = new BannerLanes(), c = new CellCanvas(); d.lanes = L; d.announce('NEWS LINE'); d.radio('HAULER ASH-H1002: LANTERN DEPOT, REQUESTING SLOT');
    expect(d.radioLine).toContain('REQUESTING SLOT');
    d.update(0);
    const row = (y: number): string => { let s = ''; for (let x = 0; x < 200; x++) s += c.at(x, y)?.glyph ?? ' '; return s; };
    c.begin(200, 60); d.paint(c, 10); c.finish();
    expect(row(60 - 2)).toContain('NEWS LINE'); expect(row(60 - 2)).not.toContain('REQUESTING SLOT'); expect(row(60 - 4)).not.toContain('REQUESTING');
    L.update(RADIO_S + 0.1); d.update(RADIO_S + 0.1); expect(d.radioLine).toBe('');   // the waiting radio line ran out behind the news
    c.begin(200, 60); d.paint(c, 10); c.finish(); expect(row(60 - 2)).toContain('NEWS LINE');
    d.radio('SECOND CALL'); d.dismissNews(); L.update(0); d.update(0);
    c.begin(200, 60); d.paint(c, 10); c.finish(); expect(row(60 - 2)).toContain('~ SECOND CALL');
  });
});
