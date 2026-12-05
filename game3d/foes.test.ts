import { describe, expect, it } from 'vitest';
import { FOES, FoeKind, Relation, SPAWN, newPack, packAt } from './foeTable';
import { ALLY, ENGAGE, FOE_CAP, Foes, MINE_DAMAGE, PLAYER_R, STATION_KEEP, TURRET } from './foes';
import { v3 } from './math';
import { stationOf } from './stations';
import { makeSystem } from './system';
import { Role, TRAFFIC_CAP, Traffic, buildPlan, newShipPose, poseAt } from './traffic';
import { Weapon } from './weapon';
import { Dmg } from './weaponTable';
import { Shatter, HOSTILE_SITE } from './shatter';
import { Hazards } from './hazards';
import { Sites } from './sites';
import { loadoutFor } from './weaponTable';

const DT = 1 / 60;
const far = v3(0, 0, 0), still = v3(0, 0, 0);
/** A pirate-space system with a pack due in epoch e (seed found by search). */
function pirateSeed(tier = 2): { seed: number; system: number; epoch: number } {
  const p = newPack();
  for (let s = 1; s < 500; s++) if (packAt(s, 4, 1, tier, p) && p.n >= 3 && !p.dread) return { seed: s, system: 4, epoch: 1 };
  throw new Error('no seed');
}
function run(f: Foes, seconds: number, clock: number, p = far, pv = still, station: ReturnType<typeof v3> | null = null): number {
  let t = clock;
  for (let k = 0; k < Math.round(seconds / DT); k++) { f.step(DT, t, p, pv, station); f.look(v3()); t += DT; }
  return t;
}

describe('spawning in Voyage', () => {
  it('nothing in the grace after arrival; then the epoch\'s pack, as packAt says', () => {
    const { seed, system, epoch } = pirateSeed();
    const f = new Foes(); f.enabled = true; f.configure(seed, system, 0.6, 0, 'CONCORD');
    const t = run(f, SPAWN.grace - 1, epoch * SPAWN.epoch);
    expect(f.hostiles).toBe(0);
    run(f, 2, t);
    const p = newPack(); packAt(seed, system, epoch, 2, p);
    expect(f.hostiles).toBe(p.n);
    expect(f.news).toContain('HOSTILES INBOUND');
    // where: between SPAWN.near and SPAWN.far (+ the pack's spread)
    for (let i = 0; i < FOE_CAP; i++) if (f.live[i]) { const d = Math.hypot(f.pos[i].x, f.pos[i].y, f.pos[i].z); expect(d).toBeGreaterThan(SPAWN.near - 900); expect(d).toBeLessThan(SPAWN.far + 900); }
  });
  it('a reload agrees: two sims at the same clock make the same pack', () => {
    const { seed, system, epoch } = pirateSeed();
    const a = new Foes(), b = new Foes();
    for (const f of [a, b]) { f.enabled = true; f.configure(seed, system, 0.6, 0, 'C'); run(f, SPAWN.grace + 1, epoch * SPAWN.epoch + 5); }
    expect(a.hostiles).toBe(b.hostiles);
    expect([...a.kind.slice(0, a.hostiles)]).toEqual([...b.kind.slice(0, b.hostiles)]);
  });
  it('none near the station; safe systems almost never', () => {
    const { seed, system, epoch } = pirateSeed();
    const f = new Foes(); f.enabled = true; f.configure(seed, system, 0.6, 0, 'C');
    run(f, SPAWN.grace + 2, epoch * SPAWN.epoch, far, still, v3(3000, 0, 0));
    expect(f.hostiles).toBe(0);
    let packs = 0;
    for (let s = 0; s < 30; s++) {
      const g = new Foes(); g.enabled = true; g.configure(s, 3, 0.05, 0, 'C');
      let t = 0;
      for (let e = 0; e < 6; e++) { t = run(g, SPAWN.epoch, t); if (g.hostiles > 0) { packs++; g.dispose(); } }
    }
    expect(packs / 180).toBeLessThan(0.2);
  });
  it('caps live hostiles and lets far ones go', () => {
    const f = new Foes(); f.enabled = true; f.configure(1, 1, 0.9, 0, 'C');
    for (let k = 0; k < FOE_CAP + 3; k++) f.spawn(FoeKind.Drone, 2000 + k * 100, 0, 0, -1, 0, 0);
    let n = 0; for (let i = 0; i < FOE_CAP; i++) n += f.live[i];
    expect(n).toBe(FOE_CAP);
    f.dispose();
    const i = f.spawn(FoeKind.Sniper, SPAWN.leave + 5000, 0, 0, 1, 0, 0);
    run(f, SPAWN.leaveFor + 1, 0);
    expect(f.live[i]).toBe(0);
  });
});

describe('K2: no pack twice, no state from the last voyage', () => {
  it('a pack spawned and killed in an epoch is not sent again when the system is entered again (jump back, Continue, relaunch)', () => {
    const { seed, system, epoch } = pirateSeed();
    const spent = new Map<number, number>();
    const f = new Foes(); f.enabled = true; f.spent = spent; f.configure(seed, system, 0.6, 0, 'CONCORD');
    const t = run(f, SPAWN.grace + 1, epoch * SPAWN.epoch);
    expect(f.hostiles).toBeGreaterThan(0);
    expect(spent.get(system)).toBe(epoch);
    // the visit is left and made again in the same epoch: the same pack does not come back
    f.dispose(); f.configure(seed, system, 0.6, 0, 'CONCORD');
    run(f, SPAWN.grace + 2, t);
    expect(f.hostiles).toBe(0);
    // without the record (a page reload), it would: the record is what stops it
    const g = new Foes(); g.enabled = true; g.configure(seed, system, 0.6, 0, 'CONCORD');
    run(g, SPAWN.grace + 2, t);
    expect(g.hostiles).toBeGreaterThan(0);
  });
  it('reset forgets the visit: a new voyage in the same system starts unflagged and configures again', () => {
    const f = new Foes(); f.enabled = true; f.configure(1, 4, 0.6, 0, 'CONCORD');
    f.flagged = true;
    f.reset();
    expect(f.flagged).toBe(false); expect(f.configured).toBe(false); expect(f.hostiles).toBe(0);
  });
  it('the page resets the hostiles when a voyage starts or continues, after a relaunch and at the title', () => {
    const { readFileSync } = (globalThis as unknown as { process: { getBuiltinModule(n: string): { readFileSync(p: URL, e: 'utf8'): string } } }).process.getBuiltinModule('node:fs');
    const src = readFileSync(new URL('./gamePage.ts', import.meta.url), 'utf8');
    for (const c of ["case 'voyage'", "case 'relaunch'", "case 'title'"]) {
      const at = src.indexOf(c), body = src.slice(at, src.indexOf('case \'', at + c.length));
      expect(body, c).toContain('game.foes.reset()');
    }
    expect(src).toContain('fs.spent = v.packs');
  });
});

describe('fighting', () => {
  it('drones close in and their bolts hurt the pilot, from the side they come', () => {
    const f = new Foes(); f.enabled = true; f.configure(1, 1, 0.6, 0, 'C');
    f.spawn(FoeKind.Drone, 0, 0, -1500, 0, 0, 1); f.spawn(FoeKind.Drone, 200, 0, -1600, 0, 0, 1);
    let dmg = 0, minD = Infinity;
    for (let k = 0; k < 60 * 30; k++) { f.step(DT, k * DT, far, still, null); dmg += f.damage; minD = Math.min(minD, f.nearest); }
    expect(dmg).toBeGreaterThan(5);
    expect(minD).toBeLessThan(400);
    expect(f.hits).toBeGreaterThan(1);
    expect(Math.hypot(f.hitFrom.x, f.hitFrom.y, f.hitFrom.z)).toBeCloseTo(1, 3);
  });
  it('a rammer rams; a minelayer\'s mine goes off near the pilot', () => {
    const f = new Foes(); f.enabled = true; f.configure(1, 1, 0.6, 0, 'C');
    f.spawn(FoeKind.Rammer, 0, 0, -1200, 0, 0, 1);
    let dmg = 0;
    for (let k = 0; k < 60 * 10; k++) { f.step(DT, k * DT, far, still, null); dmg += f.damage; }
    expect(dmg).toBeGreaterThanOrEqual(16);
    const g = new Foes(); g.enabled = true; g.configure(1, 1, 0.6, 0, 'C');
    g.mx[0] = 50; g.my[0] = 0; g.mz[0] = 0; g.mt[0] = 10;
    g.step(DT, 0, far, still, null);
    expect(g.damage).toBe(MINE_DAMAGE); expect(g.mt[0]).toBe(0);
  });
  it('hostiles keep out of the station, and its turrets fire on them', () => {
    const f = new Foes(); f.enabled = true; f.configure(1, 1, 0.6, 0, 'C');
    const st = v3(0, 0, 0), p = v3(0, 0, 2500);
    const i = f.spawn(FoeKind.Gunship, 3000, 0, 0, -1, 0, 0);
    run(f, 12, 0, p, still, st);
    expect(f.turretShots).toBeGreaterThan(5);
    const s = f.pos[i];
    expect(f.live[i] === 0 || Math.hypot(s.x, s.y, s.z) > STATION_KEEP * 0.5).toBe(true);
    expect(TURRET.reach).toBeGreaterThan(4000);
  });
});

describe('the pilot\'s weapons on hostiles', () => {
  it('a bolt through a drone strikes it, with sparks and the marker; two kill it and the kill is recorded', () => {
    const f = new Foes(), w = new Weapon(); f.enabled = true; f.weapon = w; f.configure(1, 1, 0.6, 0, 'C'); f.look(v3());
    const i = f.spawn(FoeKind.Drone, 0, 0, -500, 0, 0, 1); f.look(v3());
    expect(f.strike(0, 0, -400, 0, 0, -600, 10, Dmg.Kinetic)).toBe(true);
    expect(w.hits).toBe(1); expect(w.markT).toBeGreaterThan(0);
    expect(f.strike(0, 0, -400, 0, 0, -600, 10, Dmg.Kinetic)).toBe(true);
    expect(f.live[i]).toBe(0); expect(f.kills).toBe(1); expect(f.killKind[0]).toBe(FoeKind.Drone); expect(f.killMine[0]).toBe(1);
    expect(f.debris).toBeGreaterThan(5); expect(w.kills).toBe(1);
    expect(f.strike(0, 0, -400, 0, 0, -600, 10, Dmg.Kinetic)).toBe(false);
  });
  it('a splitter breaks into two drones', () => {
    const f = new Foes(); f.enabled = true; f.configure(1, 1, 0.6, 0, 'C');
    const i = f.spawn(FoeKind.Splitter, 0, 0, -500, 0, 0, 1);
    f.damageFoe(i, 100, Dmg.Kinetic, true);
    let drones = 0; for (let j = 0; j < FOE_CAP; j++) if (f.live[j] && f.kind[j] === FoeKind.Drone) drones++;
    expect(drones).toBe(2);
  });
  it('a missile\'s blast hurts hostiles in reach, EM first on the shield', () => {
    const f = new Foes(); f.enabled = true; f.configure(1, 1, 0.6, 0, 'C');
    const i = f.spawn(FoeKind.Gunship, 0, 0, -500, 0, 0, 1); f.look(v3());
    expect(f.blast(0, 0, -480, 170, 36, 24)).toBe(true);
    expect(f.hp[i].shield).toBeLessThan(FOES[FoeKind.Gunship].shield * 0.2);
    expect(f.blast(0, 0, 5000, 170, 36, 24)).toBe(false);
  });
  it('missiles lock hostiles first and follow them', () => {
    const f = new Foes(), w = new Weapon(), sh = new Shatter(), hz = new Hazards(new Sites(makeSystem()));
    f.enabled = true; f.weapon = w; f.configure(1, 1, 0.6, 0, 'C');
    w.hostile = f; w.setLoadout(loadoutFor([0, 0, 0, 0, 0, 0, 3, 0, 0, 0])); w.ammo = 4;
    f.spawn(FoeKind.Gunship, 0, 0, -1500, 1, 0, 0); f.look(v3());
    for (let k = 0; k < 120; k++) sh.seek(DT, w, hz, 0, 0, 0, 0, 0, -1, true);
    expect(w.lock.state).toBe(2); expect(w.lock.site).toBe(HOSTILE_SITE);
    w.wantMissile = true; w.step(DT, v3(), { x: 0, y: 0, z: 0, w: 1 }, v3(), false, true, false);
    expect(w.mc).toBe(1); expect(w.msite[0]).toBe(HOSTILE_SITE);
    let booms = w.booms;
    for (let k = 0; k < 60 * 4 && w.mc > 0; k++) { f.step(DT, k * DT, far, still, null); f.look(v3()); w.step(DT, v3(), { x: 0, y: 0, z: 0, w: 1 }, v3(), false, true, false); sh.step(DT, w, hz); }
    expect(w.booms).toBeGreaterThan(booms);
    booms = 0;
    for (let j = 0; j < FOE_CAP; j++) if (f.live[j]) booms += FOES[f.kind[j]].hull + FOES[f.kind[j]].shield - f.hp[j].hull - f.hp[j].shield;
    expect(booms + f.kills).toBeGreaterThan(0);
  });
  it('the beam ends on the hostile it cuts', () => {
    const f = new Foes(), w = new Weapon(), sh = new Shatter(), hz = new Hazards(new Sites(makeSystem()));
    f.enabled = true; f.weapon = w; f.configure(1, 1, 0.6, 0, 'C'); w.hostile = f;
    w.setLoadout(loadoutFor([0, 0, 0, 0, 0, 0, 0, 2, 0, 0])); while (w.sel !== 2 && w.cycle());
    const i = f.spawn(FoeKind.Tender, 0, 0, -400, 1, 0, 0); f.look(v3());
    for (let k = 0; k < 30; k++) { w.step(DT, v3(), { x: 0, y: 0, z: 0, w: 1 }, v3(), true, true, false); sh.step(DT, w, hz); f.cool(DT); }
    expect(w.beamOn).toBe(true); expect(w.beamHit).toBe(true);
    expect(w.beamEnd.z).toBeGreaterThan(-400);
    expect(f.hp[i].shield + f.hp[i].hull).toBeLessThan(FOES[FoeKind.Tender].hull + FOES[FoeKind.Tender].shield);
  });
});

describe('standing and the patrols', () => {
  const sys = makeSystem(), st = stationOf(sys);
  function withTraffic(rel: Relation): { f: Foes; tr: Traffic; slot: number } {
    const tr = new Traffic(); tr.enabled = true;
    tr.configure(buildPlan(sys, st, { wealth: 0.6, piracy: 0.2, faction: 'THE ASH CONCORD', factionIndex: 1 }), sys.bodies);
    const plan = tr.plan(), q = newShipPose(), at = v3();
    for (const d of plan) if (d.role === Role.Patrol && poseAt(d, 0, q)) { at.x = q.x; at.y = q.y; at.z = q.z; break; }
    tr.step(0, DT, at);
    // the pilot beside the first patrol in a slot
    let slot = -1; for (let k = 0; k < TRAFFIC_CAP; k++) if (tr.isShown(k) && tr.role[k] === Role.Patrol) { slot = k; break; }
    const f = new Foes(); f.enabled = true; f.traffic = tr; f.configure(1, 1, 0.2, 1, 'CONCORD'); f.relation = rel;
    return { f, tr, slot };
  }
  it('hostile standing: a patrol within reach is taken and fights; neutral: left alone', () => {
    const { f, tr, slot } = withTraffic(Relation.Hostile);
    expect(slot).toBeGreaterThanOrEqual(0);
    const s = tr.sys[slot], p = v3(s.x + ENGAGE * 0.5, s.y, s.z), def = tr.ship[slot];
    f.step(DT, 0, p, still, null);
    expect(f.hostiles).toBeGreaterThanOrEqual(1);
    expect(tr.taken[def]).toBe(1);
    expect(f.radio).toContain('WEAPONS FREE');
    tr.step(0, DT, p);
    expect(tr.ship.includes(def)).toBe(false);
    // and it hits the pilot
    let dmg = 0;
    for (let k = 0; k < 60 * 30; k++) { f.step(DT, k * DT, p, still, null); dmg += f.damage; }
    expect(dmg).toBeGreaterThan(0);
    const n = withTraffic(Relation.Neutral), s2 = n.tr.sys[n.slot];
    n.f.step(DT, 0, v3(s2.x + 1000, s2.y, s2.z), still, null);
    expect(n.f.hostiles).toBe(0);
  });
  it('friendly standing: patrols come to help against pirates near the pilot, then go back', () => {
    const { f, tr, slot } = withTraffic(Relation.Friendly);
    const s = tr.sys[slot], p = v3(s.x + 3000, s.y, s.z);
    f.step(DT, 0, p, still, null);
    expect(f.allies).toBe(0);   // no pirates: nobody comes
    const pir = f.spawn(FoeKind.Drone, p.x + 1500, p.y, p.z, -1, 0, 0);
    f.step(DT, 0, p, still, null);
    expect(f.allies).toBeGreaterThanOrEqual(1); expect(f.allies).toBeLessThanOrEqual(ALLY.most);
    expect(f.radio).toContain('ENGAGING');
    // the ally shoots the pirate down
    for (let k = 0; k < 60 * 90 && f.live[pir]; k++) { f.step(DT, k * DT, p, still, null); tr.step(k * DT, DT, p); }
    expect(f.live[pir]).toBe(0);
    expect(f.killMine[0]).toBe(0);
    // then, nothing to fight: home and given back
    for (let k = 0; k < 60 * 120 && f.allies > 0; k++) { f.step(DT, 90 + k * DT, p, still, null); tr.step(90 + k * DT, DT, p); }
    expect(f.allies).toBe(0);
    expect(tr.taken.some(x => x === 1)).toBe(false);
  });
  it('shooting a neutral ship costs standing once a second and flags the visit', () => {
    const { f, tr, slot } = withTraffic(Relation.Neutral);
    const w = new Weapon(); f.weapon = w; f.look(v3());
    const s = tr.sys[slot];
    expect(f.strike(s.x - 2000, s.y, s.z, s.x + 2000, s.y, s.z, 10, Dmg.Kinetic)).toBe(true);
    expect(f.penalties).toBe(1); expect(f.flagged).toBe(true);
    f.strike(s.x - 2000, s.y, s.z, s.x + 2000, s.y, s.z, 10, Dmg.Kinetic);
    expect(f.penalties).toBe(1);
    f.cool(1.1);
    f.strike(s.x - 2000, s.y, s.z, s.x + 2000, s.y, s.z, 10, Dmg.Kinetic);
    expect(f.penalties).toBe(2);
  });
});

describe('performance', () => {
  it('a step with ten hostiles and their bolts allocates nothing (arrays stay) and costs little', () => {
    const f = new Foes(), w = new Weapon(); f.enabled = true; f.weapon = w; f.configure(1, 1, 0.9, 0, 'C');
    for (let k = 0; k < 10; k++) f.spawn((k % 7) as FoeKind, Math.cos(k) * 1500, 100 * (k % 3), Math.sin(k) * 1500, 1, 0, 0);
    const pos = f.pos, bx = f.bx, hp = f.hp;
    run(f, 3, 0);
    const t0 = performance.now();
    run(f, 5, 3);
    const ms = (performance.now() - t0) / 300;
    expect(f.pos).toBe(pos); expect(f.bx).toBe(bx); expect(f.hp).toBe(hp);
    expect(ms).toBeLessThan(0.5);
    expect(PLAYER_R).toBeGreaterThan(8);
  });
});
