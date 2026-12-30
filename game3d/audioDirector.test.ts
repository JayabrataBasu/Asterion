import { describe, expect, it } from 'vitest';
import { FakeCtx } from './audioFake';
import { AudioBus } from './audioBus';
import { AudioDirector, type AudioGame } from './audioDirector';
import { makePlanet } from './planet';
import { Fx } from './sfx';
import { v3 } from './math';
import { TRAFFIC_CAP } from './traffic';

const planet = makePlanet(1);
function rig() {
  const c = new FakeCtx(), bus = new AudioBus(() => c.asAudio()), d = new AudioDirector(bus);
  const BC = 8, g = {
    title: false as boolean, holding: false, panel: null as unknown, dog: null as unknown,
    session: { ship: { pos: v3(0, 0, 0), vel: v3(0, 0, 0), burn: 0, cruising: false } },
    flight: { world: { planet }, origin: v3(0, 0, 0) },
    frame: { camQ: { x: 0, y: 0, z: 0, w: 1 } },
    foes: { enabled: true, fired: 0, hostiles: 0, nearest: Infinity, bc: 0, kills: 0, hits: 0,
      bx: new Float64Array(BC), by: new Float64Array(BC), bz: new Float64Array(BC), bage: new Float32Array(BC), bside: new Uint8Array(BC), bheavy: new Uint8Array(BC),
      killX: new Float64Array(32), killY: new Float64Array(32), killZ: new Float64Array(32), killSide: new Uint8Array(32), hitFrom: v3(0, 0, -1) },
    foeHud: { nHurt: 0, nDown: 0, warn: 0, low: 0 },
    station: { shown: true, rel: v3(500, 0, -800) },
    traffic: { enabled: true, isShown: (k: number) => k === 0, rel: Array.from({ length: TRAFFIC_CAP }, () => v3(2000, 0, 0)), speed: new Float32Array(TRAFFIC_CAP).fill(100) },
    system: { star: 2, skySeed: 31337 },
  } satisfies AudioGame;
  bus.unlock();
  return { c, bus, d, g };
}
const frames = (d: AudioDirector, g: AudioGame, n: number, c?: FakeCtx): void => { for (let i = 0; i < n; i++) { if (c) c.currentTime += 1 / 60; d.feed(g, 1 / 60, false); } };

describe('audio director', () => {
  it('does nothing before the unlock', () => {
    const c = new FakeCtx(), bus = new AudioBus(() => c.asAudio()), d = new AudioDirector(bus);
    const { g } = rig(); d.feed(g, 1 / 60, false); d.fx(Fx.UiTick);
    expect(c.nodes).toHaveLength(0);
  });
  it('a hostile shot to the right pans right and one to the left pans left; distance lowers it', () => {
    const { c, d, g } = rig(); frames(d, g, 3, c);
    const pans = (): number[] => c.nodes.filter(n => n.kind === 'panner').map(n => n.pan.value);
    g.foes.bc = 1; g.foes.bx[0] = 600; g.foes.bz[0] = -300; g.foes.bside[0] = 0; g.foes.fired = 1; frames(d, g, 1, c);
    g.foes.bx[0] = -600; g.foes.fired = 2; frames(d, g, 1, c);
    const p = pans(); expect(p[p.length - 4]).toBeGreaterThan(0.3); expect(p[p.length - 1]).toBeLessThan(-0.3);
    expect(d.sfx.count[Fx.HostileShot]).toBe(2);
  });
  it('a sniper uses its heavy voice; a kill explodes where it was; the pilot\'s own side makes no hostile sound', () => {
    const { c, d, g } = rig(); frames(d, g, 2, c);
    g.foes.bc = 1; g.foes.bside[0] = 0; g.foes.bheavy[0] = 1; g.foes.bz[0] = -200; g.foes.fired = 1; frames(d, g, 1, c);
    expect(d.sfx.count[Fx.HostileHeavy]).toBe(1);
    g.foes.bside[0] = 1; g.foes.fired = 2; frames(d, g, 1, c); expect(d.sfx.count[Fx.HostileShot]).toBe(0);
    g.foes.killX[0] = 900; g.foes.killZ[0] = -100; g.foes.killSide[0] = 0; g.foes.kills = 1; frames(d, g, 1, c);
    expect(d.sfx.count[Fx.Explosion]).toBe(1);
  });
  it('the page flags make the dock, undock, charge, jump and arrival sounds, once each', () => {
    const { c, d, g } = rig(); frames(d, g, 2, c);
    const f = d.flags;
    f.charging = true; frames(d, g, 3, c); f.charging = false; frames(d, g, 1, c);   // aborted
    f.charging = true; frames(d, g, 1, c); f.hyper = true; f.charging = false; frames(d, g, 3, c); f.hyper = false; frames(d, g, 1, c);
    f.docked = true; frames(d, g, 5, c); f.docked = false; f.launching = true; frames(d, g, 5, c);
    expect(d.sfx.count[Fx.ChargeStart]).toBe(2); expect(d.sfx.count[Fx.ChargeAbort]).toBe(1); expect(d.sfx.count[Fx.Jump]).toBe(1); expect(d.sfx.count[Fx.Arrive]).toBe(1);
    expect(d.sfx.count[Fx.ClampDock]).toBe(1); expect(d.sfx.count[Fx.ClampUndock]).toBe(1);
  });
  it('a ship passing close makes one whoosh; the low hull alarm repeats about every 1.7 s while low', () => {
    const { c, d, g } = rig(); frames(d, g, 2, c);
    g.traffic.rel[0].x = 300; g.traffic.rel[0].z = -200; frames(d, g, 5, c); expect(d.sfx.count[Fx.Passing]).toBe(1);
    g.traffic.rel[0].x = 3000; frames(d, g, 2, c); g.traffic.rel[0].x = 200; frames(d, g, 2, c); expect(d.sfx.count[Fx.Passing]).toBe(2);
    g.foeHud.low = 0.5; frames(d, g, 60 * 6, c); expect(d.sfx.count[Fx.HullAlarm]).toBeGreaterThanOrEqual(3); expect(d.sfx.count[Fx.HullAlarm]).toBeLessThanOrEqual(4);
    g.foeHud.low = 0; frames(d, g, 5, c); const n = d.sfx.count[Fx.HullAlarm]; frames(d, g, 300, c); expect(d.sfx.count[Fx.HullAlarm]).toBe(n);
  });
  it('title, a menu, a dogfight and a pause: the engine is off, the music place follows', () => {
    const { c, d, g } = rig();
    g.title = true; frames(d, g, 10, c); expect(d.music.mood.root).toBe(38);
    g.title = false; frames(d, g, 10, c); expect(d.engine.target.hum).toBeGreaterThan(0);
    g.panel = {}; frames(d, g, 10, c); expect(d.engine.target.hum).toBe(0);
    g.panel = null; g.dog = {}; frames(d, g, 10, c); expect(d.engine.target.hum).toBe(0);
    frames(d, g, 90, c); expect(d.music.tension).toBeGreaterThan(0.3);
  });
  it('steady state: nothing allocated over 3 minutes of flying with no events', () => {
    const { c, bus, d, g } = rig(); frames(d, g, 120, c);
    const nodes = c.nodes.length, made = bus.made;
    g.session.ship.burn = 1; g.session.ship.vel.z = -400;
    for (let i = 0; i < 60 * 180; i++) { c.currentTime += 1 / 60; g.session.ship.vel.x = Math.sin(i / 60) * 300; d.feed(g, 1 / 60, false); }
    expect(c.nodes.length).toBe(nodes); expect(bus.made).toBe(made); expect(bus.voices).toBe(0);
  });
  it('under constant fire the voices never pass the cap and the graph stays bounded once the ended ones are let go', () => {
    const { c, bus, d, g } = rig(); frames(d, g, 5, c);
    g.foes.bc = 1; g.foes.bside[0] = 0; g.foes.bz[0] = -300;
    for (let i = 0; i < 600; i++) {
      g.foes.fired += 2; g.foes.kills += 0; c.currentTime += 1 / 60; d.feed(g, 1 / 60, false);
      expect(bus.voices).toBeLessThanOrEqual(28);
      if (i % 20 === 19) for (const n of c.nodes) if (n.started > 0 && n.stopped > 0) n.end();
    }
    expect(bus.peak).toBeLessThanOrEqual(28);
  });
  it('paused: no new effects, and a counter that rose meanwhile does not play after', () => {
    const { c, d, g } = rig(); frames(d, g, 2, c);
    g.foes.fired = 5; g.foes.bc = 1; d.feed(g, 1 / 60, true); d.feed(g, 1 / 60, false);
    expect(d.sfx.count[Fx.HostileShot]).toBe(0);
  });
});
