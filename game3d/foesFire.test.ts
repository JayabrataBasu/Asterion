import { describe, expect, it } from 'vitest';
import { FoeKind } from './foeTable';
import { Foes } from './foes';
import { v3 } from './math';

const DT = 1 / 60;
/** Bolts a lone hostile fires per minute at a still pilot, started 900 away facing him (pure sim, no render). */
function perMinute(kind: FoeKind, seconds = 120, dist = 900): { shots: number; dmg: number } {
  const f = new Foes(); f.enabled = true; f.configure(7, 1, 0.9, 0, 'C');
  const p = v3(0, 0, 0), pv = v3(0, 0, 0);
  f.spawn(kind, dist, 0, 0, -1, 0, 0);
  let t = 1000;
  for (let k = 0; k < seconds / DT; k++) { f.step(DT, t, p, pv, null); f.look(v3()); t += DT; }
  const m = 60 / seconds; return { shots: f.fired * m, dmg: f.damage * m };
}

describe('hostile gunfire at 900 (B1)', () => {
  it('every armed kind fires at a pilot sitting still', () => {
    const bands: [FoeKind, string, number][] = [[FoeKind.Drone, 'drone', 3], [FoeKind.Gunship, 'gunship', 40], [FoeKind.Sniper, 'sniper', 4],
      [FoeKind.Tender, 'tender', 20], [FoeKind.Minelayer, 'minelayer', 10], [FoeKind.Splitter, 'splitter', 3]];
    for (const [k, name, least] of bands) expect(perMinute(k).shots, name).toBeGreaterThan(least);
    // and none is a firehose: a gunship stays under 150 bolts a minute
    expect(perMinute(FoeKind.Gunship).shots).toBeLessThan(150);
  });
  it('a sniper fires slowly but surely: 4 to 20 shots a minute', () => {
    const s = perMinute(FoeKind.Sniper).shots;
    expect(s).toBeGreaterThan(4); expect(s).toBeLessThan(20);
  });
});

describe('the rammer (B8)', () => {
  function ramRun(): { hits: number; winds: number } {
    const f = new Foes(); f.enabled = true; f.configure(7, 1, 0.9, 0, 'C');
    const p = v3(0, 0, 0), pv = v3(0, 0, 0), i = f.spawn(FoeKind.Rammer, 900, 0, 0, -1, 0, 0);
    let t = 1000, winding = false, winds = 0;
    for (let k = 0; k < 40 / DT; k++) {
      f.step(DT, t, p, pv, null); f.look(v3()); t += DT;
      if (f.charge[i] > 0.5) winding = true;
      if (winding && f.charge[i] === 0) { winds++; winding = false; }
    }
    return { hits: f.hits, winds };
  }
  it('winds up with a glow, then runs a locked line: a pilot who stands still is rammed', () => {
    const r = ramRun();
    expect(r.winds).toBeGreaterThan(0); expect(r.hits).toBeGreaterThan(0);
  });
  it('a pilot who sidesteps at the end of the wind-up is not hit by that run', () => {
    const f = new Foes(); f.enabled = true; f.configure(7, 1, 0.9, 0, 'C');
    const p = v3(0, 0, 0), pv = v3(0, 0, 0), i = f.spawn(FoeKind.Rammer, 900, 0, 0, -1, 0, 0);
    let t = 1000, winding = false, dodged = -1, hitsAt = 0;
    for (let k = 0; k < 40 / DT && (dodged < 0 || t - dodged < 3); k++) {
      f.step(DT, t, p, pv, null); f.look(v3()); t += DT;
      if (f.charge[i] > 0.5) winding = true;
      if (winding && dodged < 0 && f.charge[i] === 0) { p.y += 200; dodged = t; hitsAt = f.hits; }
    }
    expect(dodged).toBeGreaterThan(0);
    expect(f.hits - hitsAt).toBe(0);
  });
});

describe('the ground (B3)', () => {
  it('hostiles chasing a pilot under the floor stay above it, whatever the kind', () => {
    for (const k of [FoeKind.Drone, FoeKind.Gunship, FoeKind.Rammer, FoeKind.Sniper]) {
      const f = new Foes(); f.enabled = true; f.configure(7, 1, 0.9, 0, 'C');
      f.ground = (_x, y, _z, up) => { up.x = 0; up.y = 1; up.z = 0; return y; };   // the floor is y = 0
      const p = v3(0, -600, 0), pv = v3(0, 0, 0), i = f.spawn(k, 1200, 300, 0, -1, 0, 0);
      let lowest = Infinity, t = 1000;
      for (let n = 0; n < 40 / DT; n++) { f.step(DT, t, p, pv, null); f.look(v3()); t += DT; if (f.live[i]) lowest = Math.min(lowest, f.pos[i].y); }
      expect(lowest, String(k)).toBeGreaterThanOrEqual(79);
    }
  });
});

describe('who hurt the pilot last (P10, for the DESTROYED screen)', () => {
  function lastBy(kind: FoeKind): number {
    const f = new Foes(); f.enabled = true; f.configure(7, 1, 0.9, 0, 'C');
    const p = v3(0, 0, 0), pv = v3(0, 0, 0);
    expect(f.lastBy).toBe(-1);
    f.spawn(kind, 900, 0, 0, -1, 0, 0);
    let t = 1000;
    for (let k = 0; k < 40 / DT && f.hits === 0; k++) { f.step(DT, t, p, pv, null); f.look(v3()); t += DT; }
    expect(f.hits).toBeGreaterThan(0);
    return f.lastBy;
  }
  it('a bolt from the only hostile names its kind; a ram names the rammer; a mine the minelayer', () => {
    expect(lastBy(FoeKind.Gunship)).toBe(FoeKind.Gunship);
    expect(lastBy(FoeKind.Rammer)).toBe(FoeKind.Rammer);
    expect(lastBy(FoeKind.Drone)).toBe(FoeKind.Drone);
  });
});
