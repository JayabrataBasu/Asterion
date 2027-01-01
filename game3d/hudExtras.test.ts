import { Guide, newGuideCtx } from './onboard';
import { newVoyage } from './voyage';
import { describe, expect, it } from 'vitest';
import { CellCanvas } from './dogCells';
import { ROOM } from './dogTypes';
import { newFlightHudInput } from './flightHud';
import { FADE_S, HudExtras, KeyHints, Warnings, hintSpec, wrapWords } from './hudExtras';

const line = (h: KeyHints, mode: 'voyage' | 'free' | 'fight') => h.line(mode);

describe('key hints', () => {
  it('list the keys that exist in each mode, on one line', () => {
    const h = new KeyHints();
    expect(line(h, 'voyage')).toBe('Space fire  Tab map  M chart  T target  Y cruise  F fight  H hide HUD  F1 help  Esc menu');
    expect(line(h, 'free')).toBe('Space fire  Tab map  T target  Y cruise  F fight  H hide HUD  F1 help  Esc menu');
    expect(line(h, 'fight')).toBe('Space fire  T target  F end fight  H hide HUD  F1 help  Esc menu');
  });
  it('fade once their key is used, and are then gone', () => {
    const h = new KeyHints();
    expect(h.use('KeyT')).toBe(true);
    expect(line(h, 'free')).toContain('T target');            // fading, still there
    h.update(FADE_S * 0.5); expect(line(h, 'free')).toContain('T target');
    expect(hintSpec(h, 'free').find(s => s.code === 'KeyT')!.k).toBeCloseTo(0.5, 5);
    h.update(FADE_S); expect(line(h, 'free')).not.toContain('T target');
    expect(line(h, 'free')).toContain('Tab map');
    expect(h.use('KeyT')).toBe(false);                          // already used
  });
  it('a key used in one mode is used in every mode', () => {
    const h = new KeyHints(); h.use('KeyF'); h.update(FADE_S + 1);
    expect(line(h, 'fight')).not.toContain('F end fight'); expect(line(h, 'free')).not.toContain('F fight');
  });
  it('are remembered: what was used is gone at once next time, the rest shows', () => {
    const h = new KeyHints(); h.use('Tab'); h.use('Escape'); h.update(FADE_S + 1);
    const again = new KeyHints(h.usedCodes());
    expect(line(again, 'free')).toBe('Space fire  T target  Y cruise  F fight  H hide HUD  F1 help');
    expect(again.usedCodes().sort()).toEqual(['Escape', 'Tab']);
  });
  it('ignore keys that have no hint, and reset brings them all back', () => {
    const h = new KeyHints();
    expect(h.use('KeyQ')).toBe(false);
    h.use('KeyT'); h.update(FADE_S + 1); h.reset();
    expect(line(h, 'free')).toContain('T target'); expect(h.usedCodes()).toEqual([]);
  });
});

describe('warnings', () => {
  const input = (over: Partial<ReturnType<typeof newFlightHudInput>>) => Object.assign(newFlightHudInput(), { hullMax: 100, hull: 100, fuelMax: 100, fuel: 100 }, over);
  const texts = (w: Warnings) => w.list.map(x => `${x.text}|${x.level}`);
  it('say nothing while all is well, and in free flight (no hull, no fuel)', () => {
    const w = new Warnings(); w.update(input({})); expect(w.list).toEqual([]);
    w.update(newFlightHudInput()); expect(w.list).toEqual([]);
  });
  it('name low and critical hull and fuel in words, then the colour level', () => {
    const w = new Warnings();
    w.update(input({ hull: 45 })); expect(texts(w)).toEqual(['LOW HULL|low']);
    w.update(input({ hull: 20, fuel: 25 })); expect(texts(w)).toEqual(['CRITICAL HULL|critical', 'LOW FUEL|low']);
    w.update(input({ fuel: 5 })); expect(texts(w)).toEqual(['CRITICAL FUEL|critical']);
  });
  it('say when a jump is charging, with the seconds left', () => {
    const w = new Warnings();
    w.update(input({ charge: 4.2 })); expect(texts(w)).toEqual(['JUMP CHARGING 5s|low']);
    w.update(input({ charge: 0.1 })); expect(texts(w)).toEqual(['JUMP CHARGING 1s|low']);
  });
  it('keep the same list object while nothing changes (no per-frame allocation)', () => {
    const w = new Warnings(), i = input({ hull: 20 });
    w.update(i); const a = w.list; w.update(i); expect(w.list).toBe(a);
  });
});

describe('painting', () => {
  const rowText = (c: CellCanvas, y: number) => { let s = ''; for (let x = 0; x < c.cols; x++) s += c.at(x, y)?.glyph ?? '.'; return s; };
  it('puts the hints at the top centre, solid, and fits them to a narrow screen', () => {
    const e = new HudExtras(), c = new CellCanvas();
    c.begin(160, 45); e.paint(c, 'free', 11);
    const t = rowText(c, 44).replace(/\./g, ' ').trim().replace(/\s+/g, ' ');
    expect(t).toBe('Space fire Tab map T target Y cruise F fight H hide HUD F1 help Esc menu');
    const first = rowText(c, 44).search(/\S/), last = rowText(c, 44).trimEnd().length;
    expect(Math.abs((first + last) / 2 - 80)).toBeLessThan(4);                  // centred
    c.begin(40, 20); e.paint(c, 'voyage', 5);
    expect(rowText(c, 19).replace(/\./g, ' ').trim().length).toBeLessThanOrEqual(40);
    expect(rowText(c, 19)).toContain('Tab map');
  });
  it('puts the warnings in one line above the status block, and no hints when they are off', () => {
    const e = new HudExtras(), c = new CellCanvas();
    e.showHints = false;
    Object.assign(e.input, { hullMax: 100, hull: 20, fuelMax: 100, fuel: 100, charge: 2 });
    c.begin(160, 45); e.paint(c, 'voyage', 11);
    expect(rowText(c, 11).replace(/\./g, ' ').trim()).toBe('CRITICAL HULL  JUMP CHARGING 2s');
    expect(rowText(c, 44).replace(/\./g, '').trim()).toBe('');
  });
  it('cuts a long warning with an ellipsis before the radar and the approach panel, and keeps it whole where nothing stands', () => {
    const e = new HudExtras(), c = new CellCanvas(), name = 'THE VERY LONG NAMED STATION OF THE FAR OUTER REACHES - E TO DOCK';
    e.showHints = false; e.input.alert = name; e.input.alertLevel = 'low';
    c.begin(100, 45); e.paint(c, 'voyage', 11, false, { cols: 40, rows: 20 });
    const spaced = (y: number) => { let r = ''; for (let x = 0; x < c.cols; x++) r += c.at(x, y)?.glyph ?? ' '; return r; };
    const t = spaced(11).trim();
    expect(t.length).toBeLessThanOrEqual(100 - 41 - 2);
    expect(t.endsWith('...')).toBe(true);
    expect(rowText(c, 11).slice(100 - 41)).not.toMatch(/[A-Z]/);
    c.begin(100, 45); e.paint(c, 'voyage', 25, false, { cols: 40, rows: 20 });   // above the radar's rows: the whole line
    expect(rowText(c, 25).replace(/\./g, ' ').trim()).toBe(name);
    c.begin(100, 45); e.paint(c, 'voyage', 11, false, { cols: 40, rows: 20 }, { x: 30, y: 0, w: 45, h: 12 });   // a panel over the row
    expect(rowText(c, 11).slice(29)).not.toMatch(/[A-Z]/);
  });
  it('keeps the warnings but hides the rest when the HUD is hidden, at the corner', () => {
    const e = new HudExtras(), c = new CellCanvas();
    e.visible = false;
    Object.assign(e.input, { hullMax: 100, hull: 20 });
    c.begin(160, 45); e.paint(c, 'voyage', 11);
    expect(rowText(c, 0).replace(/\./g, ' ').trim()).toBe('CRITICAL HULL');
    expect(rowText(c, 44).replace(/\./g, '').trim()).toBe('');
  });
  it('writes nothing in the middle of a full-screen panel (hidden)', () => {
    const e = new HudExtras(), c = new CellCanvas();
    c.begin(160, 45); e.paint(c, 'free', 11, true); expect(c.count(4 /* Role.Hud */)).toBe(0);
  });
  it('stays well inside the cell room', () => {
    const e = new HudExtras(), c = new CellCanvas();
    Object.assign(e.input, { hullMax: 100, hull: 20, fuelMax: 100, fuel: 5, charge: 2 });
    c.begin(160, 45); e.paint(c, 'voyage', 11);
    expect(c.count(4)).toBeLessThan(250); expect(250).toBeLessThan(ROOM.cells / 8);
  });
  it('costs under 0.5 ms a frame', () => {
    const e = new HudExtras(), c = new CellCanvas();
    Object.assign(e.input, { hullMax: 100, hull: 20, fuelMax: 100, fuel: 5, charge: 2 });
    e.hints.use('KeyT');
    const t0 = performance.now();
    for (let n = 0; n < 2000; n++) { c.begin(240, 67); e.update(1 / 60); e.paint(c, 'voyage', 11); }
    expect((performance.now() - t0) / 2000).toBeLessThan(0.5);
  });
});

describe('the first-hour guide lines', () => {
  const rowText = (c: CellCanvas, y: number) => { let s = ''; for (let x = 0; x < c.cols; x++) s += c.at(x, y)?.glyph ?? '.'; return s.replace(/\./g, ' ').trim().replace(/\s+/g, ' '); };
  const withGuide = (): HudExtras => {
    const e = new HudExtras(), g = new Guide(), v = newVoyage(1), c = newGuideCtx();
    g.refresh(v, c); e.guide = g; return e;
  };
  it('are drawn in a Voyage only: Free flight and the dogfight show none', () => {
    for (const mode of ['free', 'fight'] as const) {
      const e = withGuide(), c = new CellCanvas(); c.begin(160, 45); e.paint(c, mode, 11);
      for (let y = 0; y < 44; y++) expect(rowText(c, y)).toBe('');
    }
    const e = withGuide(), c = new CellCanvas(); c.begin(160, 45); e.paint(c, 'voyage', 11);
    expect(rowText(c, 41)).toMatch(/^NEXT /);   // the TOP lane's first row (bannerLanes.ts SLOT)
  });
  it('wrap to two rows on a narrow screen and are not drawn when the HUD is hidden, the guide off or the screen tiny', () => {
    const e = withGuide(), c = new CellCanvas(); c.begin(60, 30); e.paint(c, 'voyage', 6);
    expect(rowText(c, 26)).toMatch(/^NEXT /); expect(rowText(c, 25).length).toBeGreaterThan(0);
    e.visible = false; c.begin(60, 30); e.paint(c, 'voyage', 6); expect(rowText(c, 26)).toBe('');
    e.visible = true; e.guide!.setOff(true); c.begin(60, 30); e.paint(c, 'voyage', 6); expect(rowText(c, 26)).toBe('');
    const t = withGuide(); c.begin(60, 10); t.paint(c, 'voyage', 3); expect(rowText(c, 5)).toBe('');
  });
  it('wrapWords cuts at spaces and ends in dots when it must', () => {
    expect(wrapWords('ONE TWO THREE FOUR', 9, 3)).toEqual(['ONE TWO', 'THREE', 'FOUR']);
    expect(wrapWords('ONE TWO THREE FOUR', 9, 2)).toEqual(['ONE TWO', 'THREE...']);
  });
});
