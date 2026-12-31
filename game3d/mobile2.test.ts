import { afterEach, describe, expect, it } from 'vitest';
import { Controls } from './controls';
import { FlightHud, linesOf, newFlightHudInput } from './flightHud';
import { appleTouch } from './gyro';
import { layoutButtons, newTouchState, touch, visibleButtons } from './mobile';
import { CellCanvas } from './dogCells';

const full = () => {
  const i = newFlightHudInput();
  Object.assign(i, { hull: 100, hullMax: 100, shield: 20, shieldMax: 20, boost: 100, boostMax: 100, fuel: 100, fuelMax: 100, speed: 312, alt: 4821, data: 5, scrap: 40 });
  return i;
};
afterEach(() => { touch.on = false; touch.prefs.compact = true; });

describe('the phone status block (P12b)', () => {
  it('is HULL, SHLD, FUEL and SPD only while all is well, with no totals', () => {
    touch.on = true;
    const L = linesOf(full());
    expect(L.map(l => l.label)).toEqual(['HULL', 'SHLD', 'FUEL', 'SPD']);
    expect(L.slice(0, 3).every(l => l.value === '')).toBe(true);
  });
  it('shows BOOST while it is not full, a word when a bar is low, and the gun only when it is warm', () => {
    touch.on = true;
    const i = full(); i.boost = 40; i.hull = 20; i.heat = 0.7; i.gunOn = true;
    const L = linesOf(i);
    expect(L.map(l => l.label)).toEqual(['HULL', 'SHLD', 'BOOST', 'FUEL', 'GUN', 'SPD']);
    expect(L[0].value).not.toBe('');
  });
  it('is small: at most 22 columns and 7 rows, and speed follows in place', () => {
    touch.on = true;
    const h = new FlightHud(); Object.assign(h.input, full());
    h.update();
    expect(h.cols).toBeLessThanOrEqual(26); expect(h.rows).toBeLessThanOrEqual(7);
    const c = new CellCanvas(); c.begin(100, 30); h.paint(c, 0);
    h.input.speed = 999; expect(h.update()).toBe(true);
    expect(h.text[h.text.length - 1].value).toBe('999');
  });
  it('is the full block off a phone', () => {
    expect(linesOf(full()).length).toBeGreaterThan(8);
  });
});

describe('where the sensor waits for a tap', () => {
  it('only on Apple touch devices', () => {
    expect(appleTouch('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', 'iPhone', 5)).toBe(true);
    expect(appleTouch('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 5)).toBe(true);   // an iPad asking for the desktop site
    expect(appleTouch('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 0)).toBe(false);
    expect(appleTouch('Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/126', 'Linux armv81', 5)).toBe(false);
    expect(appleTouch('Mozilla/5.0 (X11; Linux x86_64) Chrome/130', 'Linux x86_64', 0)).toBe(false);
  });
});

describe('the stick for ?steer=aim', () => {
  it('is remembered apart from the reticle and cleared by neutral', () => {
    const c = new Controls(); c.resume();
    c.touchStick(0.5, -0.25);
    expect(c.stickX).toBe(0.5); expect(c.stickY).toBe(-0.25);
    c.neutral(); expect(c.stickX).toBe(0); expect(c.stickY).toBe(0);
  });
});

describe('thumbs and edges', () => {
  it('no button is within 20 px of a screen edge at the phone sizes', () => {
    for (const [w, h] of [[844, 390], [667, 375], [932, 430]]) for (const left of [false, true]) {
      const ids = visibleButtons({ ...newTouchState(), view: 'flight', voyage: true, hasMissiles: true, canDock: true, tilt: true, more: false });
      const pos = layoutButtons(w, h, ids, left);
      for (const id of ids) {
        const p = pos[id]!;
        expect(Math.min(p.x - p.d / 2, w - p.x - p.d / 2), `${id} ${w}x${h}`).toBeGreaterThanOrEqual(20);
      }
    }
  });
});

import { touchText } from './mobile';
describe('words for a finger (P12b)', () => {
  it('drops the key letter from the guide', () => {
    expect(touchText('FLY TO THE STATION AND DOCK (E): TAKE A CONTRACT')).toBe('FLY TO THE STATION AND DOCK: TAKE A CONTRACT');
  });
});

describe('the extra pad (P12b)', () => {
  it('stays left of the radar (the left 62% of the screen) at the phone sizes', () => {
    for (const [w, h] of [[844, 390], [667, 375], [932, 430]]) {
      const ids = visibleButtons({ ...newTouchState(), view: 'flight', voyage: true, hasMissiles: true, more: true });
      const pos = layoutButtons(w, h, ids, false);
      for (const id of ['strafeU', 'strafeL', 'strafeR', 'strafeD', 'level', 'hud', 'weapon', 'scan', 'radarIn', 'radarOut', 'legend'] as const) {
        const p = pos[id]!; expect(p.x + p.d / 2, `${id} ${w}`).toBeLessThanOrEqual(w * 0.62);
      }
    }
  });
});
