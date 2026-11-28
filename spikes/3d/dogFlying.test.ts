import { describe, expect, it } from 'vitest';
import { DT } from '../../src/sim/sim';
import { ChaseCamera } from './camera';
import { Controls } from './controls';
import { DOG } from './dogConfig';
import { DOG_INFO, DogFlight, GUN, makeDogFlight } from './dogFlying';
import { DogEv, evSlot } from './dogTypes';
import { WREN } from '../../src/sim/ships';
import type { Input } from './flight';
import { type Vec3, qRotate, v3 } from './math';
import { makePlanet } from './planet';
import type { Frame3 } from './render';
import { FlightSession, MAX_STEPS } from './session';

const planet = makePlanet(1);
const dir = v3(0, 0, 1);

function setup(query = 'scene=dogfight') {
  const controls = new Controls();
  const dog = makeDogFlight(new URLSearchParams(query), planet, controls, dir)!;
  const session = new FlightSession(planet, dir, {
    start: s => dog.start(s), beforeStep: (s, i) => dog.beforeStep(s, i), afterStep: (s, i, dt) => dog.afterStep(s, i, dt),
  });
  return { controls, dog, session };
}
/** `seconds` of frames at 60 fps. */
function run(session: FlightSession, controls: Controls, seconds: number): number {
  let n = 0;
  for (let i = 0; i < Math.round(seconds * 60); i++) n += session.advance(1 / 60, controls);
  return n;
}
function shotEvents(dog: DogFlight): number {
  const ev = dog.sim.events;
  let n = 0;
  for (let k = Math.max(0, ev.total - 256); k < ev.total; k++) if (ev.kind[evSlot(k)] === DogEv.PlayerShot) n++;
  return n;
}
const input = (): Input => ({ mx: 0.5, my: 0.5, thrust: true, brake: false, roll: 1, strafeX: 1, strafeY: 0, boost: true, cruise: true });

describe('the dogfight in the live loop', () => {
  it('exists only in ?scene=dogfight; outside it the controls keep no fight keys', () => {
    const c = new Controls();
    expect(makeDogFlight(new URLSearchParams(''), planet, c, dir)).toBeNull();
    expect(makeDogFlight(new URLSearchParams('scene=combat'), planet, c, dir)).toBeNull();
    expect(c.dogKeys).toBe(false);
    expect(makeDogFlight(new URLSearchParams('scene=dogfight'), planet, c, dir)).not.toBeNull();
    expect(c.dogKeys).toBe(true);
  });

  it('does not step before the first fly click, and starts on the D 4.3 pose', () => {
    const { controls, dog, session } = setup();
    expect(run(session, controls, 1)).toBe(0);
    expect(dog.sim.t).toBe(0);
    const d = Math.hypot(session.ship.pos.x - planet.center.x, session.ship.pos.y - planet.center.y, session.ship.pos.z - planet.center.z);
    expect(d / planet.radius).toBeCloseTo(DOG.startRadii, 6);
  });

  it('1 s of held fire makes a pair every 0.14 s', () => {
    const { controls, dog, session } = setup();
    controls.resume();
    controls.mouseDown(0);
    expect(controls.fire).toBe(true);
    expect(run(session, controls, 1)).toBe(60);
    // on the 60 Hz grid the pairs leave at steps 0, 9, 17, 26, 34, 43, 51 (0.14 s apart on average; step 60 is
    // the next second's)
    const pairs = 7;
    expect(DOG.pairEvery).toBe(0.14);
    expect(dog.sim.player.shots).toBe(2 * pairs);
    expect(shotEvents(dog)).toBe(2 * pairs);
  });

  it('pause (Esc, blur, hidden tab) releases the trigger, freezes time, and makes up for nothing', () => {
    const { controls, dog, session } = setup();
    controls.resume(); controls.mouseDown(0);
    run(session, controls, 0.5);
    const t = dog.sim.t, shots = dog.sim.player.shots, time = session.time;
    controls.pause();
    expect(controls.fire).toBe(false);
    expect(run(session, controls, 3)).toBe(0);
    expect(session.advance(30, controls)).toBe(0);
    expect(dog.sim.t).toBe(t); expect(session.time).toBe(time);
    controls.resume(); // the trigger stays released until pressed again
    expect(controls.fire).toBe(false);
    expect(session.advance(30, controls)).toBeLessThanOrEqual(MAX_STEPS);
    expect(dog.sim.t).toBeLessThanOrEqual(t + MAX_STEPS * DT + 1e-9);
    run(session, controls, 1);
    expect(dog.sim.player.shots).toBe(shots);
  });

  it('vetoes cruise; while destroyed zeroes the input and fires nothing', () => {
    const { controls, dog, session } = setup();
    const i = input();
    dog.beforeStep(session.ship, i);
    expect(i.cruise).toBe(false); expect(i.thrust).toBe(true);
    controls.resume(); run(session, controls, 0.1);
    const p = dog.sim.player;
    p.alive = false; p.hull = 0;
    const j = input();
    dog.beforeStep(session.ship, j);
    expect(j).toEqual({ mx: 0, my: 0, thrust: false, brake: false, roll: 0, strafeX: 0, strafeY: 0, boost: false, cruise: false });
    controls.mouseDown(0);
    const shots = p.shots;
    run(session, controls, 1);
    expect(p.shots).toBe(shots);
    expect(dog.alive).toBe(false);
  });

  it('B: once when destroyed, twice within a second while alive', () => {
    const { controls, dog, session } = setup();
    controls.resume();
    controls.keyDown('KeyW');
    run(session, controls, 2);
    const start = { ...dog.sim.player };
    expect(dog.act('restart', session.ship, 10)).toBe(false);
    expect(dog.act('restart', session.ship, 11.5)).toBe(false); // too late: this is a first press again
    expect(dog.act('restart', session.ship, 12.2)).toBe(true);
    expect(dog.act('restart', session.ship, 12.4)).toBe(false); // a new pair starts
    // destroyed: one press
    run(session, controls, 1);
    dog.sim.player.alive = false; dog.sim.player.hull = 0;
    expect(dog.act('restart', session.ship, 20)).toBe(true);
    session.moved();
    run(session, controls, DT);
    expect(dog.sim.player.alive).toBe(true);
    expect(dog.sim.player.hull).toBe(DOG.hull);
    expect(start.hull).toBe(DOG.hull);
  });

  it('B while paused does nothing (no half restart until the next step)', () => {
    const { controls, dog, session } = setup();
    controls.resume(); controls.keyDown('KeyW');
    run(session, controls, 1);
    controls.pause();
    const pos = { ...session.ship.pos };
    dog.sim.player.alive = false; dog.sim.player.hull = 0;
    expect(dog.act('restart', session.ship, 30)).toBe(false);
    dog.sim.player.alive = true; dog.sim.player.hull = 50;
    expect(dog.act('restart', session.ship, 31)).toBe(false);
    expect(dog.act('restart', session.ship, 31.2)).toBe(false);
    expect(session.ship.pos).toEqual(pos);
    controls.resume(); // and flying again, B B works
    expect(dog.act('restart', session.ship, 32)).toBe(false);
    expect(dog.act('restart', session.ship, 32.2)).toBe(true);
  });

  it('restart refills the boost', () => {
    const { controls, dog, session } = setup();
    controls.resume();
    run(session, controls, 0.2);
    session.ship.boostE = 0;
    dog.sim.player.alive = false; dog.sim.player.hull = 0;
    expect(dog.act('restart', session.ship, 5)).toBe(true);
    expect(session.ship.boostE).toBe(WREN.boostCap);
  });

  it('the readout starts hidden and keeps to the fps line and the fight lines', () => {
    const { dog } = setup();
    expect(DOG_INFO.startHidden).toBe(true);
    const text = dog.infoText('fps 60   processor 1.00 ms (worst 2.00)', 'graphics 1.20 ms', false);
    expect(text.split('\n')).toHaveLength(3);
    expect(text.startsWith('fps 60')).toBe(true);
    expect(text).toContain('graphics 1.20 ms');
    expect(text).toContain(dog.readout());
    expect(dog.infoText('fps 60', 'graphics --', true).split('\n')[0]).toContain('PAUSED');
  });

  it('T and middle click take the next target; other actions are not the fight\'s', () => {
    const { controls, dog, session } = setup();
    controls.resume();
    expect(controls.mouseDown(1)).toBe('target');
    expect(dog.act('target', session.ship, 0)).toBe(false);
    expect(dog.act('level', session.ship, 0)).toBe(false);
  });

  it('a frame fills frame.dog and frame.overlay, and the gun light follows the newest bolt', () => {
    const { controls, dog, session } = setup();
    const cam = new ChaseCamera(dog.camOffset, dog.camLag);
    cam.snap(session.pos, session.q, planet);
    const frame: Frame3 = { camPos: cam.pos, camQ: cam.q, ship: null, planet, time: 0, stab: 2 };
    dog.frame(frame, session.ship, session.alpha, cam.pos, cam.q, 240, 67);
    expect(frame.dog).toBe(dog.dog); expect(frame.overlay).toBe(dog.canvas);
    expect(dog.dog.gunLight[3]).toBe(0);
    controls.resume(); controls.mouseDown(0);
    session.advance(DT, controls);
    cam.update(session.pos, session.q, planet, DT);
    dog.frame(frame, session.ship, session.alpha, cam.pos, cam.q, 240, 67);
    expect(dog.dog.gunLight[3]).toBeGreaterThan(0.5);
    const off = Math.hypot(dog.dog.gunLight[0], dog.dog.gunLight[1], dog.dog.gunLight[2]);
    expect(off).toBeCloseTo(9.5, 6); // the middle of the four cannons, its distance from the ship's centre
    expect(dog.canvas.used).toBeGreaterThan(10); // instruments at least
  });

  it('held fire: the gun light stays on and still (no strobe); after release it is gone within the fade', () => {
    const { controls, dog, session } = setup();
    const cam = new ChaseCamera(dog.camOffset, dog.camLag);
    cam.snap(session.pos, session.q, planet);
    const frame: Frame3 = { camPos: cam.pos, camQ: cam.q, ship: null, planet, time: 0, stab: 2 };
    const g = dog.dog.gunLight, local = v3(), inv = { x: 0, y: 0, z: 0, w: 1 };
    const draw = (): void => {
      session.advance(1 / 60, controls);
      cam.update(session.pos, session.q, planet, 1 / 60);
      dog.frame(frame, session.ship, session.alpha, cam.pos, cam.q, 240, 67);
    };
    controls.resume(); controls.mouseDown(0);
    let first: Vec3 | null = null;
    for (let i = 0; i < 60; i++) {
      draw();
      expect(g[3]).toBeGreaterThanOrEqual(0.8);
      // the light's place in the ship's own frame
      const q = dog.view.shipQ; inv.x = -q.x; inv.y = -q.y; inv.z = -q.z; inv.w = q.w;
      qRotate(local, inv, v3(g[0], g[1], g[2]));
      if (!first) first = { ...local };
      else { expect(local.x).toBeCloseTo(first.x, 6); expect(local.y).toBeCloseTo(first.y, 6); expect(local.z).toBeCloseTo(first.z, 6); }
    }
    controls.mouseUp(0);
    let off = -1;
    for (let i = 0; i < 60 && off < 0; i++) { draw(); if (g[3] === 0) off = i; }
    expect(off).toBeGreaterThanOrEqual(0);
    expect((off + 1) / 60).toBeLessThanOrEqual(GUN.hold + GUN.fade + 1 / 60);
  });

  it('the edge flash starts at most 3 times a second, toward the shooter', () => {
    const { controls, dog, session } = setup();
    const cam = new ChaseCamera();
    cam.snap(session.pos, session.q, planet);
    const frame: Frame3 = { camPos: cam.pos, camQ: cam.q, ship: null, planet, time: 0, stab: 2 };
    controls.resume();
    let starts = 0, last = 0;
    for (let i = 0; i < 120; i++) {
      session.advance(DT, controls);
      const p = dog.sim.player; // a hit from the right every step
      p.lastHitAt = dog.sim.t; p.hitFlash = 1; p.shieldHit = true;
      const right = v3(), q = session.ship.q;
      // the ship's right axis: the first column of its rotation
      right.x = 1 - 2 * (q.y * q.y + q.z * q.z); right.y = 2 * (q.x * q.y + q.w * q.z); right.z = 2 * (q.x * q.z - q.w * q.y);
      Object.assign(p.hitFrom, right);
      cam.update(session.pos, session.q, planet, DT);
      dog.frame(frame, session.ship, session.alpha, cam.pos, cam.q, 240, 67);
      const a = dog.dog.hit.amount;
      if (a > last + 1e-9) starts++;
      last = a;
      expect(dog.dog.hit.shield).toBe(true);
      expect(dog.dog.hit.x).toBeGreaterThan(Math.abs(dog.dog.hit.y));
    }
    expect(starts).toBeGreaterThanOrEqual(5);
    expect(starts).toBeLessThanOrEqual(2 * DOG.edgeFlashHz + 1);
  });
});
