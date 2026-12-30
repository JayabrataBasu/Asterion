import { describe, expect, it } from 'vitest';
import { Controls, isGameKey } from './controls';
import { CellCanvas, Projector } from './dogCells';
import { FlightHud, linesOf, newFlightHudInput } from './flightHud';
import { qIdentity, v3 } from './math';
import { Shatter } from './shatter';
import { GUN, Weapon } from './weapon';
import { WeaponPainter, paintMarker } from './weaponDraw';
import { WeaponSound } from './weaponSound';
import { Hazards } from './hazards';
import { Sites } from './sites';
import { makeSystem } from './system';

const COLS = 240, ROWS = 67;
function rig() {
  const w = new Weapon(), sh = new Shatter(), proj = new Projector(), cv = new CellCanvas(), p = new WeaponPainter();
  proj.set(v3(), qIdentity(), COLS, ROWS, Math.tan(Math.PI / 6));
  return { w, sh, proj, cv, p };
}
const glyphs = (c: CellCanvas): Set<string> => {
  const s = new Set<string>();
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) { const a = c.at(x, y); if (a) s.add(a.glyph); }
  return s;
};

describe('the fire controls in the joined game', () => {
  const flying = (): Controls => { const c = new Controls(); c.resume(); c.gameKeys = true; c.gunKeys = true; return c; };
  it('Space and the left mouse button fire; the middle button is not a target button here', () => {
    const c = flying();
    expect(c.keyDown('Space')).toBeNull(); expect(c.fire).toBe(true);
    c.keyUp('Space'); expect(c.fire).toBe(false);
    expect(c.mouseDown(0)).toBeNull(); expect(c.fire).toBe(true); c.mouseUp(0);
    expect(c.mouseDown(1)).toBeNull();
    expect(isGameKey('Space', false, true, true)).toBe(true); expect(isGameKey('Space', false, true, false)).toBe(false);
    expect(c.keyDown('KeyT')).toBe('target'); expect(c.keyDown('KeyM')).toBe('chart');
  });
  it('does nothing while paused (the click that takes the mouse does not fire) and nothing without the switch', () => {
    const c = flying(); c.pause();
    c.keyDown('Space'); expect(c.fire).toBe(false); c.mouseDown(0); expect(c.fire).toBe(false);
    const d = new Controls(); d.resume(); d.keyDown('Space'); d.mouseDown(0); expect(d.fire).toBe(false);
  });
});

describe('the gun painted', () => {
  it('draws a tracer with a head, a muzzle flash, sparks, and a hit marker on the crosshair', () => {
    const { w, sh, proj, cv, p } = rig();
    w.count = 1; w.x[0] = 60; w.y[0] = 10; w.z[0] = -800; w.vx[0] = 0; w.vy[0] = 0; w.vz[0] = -1100;
    w.muzzle.z = -30; w.flashT = GUN.flash;
    w.impact(0, 10, -400, 0, 0, -1, true);
    cv.begin(COLS, ROWS); p.paintWeaponAlone(cv, proj, w, sh); 
    paintMarker(cv, proj, w, v3(0, 0, -900));
    cv.finish();
    const g = glyphs(cv);
    expect(g.has('●')).toBe(true); expect(g.has('✦')).toBe(true); expect(g.has('╲')).toBe(true);
    expect(g.has('█') || g.has('▓')).toBe(true); expect(g.has('*') || g.has('·')).toBe(true);
  });
  it('costs under 0.5 ms a frame with a full fight of bolts, sparks and fragments', () => {
    const { w, sh, proj, cv, p } = rig();
    for (let i = 0; i < 12; i++) { w.fire(v3(), qIdentity(), v3()); w.step(0.05, v3(), qIdentity(), v3(), false, true, false); }
    for (let i = 0; i < 6; i++) w.impact(0, 0, -300 - i * 40, 0, 0, -1, true);
    sh.count = 60; for (let i = 0; i < 60; i++) { sh.x[i] = (i % 10 - 5) * 90; sh.y[i] = (Math.floor(i / 10) - 3) * 40; sh.z[i] = -600 - i * 15; sh.r[i] = 30; }
    const run = (): void => { cv.begin(COLS, ROWS); p.paintWeaponAlone(cv, proj, w, sh); cv.finish(); };
    for (let i = 0; i < 30; i++) run();
    const t0 = performance.now(); for (let i = 0; i < 200; i++) run(); const ms = (performance.now() - t0) / 200;
    expect(ms).toBeLessThan(0.5);
  });
  it('still draws the bolts when the sites have used their whole cell budget', () => {
    const { w, sh, proj, cv, p } = rig();
    w.count = 1; w.x[0] = 60; w.y[0] = 10; w.z[0] = -800; w.vz[0] = -1100;
    cv.begin(COLS, ROWS);
    p.paintWeaponAlone(cv, proj, w, sh);
    (p as unknown as { used: number }).used = 3200;   // what a dense belt leaves
    const before = (p as unknown as { used: number }).used;
    p.paintWeapon(w, sh);
    expect((p as unknown as { used: number }).used).toBeGreaterThan(before);
  });
  it('paints nothing for a gun that is quiet', () => {
    const { w, sh, proj, cv, p } = rig();
    cv.begin(COLS, ROWS); p.paintWeaponAlone(cv, proj, w, sh); paintMarker(cv, proj, w, v3(0, 0, -900)); cv.finish();
    expect(p.taken).toBe(0); expect(glyphs(cv).size).toBe(0);
  });
});

describe('the status block with ore and the gun', () => {
  it('keeps its size: ORE is beside SCRAP and the gun beside ALTITUDE', () => {
    const i = newFlightHudInput();
    Object.assign(i, { hull: 80, hullMax: 100, shield: 50, shieldMax: 50, boost: 100, boostMax: 100, fuel: 80, fuelMax: 100, cargoCap: 20, speed: 50, speedMax: 200 });
    const before = linesOf(i).length;
    Object.assign(i, { ore: 12, depleted: true, gunOn: true, heat: 0.7 });
    const L = linesOf(i);
    expect(L.length).toBe(before);
    expect(L.find(l => l.label === 'SCRAP')?.second).toMatchObject({ label: 'ORE', value: '12 DEPLETED', gauge: 'ore' });
    expect(L.find(l => l.label === 'ALTITUDE')?.second).toMatchObject({ gauge: 'gun', label: 'PULSE', bar: 3, level: 'low' });
    i.heatLocked = true; i.heat = 1;
    expect(linesOf(i).find(l => l.label === 'ALTITUDE')?.second).toMatchObject({ label: 'HOT', level: 'critical' });
    const h = new FlightHud(); Object.assign(h.input, i); h.update();
    expect(h.cols).toBe(43); expect(h.rows).toBe(13);
  });
  it('shows no ore beside nothing in Free flight and the gun alone', () => {
    const i = newFlightHudInput(); Object.assign(i, { gunOn: true, boost: 10, boostMax: 10 });
    const L = linesOf(i);
    expect(L.some(l => l.label === 'ORE')).toBe(false); expect(L.find(l => l.label === 'ALTITUDE')?.second?.gauge).toBe('gun');
  });
});

describe('the gun\'s sound', () => {
  it('plays a voice for a shot, a hit and a kill, one of each at most a frame, and is silent paused or without a context', () => {
    const w = new Weapon();
    const ctxs: unknown[] = [];
    const node = (): Record<string, unknown> => {
      const p = (): Record<string, unknown> => ({ value: 0, setValueAtTime() {}, setTargetAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} });
      return { connect: (n: unknown) => n, disconnect() {}, start() {}, stop() {}, gain: p(), frequency: p(), Q: p(), pan: p(), threshold: p(), ratio: p() };
    };
    const ctx = { state: 'running', currentTime: 0, sampleRate: 8000, destination: node(), createGain: node, createOscillator: node, createBiquadFilter: node, createBufferSource: node,
      createStereoPanner: node, createDynamicsCompressor: node, createBuffer: (_c: number, n: number) => ({ getChannelData: () => new Float32Array(n) }),
      suspend() { ctx.state = 'suspended'; return Promise.resolve(); }, resume() { ctx.state = 'running'; return Promise.resolve(); }, close() { return Promise.resolve(); } };
    const s = new WeaponSound(() => { ctxs.push(ctx); return ctx as unknown as AudioContext; });
    s.hear(w, true); expect(s.played.slice(0, 4)).toEqual([0, 0, 0, 0]);
    s.unlock();
    w.shots += 3; s.hear(w, true); expect(s.played[0]).toBe(1);
    w.hits++; w.kills++; w.shots++; s.hear(w, true); expect(s.played.slice(0, 4)).toEqual([2, 0, 1, 0]);
    w.hits++; s.hear(w, true); expect(s.played[1]).toBe(1);
    w.shots++; s.hear(w, false); expect(s.played[0]).toBe(2);   // paused: nothing is played, nothing is owed
    s.hear(w, true); expect(s.played[0]).toBe(2);
    w.warning = 'GUN OVERHEATED'; s.hear(w, true); s.hear(w, true); expect(s.played[3]).toBe(1);
    expect(ctxs.length).toBe(1);
  });
  it('plays its own voice for a spread shot, a beam tick, a launch, an explosion, a lock and a dry click', () => {
    const w = new Weapon(), ctx = { state: 'running', currentTime: 0, sampleRate: 8000, suspend: () => Promise.resolve(), resume: () => Promise.resolve(), close: () => Promise.resolve() };
    const node = (): Record<string, unknown> => { const p = (): Record<string, unknown> => ({ value: 0, setValueAtTime() {}, setTargetAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} });
      return { connect: (n: unknown) => n, disconnect() {}, start() {}, stop() {}, gain: p(), frequency: p(), Q: p(), pan: p(), threshold: p(), ratio: p() }; };
    Object.assign(ctx, { destination: node(), createGain: node, createOscillator: node, createBiquadFilter: node, createBufferSource: node, createStereoPanner: node, createDynamicsCompressor: node,
      createBuffer: (_c: number, n: number) => ({ getChannelData: () => new Float32Array(n) }) });
    const s = new WeaponSound(() => ctx as unknown as AudioContext); s.unlock();
    w.spreads++; w.shots++; s.hear(w, true); expect(s.played[4]).toBe(1); expect(s.played[0]).toBe(0);
    w.beamTicks++; s.hear(w, true); expect(s.played[5]).toBe(1);
    w.launches++; w.shots++; s.hear(w, true); expect(s.played[6]).toBe(1);
    w.booms++; s.hear(w, true); expect(s.played[7]).toBe(1);
    w.lock.gained++; s.hear(w, true); expect(s.played[8]).toBe(1);
    w.dry++; s.hear(w, true); expect(s.played[9]).toBe(1);
  });
});

describe('no hits on what is not hostile', () => {
  it('a bolt through a station, a ship, a wreck or a beacon site is not stopped (only rocks are tested)', () => {
    const sites = new Sites(makeSystem(), []); sites.enabled = true; sites.look(v3());
    const hz = new Hazards(sites), w = new Weapon(), sh = new Shatter();
    w.count = 1; w.px[0] = 0; w.py[0] = 0; w.pz[0] = 100; w.x[0] = 0; w.y[0] = 0; w.z[0] = -100; w.age[0] = 0;
    sh.step(0.016, w, hz);
    expect(w.count).toBe(1); expect(w.hits).toBe(0);
  });
});

describe('P6b staged explosion look', () => {
  it('the fireball is ragged (many glyphs, not one disc) and the smoke has no block glyphs', () => {
    const { w, sh, proj, cv, p } = rig(); w.boom(0, 0, -260, 40, false, false);
    w.bt[0] = 1.3 - 0.2; cv.begin(COLS, ROWS); p.paintWeaponAlone(cv, proj, w, sh);
    const early = glyphs(cv); expect([...early].filter(g => '█▓▒░·'.includes(g)).length).toBeGreaterThanOrEqual(3);
    w.bt[0] = 1.3 - 0.9; cv.begin(COLS, ROWS); p.paintWeaponAlone(cv, proj, w, sh);
    const late = glyphs(cv); expect(late.has('█')).toBe(false); expect(late.has('░') || late.has('·')).toBe(true);   // no solid fire left, soft smoke
  });
});
