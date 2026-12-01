import { describe, expect, it } from 'vitest';
import {
  FAR_LOOK, MARKER_CELLS, TILES_FROM, cellsAcross, drawRadius, farItems, farPlan, newFarDraw,
} from './farLayer';
import { v3 } from './math';
import { type HistoryKey, carryHistory, keepsHistory } from './render';
import { BODY_IDS, makeSystem } from './system';

const CELL_K = 2 * Math.tan(Math.PI / 6) / 67;   // 1080 rows of 16 px

describe('far body sizes and the marker', () => {
  it('measures a body in cells across its radius', () => {
    expect(cellsAcross(6900, 185_000, CELL_K)).toBeCloseTo(6900 / 185_000 / CELL_K, 6);
    expect(cellsAcross(6900, 185_000, CELL_K)).toBeGreaterThan(2);
    expect(cellsAcross(6900, 776_000, CELL_K)).toBeLessThan(MARKER_CELLS);
    expect(cellsAcross(1, 0, CELL_K)).toBe(Infinity);
  });
  it('never draws a body smaller than the marker, and draws it at its true size from there on', () => {
    const d = 2_000_000, r = 100;
    expect(cellsAcross(r, d, CELL_K)).toBeLessThan(MARKER_CELLS);
    expect(drawRadius(r, d, CELL_K) / d / CELL_K).toBeCloseTo(MARKER_CELLS, 6);
    expect(drawRadius(6900, 185_000, CELL_K)).toBe(6900);
  });
  it('changes between marker and sphere without a step', () => {
    const r = 6900, at = r / (MARKER_CELLS * CELL_K);   // the distance where the true size is the marker's
    for (const k of [0.999, 1.001]) expect(Math.abs(drawRadius(r, at * k, CELL_K) / r - 1)).toBeLessThan(0.0011);
  });
  it('has a look for every kind of body', () => {
    for (const k of ['terran', 'gas', 'ice', 'desert', 'lava', 'moon'] as const) {
      expect(FAR_LOOK[k].col.every(c => c > 0 && c <= 1)).toBe(true);
    }
    expect(TILES_FROM).toBeLessThan(MARKER_CELLS);
  });
});

describe('farItems and farPlan', () => {
  const sys = makeSystem();
  const rel = sys.bodies.map(b => v3(b.pos.x - sys.bodies[0].pos.x, b.pos.y - sys.bodies[0].pos.y, b.pos.z - sys.bodies[0].pos.z));

  it('lists the bodies, then the moons, from the system', () => {
    const items = farItems(sys);
    expect(items.map(i => i.body)).toEqual([...BODY_IDS.map((_, i) => i), 0]);
    expect(items[1].ring).toBe(true);
    expect(items.filter(i => i.kind === 'gas').length).toBe(1);
    expect(items[6].kind).toBe('moon');
    expect(items[6].moonOf).toBe(0);
  });
  it('leaves out the active body and its moon, nearest first', () => {
    const items = farItems(sys), out = Array.from({ length: items.length }, newFarDraw);
    const n = farPlan(items, rel, sys.bodies.map(() => null), v3(), 0, CELL_K, () => false, out);
    expect(n).toBe(5);
    const shown = out.slice(0, n);
    expect(shown.map(d => d.item.body)).not.toContain(0);
    for (let i = 1; i < n; i++) expect(shown[i].dist).toBeGreaterThanOrEqual(shown[i - 1].dist);
  });
  it('draws the moon of a body that is not active', () => {
    const items = farItems(sys), out = Array.from({ length: items.length }, newFarDraw);
    const moonAt = v3(20_000, 0, 0);
    const n = farPlan(items, rel, sys.bodies.map((_, i) => i === 0 ? moonAt : null), v3(), 1, CELL_K, () => false, out);
    const moon = out.slice(0, n).find(d => d.item.kind === 'moon')!;
    expect(moon).toBeDefined();
    expect(moon.centre.x).toBeCloseTo(rel[0].x + 20_000, 6);
    expect(moon.own).toBe(false);
    farPlan(items, rel, sys.bodies.map((_, i) => i === 0 ? moonAt : null), v3(rel[0].x * 0.9, rel[0].y * 0.9, rel[0].z * 0.9), 1, CELL_K, () => false, out, i => i === 0);
    const near = out.find(d => d.item.kind === 'moon')!, home = out.find(d => d.item.body === 0 && d.item.kind !== 'moon')!;
    expect(near.own).toBe(near.cells >= TILES_FROM);   // its own world's moon layer, as near
    expect(home.own).toBe(false);                      // a land body: its root tiles
  });
  it('uses the real ground once it is built and large enough, a sphere of its kind before', () => {
    const items = farItems(sys), out = Array.from({ length: items.length }, newFarDraw);
    const cam = v3(rel[1].x * 0.5, rel[1].y * 0.5, rel[1].z * 0.5);   // halfway to the ringed body
    let n = farPlan(items, rel, sys.bodies.map(() => null), cam, 0, CELL_K, () => false, out);
    let ringed = out.slice(0, n).find(d => d.item.body === 1)!;
    expect(ringed.tiles).toBe(false); expect(ringed.sphere).toBe(true);
    n = farPlan(items, rel, sys.bodies.map(() => null), cam, 0, CELL_K, i => i === 1, out);
    ringed = out.slice(0, n).find(d => d.item.body === 1)!;
    expect(ringed.tiles).toBe(true); expect(ringed.sphere).toBe(false);
    expect(ringed.ring).toBe(false);   // the resolve lays the ring's haze, as near
    const gas = out.slice(0, n).find(d => d.item.kind === 'gas')!;
    expect(gas.tiles).toBe(false); expect(gas.own).toBe(false); expect(gas.sphere).toBe(true);
  });
  it('draws a gas giant with its own world layer once that is made, the marker behind it while small', () => {
    const items = farItems(sys), out = Array.from({ length: items.length }, newFarDraw);
    const g = sys.bodies.findIndex(b => b.kind === 'gas');
    const near = v3(rel[g].x * 0.9, rel[g].y * 0.9, rel[g].z * 0.9);
    let n = farPlan(items, rel, sys.bodies.map(() => null), near, 0, CELL_K, () => false, out, i => i === g);
    let gas = out.slice(0, n).find(d => d.item.body === g)!;
    expect(gas.own).toBe(true); expect(gas.tiles).toBe(false);
    expect(gas.sphere).toBe(gas.marker);
    const far = v3(-rel[g].x * 30, -rel[g].y * 30, -rel[g].z * 30);
    n = farPlan(items, rel, sys.bodies.map(() => null), far, 0, CELL_K, () => false, out, i => i === g);
    gas = out.slice(0, n).find(d => d.item.body === g)!;
    if (gas.cells >= TILES_FROM) expect(gas.own).toBe(true); else expect(gas.own).toBe(false);
    if (gas.marker) expect(gas.sphere).toBe(true);
  });
  it('puts a marker behind the real ground while the body is smaller than the marker', () => {
    const items = farItems(sys), out = Array.from({ length: items.length }, newFarDraw);
    const cam = v3(-rel[3].x * 2, -rel[3].y * 2, -rel[3].z * 2);   // far out on the other side
    const n = farPlan(items, rel, sys.bodies.map(() => null), cam, 0, CELL_K, () => true, out);
    const ice = out.slice(0, n).find(d => d.item.body === 3)!;
    expect(ice.cells).toBeLessThan(MARKER_CELLS);
    expect(ice.sphere).toBe(true); expect(ice.marker).toBe(true);
    expect(ice.radius).toBeGreaterThan(sys.bodies[3].radius);
  });
  it('allocates nothing per frame (reuses its output)', () => {
    const items = farItems(sys), out = Array.from({ length: items.length }, newFarDraw);
    const first = new Set(out), centres = new Set(out.map(d => d.centre));
    farPlan(items, rel, sys.bodies.map(() => null), v3(), 2, CELL_K, () => true, out);
    expect(out.length).toBe(first.size);
    for (const d of out) { expect(first.has(d)).toBe(true); expect(centres.has(d.centre)).toBe(true); }
  });
});

describe('carryHistory (a change of active body keeps the stability history)', () => {
  const key = (planet: string, x: number, time: number): HistoryKey =>
    ({ stab: 2, time, planet, tiles: 3, view: [x, 0, 0, 0, 0, 0, 1] });
  it('a new planet alone starts the history over', () => {
    expect(keepsHistory(key('a', 0, 0), key('b', 10, 0.016))).toBe(false);
  });
  it('the last frame moved by the shift, under the new planet, holds the next one', () => {
    const prev = key('a', 100, 0);
    carryHistory(prev, v3(-90, 0, 0), 'b');
    expect(prev.view[0]).toBe(10); expect(prev.planet).toBe('b');
    expect(keepsHistory(prev, key('b', 12, 0.016))).toBe(true);
  });
  it('carrying no history does nothing', () => {
    expect(() => carryHistory(null, v3(1, 2, 3), 'b')).not.toThrow();
  });
});
