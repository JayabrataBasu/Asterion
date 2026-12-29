import { describe, expect, it } from 'vitest';
import { v3 } from './math';
import { Act } from './npcPose';
import { stationOf } from './stations';
import { makeSystem } from './system';
import { Traffic, buildPlan } from './traffic';
import { RADIO_GAP, RADIO_MAX, RADIO_RANGE, Radio, lineOf } from './trafficRadio';

const sys = makeSystem(), st = stationOf(sys);
function world(): Traffic {
  const tr = new Traffic(); tr.configure(buildPlan(sys, st, { wealth: 0.8, piracy: 0.1, faction: 'THE ASH CONCORD', factionIndex: 1 }), sys.bodies, [], st); tr.enabled = true;
  return tr;
}
function put(tr: Traffic, ks: number[], at: number): void {
  tr.step(100, 0.016, v3(0, 0, 0));
  for (const k of ks) { tr.ship[k] = k; tr.visible[k] = 1; tr.state[k] = 1; tr.rel[k].x = at; tr.rel[k].y = 0; tr.rel[k].z = 0; }
}
describe('ship radio', () => {
  it('speaks at most once a gap, only for a ship within the range, and says who', () => {
    const tr = world(); put(tr, [0, 1, 2], 5_000);
    const r = new Radio(); let first = '';
    const lines: [number, string][] = [];
    for (let t = 0; t < 60; t += 0.5) { const l = r.step(0.5, t, tr, v3(0, 0, 0)); if (l) { lines.push([t, l]); if (!first) first = l; } }
    expect(lines.length).toBeGreaterThanOrEqual(4); expect(lines.length).toBeLessThanOrEqual(Math.floor(60 / RADIO_GAP) + 1);
    for (let i = 1; i < lines.length; i++) expect(lines[i][0] - lines[i - 1][0]).toBeGreaterThanOrEqual(RADIO_GAP - 0.01);
    for (const [, l] of lines) { expect(l.length).toBeLessThanOrEqual(RADIO_MAX); expect(l).toMatch(/[A-Z]{3}-[HSPD]\d{4}/); }
    const far = world(); put(far, [0, 1, 2], RADIO_RANGE + 500);
    expect(new Radio().step(40, 0, far, v3(0, 0, 0))).toBe('');
  });
  it('the ships take turns, nothing when off, nothing from a docked ship', () => {
    const tr = world(); put(tr, [0, 1, 2], 3_000);
    const r = new Radio(), from: number[] = [];
    for (let i = 0; i < 3; i++) { expect(r.step(RADIO_GAP, 0, tr, v3(0, 0, 0))).not.toBe(''); from.push(r.from); }
    expect(new Set(from).size).toBe(3);
    r.on = false; expect(r.step(100, 0, tr, v3(0, 0, 0))).toBe('');
    r.on = true; tr.state[0] = 0; tr.state[1] = 0; tr.state[2] = 0; expect(r.step(100, 0, tr, v3(0, 0, 0))).toBe('');
  });
  it('a ship in the queue asks for a slot', () => {
    const tr = world(); put(tr, [0], 2_000); tr.act[0] = Act.Hold;
    expect(lineOf(tr, 0, 10)).toContain('REQUESTING SLOT');
    expect(lineOf(tr, 0, 10)).toContain(st!.name);
  });
  it('never says an empty station name (B5)', () => {
    const tr = world(); put(tr, [0], 2_000); tr.act[0] = Act.Hold;
    tr.def(0)!.port = '';
    expect(lineOf(tr, 0, 10)).toContain('PORT, REQUESTING');
    expect(lineOf(tr, 0, 10)).not.toMatch(/: ,|:  /);
  });
});
