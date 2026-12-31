import { describe, expect, it } from 'vitest';
import { DEAD_DEG, FULL_DEG, SMOOTH_S, Tilt, dead, tiltOf, upInScreen } from './gyro';

/** Orientation angles as the W3C gives them for a phone: upright portrait is beta 90; flat on a table face up is 0, 0. */
/** The phone held so that the world's up appears in the screen's frame as (right, up, out) for a pitch (top edge away) and
 *  a roll (right edge down), as device beta and gamma, for a screen angle. */
function orient(pitch: number, roll: number, angle: number): [number, number] {
  const R = Math.PI / 180, p = pitch * R, r = roll * R;
  let sr = -Math.sin(r) * Math.cos(p), su = Math.cos(r) * Math.cos(p); const so = Math.sin(p);
  const n = Math.hypot(sr, su, so); sr /= n; su /= n;
  const a = angle * R, c = Math.cos(a), s = Math.sin(a);
  const ux = sr * c + su * s, uy = -sr * s + su * c, uz = so / n;
  return [Math.asin(uy) / R, Math.atan2(-ux, uz) / R];
}

describe('gravity in the screen frame', () => {
  it('flat face up: up is out of the screen, for any screen angle', () => {
    for (const a of [0, 90, 180, 270]) { const u = upInScreen(0, 0, a); expect(u.z).toBeCloseTo(1); expect(Math.hypot(u.x, u.y)).toBeCloseTo(0); }
  });
  it('upright in portrait: world up is the screen\'s up', () => { const u = upInScreen(90, 0, 0); expect(u.y).toBeCloseTo(1); expect(u.x).toBeCloseTo(0); });
  it('orient() and upInScreen() agree in every screen angle', () => {
    for (const a of [0, 90, 180, 270]) for (const [p, r] of [[0, 0], [20, 0], [0, 15], [-10, -25], [35, 12]]) {
      const [b, g] = orient(p, r, a), u = upInScreen(b, g, a), n = Math.hypot(-Math.sin(r * Math.PI / 180) * Math.cos(p * Math.PI / 180), Math.cos(r * Math.PI / 180) * Math.cos(p * Math.PI / 180), Math.sin(p * Math.PI / 180));
      expect(u.z).toBeCloseTo(Math.sin(p * Math.PI / 180) / n, 4); expect(u.y).toBeCloseTo(Math.cos(r * Math.PI / 180) * Math.cos(p * Math.PI / 180) / n, 4);
    }
  });
});

describe('tilt reads the same turn of the wrist the same way in every orientation', () => {
  for (const a of [0, 90, 180, 270]) {
    it(`screen angle ${a}`, () => {
      const still = tiltOf(...orient(0, 0, a), a); expect(Math.abs(still.pitch)).toBeLessThan(0.01); expect(Math.abs(still.roll)).toBeLessThan(0.01);
      const up = tiltOf(...orient(20, 0, a), a); expect(up.pitch).toBeCloseTo(20, 1); expect(Math.abs(up.roll)).toBeLessThan(0.1);
      const down = tiltOf(...orient(-20, 0, a), a); expect(down.pitch).toBeCloseTo(-20, 1);
      expect(tiltOf(...orient(0, 20, a), a).roll).toBeCloseTo(20, 1);
      expect(tiltOf(...orient(0, -15, a), a).roll).toBeCloseTo(-15, 1);
    });
  }
});

describe('dead zone', () => {
  it('nothing inside, continuous outside', () => {
    expect(dead(DEAD_DEG * 0.9)).toBe(0); expect(dead(-DEAD_DEG)).toBe(0);
    expect(dead(DEAD_DEG + 1)).toBeCloseTo(1); expect(dead(-DEAD_DEG - 2)).toBeCloseTo(-2);
  });
});

describe('calibration and smoothing', () => {
  const out = { x: 0, y: 0 };
  const A = 90;   // landscape
  const hold = (t: Tilt, roll: number, pitch = 0, secs = 1, sens = 1, inv = false): void => {
    const [b, g] = orient(pitch, roll, A);
    for (let i = 0; i < secs * 60; i++) { t.feed(b, g, A); t.step(1 / 60, sens, inv, out); }
  };
  it('the first reading is the neutral: no steering however the phone is held', () => {
    const t = new Tilt(); hold(t, 30, 25); expect(out.x).toBeCloseTo(0, 3); expect(out.y).toBeCloseTo(0, 3);
  });
  it('a tilt away from the neutral steers that way, a full tilt reaches the rim', () => {
    const t = new Tilt(); hold(t, 10, 0, 0.5);
    hold(t, 10 + DEAD_DEG + FULL_DEG, 0, 1); expect(out.x).toBeCloseTo(1, 1); expect(out.y).toBeCloseTo(0, 1);
    hold(t, 10 - DEAD_DEG - FULL_DEG / 2, 0, 1); expect(out.x).toBeCloseTo(-0.5, 1);
  });
  it('pitch: top edge away is nose up (positive), and invert flips it', () => {
    const t = new Tilt(); hold(t, 0, 0, 0.5); hold(t, 0, DEAD_DEG + FULL_DEG, 1); expect(out.y).toBeCloseTo(1, 1);
    hold(t, 0, DEAD_DEG + FULL_DEG, 1, 1, true); expect(out.y).toBeCloseTo(-1, 1);
  });
  it('sensitivity scales the deflection; the circle is never left', () => {
    const t = new Tilt(); hold(t, 0, 0, 0.5);
    hold(t, DEAD_DEG + FULL_DEG / 2, 0, 1, 2); expect(out.x).toBeCloseTo(1, 1);
    hold(t, 40, 40, 1, 2); expect(Math.hypot(out.x, out.y)).toBeLessThanOrEqual(1.0000001);
  });
  it('a shake inside the dead zone steers nothing', () => {
    const t = new Tilt(); hold(t, 0, 0, 0.5);
    for (let i = 0; i < 120; i++) { const [b, g] = orient(0, i % 2 ? DEAD_DEG * 0.8 : -DEAD_DEG * 0.8, A); t.feed(b, g, A); t.step(1 / 60, 1, false, out); expect(out.x).toBe(0); }
  });
  it('is smoothed: a step in the tilt arrives over about the time constant, not at once', () => {
    const t = new Tilt(); hold(t, 0, 0, 0.5);
    const [b, g] = orient(0, DEAD_DEG + FULL_DEG, A);
    t.feed(b, g, A); t.step(1 / 60, 1, false, out);
    const first = out.x; expect(first).toBeGreaterThan(0); expect(first).toBeLessThan(0.4);
    for (let i = 0; i < Math.ceil(SMOOTH_S * 60 * 5); i++) t.step(1 / 60, 1, false, out);
    expect(out.x).toBeGreaterThan(0.95);
  });
  it('recenter makes the next reading the neutral again', () => {
    const t = new Tilt(); hold(t, 0, 0, 0.5); hold(t, 20, 0, 1); expect(out.x).toBeGreaterThan(0.5);
    t.recenter(); hold(t, 20, 0, 0.1); expect(out.x).toBeCloseTo(0, 3);
  });
  it('null readings (a desktop) and no reading at all give no steering and no error', () => {
    const t = new Tilt(); expect(t.feed(null, null, 0)).toBe(false); t.step(1 / 60, 1, false, out); expect(out).toEqual({ x: 0, y: 0 });
    expect(t.live).toBe(false); expect(t.feed(NaN, 0, 0)).toBe(false);
  });
});
