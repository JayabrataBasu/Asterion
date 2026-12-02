import { describe, expect, it } from 'vitest';
import { CHIP_SCRAP_MAX } from './hazards';
import { v3 } from './math';
import {
  FIGHT_REPAIR_CAP, FIGHT_SCRAP_CAP, KILL_REPAIR, KILL_SCRAP, MAGNET_BASE, MAX_PICKUPS, PICK_LIFE, PIECE_MAX, PickKind, PickupToast, Pickups,
  killRepair, killScrap, magnetRange, mend, newDrops,
} from './pickups';
import { CACHE_HEAL, CACHE_SCRAP, DERELICT_SCRAP } from './salvage';
import { moduleMult } from './economy';

const run = (p: Pickups, secs: number, pos = v3(), mult = 1, dt = 0.05): void => { for (let t = 0; t < secs; t += dt) p.step(dt, pos, mult); };
const total = (p: Pickups): number => p.scrap + p.bankScrap;

describe('pickups', () => {
  it('spawns pieces that add up to the capped totals', () => {
    const p = new Pickups();
    p.spawnScrap(500, 0, 0, CACHE_SCRAP); expect(p.count).toBe(Math.ceil(CACHE_SCRAP / PIECE_MAX));
    p.spawnScrap(500, 0, 0, 3); expect(p.count).toBe(5);
    p.spawn(PickKind.Scrap, 0, 0, 0, 0); p.spawn(PickKind.Scrap, 0, 0, 0, -4); expect(p.count).toBe(5);   // nothing worth nothing
    p.bankAll(); expect(p.bankScrap).toBe(CACHE_SCRAP + 3); expect(p.count).toBe(0);
    // a belt's whole 80 and a derelict's 80 in the sites' own pieces
    const q = new Pickups();
    for (let g = 0; g < CHIP_SCRAP_MAX; g += 2) q.spawn(PickKind.Scrap, 3000, 0, 0, 2);
    for (let k = 0; k < 8; k++) q.spawn(PickKind.Scrap, 3000, 0, 0, 10);
    run(q, 1, v3(3000, 0, 0)); q.bankAll(); expect(total(q)).toBe(CHIP_SCRAP_MAX + DERELICT_SCRAP - 0);
  });
  it('magnet range scales with the module level (+20% per level)', () => {
    expect(magnetRange(1)).toBe(MAGNET_BASE);
    for (let l = 0; l <= 5; l++) expect(magnetRange(moduleMult(4, l))).toBeCloseTo(MAGNET_BASE * (1 + 0.2 * l), 9);
    // inside 80% of the reach it is pulled in; beyond reach plus the drift (at most 40 u) it is not
    for (const l of [0, 1, 2, 3, 4, 5]) {
      const m = moduleMult(4, l), r = magnetRange(m);
      const a = new Pickups(); a.spawn(PickKind.Scrap, r * 0.8, 0, 0, 8); run(a, 4, v3(), m); expect(a.scrap).toBe(8);
      const b = new Pickups(); b.spawn(PickKind.Scrap, r + 60, 0, 0, 8); run(b, 4, v3(), m); expect(b.scrap).toBe(0);
    }
  });
  it('is taken by flying through it, including a long step', () => {
    const p = new Pickups(); p.spawn(PickKind.Scrap, 5000, 0, 0, 8);
    p.step(0.016, v3(0, 0, 0), 1); p.step(0.016, v3(10_000, 0, 0), 1);   // 10 km in a step is a jump: the sweep restarts
    expect(p.scrap).toBe(0);
    const q = new Pickups(); q.spawn(PickKind.Scrap, 5000, 0, 0, 8); q.step(0.5, v3(0, 0, 0), 1); q.step(0.5, v3(9000, 0, 0), 1);
    expect(q.scrap).toBe(8); expect(q.count).toBe(0);
  });
  it('credits an uncollected pickup when its lifetime ends or the ship leaves, once', () => {
    const p = new Pickups(); p.spawn(PickKind.Scrap, 8000, 0, 0, 10); p.spawn(PickKind.Repair, 8000, 0, 0, 2);
    run(p, PICK_LIFE - 1); expect(p.count).toBe(2); expect(total(p)).toBe(0);
    run(p, 2); expect(p.count).toBe(0); expect(p.bankScrap).toBe(10); expect(p.bankHeal).toBe(2);
    run(p, 5); expect(p.bankScrap).toBe(10);   // never twice
    const q = new Pickups(); q.spawn(PickKind.Scrap, 100_000, 0, 0, 7); q.step(0.016, v3(), 1); expect(q.bankScrap).toBe(7);
  });
  it('a full pool credits what does not fit; nothing lost', () => {
    const p = new Pickups();
    for (let i = 0; i < MAX_PICKUPS + 5; i++) p.spawn(PickKind.Scrap, 9000, 0, 0, 1);
    expect(p.count).toBe(MAX_PICKUPS); expect(p.bankScrap).toBe(5);
    p.bankAll(); expect(p.bankScrap).toBe(MAX_PICKUPS + 5);
  });
  it('a reload spawns nothing: the paid totals are the sites', () => {
    // hazards.load / salvage.loadPieces hold what was given; pickups hold nothing to save
    const p = new Pickups(); p.spawnScrap(0, 0, 0, 40); p.bankAll(); p.flush();
    const fresh = new Pickups(); expect(fresh.count).toBe(0); expect(total(fresh)).toBe(0);
  });
  it('repair restores hull and never above the maximum', () => {
    expect(mend(10, CACHE_HEAL, 100)).toBe(12); expect(mend(99, 5, 100)).toBe(100); expect(mend(100, 3, 100)).toBe(100);
    const p = new Pickups(); p.spawn(PickKind.Repair, 0, 0, 0, 4); run(p, 1); expect(p.heal).toBe(4);
  });
  it('ammunition is a kind with no source until missiles (M6)', () => {
    const p = new Pickups(); p.spawn(PickKind.Ammo, 0, 0, 0, 2); run(p, 1); expect(p.ammo).toBe(2); expect(p.scrap).toBe(0);
  });
  it('kill drops are capped per fight', () => {
    const d = newDrops(); let s = 0, r = 0;
    for (let k = 0; k < 40; k++) { s += killScrap(d); r += killRepair(d, 0.3, 0.01); }
    expect(s).toBe(FIGHT_SCRAP_CAP); expect(r).toBe(FIGHT_REPAIR_CAP * KILL_REPAIR); expect(KILL_SCRAP).toBeLessThanOrEqual(FIGHT_SCRAP_CAP);
    expect(killRepair(newDrops(), 0.9, 0.01)).toBe(0);   // a sound hull needs none
    expect(killRepair(newDrops(), 0.3, 0.9)).toBe(0);
    expect(killScrap(newDrops())).toBe(KILL_SCRAP);
  });
  it('the toast batches what was taken', () => {
    const t = new PickupToast(); t.note(8, 0); expect(t.step(0.1)).toBe(''); t.note(8, 2); expect(t.step(0.5)).toBe('');
    expect(t.step(0.8)).toBe('+16 SCRAP  +2 HULL'); expect(t.step(1)).toBe('');
    t.note(1, 0); let s = ''; for (let i = 0; i < 100 && !s; i++) { t.note(1, 0); s = t.step(0.1); } expect(s).toMatch(/SCRAP/);   // a steady stream still speaks
  });
  it('keeps its pools for good (nothing is made in a step)', () => {
    const p = new Pickups(), x = p.x, life = p.life; p.spawnScrap(300, 0, 0, 64);
    for (let i = 0; i < 2000; i++) p.step(0.016, v3(1, 1, 1), 1);
    expect(p.x).toBe(x); expect(p.life).toBe(life);
  });
});
