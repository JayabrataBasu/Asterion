import { describe, expect, it } from 'vitest';
import { Poi } from '../src/sim/galaxy';
import { WREN } from '../src/sim/ships';
import {
  ALERT, BEAM_FULL, BEAM_GONE, BELT_RADIUS, BELT_ROCKS, BELT_ROCK_MAX, BELT_ROCK_MIN, CHIP_SCRAP_MAX, COMET_DAMAGE, COMET_HEAD, COMET_LONG,
  COMET_SHORT, HK, Hazards, PULSAR_PERIOD, PULSAR_RANGE, PULSAR_RATE, STORM_FULL, STORM_LEVEL, STORM_POINTS, STORM_RANGE, axes, beamGain,
  beltRocks, cometOffset, cometPeriod, jetAt, pulsarDps, rockDamage, segment, stormLevel, stormPoints,
} from './hazards';
import { v3 } from './math';
import { Sites, type Site } from './sites';
import { makeSystem } from './system';
import { CONTACT_MAX } from './voyageHull';

const site = (index: number, kind: number, x = 0, y = 0, z = 0, seed = 0.37): Site => ({ index, kind, pos: v3(x, y, z), seed, link: -1, state: 'known' });
function world(...list: Site[]): { sites: Sites; hz: Hazards } {
  const sites = new Sites(makeSystem(), list);
  sites.enabled = true; sites.look(v3());
  return { sites, hz: new Hazards(sites) };
}
const dist = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

describe('pinned to the 2D rules', () => {
  it('reads 2D ranges at HK units a 2D unit', () => {
    expect(PULSAR_RANGE).toBe(320 * HK); expect(STORM_RANGE).toBe(420 * HK); expect(STORM_FULL).toBe(300 * HK);
    expect(PULSAR_RATE).toBe(12); expect(STORM_LEVEL).toBe(0.3);
  });
});

describe('pulsar', () => {
  it('damage falls linearly with distance, to nothing at the range', () => {
    expect(pulsarDps(0, 1)).toBe(12);
    expect(pulsarDps(PULSAR_RANGE / 2, 1)).toBeCloseTo(6, 9);
    expect(pulsarDps(PULSAR_RANGE, 1)).toBe(0);
    expect(pulsarDps(PULSAR_RANGE * 2, 1)).toBe(0);
    let last = Infinity;
    for (let d = 0; d < PULSAR_RANGE; d += PULSAR_RANGE / 20) { const v = pulsarDps(d, 1); expect(v).toBeLessThanOrEqual(last); last = v; }
  });
  it('only in the beam: full inside the cone, none from its edge', () => {
    expect(beamGain(1)).toBe(1); expect(beamGain(Math.cos(BEAM_FULL))).toBe(1); expect(beamGain(Math.cos(BEAM_GONE))).toBe(0);
    expect(beamGain(0)).toBe(0);
    const mid = beamGain(Math.cos((BEAM_FULL + BEAM_GONE) / 2));
    expect(mid).toBeGreaterThan(0); expect(mid).toBeLessThan(1);
    expect(pulsarDps(1000, 0)).toBe(0);
  });
  it('is times one minus the EM resist (Wren 0)', () => {
    expect(WREN.resist.em).toBe(0);
    expect(pulsarDps(0, 1, 0.3)).toBeCloseTo(12 * 0.7, 9);
    expect(pulsarDps(0, 1, 1)).toBe(0);
  });
  it('sweeps round once a period, deterministically, in a unit axis', () => {
    const a = v3(), b = v3(), c = v3();
    jetAt(0.4, 3, a); jetAt(0.4, 3 + PULSAR_PERIOD, b); jetAt(0.4, 3, c);
    expect(Math.hypot(a.x, a.y, a.z)).toBeCloseTo(1, 9);
    expect(dist(a, c)).toBe(0);
    expect(dist(a, b)).toBeLessThan(1e-9);
    jetAt(0.4, 3 + PULSAR_PERIOD / 4, b);
    expect(a.x * b.x + a.y * b.y + a.z * b.z).toBeCloseTo(0, 6);   // a quarter turn: at right angles
    jetAt(0.9, 3, b);
    expect(dist(a, b)).toBeGreaterThan(1e-3);                       // another site: another sweep
  });
  it('hurts in the beam and not out of it, in a step of the flight', () => {
    const { hz } = world(site(0, Poi.Pulsar));
    const j = jetAt(0.37, 10, v3());
    const d = PULSAR_RANGE / 2;
    hz.step(10, 0.016, v3(j.x * d, j.y * d, j.z * d), 100);
    expect(hz.radiation).toBeCloseTo(6, 6); expect(hz.alert).toBe(ALERT.pulsarHit); expect(hz.alertLevel).toBe('critical');
    // at right angles to the jet's plane's axis, the beam is not there
    const a = v3(), b = v3(); axes(0.37, 1, a, b);
    const n = v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
    hz.step(10.016, 0.016, v3(n.x * d, n.y * d, n.z * d), 100);
    expect(hz.radiation).toBe(0); expect(hz.alert).toBe(ALERT.pulsarIn);
    hz.step(10.03, 0.016, v3(0, 0, PULSAR_RANGE * 1.3), 100);
    expect(hz.radiation).toBe(0); expect(hz.alert).toBe(ALERT.pulsarNear);
    hz.step(10.05, 0.016, v3(0, 0, PULSAR_RANGE * 3), 100);
    expect(hz.alert).toBe('');
  });
  it('moves away from the beam with the clock: the same place is hit at one time and not at another', () => {
    const { hz } = world(site(0, Poi.Pulsar));
    const j = jetAt(0.37, 0, v3()), p = v3(j.x * 3000, j.y * 3000, j.z * 3000);
    hz.step(0, 0.016, p, 0); expect(hz.radiation).toBeGreaterThan(0);
    hz.step(PULSAR_PERIOD / 4, 0.016, p, 0); expect(hz.radiation).toBe(0);
  });
});

describe('ion storm', () => {
  it('has full strength in the middle and none outside, falling between', () => {
    expect(stormLevel(0)).toBe(1); expect(stormLevel(STORM_FULL)).toBe(1); expect(stormLevel(STORM_RANGE)).toBe(0); expect(stormLevel(STORM_RANGE * 2)).toBe(0);
    expect(stormLevel((STORM_FULL + STORM_RANGE) / 2)).toBeCloseTo(0.5, 9);
    // 2D: the shields are out above 0.3, which is at 120 + ... of the 120 ramp
    expect(stormLevel(STORM_RANGE - 0.7 * (STORM_RANGE - STORM_FULL))).toBeCloseTo(0.7, 9);
  });
  it('its cloud is the same for a seed, inside its range, and denser in the middle', () => {
    const a = new Float32Array(STORM_POINTS * 3), b = new Float32Array(STORM_POINTS * 3);
    expect(stormPoints(0.5, a)).toBe(STORM_POINTS); stormPoints(0.5, b);
    expect(Array.from(a)).toEqual(Array.from(b));
    let inner = 0;
    for (let i = 0; i < STORM_POINTS; i++) {
      const d = Math.hypot(a[i * 3], a[i * 3 + 1], a[i * 3 + 2]);
      expect(d).toBeLessThanOrEqual(STORM_RANGE + 1);
      if (d < STORM_RANGE / 2) inner++;
    }
    expect(inner).toBeGreaterThan(STORM_POINTS * 0.2);
  });
  it('the flight reads the level at the ship, and warns before and inside', () => {
    const { hz } = world(site(0, Poi.IonStorm));
    hz.step(1, 0.016, v3(STORM_RANGE * 1.2, 0, 0), 0);
    expect(hz.storm).toBe(0); expect(hz.alert).toBe(ALERT.stormNear);
    hz.step(1.1, 0.016, v3(0, 100, 0), 0);
    expect(hz.storm).toBe(1); expect(hz.alert).toBe(ALERT.stormIn);
    hz.step(1.2, 0.016, v3(STORM_RANGE * 2, 0, 0), 0);
    expect(hz.storm).toBe(0); expect(hz.alert).toBe('');
  });
});

describe('comet', () => {
  it('is at a position that is a function of the clock and the seed alone', () => {
    const a = v3(), b = v3();
    cometOffset(0.61, 123.4, a); cometOffset(0.61, 123.4, b);
    expect(dist(a, b)).toBe(0);
    cometOffset(0.61, 123.4 + cometPeriod(0.61), b);
    expect(dist(a, b)).toBeLessThan(1e-6);          // back after one period
    cometOffset(0.62, 123.4, b);
    expect(dist(a, b)).toBeGreaterThan(1);
  });
  it('keeps to its ellipse, through the site, and takes a period of 120 to 200 s', () => {
    for (const seed of [0.1, 0.5, 0.9]) {
      const p = cometPeriod(seed); expect(p).toBeGreaterThanOrEqual(120); expect(p).toBeLessThanOrEqual(200);
      const o = v3();
      let near = Infinity, far = 0;
      for (let t = 0; t < p; t += p / 400) { cometOffset(seed, t, o); const d = Math.hypot(o.x, o.y, o.z); near = Math.min(near, d); far = Math.max(far, d); }
      expect(near).toBeLessThan(COMET_LONG * 0.05);           // it comes through the site
      expect(far).toBeLessThanOrEqual(2 * COMET_LONG + 1); expect(far).toBeGreaterThan(COMET_LONG);
    }
    expect(COMET_SHORT).toBeLessThan(COMET_LONG);
  });
  it('touching the head costs heavy damage once, then it must wait', () => {
    const { hz } = world(site(0, Poi.Comet, 5000, 0, 0));
    const t = 50, o = v3(); cometOffset(0.37, t, o);
    const head = v3(5000 + o.x, o.y, o.z);
    hz.step(t - 0.016, 0.016, head, 100);    // first: a grace on the first step
    hz.step(t, 0.016, head, 100);
    expect(hz.contact).toBe(0);              // in the grace
    const { hz: h2 } = world(site(0, Poi.Comet, 5000, 0, 0));
    h2.step(t - 2, 0.016, v3(1e6, 0, 0), 0);
    for (let k = 0; k < 100; k++) h2.step(t - 1.9 + k * 0.016, 0.016, v3(1e6, 0, 0), 0);
    h2.step(t, 0.016, head, 100);
    expect(h2.contact).toBe(COMET_DAMAGE); expect(COMET_DAMAGE).toBeGreaterThan(25);
    h2.step(t + 0.016, 0.016, head, 100); expect(h2.contact).toBe(0);
    h2.step(t + 3.1, 3.1, head, 100); expect(h2.contact).toBe(0);   // the clock jumped: a grace
  });
  it('a cruise step through the head still touches it', () => {
    const { hz } = world(site(0, Poi.Comet));
    const t = 20, o = v3(); cometOffset(0.37, t, o);
    for (let k = 0; k < 120; k++) hz.step(t - 2 + k * 0.016, 0.016, v3(-1e6, 0, 0), 0);
    // the ship's last position is 400 units short of the head (more than its reach) and this step ends 400 past it
    const dir = norm3(o.x + 1, o.y + 1, o.z + 1);
    hz.step(t - 0.05, 0.05, v3(o.x - dir.x * 400, o.y - dir.y * 400, o.z - dir.z * 400), 0);
    expect(hz.contact).toBe(0);
    hz.step(t, 0.05, v3(o.x + dir.x * 400, o.y + dir.y * 400, o.z + dir.z * 400), 20000);
    expect(hz.contact).toBe(COMET_DAMAGE);
    expect(COMET_HEAD).toBeGreaterThan(0);
  });
  it('warns when its head is near', () => {
    const { hz } = world(site(0, Poi.Comet));
    const t = 20, o = v3(); cometOffset(0.37, t, o);
    hz.step(t, 0.016, v3(o.x + 8000, o.y, o.z), 0);
    expect(hz.alert).toBe(ALERT.cometIn);
    hz.step(t + 0.016, 0.016, v3(o.x + 20000, o.y, o.z), 0);
    expect(hz.alert).toBe(ALERT.cometNear);
  });
});
function norm3(x: number, y: number, z: number): { x: number; y: number; z: number } { const l = Math.hypot(x, y, z); return { x: x / l, y: y / l, z: z / l }; }

describe('ore belt', () => {
  it('has the same dense rocks for a seed, inside its radius, not touching', () => {
    const a = new Float32Array(BELT_ROCKS * 4), b = new Float32Array(BELT_ROCKS * 4);
    const n = beltRocks(0.8, a); beltRocks(0.8, b);
    expect(n).toBe(BELT_ROCKS);
    expect(Array.from(a)).toEqual(Array.from(b));
    const c = new Float32Array(BELT_ROCKS * 4); beltRocks(0.81, c);
    expect(Array.from(c)).not.toEqual(Array.from(a));
    for (let i = 0; i < n; i++) {
      const r = a[i * 4 + 3];
      expect(r).toBeGreaterThanOrEqual(BELT_ROCK_MIN); expect(r).toBeLessThanOrEqual(BELT_ROCK_MAX);
      expect(Math.hypot(a[i * 4], a[i * 4 + 1], a[i * 4 + 2])).toBeLessThanOrEqual(BELT_RADIUS + 1);
      for (let j = 0; j < i; j++) expect(Math.hypot(a[i * 4] - a[j * 4], a[i * 4 + 1] - a[j * 4 + 1], a[i * 4 + 2] - a[j * 4 + 2])).toBeGreaterThan(r + a[j * 4 + 3]);
    }
  });
  it('is dense: several rocks within 600 units of the middle', () => {
    const a = new Float32Array(BELT_ROCKS * 4); const n = beltRocks(0.3, a);
    let near = 0;
    for (let i = 0; i < n; i++) if (Math.hypot(a[i * 4], a[i * 4 + 1], a[i * 4 + 2]) < 700) near++;
    expect(near).toBeGreaterThanOrEqual(5);
  });
  it('a hard strike costs the contact rule, a gentle touch costs nothing and a rock', () => {
    expect(rockDamage(22)).toBe(0); expect(rockDamage(10)).toBe(0);
    expect(rockDamage(32)).toBeCloseTo(8 + 0.4 * 10, 9); expect(rockDamage(1e6)).toBe(CONTACT_MAX);
  });
  it('the flight chips a rock touched gently for scrap, once, and is hurt striking one fast', () => {
    const { hz } = world(site(0, Poi.OreBelt));
    const rocks = new Float32Array(BELT_ROCKS * 4); beltRocks(0.37, rocks);
    hz.step(0, 0.016, v3(1e6, 0, 0), 0);                   // far: nothing made
    expect(hz.rocks[0]).toBeNull();
    hz.step(0.016, 0.016, v3(BELT_RADIUS * 1.1, 0, 0), 0);  // in range: made
    expect(hz.rocks[0]).not.toBeNull(); expect(hz.live[0]).toBe(1);
    expect(hz.alert).toBe(ALERT.beltIn);
    const at = (k: number, over: number) => v3(rocks[k * 4] + rocks[k * 4 + 3] + over, rocks[k * 4 + 1], rocks[k * 4 + 2]);
    hz.step(0.03, 0.016, at(0, 0.5), 5);
    expect(hz.bounced).toBe(true); expect(hz.scrap).toBeGreaterThanOrEqual(2); expect(hz.contact).toBe(0);
    expect(Math.hypot(hz.chip.x - hz.push.x, hz.chip.y - hz.push.y, hz.chip.z - hz.push.z)).toBeCloseTo(200, 3);   // the chip flies off clear of the ship
    hz.step(0.05, 0.016, at(0, 0.5), 5);
    expect(hz.scrap).toBe(0);                                // once per rock
    // fast: damage, after the grace
    for (let k = 0; k < 120; k++) hz.step(2 + k * 0.016, 0.016, v3(BELT_RADIUS * 1.5, 0, 0), 0);
    hz.step(4, 0.016, at(1, 0.5), 100);
    expect(hz.contact).toBeCloseTo(8 + 0.4 * 78, 6); expect(hz.scrap).toBe(0);
    expect(dist(hz.push, v3(rocks[4], rocks[5], rocks[6]))).toBeGreaterThan(rocks[7]);
    expect(CHIP_SCRAP_MAX).toBeLessThan(BELT_ROCKS * 3);
  });
  it('gives at most CHIP_SCRAP_MAX for good: a return, a reload or a jump does not refill the belt', () => {
    const rocks = new Float32Array(BELT_ROCKS * 4); beltRocks(0.37, rocks);
    const saved = new Map<number, number>();   // the Voyage's record
    let total = 0;
    for (let visit = 0; visit < 4; visit++) {
      const { hz } = world(site(0, Poi.OreBelt));   // a new Game each visit
      hz.load(i => saved.get(i) ?? 0);
      hz.step(0, 0.016, v3(BELT_RADIUS * 1.1, 0, 0), 0);
      for (let k = 0; k < BELT_ROCKS; k++) {
        hz.step(1 + k * 0.1, 0.016, v3(rocks[k * 4] + rocks[k * 4 + 3] + 0.5, rocks[k * 4 + 1], rocks[k * 4 + 2]), 5);
        total += hz.scrap; saved.set(0, Math.max(saved.get(0) ?? 0, hz.gathered[0]));
      }
    }
    expect(total).toBe(CHIP_SCRAP_MAX);
  });
  it('lets the rocks go beyond its range and on a dispose', () => {
    const { hz } = world(site(0, Poi.OreBelt));
    hz.step(0, 0.016, v3(BELT_RADIUS * 2, 0, 0), 0);
    expect(hz.rocks[0]).not.toBeNull();
    hz.step(0.1, 0.016, v3(1e6, 0, 0), 0);
    expect(hz.rocks[0]).toBeNull(); expect(hz.live[0]).toBe(0);
    hz.step(0.2, 0.016, v3(BELT_RADIUS * 2, 0, 0), 0);
    hz.dispose();
    expect(hz.rocks[0]).toBeNull();
  });
});

describe('everywhere else', () => {
  it('does nothing when the sites are off (Free flight) and for other kinds', () => {
    const { sites, hz } = world(site(0, Poi.Pulsar), site(1, Poi.Beacon, 100, 0, 0));
    sites.enabled = false;
    hz.step(0, 0.016, v3(0, 0, 0), 0);
    expect(hz.radiation).toBe(0); expect(hz.alert).toBe(''); expect(hz.live[0]).toBe(0);
    sites.enabled = true;
    hz.step(0.1, 0.016, v3(100, 0, 0), 0);
    expect(hz.live[1]).toBe(0);
  });
  it('segment finds the nearest point of a step', () => {
    const near = v3();
    expect(segment(0, 0, 0, 10, 0, 0, 5, 3, 0, near)).toBe(9); expect(near.x).toBe(5);
    expect(segment(0, 0, 0, 10, 0, 0, -4, 0, 0, near)).toBe(16); expect(near.x).toBe(0);
    expect(segment(1, 1, 1, 1, 1, 1, 1, 1, 2, near)).toBe(1);
  });
});
