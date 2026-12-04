import { describe, expect, it } from 'vitest';
import { VIEW0, ZOOM_MAX, cruiseEta, fmtDist, fmtTime, flyEta, mapKeyOf, niceScale, stepView, zoomK, FLY_SPEED } from './mapView';

describe('travel figures', () => {
  it('cruise: a body hop of 370k is about 30 s (F1), more distance more time, nothing for no distance', () => {
    expect(cruiseEta(370_000)).toBeGreaterThan(28); expect(cruiseEta(370_000)).toBeLessThan(33);
    expect(cruiseEta(700_000)).toBeGreaterThan(cruiseEta(370_000));
    expect(cruiseEta(0)).toBe(0);
  });
  it('flying at the travel pace top speed (Wren 118 x 1.75)', () => {
    expect(FLY_SPEED).toBeCloseTo(206.5, 0);
    expect(flyEta(20_650)).toBeCloseTo(100, 0);
    expect(flyEta(-5)).toBe(0);
  });
  it('formats times and distances compactly', () => {
    expect(fmtTime(0)).toBe('0s'); expect(fmtTime(29.6)).toBe('30s'); expect(fmtTime(65)).toBe('1m05'); expect(fmtTime(180)).toBe('3m');
    expect(fmtTime(1e9)).toBe('99m+'); expect(fmtTime(NaN)).toBe('-');
    expect(fmtDist(850)).toBe('850'); expect(fmtDist(1400)).toBe('1.4k'); expect(fmtDist(370_000)).toBe('370k'); expect(fmtDist(1_240_000)).toBe('1.2M');
    expect(fmtDist(-3)).toBe('0');
  });
});

describe('the scale bar', () => {
  it('is 1, 2 or 5 x 10^n units, at most the room, and as long as that allows', () => {
    for (const upc of [100, 1234, 5000, 9999, 20_000, 33_333]) for (const room of [6, 10, 20, 40]) {
      const s = niceScale(upc, room);
      expect(s.cols).toBeLessThanOrEqual(room);
      expect(s.cols).toBeGreaterThanOrEqual(1);
      const m = s.units / Math.pow(10, Math.floor(Math.log10(s.units)));
      expect([1, 2, 5]).toContain(Math.round(m * 100) / 100);
      expect(s.units).toBeLessThanOrEqual(upc * room + 1e-6);
      expect(s.units * 2).toBeGreaterThan(upc * room * 0.5); // never far shorter than the room
    }
  });
  it('is nothing for no room or no scale', () => {
    expect(niceScale(0, 10).cols).toBe(0); expect(niceScale(100, 0).cols).toBe(0);
  });
});

describe('zoom and pan', () => {
  const sel = { x: 100, z: -50 };
  it('keys', () => {
    expect(mapKeyOf('Equal')).toEqual({ t: 'zoom', dir: 1 }); expect(mapKeyOf('NumpadAdd')).toEqual({ t: 'zoom', dir: 1 });
    expect(mapKeyOf('Minus')).toEqual({ t: 'zoom', dir: -1 }); expect(mapKeyOf('NumpadSubtract')).toEqual({ t: 'zoom', dir: -1 });
    expect(mapKeyOf('KeyI')).toEqual({ t: 'pan', dx: 0, dz: -1 }); expect(mapKeyOf('KeyK')).toEqual({ t: 'pan', dx: 0, dz: 1 });
    expect(mapKeyOf('KeyJ')).toEqual({ t: 'pan', dx: -1, dz: 0 }); expect(mapKeyOf('KeyL')).toEqual({ t: 'pan', dx: 1, dz: 0 });
    expect(mapKeyOf('KeyC')).toEqual({ t: 'focus' }); expect(mapKeyOf('Digit0')).toEqual({ t: 'reset' });
    for (const c of ['ArrowUp', 'KeyW', 'Enter', 'Escape', 'Tab', 'KeyM']) expect(mapKeyOf(c), c).toBeNull();
  });
  it('zooms in on the selected body from the whole view, and out to the whole view', () => {
    let v = stepView(VIEW0, { t: 'zoom', dir: 1 }, 1000, sel);
    expect(v).toEqual({ zoom: 1, fx: 100, fz: -50 });
    v = stepView(v, { t: 'zoom', dir: 1 }, 1000, { x: 7, z: 7 });
    expect(v).toEqual({ zoom: 2, fx: 100, fz: -50 });
    v = stepView(v, { t: 'zoom', dir: -1 }, 1000, sel); expect(v.zoom).toBe(1);
    expect(stepView(v, { t: 'zoom', dir: -1 }, 1000, sel)).toBe(VIEW0);
    expect(stepView(VIEW0, { t: 'zoom', dir: -1 }, 1000, sel)).toBe(VIEW0);
  });
  it('stops at the largest zoom', () => {
    let v = VIEW0;
    for (let i = 0; i < ZOOM_MAX + 5; i++) v = stepView(v, { t: 'zoom', dir: 1 }, 10, sel);
    expect(v.zoom).toBe(ZOOM_MAX);
    expect(zoomK(0)).toBe(1); expect(zoomK(2)).toBeCloseTo(2.25);
  });
  it('pans a set number of columns when zoomed, not when showing the whole system; C centres, 0 resets', () => {
    expect(stepView(VIEW0, { t: 'pan', dx: 1, dz: 0 }, 1000, sel)).toBe(VIEW0);
    const z = stepView(VIEW0, { t: 'zoom', dir: 1 }, 1000, sel);
    const p = stepView(z, { t: 'pan', dx: 1, dz: -1 }, 1000, sel);
    expect(p.fx).toBe(100 + 8000); expect(p.fz).toBe(-50 - 8000);
    expect(stepView(p, { t: 'focus' }, 1000, sel)).toEqual({ zoom: 1, fx: 100, fz: -50 });
    expect(stepView(p, { t: 'reset' }, 1000, sel)).toBe(VIEW0);
  });
});
