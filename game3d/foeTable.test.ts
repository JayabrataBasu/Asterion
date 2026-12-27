import { describe, expect, it } from 'vitest';
import { Dmg } from './weaponTable';
import {
  DANGER_RANGE, FOES, FoeKind, HOSTILE_AT, FRIENDLY_AT, PACK_MAX, Relation, SPAWN, applyDamage, dangerState, dangerTier, epochOf, foeCard,
  killLine, lootOf, maySpawn, newLoot, newPack, nextHostile, packAt, relationOf, srcOf, stars,
} from './foeTable';

describe('foe table', () => {
  it('has the eight 2D kinds in their order, plus the patrol, each with its source', () => {
    expect(FOES.map(f => f.name)).toEqual(['DRONE', 'GUNSHIP', 'MINELAYER', 'SNIPER', 'SPLITTER', 'RAMMER', 'TENDER', 'DREADNOUGHT', 'PATROL']);
    FOES.forEach((f, i) => expect(f.kind).toBe(i));
    for (let k = 0; k < 8; k++) expect(srcOf(k as FoeKind)).not.toBeNull();
  });
  it('keeps the 2D order of toughness and speed', () => {
    const d = FOES[FoeKind.Drone], g = FOES[FoeKind.Gunship], b = FOES[FoeKind.Dreadnought], r = FOES[FoeKind.Rammer];
    expect(srcOf(FoeKind.Gunship)!.hullMax).toBeGreaterThan(srcOf(FoeKind.Drone)!.hullMax);
    expect(g.hull + g.shield).toBeGreaterThan(d.hull);
    expect(b.hull + b.shield).toBeGreaterThan(5 * (g.hull + g.shield));
    expect(r.sprint).toBeGreaterThan(d.sprint);
    expect(b.speed).toBeLessThan(g.speed);
    for (const f of FOES) { expect(f.radius).toBeLessThan(f.length); expect(f.threat).toBeGreaterThanOrEqual(1); expect(f.threat).toBeLessThanOrEqual(5); }
  });
});

describe('damage types', () => {
  it('takes the shield first; EM tears shields, kinetic glances', () => {
    const a = { hull: 90, shield: 40 }, b = { hull: 90, shield: 40 };
    applyDamage(a, FoeKind.Gunship, 10, Dmg.Em); applyDamage(b, FoeKind.Gunship, 10, Dmg.Kinetic);
    expect(a.shield).toBeCloseTo(18); expect(b.shield).toBeCloseTo(33); expect(a.hull).toBe(90); expect(b.hull).toBe(90);
  });
  it('passes the overflow to the hull less its resist', () => {
    const h = { hull: 90, shield: 7 };
    const done = applyDamage(h, FoeKind.Gunship, 20, Dmg.Kinetic);   // 10 into the shield (x0.7 = 7), 10 through, 30% resisted
    expect(h.shield).toBe(0); expect(done).toBeCloseTo(7); expect(h.hull).toBeCloseTo(83);
  });
  it('a weakness adds damage; nothing happens to a dead hull', () => {
    const t = { hull: 80, shield: 0 };
    expect(applyDamage(t, FoeKind.Tender, 10, Dmg.Thermal)).toBeCloseTo(12.5);
    const z = { hull: 0, shield: 5 };
    expect(applyDamage(z, FoeKind.Drone, 10, Dmg.Kinetic)).toBe(0);
    expect(z.shield).toBe(5);
  });
  it('a pulse bolt kills a drone in two hits; a rammer shrugs at kinetic', () => {
    const d = { hull: FOES[FoeKind.Drone].hull, shield: 0 };
    applyDamage(d, FoeKind.Drone, 10, Dmg.Kinetic); expect(d.hull).toBeGreaterThan(0);
    applyDamage(d, FoeKind.Drone, 10, Dmg.Kinetic); expect(d.hull).toBe(0);
    const r = { hull: 25, shield: 0 };
    expect(applyDamage(r, FoeKind.Rammer, 10, Dmg.Kinetic)).toBeCloseTo(5);
    expect(applyDamage(r, FoeKind.Rammer, 10, Dmg.Thermal)).toBeCloseTo(10);
  });
});

describe('kill rewards', () => {
  it('scrap always; ore from carriers; data from tenders; relics only from dreadnoughts', () => {
    const l = newLoot();
    for (let k = 0; k < 9; k++) { lootOf(k, 0.9, 0.9, l); expect(l.scrap).toBeGreaterThan(0); expect(l.relics).toBe(0); }
    expect(lootOf(FoeKind.Minelayer, 0.9, 0.9, l).ore).toBeGreaterThan(0);
    expect(lootOf(FoeKind.Drone, 0.9, 0.9, l).ore).toBe(0);
    expect(lootOf(FoeKind.Tender, 0.1, 0.9, l).data).toBeGreaterThan(0);
    expect(lootOf(FoeKind.Tender, 0.5, 0.9, l).data).toBe(0);
    expect(lootOf(FoeKind.Gunship, 0.0, 0.0, l).data).toBe(0);
    expect(lootOf(FoeKind.Gunship, 0.0, 0.0, l).relics).toBe(0);
    expect(lootOf(FoeKind.Dreadnought, 0.9, 0.1, l).relics).toBe(1);
    expect(lootOf(FoeKind.Dreadnought, 0.9, 0.9, l).relics).toBe(0);
  });
  it('relics are rare over many dreadnought kills', () => {
    const l = newLoot(); let n = 0;
    for (let i = 0; i < 1000; i++) n += lootOf(FoeKind.Dreadnought, (i * 0.618) % 1, (i * 0.377) % 1, l).relics;
    expect(n).toBeGreaterThan(200); expect(n).toBeLessThan(500);
  });
  it('writes a kill feed line', () => {
    expect(killLine(FoeKind.Drone, 'PIRATE', { scrap: 4, ore: 0, data: 0, relics: 0 })).toBe('PIRATE DRONE DESTROYED  +4 SCRAP');
    expect(killLine(FoeKind.Dreadnought, 'PIRATE', { scrap: 60, ore: 20, data: 9, relics: 1 })).toBe('PIRATE DREADNOUGHT DESTROYED  +60 SCRAP +20 ORE +9 DATA +1 RELIC');
  });
});

describe('standing transitions', () => {
  it('hostile at the HOSTILE word, friendly from FRIENDLY, flagged always hostile', () => {
    expect(relationOf(0)).toBe(Relation.Neutral);
    expect(relationOf(-0.3)).toBe(Relation.Neutral);
    expect(relationOf(HOSTILE_AT)).toBe(Relation.Hostile);
    expect(relationOf(-0.9)).toBe(Relation.Hostile);
    expect(relationOf(FRIENDLY_AT)).toBe(Relation.Friendly);
    expect(relationOf(0.8)).toBe(Relation.Friendly);
    expect(relationOf(0.8, true)).toBe(Relation.Hostile);
    expect(relationOf(0.1, true)).toBe(Relation.Hostile);
  });
});

describe('spawn rules', () => {
  it('danger tiers by piracy', () => {
    expect([0, 0.19, 0.2, 0.44, 0.45, 0.57, 0.575, 1].map(dangerTier)).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
  });
  it('the same seed, system and epoch give the same pack (a reload agrees)', () => {
    const a = newPack(), b = newPack();
    for (let e = 0; e < 50; e++) {
      const x = packAt(7, 12, e, 2, a), y = packAt(7, 12, e, 2, b);
      expect(x).toBe(y); expect(a.n).toBe(b.n);
      expect([...a.kinds.slice(0, a.n)]).toEqual([...b.kinds.slice(0, b.n)]);
    }
  });
  it('safe systems almost none; pirate space packs of 3-6 drones and gunships; dreadnoughts only lawless', () => {
    const p = newPack(), count = (tier: number): { packs: number; sizes: number[]; dread: number; kinds: Set<number> } => {
      const o = { packs: 0, sizes: [] as number[], dread: 0, kinds: new Set<number>() };
      for (let s = 0; s < 20; s++) for (let e = 0; e < 40; e++) if (packAt(3, s, e, tier, p)) {
        o.packs++; o.sizes.push(p.n); if (p.dread) o.dread++;
        for (let i = 0; i < p.n; i++) o.kinds.add(p.kinds[i]);
        expect(p.n).toBeLessThanOrEqual(PACK_MAX);
        expect(p.n).toBeLessThanOrEqual(SPAWN.cap);
      }
      return o;
    };
    const safe = count(0), raid = count(1), pir = count(2), law = count(3);
    expect(safe.packs / 800).toBeLessThan(0.2);
    expect(Math.max(...safe.sizes)).toBeLessThanOrEqual(2);
    expect([...safe.kinds]).toEqual([FoeKind.Drone]);
    expect(raid.packs).toBeGreaterThan(safe.packs);
    expect(pir.packs / 800).toBeGreaterThan(0.7);
    expect(Math.min(...pir.sizes)).toBeGreaterThanOrEqual(3);
    expect(Math.max(...pir.sizes)).toBeLessThanOrEqual(7);
    expect(pir.kinds.has(FoeKind.Drone) && pir.kinds.has(FoeKind.Gunship)).toBe(true);
    expect(safe.dread + raid.dread + pir.dread).toBe(0);
    expect(pir.kinds.has(FoeKind.Dreadnought)).toBe(false);
    expect(law.dread).toBeGreaterThan(0);
    expect(law.dread / law.packs).toBeLessThan(0.4);
  });
  it('epochs and the spawn gate: grace, respawn, one pack alive, away from the station, a new epoch', () => {
    expect(epochOf(0)).toBe(0); expect(epochOf(SPAWN.epoch - 0.1)).toBe(0); expect(epochOf(SPAWN.epoch)).toBe(1);
    expect(maySpawn(25, 99, 0, 20_000, 3, 2)).toBe(true);
    expect(maySpawn(SPAWN.grace - 1, 99, 0, 20_000, 3, 2)).toBe(false);
    expect(maySpawn(25, SPAWN.respawn - 1, 0, 20_000, 3, 2)).toBe(false);
    expect(maySpawn(25, 99, 1, 20_000, 3, 2)).toBe(false);
    expect(maySpawn(25, 99, 0, SPAWN.stationClear - 1, 3, 2)).toBe(false);
    expect(maySpawn(25, 99, 0, 20_000, 3, 3)).toBe(false);
  });
});

describe('HUD words and targeting', () => {
  it('danger state within 5 km', () => {
    expect(dangerState(0, 100)).toBe('calm');
    expect(dangerState(2, DANGER_RANGE)).toBe('danger');
    expect(dangerState(2, DANGER_RANGE + 1)).toBe('calm');
  });
  it('a scan card with kind, hull, threat and hint', () => {
    const c = foeCard(FoeKind.Gunship, 'RAZOR-7', 'PIRATE', { hull: 45.2, shield: 0 }, true);
    expect(c.body).toBe('PIRATE GUNSHIP');
    expect(c.lines[0]).toBe('HULL 46/90  SHIELD 0/40');
    expect(c.lines[1]).toBe('THREAT ★★★☆☆  HOSTILE');
    expect(c.lines[2]).toBe('RESISTS KINETIC 30%');
    expect(c.lines[3]).toContain('EM');
    expect(foeCard(FoeKind.Tender, 'X', 'PIRATE', { hull: 1, shield: 1 }, true).lines[2]).toBe('RESISTS WEAK TO THERMAL');
    expect(stars(1)).toBe('★☆☆☆☆'); expect(stars(5)).toBe('★★★★★');
  });
  it('T takes the nearest hostile, then the next farther, wrapping; none beyond range', () => {
    const d = [3000, Infinity, 1000, 2000, 9000];
    expect(nextHostile(d, -1)).toBe(2);
    expect(nextHostile(d, 2)).toBe(3);
    expect(nextHostile(d, 3)).toBe(0);
    expect(nextHostile(d, 0)).toBe(2);
    expect(nextHostile(d, 1)).toBe(2);
    expect(nextHostile([Infinity, 9000], -1)).toBe(-1);
    expect(nextHostile([500, 500], 0)).toBe(1);
    expect(nextHostile([500, 500], 1)).toBe(0);
  });
});
