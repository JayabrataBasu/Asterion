import { describe, expect, it } from 'vitest';
import { Galaxy } from '../src/sim/galaxy';
import { v3 } from './math';
import { LAUNCH_OUT, SPINDLE_HALF, stationOf } from './stations';
import { makeSystem } from './system';
import {
  BULK_LEN, KEEP_CLEAR, MAX_DEFS, MIN_DEFS, PLAN_NEAR, MIN_ROAM, SPECIAL_SLOTS, type ShipDef, Mode, ROLES, ROSTER, Role, SHIP_NEAR_SCAN, SHIP_SCAN_RANGE, ShipScan, Standing, TRAFFIC_CAP, TRAFFIC_LET_GO, TRAFFIC_RANGE, Traffic,
  buildPlan, cardOf, countNear, destAt, isHostile, newShipPose, poseAt, rosterFor, trafficCount,
} from './traffic';
import { DOCK_GAP } from './trafficLife';

const fac = { faction: 'THE ASH CONCORD', factionIndex: 1 };
const helix = makeSystem(); const helixStation = stationOf(helix);
const plan = (wealth = 0.6, piracy = 0.2, sys = helix, st = helixStation) => buildPlan(sys, st, { wealth, piracy, ...fac });
const clock = (t: number) => t;

describe('how many ships, by wealth and piracy', () => {
  it('richer systems have more, pirate-heavy ones fewer, always within 2 and MAX_DEFS', () => {
    expect(trafficCount(0.9, 0.05)).toBeGreaterThan(trafficCount(0.5, 0.05));
    expect(trafficCount(0.9, 0.05)).toBeGreaterThan(trafficCount(0.9, 0.9));
    expect(trafficCount(0.3, 0.7)).toBe(MIN_DEFS + MIN_ROAM);   // never a thin system: the near ships are always there
    expect(trafficCount(0.85, 0.1)).toBeGreaterThanOrEqual(MIN_DEFS + MIN_ROAM);
    for (let w = 0; w <= 1; w += 0.1) for (let p = 0; p <= 1; p += 0.1) { const n = trafficCount(w, p); expect(n).toBeGreaterThanOrEqual(MIN_DEFS + MIN_ROAM); expect(n).toBeLessThanOrEqual(MAX_DEFS); }
  });
  it('the plan has that many ships, a patrol pair whole', () => {
    for (let n = 0; n <= 20; n++) {
      const r = rosterFor(n);
      expect(r.length).toBeLessThanOrEqual(Math.min(n, MAX_DEFS));
      const leaders = r.filter(e => e.role === Role.Patrol && e.v === 0).length, wings = r.filter(e => e.role === Role.Patrol && e.v === 1).length;
      expect(leaders).toBe(wings);
    }
    expect(plan(0.9, 0.05).length).toBeGreaterThan(plan(0.3, 0.6).length);
    expect(plan(0.3, 0.6).length).toBeGreaterThanOrEqual(6);
  });
  it('the roster starts with a hauler and a shuttle and has every role', () => {
    expect(ROSTER[0].role).toBe(Role.Hauler); expect(ROSTER[1].role).toBe(Role.Shuttle);
    for (const r of [Role.Hauler, Role.Shuttle, Role.Patrol]) expect(ROSTER.some(e => e.role === r)).toBe(true);
    expect(ROSTER.length).toBe(MIN_DEFS);
  });
});

describe('the role tables', () => {
  it('every ship is slower than the boost (390) and the hauler is the longest hull and the slowest', () => {
    for (const r of ROLES) expect(r.speed * 1.5).toBeLessThan(390 * 1.2);
    expect(ROLES[Role.Hauler].length).toBeGreaterThan(ROLES[Role.Patrol].length);
    expect(ROLES[Role.Drifter].length).toBeGreaterThan(ROLES[Role.Shuttle].length); expect(ROLES[Role.Shuttle].length).toBeGreaterThan(ROLES[Role.Patrol].length);   // P2: a patrol is a fighter
    expect(ROLES[Role.Hauler].speed).toBeLessThan(ROLES[Role.Shuttle].speed);
    expect(ROLES[Role.Hauler].speed).toBeLessThan(206);   // catchable without boost
  });
});

describe('the plan', () => {
  it('is the same for the same galaxy, system and climate, and differs between systems', () => {
    const a = plan(), b = plan();
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    const g = new Galaxy(5), s7 = makeSystem(g.systems[7], 5), s8 = makeSystem(g.systems[8], 5);
    const p7 = buildPlan(s7, stationOf(s7), { wealth: 0.6, piracy: 0.2, ...fac }), p8 = buildPlan(s8, stationOf(s8), { wealth: 0.6, piracy: 0.2, ...fac });
    expect(JSON.stringify(p7)).not.toBe(JSON.stringify(p8));
  });
  it('names are registry marks (faction tag, role letter, number), unique, and the cards and prompts say so', () => {
    const p = plan(0.9, 0.05);
    expect(new Set(p.map(d => d.name)).size).toBe(p.length);
    for (const d of p) { expect(d.name).toMatch(/^CON-[HSPD]\d{4}$/); expect(d.name[4]).toBe(ROLES[d.role].letter); expect(d.prompt).toContain(d.name); expect(d.prompt.length).toBeLessThanOrEqual(26); }
  });
  it('every ship is neutral; the hostile hook is off', () => {
    for (const d of plan(0.9, 0.05)) { expect(d.standing).toBe(Standing.Neutral); expect(isHostile(d)).toBe(false); }
    expect(isHostile({ standing: Standing.Hostile })).toBe(true);
  });
  it('a system without a station has no ship that goes into a slot', () => {
    const p = plan(0.9, 0.05, helix, null);
    expect(p.length).toBeGreaterThan(5);
    for (const d of p) { expect(d.dockA).toBe(false); expect(d.dockB).toBe(false); }
    const out = newShipPose();
    for (const d of p) for (let t = 0; t < 4000; t += 37) expect(poseAt(d, t, out)).toBe(true);
  });
  it('haulers carry a good and name where they are bound; shuttles carry people; patrols none', () => {
    const p = plan(0.9, 0.05);
    for (const d of p) {
      if (d.role === Role.Hauler) expect(d.cargo).toMatch(/^\d+ UNITS (FOOD|ORE|FUEL CELLS|MEDICINE|PARTS|LUXURIES)$/);
      if (d.role === Role.Shuttle) expect(d.cargo).toMatch(/CREW|PASSENGERS/);
      if (d.role === Role.Patrol) expect(d.cargo).toContain('NONE');
      expect(destAt(d, 100).length).toBeGreaterThan(3);
      const c = cardOf(d, 100, 80); expect(c.name).toBe(d.name); expect(c.lines.join(' ')).toContain('NEUTRAL'); expect(c.body).toContain(ROLES[d.role].name);
    }
  });
});

describe('where a ship is: a function of the clock alone', () => {
  const p = plan(0.9, 0.05), a = newShipPose(), b = newShipPose();
  it('the same clock gives the same place, in any order (Continue agrees)', () => {
    for (const d of p) {
      const ts = [0, 10, 1234.5, 99999, 7, 1234.5];
      const first = ts.map(t => { poseAt(d, t, a); return [a.x, a.y, a.z, a.state]; });
      const again = [...ts].reverse().map(t => { poseAt(d, t, b); return [b.x, b.y, b.z, b.state]; }).reverse();
      expect(again).toEqual(first);
    }
  });
  it('moves without jumps: at most its peak speed over a step, but for docking and the line\'s end', () => {
    for (const d of p) {
      let last: [number, number, number] | null = null, lastState = 1;
      for (let t = 0; t < 6000; t += 0.5) {
        const live = poseAt(d, t, a);
        if (live && last && lastState !== 0) {
          const jump = Math.hypot(a.x - last[0], a.y - last[1], a.z - last[2]);
          // under 2.2 x the role's speed (a leg's peak is 1.5 x; long haulers cruise faster, up to 400)
          const cap = (d.role === Role.Hauler || d.follow >= 0 ? 300 * 2.2 : ROLES[d.role].speed * 2.2) * 0.5 + 1;
          if (d.mode === Mode.Wander) expect(jump).toBeLessThan(260 * 1.6 * 0.5 + 2);
          else if (d.mode !== Mode.Line || jump < d.span / 2) expect(jump).toBeLessThan(cap);
        }
        last = [a.x, a.y, a.z]; lastState = live ? a.state : 0;
      }
    }
  });
  it('headings are unit vectors and speeds are bounded', () => {
    for (const d of p) for (let t = 0; t < 3000; t += 13) {
      poseAt(d, t, a);
      expect(Math.hypot(a.fx, a.fy, a.fz)).toBeGreaterThan(0.99 - (a.state === 2 ? 0.01 : 0)); expect(Math.hypot(a.fx, a.fy, a.fz)).toBeLessThan(1.01);
      expect(a.speed).toBeLessThan(560);
    }
  });
  it('an orbiting pair keeps its distance: the follower flies the leader\'s loop BAY_LAG behind', () => {
    const lead = p.find(d => d.role === Role.Patrol && d.lag === 0)!, wing = p.find(d => d.role === Role.Patrol && d.lag > 0)!;
    expect(wing.centreName).toBe(lead.centreName);
    poseAt(lead, 500, a); poseAt(wing, 500, b);
    const gap = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    expect(gap).toBeGreaterThan(100); expect(gap).toBeLessThan(1_400);
  });
  it('a shuttle going in and out of the slot is hidden while docked, for its dwell, and leaves and arrives at the slot', () => {
    const d = p.find(x => x.role === Role.Shuttle && x.mode === Mode.Leg)!;
    expect(d.dockA).toBe(true); expect(d.runT).toBeGreaterThan(0);
    const period = 2 * d.legT + d.dwellA + d.dwellB + 2 * d.runT + d.qwait, S = { x: d.A.x - d.dA.x * d.qd, y: d.A.y - d.dA.y * d.qd, z: d.A.z - d.dA.z * d.qd };
    let hidden = 0, appears = 0, seen = 0, prev = -1;
    const dt = 0.25;
    for (let t = 0; t < period; t += dt) {
      const live = poseAt(d, t, a);
      if (!live) { hidden += dt; expect(a.state).toBe(0); expect(Math.hypot(a.x - S.x, a.y - S.y, a.z - S.z)).toBeLessThan(1e-6); }
      else seen += dt;
      if (live && prev === 0) { appears++; expect(Math.hypot(a.x - S.x, a.y - S.y, a.z - S.z)).toBeLessThan(8); }
      prev = live ? 1 : 0;
    }
    expect(hidden).toBeGreaterThan(d.dwellA - 0.6); expect(hidden).toBeLessThan(d.dwellA + 0.6);
    expect(seen).toBeCloseTo(period - d.dwellA, 0);
    expect(appears).toBeLessThanOrEqual(1);
    // a launch leaves along the bay's axis, an arrival comes in along it
    for (let t = 0; t < period; t += 0.25) { if (poseAt(d, t, a) && a.speed > 5) { const along = a.fx * d.dA.x + a.fy * d.dA.y + a.fz * d.dA.z; expect(Math.abs(along)).toBeGreaterThan(0.5); break; } }
  });
  it('a hauler with a station port docks there for its dwell, a world port holds in space', () => {
    const h = p.find(x => x.role === Role.Hauler && x.dockA)!;
    expect(h.nameA).toBe(helixStation!.name);
    const period = 2 * h.legT + h.dwellA + h.dwellB + 2 * h.runT + h.qwait;
    let gone = 0; for (let t = 0; t < period; t += 0.5) if (!poseAt(h, t, a)) gone += 0.5;
    expect(gone).toBeGreaterThan(h.dwellA - 1); expect(gone).toBeLessThan(h.dwellA + 1);
    // at the world port it is held, state 2, with no speed
    let held = 0; for (let t = 0; t < period; t += 0.5) { poseAt(h, t, a); if (a.state === 2) { held++; expect(a.speed).toBe(0); } }
    expect(held).toBeGreaterThan(0);
  });
  it('a lone drifter crosses a long straight line at a speed boost can catch', () => {
    const d = { ...p[0], mode: Mode.Line, p0: v3(0, 0, 0), dir: v3(1, 0, 0), v: 240, span: 600_000, phase: 0, lag: 0 } as ShipDef;
    poseAt(d, 0, a); poseAt(d, 1, b);
    const v = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    expect(v).toBeCloseTo(d.v, 3); expect(v).toBeLessThan(390);
    expect(v).toBeGreaterThan(206 * 0.9);   // faster than a normal flight: needs boost
  });
  it('haulers are slow enough to catch without boost near their ports', () => {
    for (const d of p.filter(x => x.role === Role.Hauler && x.legT < 600)) {
      let top = 0; for (let t = 0; t < 2 * d.legT; t += 1) { poseAt(d, t, a); top = Math.max(top, a.speed); }
      expect(top).toBeLessThan(390);   // P2: 170 cruise, a leg's peak with boost
    }
  });
});

describe('the ships in range', () => {
  const origin = v3();
  function made(wealth = 0.9, piracy = 0.05) {
    const tr = new Traffic(); tr.configure(plan(wealth, piracy), helix.bodies); tr.enabled = true; return tr;
  }
  /** The place beside the station, to be near its ships. */
  const here = helixStation!.pos;
  it('takes up only ships within range of the player, at most the cap, and lets go beyond the let-go range', () => {
    const tr = made(); const p = v3(here.x + 3000, here.y, here.z);
    tr.step(300, 0.016, p);
    expect(tr.used).toBeGreaterThan(0); expect(tr.used).toBeLessThanOrEqual(TRAFFIC_CAP);
    const a = newShipPose();
    for (let k = 0; k < TRAFFIC_CAP; k++) if (tr.ship[k] >= 0) { poseAt(plan(0.9, 0.05)[tr.ship[k]], 300, a); expect(Math.hypot(a.x - p.x, a.y - p.y, a.z - p.z)).toBeLessThan(TRAFFIC_RANGE + 1); }
    // far from everything: none
    tr.step(301, 0.016, v3(9e7, 0, 0)); expect(tr.used).toBe(0);
    for (let k = 0; k < TRAFFIC_CAP; k++) expect(tr.ship[k]).toBe(-1);
  });
  it('the cap holds with a crowded plan', () => {
    // fourteen ships all near one point: only 12 get slots
    const pl = [...plan(0.95, 0), ...plan(0.95, 0)].slice(0, MAX_DEFS).map(d => ({ ...d, mode: Mode.Orbit, ra: 500, rb: 500, c: v3(0, 0, 0), w: 0.01, lag: 0, e1: v3(1, 0, 0), e2: v3(0, 1, 0) }));
    expect(pl.length).toBe(MAX_DEFS);
    const tr = new Traffic(); tr.configure(pl, []); tr.enabled = true;
    for (let k = 0; k < 4; k++) tr.step(10 + k * 0.016, 0.016, v3(0, 0, 0));
    expect(tr.used).toBeLessThanOrEqual(TRAFFIC_CAP - SPECIAL_SLOTS);   // the specials' slots are kept for them
    expect(tr.used).toBeGreaterThanOrEqual(PLAN_NEAR);
  });
  it('a ship on the edge keeps its slot until the let-go range (no flicker)', () => {
    const pl = plan(0.9, 0.05).filter(d => d.role === Role.Patrol).slice(0, 1).map(d => ({ ...d }));
    const tr = new Traffic(); tr.configure(pl, []); tr.enabled = true;
    const a = newShipPose(); poseAt(pl[0], 50, a);
    tr.step(50, 0.016, v3(a.x + TRAFFIC_RANGE - 100, a.y, a.z)); expect(tr.used).toBe(1);
    tr.step(50, 0.016, v3(a.x + TRAFFIC_RANGE + 2000, a.y, a.z)); expect(tr.used).toBe(1);
    tr.step(50, 0.016, v3(a.x + TRAFFIC_LET_GO + 100, a.y, a.z)); expect(tr.used).toBe(0);
    tr.step(50, 0.016, v3(a.x + TRAFFIC_RANGE + 2000, a.y, a.z)); expect(tr.used).toBe(0);   // not taken up again until in range
  });
  it('off (Free flight, no Voyage), configured late or disposed: nothing', () => {
    const tr = made(); tr.enabled = false; tr.step(10, 0.016, here); expect(tr.used).toBe(0);
    const t2 = new Traffic(); t2.enabled = true; t2.step(10, 0.016, here); expect(t2.used).toBe(0);
    const t3 = made(); t3.step(10, 0.016, here); expect(t3.used).toBeGreaterThan(0); t3.dispose(); expect(t3.used).toBe(0); expect(t3.neutrals.count).toBe(0);
  });
  it('feeds the radar blips for the visible ones only, in the active body\'s coordinates', () => {
    const tr = made(); tr.step(300, 0.016, here);
    tr.look({ x: 100, y: 0, z: 0 });
    expect(tr.neutrals.count).toBe(tr.shown);
    let i = 0;
    for (let k = 0; k < TRAFFIC_CAP; k++) if (tr.isShown(k)) { expect(tr.neutrals.rel[i].x).toBeCloseTo(tr.sys[k].x - 100, 6); expect(tr.rel[k].x).toBeCloseTo(tr.sys[k].x - 100, 6); i++; }
  });
  it('a ship inside a world is not shown', () => {
    const b = helix.bodies[0];
    const pl = plan(0.9, 0.05).filter(d => d.role === Role.Patrol).slice(0, 1).map(d => ({ ...d, c: v3(b.pos.x, b.pos.y, b.pos.z), ra: 10, rb: 10 }));
    const tr = new Traffic(); tr.configure(pl, helix.bodies); tr.enabled = true;
    tr.step(5, 0.016, b.pos); expect(tr.used).toBe(1); expect(tr.shown).toBe(0); expect(tr.isShown(tr.ship.indexOf(0))).toBe(false);
  });
  it('steers aside softly from a player in its keep-clear bubble, and comes back', () => {
    const pl = plan(0.9, 0.05).filter(d => d.role === Role.Patrol).slice(0, 1);
    const tr = new Traffic(); tr.configure(pl, []); tr.enabled = true;
    const a = newShipPose(); poseAt(pl[0], 20, a);
    const p = v3(a.x + 100, a.y, a.z);   // 100 units from where the ship is
    for (let i = 0; i < 120; i++) tr.step(20, 1 / 60, p);
    const k = tr.ship.findIndex(x => x === 0), d = Math.hypot(tr.sys[k].x - p.x, tr.sys[k].y - p.y, tr.sys[k].z - p.z);
    expect(d).toBeGreaterThan(100 + 50); expect(d).toBeLessThan(KEEP_CLEAR * 2);
    for (let i = 0; i < 60 * 60; i++) tr.step(20, 1 / 60, v3(a.x + 20_000, a.y, a.z));
    // the pilot 20k off: it eases back to its way within a minute (softly: it does not hurry)
    expect(tr.ship[k]).toBe(0); expect(Math.hypot(tr.sys[k].x - a.x, tr.sys[k].y - a.y, tr.sys[k].z - a.z)).toBeLessThan(60);
  });
  it('the whole step takes well under 0.5 ms and makes nothing', () => {
    const tr = made(); const p = v3(here.x + 3000, here.y, here.z);
    for (let i = 0; i < 100; i++) tr.step(300 + i / 60, 1 / 60, p);
    const t0 = performance.now();
    for (let i = 0; i < 2000; i++) { tr.step(400 + i / 60, 1 / 60, p); tr.look(origin); }
    const ms = (performance.now() - t0) / 2000;
    expect(ms).toBeLessThan(0.5);
  });
});

describe('scanning a ship', () => {
  it('prefers the targeted ship in reach, else the nearest within the near range', () => {
    const tr = new Traffic(); tr.configure(plan(0.9, 0.05).filter(d => d.mode === Mode.Orbit).slice(0, 1), helix.bodies); tr.enabled = true;
    const here = helixStation!.pos; tr.step(300, 0.016, here); tr.look(v3());
    const ks: number[] = []; for (let k = 0; k < TRAFFIC_CAP; k++) if (tr.isShown(k)) ks.push(k);
    expect(ks.length).toBeGreaterThan(0);
    const k = ks[0], r = tr.rel[k];
    // beside the ship: nearest
    expect(tr.candidate({ x: r.x + 200, y: r.y, z: r.z }, -1)).toBe(k);
    // far from every ship: none
    expect(tr.candidate({ x: r.x + 1e6, y: r.y, z: r.z }, -1)).toBe(-1);
    // targeted within SHIP_SCAN_RANGE but beyond the near range: the target
    expect(tr.candidate({ x: r.x + SHIP_NEAR_SCAN + 600, y: r.y, z: r.z }, k)).toBe(k);
    expect(tr.candidate({ x: r.x + SHIP_SCAN_RANGE + 600, y: r.y, z: r.z }, k)).toBe(-1);
  });
  it('fills in about 1.5 s held, falls back when let go, restarts on another ship', () => {
    const s = new ShipScan();
    let done = -1, t = 0;
    while (done < 0 && t < 5) { done = s.step(0.1, true, 3, 1); t += 0.1; }
    expect(done).toBe(3); expect(t).toBeGreaterThan(1.4); expect(t).toBeLessThan(1.7);
    s.step(0.5, true, 3, 1); const p = s.progress; expect(p).toBeGreaterThan(0.2);
    s.step(0.1, false, 3, 1); expect(s.progress).toBeLessThan(p);
    s.step(0.1, true, 5, 1); expect(s.slot).toBe(5); expect(s.progress).toBeLessThan(0.1);
    s.step(5, false, -1, 1); expect(s.progress).toBe(0); expect(s.slot).toBe(-1);
  });
  it('the card of a slot names the ship, its cargo, its destination and says neutral', () => {
    const tr = new Traffic(); tr.configure(plan(0.9, 0.05), helix.bodies); tr.enabled = true; tr.step(300, 0.016, helixStation!.pos);
    const k = tr.ship.findIndex(x => x >= 0), c = tr.card(k)!;
    expect(c.name).toMatch(/^CON-/); expect(c.lines[0]).toMatch(/^CARGO /); expect(c.lines[1]).toMatch(/^BOUND FOR /); expect(c.lines.join(' ')).toContain('NEUTRAL');
    expect(tr.prompt(k, false)).toBe('Q SCAN ' + c.name); expect(tr.prompt(k, true)).toBe('SCANNING ' + c.name);
    expect(tr.card(-1)).toBeNull();
  });
});

describe('across galaxies', () => {
  it('every system of three galaxies gets a plan with finite paths', () => {
    const a = newShipPose();
    for (const seed of [1, 2, 3]) {
      const g = new Galaxy(seed);
      for (const s of g.systems) {
        const sys = makeSystem(s, seed), st = stationOf(sys), w = g.st.sys[s.id].wealth, pr = g.st.sys[s.id].piracy;
        const p = buildPlan(sys, st, { wealth: w, piracy: pr, faction: g.factions[s.faction], factionIndex: s.faction });
        expect(p.length).toBe(trafficCount(w, pr));
        for (const d of p) for (const t of [0, 55.5, 4000]) { poseAt(d, t, a); expect(Number.isFinite(a.x + a.y + a.z + a.fx + a.fy + a.fz)).toBe(true); }
      }
    }
  });
  it('a richer galaxy state gives more ships on average than a poorer one', () => {
    let rich = 0, poor = 0;
    for (const seed of [1, 2, 3, 4]) for (const s of new Galaxy(seed).systems) { rich += trafficCount(0.8, 0.15); poor += trafficCount(0.35, 0.55); void s; }
    expect(rich).toBeGreaterThan(poor * 1.05);
  });
});
void clock;

describe('ships are there to be seen (M5d H1)', () => {
  it('the hulls are in proportion to the player (P2 N1): each covers at least 0.4 of its length a second, and none is under four Wrens', () => {
    for (const r of ROLES) { expect(r.speed / r.length, r.name).toBeGreaterThanOrEqual(0.4); expect(r.length).toBeGreaterThanOrEqual(80); expect(r.length).toBeLessThanOrEqual(420); }
    expect(BULK_LEN).toBe(1_700);
  });
  it('the range reaches across a real system and the keep-clear bubble clears the longest hull', () => {
    expect(TRAFFIC_RANGE).toBeGreaterThanOrEqual(120_000);
    expect(KEEP_CLEAR).toBeGreaterThan(ROLES[Role.Hauler].length / 2 + 300);   // M6 J1: a hull's half and a margin (passes at 1-2.5k)
  });
  it('at least 3 ships are within 8k of the station at undock (0 s), after 30 s and 120 s, in every system, poor or rich', () => {
    let systems = 0;
    for (const seed of [1, 2, 3]) {
      const g = new Galaxy(seed);
      for (const info of g.systems.slice(0, 40)) {
        const sys = makeSystem(info, seed), st = stationOf(sys); if (!st) continue;
        for (const [w, p] of [[0.2, 0.8], [0.5, 0.3], [0.9, 0.05]]) {
          const pl = buildPlan(sys, st, { wealth: w, piracy: p, ...fac });
          for (const t of [0, 30, 120, 400]) expect(countNear(pl, st.pos, t, 8_000)).toBeGreaterThanOrEqual(3);
        }
        systems++;
      }
    }
    expect(systems).toBeGreaterThan(30);
  });
  it('countNear counts the ships within a radius of a point at a clock, docked ones (hidden inside a station) left out', () => {
    const pl = plan(0.9, 0.05);
    expect(countNear(pl, helixStation!.pos, 0, 1e9)).toBeGreaterThan(pl.length - 3);   // all but those docked inside it
    expect(countNear(pl, helixStation!.pos, 0, 0)).toBe(0);
  });
});

describe('alive traffic (M6 I2)', () => {
  type Plan = ReturnType<typeof buildPlan>;
  const eachSystem = (f: (pl: Plan, st: NonNullable<ReturnType<typeof stationOf>>) => void): number => {
    let n = 0;
    for (const seed of [1, 2, 3]) {
      const g = new Galaxy(seed);
      for (const info of g.systems.slice(0, 40)) {
        const sys = makeSystem(info, seed), st = stationOf(sys); if (!st) continue;
        for (const w of [0.2, 0.5, 0.9]) f(buildPlan(sys, st, { wealth: w, piracy: 0.1, ...fac }), st);
        n++;
      }
    }
    return n;
  };
  const events = (pl: Plan, until: number, near = (x: number, y: number, z: number): boolean => x === x && y === y && z === z): number[] => {
    // the times a ship goes into the slot (visible, then hidden), over `until` seconds
    const q = newShipPose(), out: number[] = [], was = pl.map(d => poseAt(d, 0, q));
    for (let t = 0.25; t < until; t += 0.25) pl.forEach((d, i) => { const now = poseAt(d, t, q); if (was[i] && !now && near(q.x, q.y, q.z)) out.push(t); was[i] = now; });
    return out.sort((x, y) => x - y);
  };
  it('the length of each hull (P2: a hauler 420, a shuttle 120, a patrol 90, a drifter 200; far ones blown up by trafficSize.ts)', () => {
    expect(ROLES.map(r => r.length)).toEqual([420, 120, 90, 200]); expect(ROLES.map(r => r.speed)).toEqual([170, 260, 300, 240]);
  });
  it('ships go into the slot one at a time: no two within half the gap, over many systems', () => {
    const n = eachSystem((pl, st) => {
      const ev = events(pl, 1_800, (x, y, z) => Math.hypot(x - st.pos.x, y - st.pos.y, z - st.pos.z) < 3_000);
      expect(ev.length).toBeGreaterThan(2);
      for (let i = 1; i < ev.length; i++) expect(ev[i] - ev[i - 1], `${pl.length} ships: ${ev[i - 1]} ${ev[i]}`).toBeGreaterThanOrEqual(DOCK_GAP * 0.45);
    });
    expect(n).toBeGreaterThan(30);
  }, 60_000);
  it('the timetable is a pure function: the same plan, the same events', () => {
    expect(events(plan(0.9, 0.05), 900)).toEqual(events(plan(0.9, 0.05), 900));
  });
  it('a rich system has a convoy: three haulers and a patrol escort on one route, in formation, the haulers one gap apart', () => {
    const pl = plan(0.9, 0.05), lead = pl.find(d => d.role === Role.Hauler && d.follow < 0 && d.dockA && pl.some(f => f.follow === d.index))!;
    expect(lead).toBeTruthy();
    const fol = pl.filter(d => d.follow === lead.index), haul = fol.filter(d => d.role === Role.Hauler), esc = fol.filter(d => d.role === Role.Patrol);
    expect(haul.length).toBe(2); expect(esc.length).toBe(1);
    expect(haul[0].lag - lead.lag).toBeCloseTo(DOCK_GAP, 6); expect(haul[1].lag - haul[0].lag).toBeCloseTo(DOCK_GAP, 6);
    expect(esc[0].lag).toBeLessThan(0); expect(Math.abs(esc[0].side)).toBeGreaterThan(600);
    const a = newShipPose(), b = newShipPose();
    let min = 1e9, max = 0;
    // (on the way; at the far port both lie at one place, and Traffic's push holds them apart there: trafficRoam.test.ts 'never overlapping')
    for (let t = 0.1 * lead.legT; t < 0.5 * lead.legT; t += 5) { poseAt(lead, t + lead.runT + 30, a); poseAt(esc[0], t + lead.runT + 30, b); const d = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z); if (a.state === 1 && b.state === 1) { min = Math.min(min, d); max = Math.max(max, d); } }
    expect(min).toBeGreaterThan(100); expect(max).toBeLessThan(60_000);
  });
  it('a lane patrol pair: the wingman a little behind the leader and beside it', () => {
    const pl = plan(0.9, 0.05), sweep = pl.filter(d => d.role === Role.Patrol && d.mode === Mode.Leg && d.follow < 0);
    expect(sweep.length).toBe(2);
    expect(Math.abs(sweep[0].side)).toBeGreaterThanOrEqual(1_500); expect(Math.abs(sweep[0].side)).toBeLessThanOrEqual(2_600);
    expect(sweep[1].lag).toBeGreaterThan(0); expect(Math.abs(sweep[1].side)).toBeGreaterThan(Math.abs(sweep[0].side));
  });
  it('at undock (0 s) in every system: two ships within 6k and one on its way in to the slot; a launch within 30 s', () => {
    const n = eachSystem((pl, st) => {
      const lp = { x: st.pos.x + st.axis.x * LAUNCH_OUT, y: st.pos.y + st.axis.y * LAUNCH_OUT, z: st.pos.z + st.axis.z * LAUNCH_OUT };   // M6 J1: from where the pilot is put
      expect(countNear(pl, lp, 0, 6_000)).toBeGreaterThanOrEqual(2);
      const q = newShipPose(), slot = { x: st.pos.x + st.axis.x * SPINDLE_HALF, y: st.pos.y + st.axis.y * SPINDLE_HALF, z: st.pos.z + st.axis.z * SPINDLE_HALF };
      let inbound = 0, launch = 0;
      for (const d of pl) if (d.runT > 0 && d.follow < 0) {
        if (poseAt(d, 0, q) && Math.hypot(q.x - slot.x, q.y - slot.y, q.z - slot.z) < 6_000 && q.fx * d.dA.x + q.fy * d.dA.y + q.fz * d.dA.z < 0.2) inbound++;
        for (let t = 0; t < 30; t += 0.25) { poseAt(d, t, q); if (q.launch >= 0) { launch++; break; } }
      }
      expect(inbound).toBeGreaterThanOrEqual(1); expect(launch).toBeGreaterThanOrEqual(1);
    });
    expect(n).toBeGreaterThan(30);
  });
});
