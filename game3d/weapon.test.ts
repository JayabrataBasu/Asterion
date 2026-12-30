import { describe, expect, it } from 'vitest';
import { Poi } from '../src/sim/galaxy';
import { BELT_ROCKS, Hazards, rockHp, rockSize } from './hazards';
import { v3 } from './math';
import { oreOf, richnessOf, scrapOf } from './richness';
import { FRAG_CAP, Shatter } from './shatter';
import { type Site, Sites } from './sites';
import { makeSystem } from './system';
import { GUN, Gun, MAX_BOLTS, SAFE_RANGE, SOFT, WARN_HOT, WARN_SAFE, Weapon, inSafeZone } from './weapon';
import { PickKind, Pickups } from './pickups';
import { Voyage, loadVoyage, newVoyage, parseVoyage, serialiseVoyage, SAVE_KEY, SAVE_VERSION } from './voyage';

const Q = { x: 0, y: 0, z: 0, w: 1 };
const site = (kind: number, seed = 0.37): Site => ({ index: 0, kind, pos: v3(0, 0, 0), seed, link: -1, state: 'known' });
function belt(): { hz: Hazards; w: Weapon; s: Shatter; first: { x: number; y: number; z: number; r: number; k: number } } {
  const sites = new Sites(makeSystem(), [site(Poi.OreBelt)]);
  sites.enabled = true; sites.look(v3());
  const hz = new Hazards(sites);
  hz.step(0, 0.016, v3(0, 0, 30_000), 0);   // the belt is live: its rocks are made
  const a = hz.rocks[0]!, k = 0;
  return { hz, w: new Weapon(), s: new Shatter(), first: { x: a[0], y: a[1], z: a[2], r: a[3], k } };
}
/** One bolt flying at rock `k`'s centre from 300 units off along +z, a step long enough to cross it. */
function shoot(w: Weapon, r: { x: number; y: number; z: number }): void {
  w.count = 1; w.px[0] = r.x; w.py[0] = r.y; w.pz[0] = r.z + 300; w.x[0] = r.x; w.y[0] = r.y; w.z[0] = r.z - 300; w.age[0] = 0;
}

describe('the gun', () => {
  it('fires every GUN.every while held and heats', () => {
    const g = new Gun(); let shots = 0;
    for (let i = 0; i < 100; i++) shots += g.step(0.01, true, false);
    expect(shots).toBeGreaterThanOrEqual(6); expect(shots).toBeLessThanOrEqual(8);
    expect(g.heat).toBeGreaterThan(0.05);
  });
  it('K2: the pulse fires as long as it is held: full rate for 10 s, then slower but never locked or refused', () => {
    const g = new Gun(); let t = 0, first = 0, late = 0;
    while (t < 60) {
      const n = g.step(0.02, true, false); t += 0.02;
      expect(g.locked).toBe(false); expect(g.refused).toBe('');
      if (t <= 10) first += n; else if (t > 50) late += n;
    }
    expect(first).toBeGreaterThanOrEqual(Math.floor(10 / GUN.every) - 1);   // the full rate for the first 10 s
    expect(late / 10).toBeGreaterThan(0.6 / GUN.every);                       // still over 60% of it after a minute
    expect(g.heat).toBeGreaterThan(SOFT.from); expect(g.heat).toBeLessThan(1);
  });
  it('the spread (a hard gun) overheats, refuses with a warning, and fires again after cooling to the resume level', () => {
    const g = new Gun(); g.soft = false; g.perShot = 0.055; let t = 0;
    while (!g.locked && t < 20) { g.step(0.02, true, false); t += 0.02; }
    expect(g.locked).toBe(true); expect(t).toBeGreaterThan(1.5); expect(t).toBeLessThan(4);
    expect(g.step(0.02, true, false)).toBe(0); expect(g.refused).toBe(WARN_HOT);
    let waited = 0;
    while (g.locked && waited < 10) { g.step(0.02, false, false); waited += 0.02; }
    expect(g.locked).toBe(false); expect(g.heat).toBeLessThanOrEqual(GUN.resume + 1e-9);
    expect(waited).toBeGreaterThan(0.5); expect(waited).toBeLessThan(3);
    expect(g.step(0.02, true, false)).toBe(1);
  });
  it('cools to zero when let go', () => {
    const g = new Gun(); for (let i = 0; i < 30; i++) g.step(0.02, true, false);
    for (let i = 0; i < 400; i++) g.step(0.02, false, false);
    expect(g.heat).toBe(0);
  });
  it('is refused inside a station range, with a short warning, and heats nothing', () => {
    expect(inSafeZone(SAFE_RANGE)).toBe(true); expect(inSafeZone(SAFE_RANGE + 1)).toBe(false); expect(inSafeZone(Infinity)).toBe(false);
    const g = new Gun();
    expect(g.step(0.02, true, true)).toBe(0); expect(g.refused).toBe(WARN_SAFE); expect(g.heat).toBe(0);
    const w = new Weapon();
    w.step(0.02, v3(), Q, v3(), true, true, true);
    expect(w.warning).toBe(WARN_SAFE); expect(w.count).toBe(0);
    for (let i = 0; i < 100; i++) w.step(0.02, v3(), Q, v3(), false, true, true);
    expect(w.warning).toBe('');
  });
  it('does not fire when not armed (a menu, a dock, a fight)', () => {
    const w = new Weapon();
    for (let i = 0; i < 50; i++) w.step(0.02, v3(), Q, v3(), true, false, false);
    expect(w.count).toBe(0); expect(w.shots).toBe(0);
  });
});

describe('the bolt pool', () => {
  it('starts ahead of the ship at bolt speed plus the ship\'s, and ends after its life', () => {
    const w = new Weapon();
    w.step(0.02, v3(10, 0, 0), Q, v3(5, 0, 0), true, true, false);
    expect(w.count).toBe(1); expect(w.vz[0]).toBeCloseTo(-GUN.speed); expect(w.vx[0]).toBeCloseTo(5);
    expect(w.z[0]).toBeLessThan(-GUN.ahead + 1);
    for (let i = 0; i < 70; i++) w.step(0.02, v3(), Q, v3(), false, true, false);
    expect(w.count).toBe(0);
  });
  it('never holds more than the pool: the oldest is replaced', () => {
    const w = new Weapon();
    for (let i = 0; i < MAX_BOLTS + 20; i++) { w.fire(v3(), Q, v3()); w.age[Math.min(i, MAX_BOLTS - 1)] = i; }
    expect(w.count).toBe(MAX_BOLTS);
  });
  it('allocates nothing in a step: its arrays are the ones it was made with', () => {
    const w = new Weapon(), x = w.x, sx = w.sx;
    for (let i = 0; i < 200; i++) w.step(0.016, v3(), Q, v3(), i % 3 !== 0, true, false);
    expect(w.x).toBe(x); expect(w.sx).toBe(sx);
  });
});

describe('rocks: hit points and the shatter tree', () => {
  it('has hit points by size: 10 a size', () => { expect(rockHp(1)).toBe(10); expect(rockHp(2)).toBe(20); expect(rockHp(3)).toBe(30); });
  it('a large rock takes three bolts, then breaks into 2 or 3 medium ones, which break into small ones, which break for good', () => {
    const { hz, w, s, first } = belt();
    const big = first.r > 100 ? first : null;
    // find a large rock (size 3) and a medium one
    const a = hz.rocks[0]!; let k3 = -1;
    for (let k = 0; k < hz.rockCount[0]; k++) if (rockSize(a[k * 4 + 3]) === 3) { k3 = k; break; }
    expect(big === null || big.r > 0).toBe(true);
    if (k3 < 0) throw new Error('the test belt has no large rock');
    const at = { x: a[k3 * 4], y: a[k3 * 4 + 1], z: a[k3 * 4 + 2] };
    s.pool = 1000;
    for (let hit = 1; hit <= 3; hit++) {
      shoot(w, at); s.step(0.016, w, hz);
      expect(w.count).toBe(0);
      expect(s.count).toBe(hit < 3 ? 0 : s.count);
    }
    expect(a[k3 * 4 + 3]).toBe(0);           // gone from the belt
    expect(s.count).toBeGreaterThanOrEqual(2); expect(s.count).toBeLessThanOrEqual(3);
    for (let f = 0; f < s.count; f++) { expect(s.size[f]).toBe(2); expect(s.hp[f]).toBe(20); }
    // shoot every medium fragment until nothing is left: small ones, then none
    for (let guard = 0; guard < 60 && s.count > 0; guard++) { shoot(w, { x: s.x[0], y: s.y[0], z: s.z[0] }); s.step(0.0001, w, hz); }
    expect(s.count).toBe(0);
    expect(s.destroyed).toBeGreaterThanOrEqual(1 + 2 + 4);
  });
  it('keeps the live fragments under the cap', () => {
    const { hz, w, s } = belt();
    s.pool = 1e9; const a = hz.rocks[0]!;
    for (let k = 0; k < BELT_ROCKS && s.count < FRAG_CAP; k++) {
      if (a[k * 4 + 3] <= 0) continue;
      for (let h = 0; h < 3; h++) { shoot(w, { x: a[k * 4], y: a[k * 4 + 1], z: a[k * 4 + 2] }); s.step(0.016, w, hz); }
    }
    expect(s.count).toBeLessThanOrEqual(FRAG_CAP);
    expect(s.count).toBeGreaterThan(20);
  });
  it('a destroyed rock stays gone when the belt is left and met again', () => {
    const { hz, w, s } = belt();
    s.pool = 100; const a = hz.rocks[0]!, p = { x: a[0], y: a[1], z: a[2] }, n = hz.rockCount[0];
    for (let h = 0; h < 3; h++) { shoot(w, p); s.step(0.016, w, hz); }
    expect(a[3]).toBe(0);
    hz.step(1, 0.016, v3(0, 0, 400_000), 0);   // far off: its rocks are let go
    expect(hz.rocks[0]).toBeNull();
    hz.step(2, 0.016, v3(0, 0, 30_000), 0);
    expect(hz.rocks[0]![3]).toBe(0); expect(hz.rockCount[0]).toBe(n);
  });
  it('is shot through nothing but rocks: a bolt through empty space is left alone', () => {
    const { hz, w, s } = belt();
    w.count = 1; w.px[0] = 90_000; w.py[0] = 0; w.pz[0] = 90_000; w.x[0] = 90_000; w.y[0] = 0; w.z[0] = 89_000;
    s.step(0.016, w, hz);
    expect(w.count).toBe(1); expect(s.destroyed).toBe(0);
  });
  it('asks the hostile hook, if there is one, and a hit ends the bolt', () => {
    const { hz, w, s } = belt();
    let asked = 0;
    w.hostile = { strike: () => { asked++; return true; } };
    w.count = 1; w.px[0] = 90_000; w.x[0] = 90_000; w.z[0] = 1;
    s.step(0.016, w, hz);
    expect(asked).toBe(1); expect(w.count).toBe(0);
  });
  it('sparks, a hit marker and the counters follow a hit', () => {
    const { hz, w, s, first } = belt();
    s.pool = 100; shoot(w, first); s.step(0.016, w, hz);
    expect(w.hits).toBe(1); expect(w.markT).toBeGreaterThan(0); expect(w.sparks).toBeGreaterThan(3); expect(w.kills).toBe(0);
    for (let i = 0; i < 100; i++) w.step(0.016, v3(), Q, v3(), false, true, false);
    expect(w.sparks).toBe(0);
  });
});

describe('richness: a finite pool a system', () => {
  it('is 90 to 149 ore, from the seed and the system, the same each time', () => {
    for (let s = 0; s < 40; s++) { const n = richnessOf(1, s); expect(n).toBeGreaterThanOrEqual(90); expect(n).toBeLessThan(150); expect(richnessOf(1, s)).toBe(n); }
    expect(new Set(Array.from({ length: 40 }, (_, s) => richnessOf(1, s))).size).toBeGreaterThan(10);
    expect(richnessOf(2, 3)).not.toBe(richnessOf(1, 3) + 1000);
  });
  it('gives ore by size and scrap only from small rocks', () => {
    expect(oreOf(3, 0.9)).toBe(2); expect(oreOf(2, 0.9)).toBe(1); expect(oreOf(1, 0.2)).toBe(1); expect(oreOf(1, 0.9)).toBe(0);
    expect(scrapOf(3, 0.01)).toBe(0); expect(scrapOf(2, 0.01)).toBe(0); expect(scrapOf(1, 0.9)).toBe(0);
    expect(scrapOf(1, 0.3)).toBe(1); expect(scrapOf(1, 0.01)).toBe(2);
  });
  it('is spent as rocks break, and once spent they give nothing', () => {
    const { hz, w, s } = belt();
    s.pool = 3; const a = hz.rocks[0]!;
    let given = 0, ran = false;
    for (let k = 0; k < BELT_ROCKS; k++) {
      if (a[k * 4 + 3] <= 0) continue;
      for (let h = 0; h < 3; h++) { shoot(w, { x: a[k * 4], y: a[k * 4 + 1], z: a[k * 4 + 2] }); s.step(0.016, w, hz); ran ||= s.ranOut; }
      for (let d = 0; d < s.dropN; d++) given += s.dropOre[d];
      s.takeDrops();
    }
    expect(ran).toBe(true); expect(given).toBe(3); expect(s.spent).toBe(3); expect(s.pool).toBe(0);
    // afterwards a rock breaks and drops nothing
    s.spent = 0;
    for (let k = 0; k < BELT_ROCKS; k++) {
      if (a[k * 4 + 3] <= 0) continue;
      for (let h = 0; h < 3; h++) { shoot(w, { x: a[k * 4], y: a[k * 4 + 1], z: a[k * 4 + 2] }); s.step(0.016, w, hz); }
      expect(s.dropN).toBe(0);
      break;
    }
    expect(s.spent).toBe(0);
  });
  it('persists in the Voyage: re-entering does not refill it, and the pool never goes under zero', () => {
    const v = newVoyage(1), sys = 4, full = richnessOf(1, sys);
    expect(v.richLeft(sys)).toBe(full);
    v.spendRich(sys, 30); expect(v.richLeft(sys)).toBe(full - 30);
    v.spendRich(sys, 1e6); expect(v.richLeft(sys)).toBe(0);
    const w = parseVoyage(serialiseVoyage(v));
    if (w.kind !== 'ok') throw new Error('no load');
    expect(w.voyage.richLeft(sys)).toBe(0); expect(w.voyage.richLeft(sys + 1)).toBe(richnessOf(1, sys + 1));
  });
});

describe('ore: pickups, state and save', () => {
  it('an ore pickup is credited by flying through it, or banked as it stands', () => {
    const p = new Pickups();
    p.spawn(PickKind.Ore, 0, 0, 0, 2);
    expect(p.pending(PickKind.Ore)).toBe(2);
    p.step(0.016, v3(0, 0, 0), 1); p.step(0.016, v3(1, 0, 0), 1);
    expect(p.ore).toBe(2); expect(p.count).toBe(0);
    p.spawn(PickKind.Ore, 5, 5, 5, 1); p.bankAll();
    expect(p.bankOre).toBe(1); p.flush(); expect(p.ore + p.bankOre).toBe(0);
  });
  it('ore is kept in the save', () => {
    const v = newVoyage(1); v.collectOre(7); v.collectOre(-3); v.collectOre(NaN);
    const w = parseVoyage(serialiseVoyage(v));
    if (w.kind !== 'ok') throw new Error('no load');
    expect(w.voyage.ore).toBe(7);
  });
  it('migrates a version 10 save: 0 ore, untouched rocks, everything else as it was; the old text is kept aside', () => {
    const v = newVoyage(1); v.scrap = 55;
    const old = JSON.parse(serialiseVoyage(v)); old.v = 10; delete old.ore; delete old.rich;
    const text = JSON.stringify(old);
    const w = parseVoyage(text);
    if (w.kind !== 'ok') throw new Error('no load');
    expect(w.voyage.ore).toBe(0); expect(w.voyage.richLeft(0)).toBe(richnessOf(1, 0)); expect(w.voyage.scrap).toBe(55);
    const store = new Map<string, string>([[SAVE_KEY, text]]);
    const got = loadVoyage({ getItem: k => store.get(k) ?? null, setItem: (k, x) => { store.set(k, x); }, removeItem: k => { store.delete(k); } });
    expect(got.kind).toBe('ok');
    expect(store.get(SAVE_KEY)).toBe(text);
    expect([...store.values()].filter(x => x === text).length).toBe(2);
    expect(SAVE_VERSION).toBe(13);
  });
  it('a hand-made save cannot hold more than the pool or a stranger\'s keys', () => {
    const v = newVoyage(1), o = JSON.parse(serialiseVoyage(v));
    o.rich = { '2': 99999, 'x': 5, '99999': 5 }; o.ore = -4;
    const w = parseVoyage(JSON.stringify(o));
    if (w.kind !== 'ok') throw new Error('no load');
    expect(w.voyage.richLeft(2)).toBe(0); expect(w.voyage.rich.size).toBe(1); expect(w.voyage.ore).toBe(0);
    expect(w.voyage instanceof Voyage).toBe(true);
  });
});
