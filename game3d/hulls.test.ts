import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { ROSTER, shipById } from '../src/sim/ships';
import { ACHIEVEMENTS, cleanAch, fresh, statLines, unlock } from './achievements';
import { FOES } from './foeTable';
import { buyHull, flyHull, hangarRows, sellHull } from './hangar';
import { HULL_IDS, barsOf, goalMet, handlingOf, priceOf, tradeValue } from './hulls';
import { HULL_IDS as MODEL_IDS, hullModel } from './hullMeshes';
import { turnLag } from './shipMods';
import { SAVE_VERSION, loadVoyage, newVoyage, parseVoyage, saveVoyage, serialiseVoyage, SHIPS, onDestroyed } from './voyage';
import { loadoutFor, withHull } from './weaponTable';
import { setShip } from './shipMods';
import { holdUsed } from './trade';

const mem = (): { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void; m: Map<string, string> } => {
  const m = new Map<string, string>();
  return { m, getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); }, removeItem: k => { m.delete(k); } };
};
const rich = (): ReturnType<typeof newVoyage> => { const v = newVoyage(1); v.scrap = 5000; Object.assign(v.stats, { kills: 30, scans: 20, scrap: 2000, bosses: 6, survey: 500, delivered: 40, systems: 5 }); return v; };

describe('the eight hulls', () => {
  it('the roster, the models and the save agree', () => {
    expect(HULL_IDS).toEqual(MODEL_IDS); expect([...SHIPS]).toEqual(HULL_IDS); expect(HULL_IDS).toHaveLength(8);
  });
  it('stat table sanity: every hull has real numbers and bars within 0..1', () => {
    for (const d of ROSTER) {
      for (const k of ['hullMax', 'shieldMax', 'maxSpeed', 'turnRate', 'cargo', 'fuelMax', 'boostCap', 'jumpRange'] as const) expect(d[k], `${d.id} ${k}`).toBeGreaterThan(0);
      expect(d.hardpoints.length).toBeGreaterThanOrEqual(1);
      for (const b of barsOf(d)) { expect(b.frac).toBeGreaterThan(0); expect(b.frac).toBeLessThanOrEqual(1); }
    }
  });
  it('each model is a real mesh with its own flame, inside a sane size, and no two silhouettes are alike', () => {
    const sizes = new Set<string>();
    for (const id of HULL_IDS) {
      const m = hullModel(id);
      expect(m.mesh.pos.length % 9).toBe(0); expect(m.mesh.pos.length).toBeGreaterThan(300);
      expect(m.radius).toBeGreaterThan(10); expect(m.radius).toBeLessThan(26);
      expect(m.flame.engines.length).toBeGreaterThan(0);
      let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
      for (let i = 0; i < m.mesh.pos.length; i += 3) { x0 = Math.min(x0, m.mesh.pos[i]); x1 = Math.max(x1, m.mesh.pos[i]); z0 = Math.min(z0, m.mesh.pos[i + 2]); z1 = Math.max(z1, m.mesh.pos[i + 2]); }
      sizes.add(`${Math.round(x1 - x0)}x${Math.round(z1 - z0)}`);
      expect(x1 - x0).toBeLessThan(30);
    }
    expect(sizes.size).toBeGreaterThanOrEqual(7);
  });
  it('heavy hulls follow the stick over a moment, the Wren at once', () => {
    expect(turnLag(shipById('wren').mass)).toBe(0); expect(turnLag(shipById('needle').mass)).toBe(0);
    expect(turnLag(shipById('mule').mass)).toBeGreaterThan(turnLag(shipById('anvil').mass));
    expect(handlingOf(shipById('needle'))).toBe('AGILE'); expect(handlingOf(shipById('hive'))).toBe('HEAVY');
  });
  it('balance: no hull is best or worst at everything (time to kill, turn, speed, hull, cargo against the same foes)', () => {
    const l = loadoutFor([0, 0, 0, 0, 0, 0, 0, 0]);
    const rows = ROSTER.map(d => {
      const w = withHull(l, d), dps = w.pulse.dmg / w.pulse.every;
      const ttk = (id: string): number => { const f = FOES.find(x => x.name === id)!; return (f.hull / (1 - f.resist[0]) + f.shield) / dps; };
      return { id: d.id, dps, drone: ttk('DRONE'), gunship: ttk('GUNSHIP'), turn: d.turnRate, speed: d.maxSpeed, hull: d.hullMax + d.shieldMax, cargo: d.cargo, accel: d.thrustFwd / d.mass, jump: d.jumpRange, fuel: d.fuelMax, sensor: d.sensorRange * d.scanRate, stealth: 1 / d.signature, tractor: d.tractor };
    });
    type K = 'dps' | 'turn' | 'speed' | 'hull' | 'cargo' | 'accel' | 'jump' | 'fuel' | 'sensor' | 'stealth' | 'tractor';
    const KEYS: K[] = ['dps', 'turn', 'speed', 'hull', 'cargo', 'accel', 'jump', 'fuel', 'sensor', 'stealth', 'tractor'];
    const best = (k: K, id: string): boolean => rows.every(r => r[k] <= rows.find(x => x.id === id)![k]);
    for (const r of rows) {
      const wins = KEYS.filter(k => best(k, r.id)).length;
      expect(wins, r.id).toBeLessThan(KEYS.length);
      // no hull strictly dominates another: each has something the other lacks
      for (const o of rows) if (o.id !== r.id) {
        const better = KEYS.filter(k => r[k] > o[k]).length, worse = KEYS.filter(k => r[k] < o[k]).length;
        expect(better, `${r.id} vs ${o.id}`).toBeLessThan(KEYS.length);
        expect(worse, `${o.id} dominates ${r.id}`).toBeGreaterThan(0);
      }
    }
    if (process.env.BALANCE_OUT) writeFileSync(process.env.BALANCE_OUT, ['hull      dps  ttk-drone ttk-gunship turn speed hull+shield cargo accel',
      ...rows.map(r => `${r.id.padEnd(8)} ${r.dps.toFixed(1).padStart(5)} ${r.drone.toFixed(2).padStart(9)} ${r.gunship.toFixed(2).padStart(11)} ${r.turn.toFixed(2).padStart(5)} ${String(r.speed).padStart(5)} ${String(r.hull).padStart(11)} ${String(r.cargo).padStart(5)} ${r.accel.toFixed(0).padStart(5)}`)].join('\n') + '\n');
  });
});

describe('the hangar', () => {
  it('a new voyage owns the Wren only; locked hulls cannot be bought, unlocked ones cost the list price', () => {
    const v = newVoyage(1);
    expect(v.owned).toEqual(['wren']); expect(hangarRows(v).map(r => r.state)).toEqual(['flying', ...Array(7).fill('locked')]);
    expect(buyHull(v, 'needle').ok).toBe(false);
    const r = rich(); expect(hangarRows(r).filter(x => x.state === 'buy')).toHaveLength(7);
    const before = r.scrap; expect(buyHull(r, 'needle').ok).toBe(true);
    expect(r.scrap).toBe(before - priceOf('needle')); expect(r.owned).toContain('needle'); expect(buyHull(r, 'needle').ok).toBe(false);
    r.scrap = 0; expect(buyHull(r, 'anvil').note).toMatch(/NOT ENOUGH/);
  });
  it('the Needle opens by kills, the others by the 2D goals', () => {
    const v = newVoyage(1); expect(goalMet('needle', v.stats)).toBe(false); v.stats.kills = 25; expect(goalMet('needle', v.stats)).toBe(true);
    expect(goalMet('hive', v.stats)).toBe(false);
  });
  it('switching carries scrap and modules, cuts the tank, and refuses a hold that does not fit', () => {
    const v = rich(); buyHull(v, 'needle'); buyHull(v, 'mule'); v.levels[1] = 2;
    v.cargo[0] = 15; v.fuel = 100;
    const f = flyHull(v, 'needle'); expect(f.ok).toBe(false); expect(f.note).toMatch(/SELL OR DELIVER 7/); expect(v.ship).toBe('wren');
    v.cargo[0] = 5; expect(flyHull(v, 'needle').ok).toBe(true);
    expect(v.ship).toBe('needle'); expect(v.fuel).toBe(v.fuelMax); expect(v.fuelMax).toBeLessThan(100);
    expect(v.hullMax).toBe(Math.round(shipById('needle').hullMax * 1.24 / 1) || v.hullMax); expect(v.hull.hull).toBe(v.hullMax); expect(holdUsed(v)).toBe(5);
    expect(flyHull(v, 'mule').ok).toBe(true); expect(v.holdCap).toBe(80);
  });
  it('trade-in: half the price, never the Wren, never the hull flown', () => {
    const v = rich(); buyHull(v, 'anvil'); flyHull(v, 'anvil');
    expect(sellHull(v, 'anvil').ok).toBe(false); expect(sellHull(v, 'wren').ok).toBe(false);
    flyHull(v, 'wren'); const s = v.scrap; expect(sellHull(v, 'anvil').ok).toBe(true);
    expect(v.scrap).toBe(s + tradeValue('anvil')); expect(tradeValue('anvil')).toBe(125); expect(v.owned).toEqual(['wren']);
  });
  it('a hull changes how the guns fire: more guns, more rate; the Wren is unchanged', () => {
    const l = loadoutFor([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(withHull(l, shipById('wren'))).toBe(l);
    expect(withHull(l, shipById('anvil')).pulse.every).toBeLessThan(l.pulse.every);
    expect(withHull(l, shipById('hive')).pulse.every).toBeGreaterThan(l.pulse.every);
  });
});

describe('achievements, stats and the save', () => {
  it('unlocks once, in order, from the lifetime figures', () => {
    const v = newVoyage(1); v.ach = [];
    expect(fresh(v)).toHaveLength(0);
    v.stats.kills = 1; v.stats.jumps = 1;
    expect(unlock(v).map(a => a.id)).toEqual(['kill1', 'jump1']); expect(unlock(v)).toHaveLength(0);
    v.stats.kills = 30; expect(unlock(v).map(a => a.id)).toEqual(['kill25', 'slip:needle']);
    expect(new Set(ACHIEVEMENTS.map(a => a.id)).size).toBe(ACHIEVEMENTS.length);
  });
  it('earned scrap counts every rise, not loading; stats lines read the figures', () => {
    const v = newVoyage(1); expect(v.stats.earned).toBe(0);
    v.collect(40); v.scrap += 10; v.scrap -= 20; expect(v.stats.earned).toBe(50);
    const p = parseVoyage(serialiseVoyage(v)); if (p.kind !== 'ok') throw new Error('bad'); expect(p.voyage.stats.earned).toBe(50); expect(p.voyage.scrap).toBe(v.scrap);
    expect(statLines(p.voyage).find(l => l[0] === 'SCRAP EARNED')![1]).toBe('50');
  });
  it('a death is counted and keeps the hull, the scrap and the modules', () => {
    const v = rich(); buyHull(v, 'mule'); flyHull(v, 'mule'); v.levels[1] = 3; v.cargo[1] = 10; v.data = 50;
    const s = mem(); onDestroyed(v, s, 1000);
    expect(v.stats.deaths).toBe(1); expect(v.ship).toBe('mule'); expect(v.levels[1]).toBe(3); expect(v.scrap).toBe(5000 - priceOf('mule')); expect(v.cargo.every(c => c === 0)).toBe(true); expect(v.data).toBe(0);
    expect(v.hull.hull).toBe(v.hullMax); expect(v.galaxy.st.current).toBe(0);
  });
  it('version 14 round-trips; a version 13 save migrates (owns the Wren, earned achievements marked seen) and is kept; newer and corrupt are never overwritten', () => {
    expect(SAVE_VERSION).toBe(14);
    const v = rich(); buyHull(v, 'sextant'); flyHull(v, 'sextant'); unlock(v); v.stats.distance = 12345;
    const p = parseVoyage(serialiseVoyage(v)); if (p.kind !== 'ok') throw new Error('bad');
    expect(p.voyage.ship).toBe('sextant'); expect(p.voyage.owned).toEqual(['wren', 'sextant']); expect(p.voyage.ach).toEqual(v.ach); expect(p.voyage.stats.distance).toBe(12345);
    // an older save
    const old = JSON.parse(serialiseVoyage(v)); old.v = 13; delete old.owned; delete old.ach; old.ship = 'wren'; delete old.stats.distance; delete old.stats.trades;
    const s = mem(); s.setItem('asterion3d.voyage.v1', JSON.stringify(old));
    const l = loadVoyage(s); if (l.kind !== 'ok') throw new Error('bad');
    expect(l.voyage.owned).toEqual(['wren']); expect(l.voyage.ach.length).toBeGreaterThan(0); expect(fresh(l.voyage)).toHaveLength(0); expect(l.voyage.stats.trades).toBe(0);
    expect([...s.m.keys()].some(k => k.includes('.bak.'))).toBe(true);
    expect(saveVoyage(s, l.voyage)).toBe(true); expect(JSON.parse(s.getItem('asterion3d.voyage.v1')!).v).toBe(14);
    // a hand-made owned list: unknown ids dropped, the flown hull kept
    const odd = JSON.parse(serialiseVoyage(v)); odd.owned = ['zzz', 'anvil', 'anvil']; odd.ship = 'sextant';
    const q = parseVoyage(JSON.stringify(odd)); if (q.kind !== 'ok') throw new Error('bad'); expect(q.voyage.owned).toEqual(['wren', 'anvil', 'sextant']);
    const t = mem(); t.setItem('asterion3d.voyage.v1', '{"v":99}'); expect(loadVoyage(t).kind).toBe('aside'); expect(t.getItem('asterion3d.voyage.v1')).toBe('{"v":99}');
    expect(cleanAch(['kill1', 'nope', 'kill1'], v)).toEqual(['kill1']);
    setShip('wren');
  });
});
