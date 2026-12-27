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
