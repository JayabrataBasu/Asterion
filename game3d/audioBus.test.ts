import { describe, expect, it } from 'vitest';
import { FakeCtx } from './audioFake';
import { AudioBus, AudioPrefs, BUS } from './audioBus';
import { SPACE, axesOf, newPlaced, place } from './audioSpace';
import { Fx, Sfx } from './sfx';

const rig = () => { const c = new FakeCtx(); const bus = new AudioBus(() => c.asAudio()); return { c, bus }; };

describe('audio bus', () => {
  it('makes no context before unlock, one after, and a limiter and clipper in the chain', () => {
    const { c, bus } = rig();
    expect(bus.live).toBe(false);
    expect(bus.voice()).toBe(false);
    bus.unlock(); bus.unlock();
    expect(c.nodes.filter(n => n.kind === 'comp')).toHaveLength(1);
    expect(c.nodes.filter(n => n.kind === 'shaper')).toHaveLength(1);
    expect(bus.live).toBe(true);
  });
  it('caps simultaneous voices and counts the refusals; ending a voice frees its place', () => {
    const { c, bus } = rig(); bus.unlock();
    const sfx = new Sfx(bus);
    let ok = 0;
    for (let i = 0; i < BUS.voices + 10; i++) if (sfx.play(Fx.HostileShot, 1, 0.5)) ok++;
    expect(ok).toBe(BUS.voices);
    expect(bus.voices).toBe(BUS.voices); expect(bus.refused).toBe(10); expect(bus.peak).toBe(BUS.voices);
    const counted = c.nodes.filter(n => n.onended);
    expect(counted).toHaveLength(BUS.voices);
    counted[0].end();
    expect(bus.voices).toBe(BUS.voices - 1);
    expect(sfx.play(Fx.UiTick)).toBe(true);
  });
  it('every effect starts, frees its voice when its counted node ends, and none is silent', () => {
    const { c, bus } = rig(); bus.unlock();
    const sfx = new Sfx(bus);
    for (let k = 0; k < Fx.N; k++) { expect(sfx.play(k as Fx, 1, k % 2 ? -0.5 : 0.5), `fx ${k}`).toBe(true); expect(sfx.count[k]).toBe(1); }
    for (const n of c.nodes) n.end();
    expect(bus.voices).toBe(0);
  });
  it('tiny gains do not start a voice at all', () => {
    const { bus } = rig(); bus.unlock();
    expect(new Sfx(bus).play(Fx.Explosion, 0.001)).toBe(false);
    expect(bus.voices).toBe(0);
  });
  it('volumes follow the prefs, saved and restored; bad data keeps the defaults', () => {
    const mem = new Map<string, string>();
    const st = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
    const p = new AudioPrefs(); p.attach(st); p.set(0.4, 0.2, true);
    const q = new AudioPrefs(); q.attach(st);
    expect([q.sfx, q.music, q.musicMuted]).toEqual([0.4, 0.2, true]);
    mem.set('asterion3d.audio', '{"sfx":9,"music":"x"}');
    const r = new AudioPrefs(); r.attach(st);
    expect([r.sfx, r.music, r.musicMuted]).toEqual([BUS.sfx, BUS.music, false]);
    const { bus } = rig(); bus.unlock(); bus.sync();   // no throw, no allocation of nodes
    const made = bus.made; bus.sync(); expect(bus.made).toBe(made);
  });
  it('suspends with the hidden tab and resumes after', () => {
    const { c, bus } = rig();
    const lis: Array<() => void> = [];
    const doc = { hidden: false, addEventListener: (_: string, f: () => void) => { lis.push(f); }, removeEventListener: () => { /* */ } };
    (globalThis as unknown as { document: unknown }).document = doc;
    try {
      bus.unlock();
      doc.hidden = true; lis[0](); expect(c.suspends).toBe(1);
      doc.hidden = false; lis[0](); expect(c.resumes).toBe(1);
    } finally { delete (globalThis as unknown as { document?: unknown }).document; }
  });
});

describe('positional maths', () => {
  const axes = new Float64Array(6); axesOf({ x: 0, y: 0, z: 0, w: 1 }, axes);   // identity: right +x, back +z
  const out = newPlaced();
  it('pans toward the side the source is on', () => {
    expect(place(500, 0, -500, axes, out).pan).toBeGreaterThan(0.4);
    expect(place(-500, 0, -500, axes, out).pan).toBeLessThan(-0.4);
    expect(Math.abs(place(0, 0, -500, axes, out).pan)).toBeLessThan(1e-9);
    expect(place(1e6, 0, 0, axes, out).pan).toBeLessThanOrEqual(1);
  });
  it('is half as loud at the near distance, quieter far, never zero, and quieter behind', () => {
    expect(place(0, 0, -SPACE.near, axes, out).gain).toBeCloseTo(0.5, 5);
    const near = place(0, 0, -100, axes, out).gain, far = place(0, 0, -5000, axes, out).gain;
    expect(near).toBeGreaterThan(far); expect(far).toBeGreaterThanOrEqual(SPACE.floor);
    expect(place(0, 0, 500, axes, out).gain).toBeLessThan(place(0, 0, -500, axes, out).gain);
    expect(place(0, 0, 0, axes, out).gain).toBe(1);
  });
  it('follows the camera: turned a quarter turn, the old right is now ahead', () => {
    const s = Math.SQRT1_2; axesOf({ x: 0, y: s, z: 0, w: s }, axes);   // 90 degrees about y
    expect(Math.abs(place(500, 0, 0, axes, out).pan)).toBeLessThan(1e-9);
    axesOf({ x: 0, y: 0, z: 0, w: 1 }, axes);
  });
});
