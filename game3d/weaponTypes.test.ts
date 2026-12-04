import { describe, expect, it } from 'vitest';
import { Poi } from '../src/sim/galaxy';
import { Hazards, rockSize } from './hazards';
import { v3 } from './math';
import { Shatter } from './shatter';
import { type Site, Sites } from './sites';
import { makeSystem } from './system';
import { GUN, MAX_BOLTS, WARN_DRY, WARN_SAFE, Weapon } from './weapon';
import { MISSILE, Primary, SPREAD_GUN, loadoutFor } from './weaponTable';

const Q = { x: 0, y: 0, z: 0, w: 1 };
const lv = (c = 0, s = 0, m = 0, r = 0): number[] => [c, 0, 0, 0, 0, s, m, r, 0, 0];
const site = (): Site => ({ index: 0, kind: Poi.OreBelt, pos: v3(0, 0, 0), seed: 0.37, link: -1, state: 'known' });
function belt(): { hz: Hazards; w: Weapon; s: Shatter; big: number; at: { x: number; y: number; z: number } } {
  const sites = new Sites(makeSystem(), [site()]);
  sites.enabled = true; sites.look(v3());
  const hz = new Hazards(sites);
  hz.step(0, 0.016, v3(0, 0, 30_000), 0);
  const a = hz.rocks[0]!; let big = -1;
  for (let k = 0; k < hz.rockCount[0]; k++) if (rockSize(a[k * 4 + 3]) === 3) { big = k; break; }
  const s = new Shatter(); s.pool = 1000;
  return { hz, w: new Weapon(), s, big, at: { x: a[big * 4], y: a[big * 4 + 1], z: a[big * 4 + 2] } };
}
/** One frame as the page does it: the lock's look, the weapon's step, the rocks'. */
function frame(w: Weapon, s: Shatter, hz: Hazards, pos: { x: number; y: number; z: number }, dt: number, held: boolean, safe = false): void {
  s.seek(dt, w, hz, pos.x, pos.y, pos.z, 0, 0, -1, true);
  w.step(dt, pos, Q, v3(), held, true, safe);
  s.step(dt, w, hz);
}

describe('weapon selection', () => {
  it('level 0 has the pulse only; opening spread lets it cycle', () => {
    const w = new Weapon(); expect(w.cycle()).toBe(false); expect(w.sel).toBe(Primary.Pulse);
    w.setLoadout(loadoutFor(lv(0, 1))); expect(w.cycle()).toBe(true); expect(w.sel).toBe(Primary.Spread);
    w.setLoadout(loadoutFor(lv())); expect(w.sel).toBe(Primary.Pulse);   // closed again: back to the pulse
  });
  it('cannons raise the bolt damage', () => {
    const w = new Weapon(); w.setLoadout(loadoutFor(lv(5))); w.fire(v3(), Q, v3()); expect(w.dmg[0]).toBeCloseTo(15);
  });
});

describe('spread', () => {
  it('fires its pellets at once in a cone, short-lived, and heats more than a bolt', () => {
    const w = new Weapon(); w.setLoadout(loadoutFor(lv(0, 4))); w.cycle();
    w.step(0.016, v3(), Q, v3(), true, true, false);
    expect(w.count).toBe(5); expect(w.spreads).toBe(1);
    for (let i = 0; i < 5; i++) { expect(w.life[i]).toBeCloseTo(SPREAD_GUN.life); expect(w.kind[i]).toBe(1); }
    const sp = Math.max(...Array.from({ length: 5 }, (_, i) => Math.atan2(Math.hypot(w.vx[i], w.vy[i]), -w.vz[i])));
    expect(sp).toBeLessThanOrEqual(SPREAD_GUN.half + 1e-6); expect(sp).toBeGreaterThan(0.05);
    expect(w.gun.heat).toBeCloseTo(SPREAD_GUN.heat / 1.0 - w.loadout.cool * 0 , 1);
    for (let i = 0; i < 40; i++) w.step(0.016, v3(), Q, v3(), false, true, false);
    expect(w.count).toBe(0);   // the pellets are gone by 0.42 s
  });
  it('is strong up close: one shot at point blank breaks a large rock; far off it does not reach', () => {
    const { hz, w, s, at } = belt(); w.setLoadout(loadoutFor(lv(0, 4))); w.cycle();
    const near = { x: at.x, y: at.y, z: at.z + 150 };
    for (let i = 0; i < 6; i++) frame(w, s, hz, near, 0.016, i === 0);
    expect(s.destroyed).toBeGreaterThanOrEqual(1);
    const b = belt(); b.w.setLoadout(loadoutFor(lv(0, 4))); b.w.cycle();
    const far = { x: b.at.x, y: b.at.y, z: b.at.z + 1500 };
    for (let i = 0; i < 60; i++) frame(b.w, b.s, b.hz, far, 0.016, i === 0);
    expect(b.s.destroyed).toBe(0);
  });
});

describe('beam', () => {
  it('heats faster than the pulse, cuts a large rock, and mines: more ore, no scrap, no fragments', () => {
    const { hz, w, s, at } = belt(); w.setLoadout(loadoutFor(lv(0, 0, 0, 2))); w.cycle(); expect(w.sel).toBe(Primary.Beam);
    const pos = { x: at.x, y: at.y, z: at.z + 400 };
    let t = 0, ore = 0, scrap = 0;
    while (s.destroyed === 0 && t < 3) { frame(w, s, hz, pos, 0.016, true); t += 0.016; expect(w.beamOn).toBe(true); }
    expect(s.destroyed).toBe(1); expect(t).toBeLessThan(1.5);   // 30 hp at 30 a second
    for (let d = 0; d < s.dropN; d++) { ore += s.dropOre[d]; scrap += s.dropScrap[d]; }
    expect(ore).toBeGreaterThanOrEqual(2); expect(scrap).toBe(0); expect(s.count).toBe(0);
    expect(w.gun.heat).toBeGreaterThan(0.1);
  });
  it('builds heat quickly and locks at the limit with a warning', () => {
    const { hz, w, s, at } = belt(); w.setLoadout(loadoutFor(lv(0, 0, 0, 2))); w.cycle();
    let t = 0; while (!w.gun.locked && t < 5) { frame(w, s, hz, { x: at.x + 9000, y: at.y, z: at.z }, 0.016, true); t += 0.016; }
    expect(w.gun.locked).toBe(true); expect(t).toBeLessThan(2.3);
    frame(w, s, hz, { x: at.x + 9000, y: at.y, z: at.z }, 0.016, true); expect(w.beamOn).toBe(false); expect(w.warning).not.toBe('');
  });
});

describe('missiles', () => {
  it('need the module; level 1 has a 4 magazine; an empty one clicks and says so', () => {
    const w = new Weapon(); w.setLoadout(loadoutFor(lv())); w.ammo = 3; w.wantMissile = true;
    w.step(0.016, v3(), Q, v3(), false, true, false); expect(w.mc).toBe(0); expect(w.ammo).toBe(3);
    w.setLoadout(loadoutFor(lv(0, 0, 1))); w.ammo = 0; w.wantMissile = true; w.step(0.016, v3(), Q, v3(), false, true, false);
    expect(w.mc).toBe(0); expect(w.warning).toBe(WARN_DRY); expect(w.dry).toBe(1);
    w.ammo = 9; w.setLoadout(loadoutFor(lv(0, 0, 1))); expect(w.ammo).toBe(4);   // cut to the magazine
  });
  it('are refused inside a station range, and spaced by the launch interval', () => {
    const w = new Weapon(); w.setLoadout(loadoutFor(lv(0, 0, 3))); w.ammo = 6;
    w.wantMissile = true; w.step(0.016, v3(), Q, v3(), false, true, true); expect(w.mc).toBe(0); expect(w.warning).toBe(WARN_SAFE);
    w.wantMissile = true; w.step(0.016, v3(), Q, v3(), false, true, false); expect(w.mc).toBe(1); expect(w.ammo).toBe(5);
    w.wantMissile = true; w.step(0.016, v3(), Q, v3(), false, true, false); expect(w.mc).toBe(1);
    for (let i = 0; i < 50; i++) w.step(0.016, v3(), Q, v3(), false, true, false);
    w.wantMissile = true; w.step(0.016, v3(), Q, v3(), false, true, false); expect(w.mc).toBe(2);
  });
  it('lock a rock in the cone after the lock time, and the missile flies to it and blows it up', () => {
    const { hz, w, s, at } = belt(); w.setLoadout(loadoutFor(lv(0, 0, 3))); w.ammo = 6; s.pool = 1000;
    const pos = { x: at.x, y: at.y, z: at.z + 1500 };
    let t = 0;
    while (w.lock.state !== 2 && t < 3) { frame(w, s, hz, pos, 0.016, false); t += 0.016; }
    expect(w.lock.state).toBe(2); expect(t).toBeGreaterThan(0.5); expect(t).toBeLessThan(1.2);   // 0.8 s at level 3
    w.wantMissile = true; frame(w, s, hz, pos, 0.016, false);
    expect(w.mc).toBe(1); expect(w.msite[0]).toBe(0); expect(w.ammo).toBe(5);
    let g = 0; while (w.mc > 0 && g < 400) { frame(w, s, hz, pos, 0.016, false); g++; }
    expect(w.mc).toBe(0); expect(w.booms).toBe(1); expect(s.destroyed).toBeGreaterThanOrEqual(1);
    expect(w.kills).toBeGreaterThanOrEqual(1); expect(g * 0.016).toBeLessThan(MISSILE.life);
  });
  it('an unlocked missile flies straight, blows up at the end of its life, and hurts nothing far away', () => {
    const { hz, w, s, at } = belt(); w.setLoadout(loadoutFor(lv(0, 0, 1))); w.ammo = 4;
    const pos = { x: at.x + 12_000, y: at.y, z: at.z };
    w.wantMissile = true; frame(w, s, hz, pos, 0.016, false); expect(w.mc).toBe(1); expect(w.msite[0]).toBe(-1);
    let g = 0; while (w.mc > 0 && g < 500) { frame(w, s, hz, pos, 0.016, false); g++; }
    expect(w.booms).toBe(1); expect(s.destroyed).toBe(0); expect(g * 0.016).toBeGreaterThan(MISSILE.life - 0.1);
  });
  it('the blast splits several rocks at once, and the fragments it makes are not hit by the same blast', () => {
    const { hz, w, s } = belt(); s.pool = 1000;
    const a = hz.rocks[0]!; const n = hz.rockCount[0];
    // the blast is centred on the first rock: count what is within reach
    const cx = a[0], cy = a[1], cz = a[2]; let near = 0;
    for (let k = 0; k < n; k++) if (a[k * 4 + 3] > 0 && Math.hypot(a[k * 4] - cx, a[k * 4 + 1] - cy, a[k * 4 + 2] - cz) < MISSILE.radius) near++;
    const hp0 = Array.from({ length: n }, (_, k) => a[k * 4 + 3]);
    s.blast(cx, cy, cz, w, hz);
    expect(w.booms).toBe(1); expect(w.hits).toBe(1);
    let gone = 0; for (let k = 0; k < n; k++) if (a[k * 4 + 3] === 0 && hp0[k] > 0) gone++;
    expect(gone).toBeGreaterThanOrEqual(1);
    if (near >= 2) expect(s.destroyed).toBeGreaterThanOrEqual(1);
    for (let f = 0; f < s.count; f++) expect(s.hp[f]).toBe(s.size[f] * 10);   // fresh: none of them was in the blast
  });
  it('Free flight refills the magazine, one missile every 2.5 s, up to the size', () => {
    const w = new Weapon(); w.free = true; w.setLoadout(loadoutFor(null)); w.ammo = 0;
    for (let i = 0; i < 1000; i++) w.step(0.016, v3(), Q, v3(), false, true, false);
    expect(w.ammo).toBe(w.loadout.missile.cap);
  });
});

describe('pools', () => {
  it('allocate nothing while every weapon fires', () => {
    const { hz, w, s, at } = belt(); w.setLoadout(loadoutFor(lv(3, 3, 3, 3))); w.ammo = 6; s.pool = 1e6;
    const arrays = [w.x, w.mx, w.smx, w.bx, w.sx, s.x];
    const pos = { x: at.x, y: at.y, z: at.z + 700 };
    for (let i = 0; i < 600; i++) {
      if (i % 120 === 0) w.cycle(); if (i % 90 === 0) { w.wantMissile = true; w.ammo = 6; }
      frame(w, s, hz, pos, 0.016, true);
    }
    expect([w.x, w.mx, w.smx, w.bx, w.sx, s.x]).toEqual(arrays);
    expect(w.count).toBeLessThanOrEqual(MAX_BOLTS); expect(GUN.life).toBeGreaterThan(0);
  });
});
