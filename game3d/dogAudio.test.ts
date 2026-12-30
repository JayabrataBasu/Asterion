import { describe, expect, it } from 'vitest';
import { FakeCtx as RichCtx } from './audioFake';
import { sharedBus } from './audioBus';
import { AUDIO, DogAudio, type AudioOpen } from './dogAudio';
import { Projector } from './dogCells';
import { DOG } from './dogConfig';
import { Controls } from './controls';
import { makeDogFlight } from './dogFlying';
import { DogEv, type DogView, ROOM, evSlot, newView } from './dogTypes';
import { type Vec3, qIdentity, v3 } from './math';
import { makePlanet } from './planet';

// ---- a fake audio context: enough of WebAudio for DogAudio, recording what it was asked to do
interface FakeParam { value: number; target: number; setValueAtTime(v: number): void; setTargetAtTime(v: number): void; exponentialRampToValueAtTime(): void; linearRampToValueAtTime(): void }
const param = (value = 0): FakeParam => {
  const p: FakeParam = {
    value, target: value,
    setValueAtTime(v) { p.value = v; p.target = v; }, setTargetAtTime(v) { p.target = v; },
    exponentialRampToValueAtTime() { /* */ }, linearRampToValueAtTime() { /* */ },
  };
  return p;
};
class FakeNode {
  out: unknown[] = []; started = 0; stopped = 0; onended: (() => void) | null = null;
  gain = param(1); frequency = param(); Q = param(); pan = param(); type = ''; buffer: unknown = null;
  connect(n: unknown): unknown { this.out.push(n); return n; }
  disconnect(): void { this.out.length = 0; }
  start(): void { this.started++; }
  stop(): void { this.stopped++; }
  end(): void { this.onended?.(); }
}
class FakeCtx {
  state: 'running' | 'suspended' = 'running'; currentTime = 0; sampleRate = 8000; destination = new FakeNode();
  nodes: FakeNode[] = []; suspends = 0; resumes = 0;
  private make(): FakeNode { const n = new FakeNode(); this.nodes.push(n); return n; }
  createGain(): FakeNode { return this.make(); }
  createOscillator(): FakeNode { return this.make(); }
  createBiquadFilter(): FakeNode { return this.make(); }
  createBufferSource(): FakeNode { return this.make(); }
  createStereoPanner(): FakeNode { return this.make(); }
  createDynamicsCompressor(): FakeNode { const n = this.make(); return Object.assign(n, { threshold: param(), ratio: param() }); }
  closed = 0;
  close(): Promise<void> { this.closed++; return Promise.resolve(); }
  createBuffer(_c: number, n: number): { getChannelData(): Float32Array } { const d = new Float32Array(n); return { getChannelData: () => d }; }
  suspend(): Promise<void> { this.suspends++; this.state = 'suspended'; return Promise.resolve(); }
  resume(): Promise<void> { this.resumes++; this.state = 'running'; return Promise.resolve(); }
  sources(): FakeNode[] { return this.nodes.filter(n => n.started > 0); }
}

function rig() {
  const ctxs: FakeCtx[] = [];
  const open: AudioOpen = () => { const c = new FakeCtx(); ctxs.push(c); return c as unknown as AudioContext; };
  const proj = new Projector();
  proj.set(v3(0, 0, 0), qIdentity(), 240, 67, DOG.screenTanY); // looking along -z, right is +x
  const audio = new DogAudio(proj, open);
  const view = newView(); view.time = 1; view.player.alive = true;
  return { ctxs, audio, view, proj };
}
function addEvent(v: DogView, kind: DogEv, who = -1, pos: Vec3 = v3(0, 0, -100)): void {
  const s = evSlot(v.events.total++);
  v.events.kind[s] = kind; v.events.t[s] = v.time; v.events.who[s] = who;
  v.events.pos[s * 3] = pos.x; v.events.pos[s * 3 + 1] = pos.y; v.events.pos[s * 3 + 2] = pos.z;
}
const SOUNDING = [DogEv.PlayerShot, DogEv.EnemyShot, DogEv.EnemyCharge, DogEv.EnemyHit, DogEv.EnemyKill,
  DogEv.EnemySpawn, DogEv.PlayerHit, DogEv.PlayerDown, DogEv.RockHit];
const total = (a: DogAudio): number => SOUNDING.reduce((s, k) => s + a.started[k], 0);

describe('dogfight sound', () => {
  it('makes no audio context before unlock, and none at all with ?sound=0', () => {
    const { ctxs, audio, view } = rig();
    addEvent(view, DogEv.PlayerShot);
    audio.update(view, 1, true, 1 / 60);
    expect(ctxs).toHaveLength(0);
    expect(total(audio)).toBe(0);
    audio.unlock(); audio.unlock();
    expect(ctxs).toHaveLength(1);
    const planet = makePlanet(1);
    const off = makeDogFlight(new URLSearchParams('scene=dogfight&sound=0'), planet, new Controls(), v3(0, 0, 1))!;
    expect(off.audio).toBeNull();
    const on = makeDogFlight(new URLSearchParams('scene=dogfight'), planet, new Controls(), v3(0, 0, 1))!;
    expect(on.audio).not.toBeNull();
    expect(on.audio!.live).toBe(false); // the page makes it on the first fly click only
  });

  it('events from before the unlock do not play after it', () => {
    const { audio, view } = rig();
    addEvent(view, DogEv.EnemyKill);
    audio.update(view, 0, true, 1 / 60);
    audio.unlock();
    audio.update(view, 0, true, 1 / 60);
    expect(total(audio)).toBe(0);
  });

  it('one voice per event kind in a frame, panned toward the event as Projector.toward sees it', () => {
    const { audio, view, ctxs } = rig();
    audio.unlock();
    view.foes = 2;
    view.enemies[0].pos.x = -300; view.enemies[0].pos.z = -100; // the shooter for PlayerHit, to the left
    for (const k of SOUNDING) { addEvent(view, k, k === DogEv.PlayerHit ? 0 : 1, v3(200, 0, -100)); addEvent(view, k, 1, v3(220, 0, -100)); }
    addEvent(view, DogEv.Restart); // a restart after them all: they are stale
    audio.update(view, 1, true, 1 / 60);
    expect(total(audio)).toBe(0);
    for (const k of SOUNDING) { addEvent(view, k, k === DogEv.PlayerHit ? 0 : 1, v3(200, 0, -100)); addEvent(view, k, 1, v3(220, 0, -100)); }
    audio.update(view, 1, true, 1 / 60);
    for (const k of SOUNDING) expect(audio.started[k], `kind ${k}`).toBe(1);
    expect(audio.started[DogEv.Restart]).toBe(0);
    expect(audio.voices).toBe(SOUNDING.length);
    expect(audio.pan[DogEv.EnemyShot]).toBeGreaterThan(0.3);     // to the right
    expect(audio.pan[DogEv.PlayerHit]).toBeLessThan(-0.3);       // toward the shooter, on the left
    expect(audio.pan[DogEv.PlayerShot]).toBe(0);                 // your own guns: centred
    expect(ctxs[0].sources().length).toBeGreaterThan(SOUNDING.length);
  });

  it('never more than AUDIO.voices at once; finished voices free their place', () => {
    const { audio, view, ctxs } = rig();
    audio.unlock();
    for (let f = 0; f < 20; f++) {
      for (const k of SOUNDING) addEvent(view, k, 1, v3(f * 10, 0, -100));
      view.time += 1 / 60;
      audio.update(view, 1, true, 1 / 60);
      expect(audio.voices).toBeLessThanOrEqual(AUDIO.voices);
    }
    expect(AUDIO.voices).toBe(24);
    expect(audio.voices).toBe(AUDIO.voices);
    for (const n of ctxs[0].nodes) n.end();
    expect(audio.voices).toBe(0);
    addEvent(view, DogEv.EnemyKill);
    audio.update(view, 1, true, 1 / 60);
    expect(audio.voices).toBe(1);
  });

  it('pause or a hidden tab: the context is suspended and nothing from the pause plays later', () => {
    const { audio, view, ctxs } = rig();
    audio.unlock();
    audio.update(view, 1, true, 1 / 60);
    const ctx = ctxs[0];
    audio.update(view, 1, false, 1 / 60);
    expect(ctx.state).toBe('suspended');
    audio.update(view, 1, false, 1 / 60);
    expect(ctx.suspends).toBe(1);
    addEvent(view, DogEv.EnemyKill);
    audio.update(view, 1, false, 1 / 60);
    audio.update(view, 1, true, 1 / 60);
    expect(ctx.state).toBe('running');
    expect(total(audio)).toBe(0);
  });

  it('time going back drops every unread event', () => {
    const { audio, view } = rig();
    audio.unlock();
    view.time = 5; audio.update(view, 0, true, 1 / 60);
    view.time = 2; addEvent(view, DogEv.EnemyShot);
    audio.update(view, 0, true, 1 / 60);
    expect(total(audio)).toBe(0);
    addEvent(view, DogEv.EnemyShot);
    audio.update(view, 0, true, 1 / 60);
    expect(audio.started[DogEv.EnemyShot]).toBe(1);
  });

  it('lapped: only the last ROOM.events are read', () => {
    const { audio, view } = rig();
    audio.unlock();
    for (let i = 0; i < ROOM.events + 10; i++) addEvent(view, i < 10 ? DogEv.EnemyKill : DogEv.RockHit);
    audio.update(view, 0, true, 1 / 60);
    expect(audio.started[DogEv.EnemyKill]).toBe(0);
    expect(audio.started[DogEv.RockHit]).toBe(1);
  });

  it('the engine follows view.burn, and is silent while destroyed or paused', () => {
    const { audio, view, ctxs } = rig();
    audio.unlock();
    audio.update(view, 0, true, 1 / 60);
    const idle = audio.engineLevel;
    audio.update(view, 2, true, 1 / 60);
    expect(audio.engineLevel).toBeGreaterThan(idle);
    view.player.alive = false; audio.update(view, 2, true, 1 / 60);
    expect(audio.engineLevel).toBe(0);
    view.player.alive = true; audio.update(view, 2, false, 1 / 60);
    expect(audio.engineLevel).toBe(0);
    expect(ctxs).toHaveLength(1);
  });

  it('a lost graphics context stops the engine hum: halt() pauses and silences at once (fix 2)', () => {
    const w = globalThis as unknown as { AudioContext?: unknown }, had = w.AudioContext, ctxs: FakeCtx[] = [];
    w.AudioContext = class { constructor() { const c = new RichCtx(); ctxs.push(c as unknown as FakeCtx); return c; } };
    try {
      const controls = new Controls();
      const dog = makeDogFlight(new URLSearchParams('scene=dogfight'), makePlanet(1), controls, v3(0, 0, 1))!;
      controls.resume();
      dog.audio!.unlock();
      dog.sound(1 / 60);
      const hum = dog.audio!.engineLevel;
      expect(hum).toBeGreaterThan(0);
      const ctx = ctxs[0], gains = ctx.nodes.map(n => n.gain.value);
      expect(gains.filter(g => g === hum).length).toBeGreaterThan(0);
      dog.halt(); // what the loop calls when it finds the context lost, and stops drawing
      expect(controls.paused).toBe(true);
      expect(dog.audio!.engineLevel).toBe(0);
      // (the page's shared context stays up for the music; the bus suspends it for a hidden tab; the engine alone goes quiet)
      // the engine's gain node was set toward 0: no hum is left running
      expect(ctx.nodes.filter((n, i) => gains[i] === hum && n.gain.value !== 0)).toHaveLength(0);
    } finally { w.AudioContext = had; sharedBus.close(); }
  });

  it('M mutes and unmutes, also before the unlock', () => {
    const { audio, ctxs } = rig();
    expect(audio.mute()).toBe(true);
    audio.unlock();
    const master = ctxs[0].nodes.find(n => n.out.includes(ctxs[0].nodes.find(m => 'threshold' in m)))!;
    expect(master.gain.target).toBe(0);
    expect(audio.mute()).toBe(false);
    expect(master.gain.target).toBe(AUDIO.volume);
  });
});

describe('closing (the end of a fight in the joined game)', () => {
  it('stops the engine and closes the context; a later unlock makes a new one', () => {
    const { audio, ctxs, view } = rig();
    audio.unlock();
    audio.update(view, 1, true, 1 / 60);
    audio.close();
    audio.close();
    expect(ctxs[0].closed).toBe(1);
    expect(ctxs[0].nodes.filter(n => n.started > 0).every(n => n.stopped > 0)).toBe(true);
    expect([audio.live, audio.engineLevel, audio.voices]).toEqual([false, 0, 0]);
    audio.update(view, 1, true, 1 / 60);
    audio.unlock();
    expect(ctxs).toHaveLength(2);
  });
});
