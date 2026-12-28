import { describe, expect, it } from 'vitest';
import { FoeHud, LOW_HULL } from './foeDraw';
import { CLEAR_PAY, TIER_LOOT, lootOf, newLoot, FOES, FoeKind, TELE, TIER_DMG, newPack, packAt } from './foeTable';
import { FOE_CAP, Foes } from './foes';
import { v3 } from './math';
import { Dmg } from './weaponTable';

const DT = 1 / 60;
const field = (tier = 3): Foes => { const f = new Foes(); f.enabled = true; f.configure(5, 4, tier === 3 ? 0.6 : tier === 2 ? 0.5 : 0.3, 0, 'CONCORD'); f.look(v3()); return f; };

describe('P3: the warning before a burst', () => {
  it('a gunship, a sniper and a dreadnought glow for TELE seconds on the pilot before the first bolt; a drone does not', () => {
    for (const [kind, least] of [[FoeKind.Gunship, 0.4], [FoeKind.Sniper, 1.0], [FoeKind.Dreadnought, 0.8], [FoeKind.Drone, 0]] as const) {
      const f = field(), p = v3(), pv = v3();
      const d = FOES[kind], i = f.spawn(kind, d.range * 0.5, 0, 0, -1, 0, 0);
      let glow = 0, run = 0, first = -1;
      for (let k = 0; k < 12 * 60; k++) {
        f.step(DT, 1_000, p, pv, null); f.look(v3());
        if (f.charge[i] > 0.05) { run += DT; if (run > glow) glow = run; } else run = 0;
        if (first < 0 && f.fired > 0) first = k;
      }
      expect(first, FOES[kind].name).toBeGreaterThan(0);
      if (least > 0) expect(glow, d.name).toBeGreaterThanOrEqual(least * 0.8); else expect(TELE[kind]).toBe(0);
    }
  });
  it('the HUD counts a warning when a gun glows on the pilot, and none for a ship out of range', () => {
    const f = field(), h = new FoeHud(), i = f.spawn(FoeKind.Sniper, 1_200, 0, 0, -1, 0, 0);
    f.charge[i] = 0.5; f.dist[i] = 1_200; h.update(DT, f);
    expect(h.warn).toBeGreaterThan(0.4); expect(h.warnKind).toBe(FoeKind.Sniper); expect(h.nWarn).toBe(1);
    h.update(DT, f); expect(h.nWarn).toBe(1);   // one warning, not one a frame
    f.dist[i] = 9_000; h.update(DT, f); expect(h.warn).toBe(0);
  });
});

describe('P3: damage feedback', () => {
  it('the shield ring starts on a loss of shield, SHIELD DOWN when it empties, a low hull shows under a third', () => {
    const f = field(), h = new FoeHud();
    h.update(DT, f, 20, 100, 100); expect(h.ring).toBe(0);
    h.update(DT, f, 14, 100, 100); expect(h.ring).toBeGreaterThan(0.9); expect(h.nDown).toBe(0);
    h.update(DT, f, 0, 100, 100); expect(h.down).toBeGreaterThan(0.9); expect(h.nDown).toBe(1);
    h.update(DT, f, 0, 100 * LOW_HULL * 0.5, 100); expect(h.low).toBeGreaterThan(0.4);
    h.update(DT, f, 0, 80, 100); expect(h.low).toBe(0);
    h.update(2, f, 0, 80, 100); expect(h.ring).toBe(0); expect(h.down).toBe(0);
  });
  it('a kill of the pilot\'s weapons shows a kill mark; a station\'s does not', () => {
    const f = field(), h = new FoeHud(), i = f.spawn(FoeKind.Drone, 800, 0, 0, -1, 0, 0), j = f.spawn(FoeKind.Drone, 900, 0, 0, -1, 0, 0);
    h.update(DT, f); expect(h.kill).toBe(0);
    f.damageFoe(j, 999, Dmg.Kinetic, false); h.update(DT, f); expect(h.kill).toBe(0);
    f.damageFoe(i, 999, Dmg.Kinetic, true); h.update(DT, f); expect(h.kill).toBeGreaterThan(0.9); expect(h.nKill).toBe(1);
  });
});

describe('P3: packs and pacing', () => {
  it('the support kinds make 6-12% of the ships of a pirate-space pack each, drones stay the most', () => {
    const n = new Array(9).fill(0); let all = 0; const p = newPack();
    for (let s = 1; s < 3000; s++) if (packAt(s, 4, 1, 2, p)) for (let k = 0; k < p.n; k++) { n[p.kinds[k]]++; all++; }
    const share = (k: FoeKind): number => n[k] / all;
    for (const k of [FoeKind.Minelayer, FoeKind.Sniper, FoeKind.Tender]) { expect(share(k), FOES[k].name).toBeGreaterThan(0.05); expect(share(k), FOES[k].name).toBeLessThan(0.13); }
    expect(share(FoeKind.Drone)).toBeGreaterThan(share(FoeKind.Gunship));
  });
  it('named recipes: a sniper comes with drones, a tender with a gunship', () => {
    const p = newPack(); let sn = 0, td = 0;
    for (let s = 1; s < 2000; s++) if (packAt(s, 4, 1, 2, p)) {
      const ks = [...p.kinds.slice(0, p.n)];
      if (ks.includes(FoeKind.Sniper)) { sn++; expect(ks.filter(k => k === FoeKind.Drone).length).toBeGreaterThanOrEqual(1); }
      if (ks.includes(FoeKind.Tender)) { td++; expect(ks).toContain(FoeKind.Gunship); }
    }
    expect(sn).toBeGreaterThan(20); expect(td).toBeGreaterThan(20);
  });
  it('past the safe tier no stretch of three epochs is quiet; the safe tier may be', () => {
    const p = newPack();
    for (const tier of [1, 2, 3]) for (let s = 1; s < 200; s++) for (let e = 2; e < 40; e++) {
      const any = packAt(s, 7, e, tier, p) || packAt(s, 7, e - 1, tier, p) || packAt(s, 7, e - 2, tier, p);
      expect(any, `tier ${tier} seed ${s} epoch ${e}`).toBe(true);
    }
  });
  it('danger scales the fights: bigger packs, harder guns, better aim by tier', () => {
    const size = (t: number): number => { let n = 0, c = 0; const p = newPack(); for (let s = 1; s < 800; s++) if (packAt(s, 4, 1, t, p)) { n += p.n; c++; } return n / c; };
    expect(size(0)).toBeLessThan(size(1)); expect(size(1)).toBeLessThan(size(2)); expect(size(2)).toBeLessThan(size(3));
    for (let t = 1; t < 4; t++) expect(TIER_DMG[t]).toBeGreaterThan(TIER_DMG[t - 1]);
  });
  it('a pack killed whole pays its bounty once: tier pay times the ships; one left alive pays none', () => {
    const f = field(2), killAll = (n: number, mine: boolean): void => { for (let i = 0; i < FOE_CAP; i++) if (f.live[i]) { f.damageFoe(i, 9999, Dmg.Kinetic, mine); if (--n <= 0) break; } };
    const p = v3(0, 0, 0);
    // run to the pack's arrival
    let clock = 0; const pk = newPack(); let e = 1; while (!packAt(5, 4, e, 2, pk) || pk.n < 3 || pk.kinds.includes(FoeKind.Splitter)) e++;
    clock = e * 70 + 5; for (let k = 0; k < 30 * 60; k++) { f.step(DT, clock, p, p, null); clock += DT; }
    const n = f.hostiles; expect(n).toBeGreaterThan(2);
    killAll(99, true); f.step(DT, clock, p, p, null);
    expect(f.clears).toBe(1); expect(f.clearPay).toBe(CLEAR_PAY[2] * n);
    f.step(DT, clock, p, p, null); expect(f.clears).toBe(1);
  });
});

describe('P3: rewards follow the risk', () => {
  it('the same kill pays more scrap in a riskier system; the default is pirate space', () => {
    const l = newLoot(), pay = (t?: number): number => lootOf(FoeKind.Gunship, 0.9, 0.9, l, t).scrap;
    expect(pay(0)).toBeLessThan(pay(1)); expect(pay(1)).toBeLessThan(pay(3)); expect(pay()).toBe(pay(2));
    expect(TIER_LOOT[2]).toBe(1);
  });
});
