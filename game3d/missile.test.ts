import { describe, expect, it } from 'vitest';
import { Lock, blastDamage, coneScore, missileSpeed, steer } from './missile';
import { MISSILE } from './weaponTable';
import { v3 } from './math';

describe('lock cone', () => {
  it('a target on the nose is in, one far off is out, one behind or too far is out', () => {
    expect(coneScore(0, 0, -1, 0, 0, -1000, 50, 0.17, 3500)).toBeCloseTo(1);
    expect(coneScore(0, 0, -1, 500, 0, -1000, 50, 0.17, 3500)).toBe(-2);
    expect(coneScore(0, 0, -1, 0, 0, 1000, 50, 0.17, 3500)).toBe(-2);
    expect(coneScore(0, 0, -1, 0, 0, -4000, 50, 0.17, 3500)).toBe(-2);
  });
  it('the edge is at the half angle, wider for a big near target', () => {
    const d = 1000, a = 0.17;
    expect(coneScore(0, 0, -1, Math.sin(a * 0.9) * d, 0, -Math.cos(a * 0.9) * d, 1, a, 3500)).toBeGreaterThan(0);
    expect(coneScore(0, 0, -1, Math.sin(a * 1.2) * d, 0, -Math.cos(a * 1.2) * d, 1, a, 3500)).toBe(-2);
    expect(coneScore(0, 0, -1, Math.sin(a * 1.2) * d, 0, -Math.cos(a * 1.2) * d, 400, a, 3500)).toBeGreaterThan(0);
  });
  it('a nearer-the-crosshair target scores higher', () => {
    expect(coneScore(0, 0, -1, 10, 0, -1000, 20, 0.17, 3500)).toBeGreaterThan(coneScore(0, 0, -1, 100, 0, -1000, 20, 0.17, 3500));
  });
});

describe('lock build-up', () => {
  it('locks after the lock time, not before', () => {
    const l = new Lock();
    for (let i = 0; i < 9; i++) l.step(0.1, true, 1, 2, 0, 0, 0, 1.0);
    expect(l.state).toBe(1); expect(l.gained).toBe(0);
    for (let i = 0; i < 3; i++) l.step(0.1, true, 1, 2, 0, 0, 0, 1.0);
    expect(l.state).toBe(2); expect(l.gained).toBe(1); expect(l.progress).toBe(1);
  });
  it('a faster lock time locks sooner', () => {
    const a = new Lock(), b = new Lock();
    for (let i = 0; i < 7; i++) { a.step(0.1, true, 0, 0, 0, 0, 0, 1.0); b.step(0.1, true, 0, 0, 0, 0, 0, 0.6); }
    expect(a.state).toBe(1); expect(b.state).toBe(2);
  });
  it('a lost target is kept for the grace time and then dropped; a new target starts again', () => {
    const l = new Lock();
    for (let i = 0; i < 12; i++) l.step(0.1, true, 1, 2, 0, 0, 0, 1.0);
    l.step(MISSILE.grace * 0.5, false, -1, -1, 0, 0, 0, 1.0); expect(l.state).toBe(2);
    l.step(MISSILE.grace, false, -1, -1, 0, 0, 0, 1.0); expect(l.state).toBe(0);
    for (let i = 0; i < 12; i++) l.step(0.1, true, 1, 2, 0, 0, 0, 1.0);
    l.step(0.1, true, 3, 4, 0, 0, 0, 1.0); expect(l.state).toBe(1); expect(l.progress).toBeCloseTo(0.1);
  });
});

describe('guidance step', () => {
  const o = v3();
  it('keeps its speed and turns no more than the limit', () => {
    steer(v3(1, 0, 0), v3(0, 1, 0), 0.2, 500, o);
    expect(Math.hypot(o.x, o.y, o.z)).toBeCloseTo(500);
    expect(Math.acos(o.x / 500)).toBeCloseTo(0.2, 5);
    expect(o.z).toBeCloseTo(0);
  });
  it('points at the target once within the limit', () => {
    steer(v3(1, 0, 0), v3(10, 1, 0), 0.5, 100, o);
    expect(o.x / 100).toBeCloseTo(10 / Math.hypot(10, 1)); expect(o.y / 100).toBeCloseTo(1 / Math.hypot(10, 1));
  });
  it('a curve closes on a target to the side: it hits it in time', () => {
    let px = 0, py = 0, pz = 0; const v = v3(1, 0, 0); let vx = 1, vy = 0, vz = 0, t = 0, best = 1e9;
    for (; t < 5; t += 0.02) {
      steer(v3(vx, vy, vz), v3(800 - px, 600 - py, -pz), MISSILE.turn * 0.02, missileSpeed(t), v); vx = v.x; vy = v.y; vz = v.z;
      px += vx * 0.02; py += vy * 0.02; pz += vz * 0.02;
      best = Math.min(best, Math.hypot(800 - px, 600 - py, pz));
    }
    expect(best).toBeLessThan(40);
  });
  it('a target dead behind still turns it', () => {
    steer(v3(1, 0, 0), v3(-1, 0, 0), 0.3, 100, o);
    expect(Math.hypot(o.x, o.y, o.z)).toBeCloseTo(100); expect(o.x / 100).toBeCloseTo(Math.cos(0.3));
  });
  it('speed climbs from launch to the best', () => {
    expect(missileSpeed(0)).toBe(MISSILE.v0); expect(missileSpeed(MISSILE.climb * 2)).toBe(MISSILE.vMax); expect(missileSpeed(0.5)).toBeGreaterThan(MISSILE.v0);
  });
});

describe('blast', () => {
  it('is full at the centre, falls to the edge share, nothing outside', () => {
    expect(blastDamage(60, 0, 170, 40)).toBe(60);
    expect(blastDamage(60, 209.9, 170, 40)).toBeCloseTo(60 * MISSILE.edge, 0);
    expect(blastDamage(60, 211, 170, 40)).toBe(0);
    expect(blastDamage(60, 100, 170, 40)).toBeLessThan(60);
  });
});
