import { describe, expect, it } from 'vitest';
import { FakeCtx } from './audioFake';
import { AudioBus } from './audioBus';
import { ENGINE, EngineSound, engineTarget, newEngineIn, newEngineTarget } from './engineSound';
import { Music, newMusicIn } from './music';
import { Place, arpNote, chordNotes, hzOf, moodOf } from './musicPlan';

function run(seed: number, star: number, place: Place, frames: number, tension = 0): { log: number[]; music: Music; c: FakeCtx; bus: AudioBus } {
  const c = new FakeCtx(), bus = new AudioBus(() => c.asAudio()); bus.unlock();
  const m = new Music(bus); m.log = [];
  const i = newMusicIn(); i.place = place; i.seed = seed; i.star = star; i.tension = tension;
  for (let f = 0; f < frames; f++) { c.currentTime = f / 30; m.update(i, 1 / 30); }
  return { log: m.log, music: m, c, bus };
}

describe('music plan', () => {
  it('is the same for the same seed and different for another', () => {
    const m = moodOf(Place.Space, 12345, 2), n = moodOf(Place.Space, 999, 2);
    const a = [0, 1, 2, 3, 4].map(k => Array.from(chordNotes(m, 12345, k) as number[]));
    const b = [0, 1, 2, 3, 4].map(k => Array.from(chordNotes(m, 12345, k) as number[]));
    expect(a).toEqual(b);
    const c = [0, 1, 2, 3, 4].map(k => Array.from(chordNotes(n, 999, k) as number[]));
    expect(c).not.toEqual(a);
  });
  it('stays in range, in the mode, and star class changes the mode', () => {
    for (let star = 0; star < 5; star++) {
      const m = moodOf(Place.Space, 7, star);
      for (let k = 0; k < 20; k++) for (const n of chordNotes(m, 7, k) as number[]) { expect(n).toBeGreaterThan(36); expect(n).toBeLessThan(100); expect(m.scale).toContain(((n - m.root) % 12 + 12) % 12); }
      for (let i = 0; i < 40; i++) { const n = arpNote(m, 7, 0, i); if (n >= 0) expect(hzOf(n)).toBeLessThan(3000); }
    }
    expect(moodOf(Place.Space, 7, 1).scale).not.toEqual(moodOf(Place.Space, 7, 2).scale);
    expect(moodOf(Place.Docked, 7, 1).arp).toBeLessThan(moodOf(Place.Title, 7, 1).arp);
  });
});

describe('music graph', () => {
  it('is deterministic by seed: two runs schedule the identical notes', () => {
    const a = run(4242, 3, Place.Space, 900), b = run(4242, 3, Place.Space, 900), c = run(77, 3, Place.Space, 900);
    expect(a.log.length).toBeGreaterThan(20);
    expect(a.log).toEqual(b.log);
    expect(c.log).not.toEqual(a.log);
    expect(a.music.chords).toBeGreaterThanOrEqual(2);   // 30 s: more than one chord, no loop
  });
  it('allocates no nodes in steady state, and the graph is the same size after a long run', () => {
    const { c, bus, music } = run(5, 0, Place.Space, 30);
    const nodes = c.nodes.length, made = bus.made;
    const i = newMusicIn(); i.seed = 5; i.place = Place.Space;
    for (let f = 30; f < 30 * 600; f++) { c.currentTime = f / 30; i.tension = f % 900 < 300 ? 1 : 0; music.update(i, 1 / 30); }
    expect(c.nodes.length).toBe(nodes); expect(bus.made).toBe(made);
  });
  it('tension rises quickly and falls slowly, drives the pulse, and silences the arpeggio when hot', () => {
    const { c, music } = run(9, 1, Place.Space, 60);
    const i = newMusicIn(); i.seed = 9; i.star = 1; i.place = Place.Space; i.tension = 1;
    let f = 60; for (; f < 60 + 90; f++) { c.currentTime = f / 30; music.update(i, 1 / 30); }
    expect(music.tension).toBeGreaterThan(0.9); expect(music.pulses).toBeGreaterThan(3);
    const notes = music.notes; i.tension = 0;
    for (let k = 0; k < 90; k++, f++) { c.currentTime = f / 30; music.update(i, 1 / 30); }
    expect(music.tension).toBeGreaterThan(0.5);   // 3 s after: still fading (fall constant 7 s)
    for (let k = 0; k < 30 * 40; k++, f++) { c.currentTime = f / 30; music.update(i, 1 / 30); }
    expect(music.tension).toBe(0); expect(music.notes).toBeGreaterThanOrEqual(notes);
  });
  it('a long pause does not make it catch up in a burst', () => {
    const { c, music } = run(3, 0, Place.Space, 30);
    const before = music.notes + music.pulses; c.currentTime += 3600;
    const i = newMusicIn(); i.seed = 3; i.place = Place.Space; i.tension = 1;
    music.update(i, 1 / 30);
    expect(music.notes + music.pulses - before).toBeLessThan(12);
  });
  it('a change of place keeps one graph (a crossfade by gain), only a new chord', () => {
    const { c, music } = run(5, 0, Place.Space, 30);
    const nodes = c.nodes.length, chords = music.chords, i = newMusicIn(); i.place = Place.Docked; i.seed = 5;
    c.currentTime += 0.1; music.update(i, 1 / 30);
    expect(c.nodes.length).toBe(nodes); expect(music.chords).toBe(chords + 1);
  });
});

describe('engine', () => {
  it('pitch rises with throttle, boost and speed; vacuum has rumble and no roar, air the roar and less rumble', () => {
    const e = newEngineIn(), t = newEngineTarget(); e.on = true;
    const hz = (o: Partial<typeof e>): number => engineTarget(Object.assign(e, { burn: 0, throttle: 0, speed: 0, air: 0 }, o), t).hz;
    expect(hz({})).toBe(ENGINE.hz);
    expect(hz({ burn: 1, throttle: 1 })).toBeGreaterThan(hz({}));
    expect(hz({ burn: 2, throttle: 1 })).toBeGreaterThan(hz({ burn: 1, throttle: 1 }));
    expect(hz({ burn: 1, throttle: 1, speed: 1500 })).toBeGreaterThan(hz({ burn: 1, throttle: 1 }));
    expect(hz({ burn: 2, throttle: 1, speed: 1e6 })).toBeLessThanOrEqual(ENGINE.hzMax);
    engineTarget(Object.assign(e, { burn: 1, throttle: 1, speed: 1500, air: 0 }), t);
    const vac = { rumble: t.rumble, roar: t.roar };
    engineTarget(Object.assign(e, { burn: 1, throttle: 1, speed: 1500, air: 1 }), t);
    expect(vac.roar).toBe(0); expect(t.roar).toBeGreaterThan(0); expect(t.rumble).toBeLessThan(vac.rumble); expect(t.rumble).toBe(0);
    engineTarget(Object.assign(e, { burn: 2, throttle: 1 }), t); expect(t.whoosh).toBeGreaterThan(0); expect(t.after).toBeGreaterThan(0);
    engineTarget(Object.assign(e, { on: false }), t); expect(t.hum + t.whoosh + t.rumble + t.roar + t.after).toBe(0);
  });
  it('builds once and allocates nothing per update', () => {
    const c = new FakeCtx(), bus = new AudioBus(() => c.asAudio()); bus.unlock();
    const en = new EngineSound(bus), e = newEngineIn(); e.on = true; e.burn = 1;
    en.update(e); const n = c.nodes.length;
    for (let f = 0; f < 5000; f++) { e.speed = f; e.air = (f % 100) / 100; en.update(e); }
    expect(c.nodes.length).toBe(n);
  });
});
