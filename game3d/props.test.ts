import { describe, expect, it } from 'vitest';
import { v3 } from './math';
import { PROP_CAP, PROP_MESHES, Props, RING_MESH, shipMesh, sizeTraffic } from './props';
import { SHIP_SHAPES, lengthOf, variantOf } from './shipShapes';
import { SPIN } from './stationDraw';
import { shapeOf } from './stationShape';
import { Station, StationType, stationOf } from './stations';
import { makeSystem } from './system';
import { ROLES, Role, Traffic, buildPlan } from './traffic';

const helix = makeSystem(), def0 = stationOf(helix)!;
const TAN = Math.tan(Math.PI / 6);
function station(type: StationType, enabled = true): Station { const st = new Station({ ...def0, type }); st.enabled = enabled; st.look(v3()); return st; }
const camAt = (st: Station, k: number) => v3(st.rel.x + def0.axis.x * k, st.rel.y + def0.axis.y * k, st.rel.z + def0.axis.z * k);
const col = (p: Props, i: number, c: number) => [p.rot[i * 9 + c * 3], p.rot[i * 9 + c * 3 + 1], p.rot[i * 9 + c * 3 + 2]];
const dot = (a: number[], b: { x: number; y: number; z: number }) => a[0] * b.x + a[1] * b.y + a[2] * b.z;
const L = (a: number[]) => Math.hypot(a[0], a[1], a[2]);

function traffic(roles: Role[], dist = 900) {
  const tr = new Traffic(); const pl = buildPlan(helix, def0, { wealth: 0.9, piracy: 0.05, faction: 'THE ASH CONCORD', factionIndex: 1 });
  tr.configure([...pl, ...pl].slice(0, 14), []); tr.enabled = true; tr.step(100, 0.016, v3());
  roles.forEach((role, k) => {
    tr.ship[k] = k; tr.visible[k] = 1; tr.role[k] = role; tr.len[k] = ROLES[role].length; tr.rel[k].x = k * 200; tr.rel[k].y = 0; tr.rel[k].z = -dist;
    tr.fwd[k].x = 0.6; tr.fwd[k].y = 0; tr.fwd[k].z = 0.8; tr.speed[k] = 100; tr.state[k] = 1;
  });
  return tr;
}

describe('props: the station as meshes', () => {
  it('a Depot is its still hub and its ring; the others one hull; the hub keeps the station\'s pose', () => {
    for (const type of [StationType.Depot, StationType.Armory]) {
      const st = station(type), p = new Props();
      p.addStation(st, camAt(st, 5_000), 67, TAN, 10);
      expect(p.n).toBe(type === StationType.Depot ? 2 : 1);
      expect(p.mesh[0]).toBe(type);
      expect(PROP_MESHES[p.mesh[0]]).toBe(shapeOf(type).hull);
      // x along the bay's axis, y its up: the slot's world place is where the contract says
      const x = col(p, 0, 0), y = col(p, 0, 1);
      expect(dot(x, def0.axis)).toBeCloseTo(1, 6); expect(dot(y, def0.up)).toBeCloseTo(1, 6);
      expect(p.pos[0]).toBe(st.rel.x);
    }
  });
  it('only the ring turns, at SPIN about the axis', () => {
    const st = station(StationType.Depot), a = new Props(), b = new Props();
    a.addStation(st, camAt(st, 5_000), 67, TAN, 10); b.addStation(st, camAt(st, 5_000), 67, TAN, 12);
    expect(a.mesh[1]).toBe(RING_MESH);
    for (let i = 0; i < 9; i++) expect(a.rot[i]).toBe(b.rot[i]);   // hub still
    const ya = col(a, 1, 1), yb = col(b, 1, 1);
    expect(Math.acos(Math.min(1, ya[0] * yb[0] + ya[1] * yb[1] + ya[2] * yb[2]))).toBeCloseTo(2 * SPIN, 5);
    expect(dot(col(a, 1, 0), def0.axis)).toBeCloseTo(1, 6);
  });
  it('the bay glows with the docking; tiny, far or off: no mesh (the painter\'s knot and marker stand in)', () => {
    const st = station(StationType.Armory), p = new Props();
    p.addStation(st, camAt(st, 5_000), 67, TAN, 0, 0); const g0 = p.glow[0];
    p.clear(); p.addStation(st, camAt(st, 5_000), 67, TAN, 0, 1); expect(p.glow[0]).toBeGreaterThan(g0 * 2);
    p.clear(); p.addStation(st, camAt(st, 150_000), 67, TAN, 0); expect(p.n).toBe(0);
    p.clear(); p.addStation(station(StationType.Armory, false), camAt(st, 5_000), 67, TAN, 0); expect(p.n).toBe(0);
    p.clear(); p.addStation(st, camAt(st, 20_000), 67, TAN, 0); expect(p.n).toBe(1);
  });
});

/** As the game's frame: each ship's size and lean for a camera at the origin looking down -z, then the meshes. */
function add(p: Props, tr: Traffic, t: number): void { sizeTraffic(tr, v3(), { x: 0, y: 0, z: 0, w: 1 }, 67, TAN, t); p.addTraffic(tr, t); }

describe('props: the ambient ships as meshes', () => {
  it('each ship: its role\'s variant by seed, nose along its heading, scaled to the role\'s length, faction livery', () => {
    const roles = [Role.Hauler, Role.Shuttle, Role.Patrol], tr = traffic(roles), p = new Props();
    add(p, tr, 5);
    expect(p.n).toBe(3);
    roles.forEach((role, k) => {
      const seed = tr.def(k)!.seed, v = variantOf(seed, role);
      expect(p.mesh[k]).toBe(shipMesh(role, v));
      expect(PROP_MESHES[p.mesh[k]]).toBe(SHIP_SHAPES[role][v].mesh);
      const x = col(p, k, 0), s = ROLES[role].length / lengthOf(SHIP_SHAPES[role][v]);
      expect(L(x)).toBeCloseTo(s * tr.boost[k], 4); expect(tr.boost[k]).toBeGreaterThanOrEqual(1);
      expect(dot(x, tr.fwd[k]) / L(x)).toBeCloseTo(1, 5);
      expect(col(p, k, 1)[1]).toBeGreaterThan(0);   // level, upright
      expect(Math.max(p.livery[k * 3], p.livery[k * 3 + 1], p.livery[k * 3 + 2])).toBeLessThanOrEqual(1.16);
    });
  });
  it('a drifter tumbles: its frame turns with the clock', () => {
    const tr = traffic([Role.Drifter]), a = new Props(), b = new Props();
    add(a, tr, 5); add(b, tr, 9);
    let d = 0; for (let i = 0; i < 9; i++) d += Math.abs(a.rot[i] - b.rot[i]);
    expect(d).toBeGreaterThan(0.3);
  });
  it('far ships are left to the painter\'s speck; twelve ships and the station fit the cap', () => {
    const far = new Props(); add(far, traffic([Role.Hauler], 1_000_000), 0); expect(far.n).toBe(0);
    const tr = traffic(Array.from({ length: 12 }, (_, k) => k % 4)), p = new Props(), st = station(StationType.Depot);
    p.addStation(st, camAt(st, 5_000), 67, TAN, 0); add(p, tr, 0);
    expect(p.n).toBe(14); expect(p.n).toBeLessThanOrEqual(PROP_CAP);
  });
  it('costs nothing to speak of (12 ships and a station, under 0.05 ms)', () => {
    const tr = traffic(Array.from({ length: 12 }, (_, k) => k % 4)), p = new Props(), st = station(StationType.Depot), cam = camAt(st, 5_000);
    for (let i = 0; i < 200; i++) { p.clear(); p.addStation(st, cam, 67, TAN, i); add(p, tr, i); }
    const t0 = performance.now(), N = 2_000;
    for (let i = 0; i < N; i++) { p.clear(); p.addStation(st, cam, 67, TAN, i); add(p, tr, i); }
    expect((performance.now() - t0) / N).toBeLessThan(0.05);
  });
});
