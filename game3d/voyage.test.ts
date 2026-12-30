import { describe, expect, it } from 'vitest';
import { WREN } from '../src/sim/ships';
import {
  BACKUP_PREFIX, SAVE_KEY, SAVE_VERSION, type VoyageStorage, Voyage, WREN_FUEL, eraseVoyage, loadVoyage,
  START_SCRAP, newVoyage, onArrive, onDestroyed, onJump, onLeave, onPause, onScan, parseVoyage, saveVoyage, serialiseVoyage,
} from './voyage';
import { bodyKey } from './scan';
import { SCALE } from './scale';
import { makeSystem } from './system';

function store(init: Record<string, string> = {}): VoyageStorage & { data: Record<string, string> } {
  const data = { ...init };
  return {
    data,
    getItem: k => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = v; },
    removeItem: k => { delete data[k]; },
  };
}

describe('a new voyage', () => {
  it('starts at HELIX with a full Wren tank, the 2D value, and a zero clock', () => {
    const v = newVoyage(7);
    expect(v.galaxy.seed).toBe(7);
    expect(v.galaxy.st.current).toBe(0);
    expect(v.galaxy.st.visited).toEqual([0]);
    expect(v.ship).toBe('wren');
    expect(WREN_FUEL).toBe(WREN.fuelMax);
    expect(v.fuel).toBe(WREN.fuelMax);
    expect(v.clock).toBe(0);
  });
});

describe('serialise and parse', () => {
  it('round trips the galaxy state, fuel, ship and clock', () => {
    const v = newVoyage(11);
    v.galaxy.arrive(5); v.galaxy.arrive(9);
    v.fuel = 41.5; v.clock = 1234.5;
    const r = parseVoyage(serialiseVoyage(v));
    expect(r.kind).toBe('ok');
    if (r.kind !== 'ok') return;
    expect(r.voyage.galaxy.seed).toBe(11);
    expect(r.voyage.galaxy.st.current).toBe(9);
    expect(r.voyage.galaxy.st.visited).toEqual([0, 5, 9]);
    expect(r.voyage.fuel).toBe(41.5);
    expect(r.voyage.clock).toBe(1234.5);
    expect(r.voyage.ship).toBe('wren');
    expect(r.voyage.galaxy.known(5)).toBe(2);
  });

  it('is versioned', () => {
    expect(JSON.parse(serialiseVoyage(newVoyage(1))).v).toBe(SAVE_VERSION);
  });

  it('clamps fuel to the tank and a bad clock to zero', () => {
    const o = JSON.parse(serialiseVoyage(newVoyage(1)));
    o.fuel = 1e9; o.clock = -5;
    const r = parseVoyage(JSON.stringify(o));
    if (r.kind !== 'ok') throw new Error('not ok');
    expect(r.voyage.fuel).toBe(WREN_FUEL);
    expect(r.voyage.clock).toBe(0);
  });

  it('calls garbage corrupt', () => {
    for (const bad of ['', 'nope', '{', '[]', 'null', '{"v":1}', '{"v":1,"seed":"x","galaxy":{},"fuel":1,"ship":"wren","clock":0}',
      '{"v":1,"seed":3,"galaxy":null,"fuel":1,"ship":"wren","clock":0}']) {
      expect(parseVoyage(bad).kind, bad).toBe('corrupt');
    }
  });

  it('calls a galaxy state of another seed corrupt, not a silently fresh galaxy', () => {
    const o = JSON.parse(serialiseVoyage(newVoyage(1)));
    o.galaxy.seed = 2;
    expect(parseVoyage(JSON.stringify(o)).kind).toBe('corrupt');
  });

  it('calls a newer version newer', () => {
    const o = JSON.parse(serialiseVoyage(newVoyage(1)));
    o.v = SAVE_VERSION + 1;
    expect(parseVoyage(JSON.stringify(o)).kind).toBe('newer');
  });

  it('calls an unknown ship corrupt', () => {
    const o = JSON.parse(serialiseVoyage(newVoyage(1)));
    o.ship = 'nope';
    expect(parseVoyage(JSON.stringify(o)).kind).toBe('corrupt');
  });
});

describe('the store', () => {
  it('finds nothing when nothing is saved', () => {
    expect(loadVoyage(store()).kind).toBe('none');
  });

  it('saves under its own key only, and loads it back', () => {
    const s = store();
    const v = newVoyage(3); v.fuel = 50;
    saveVoyage(s, v);
    expect(Object.keys(s.data)).toEqual([SAVE_KEY]);
    expect(SAVE_KEY).toBe('asterion3d.voyage.v1');
    const r = loadVoyage(s);
    expect(r.kind === 'ok' && r.voyage.fuel).toBe(50);
  });

  it('never reads or writes the 2D save or the game options', () => {
    const touched: string[] = [];
    const s = store({ asterion3d: 'x' });
    const spy: VoyageStorage = {
      getItem: k => { touched.push(k); return s.getItem(k); },
      setItem: (k, v) => { touched.push(k); s.setItem(k, v); },
      removeItem: k => { touched.push(k); s.removeItem(k); },
    };
    saveVoyage(spy, newVoyage(1)); loadVoyage(spy); eraseVoyage(spy);
    for (const k of touched) expect(k.startsWith('asterion3d.voyage.v1')).toBe(true);
  });

  it('copies corrupt data aside, reports it, and leaves the original in place', () => {
    const s = store({ [SAVE_KEY]: '{broken' });
    const r = loadVoyage(s);
    expect(r.kind).toBe('aside');
    if (r.kind !== 'aside') return;
    expect(r.reason).toBe('corrupt');
    expect(r.backupKey?.startsWith(BACKUP_PREFIX)).toBe(true);
    expect(s.data[r.backupKey!]).toBe('{broken');
    expect(s.data[SAVE_KEY]).toBe('{broken');
  });

  it('copies newer data aside as newer', () => {
    const o = JSON.parse(serialiseVoyage(newVoyage(1)));
    o.v = 99;
    const text = JSON.stringify(o);
    const s = store({ [SAVE_KEY]: text });
    const r = loadVoyage(s);
    expect(r.kind === 'aside' && r.reason).toBe('newer');
    expect(r.kind === 'aside' && s.data[r.backupKey!]).toBe(text);
  });

  it('does not copy the same data again on a second load, and never overwrites an older backup', () => {
    const s = store({ [SAVE_KEY]: '{a' });
    const a = loadVoyage(s), a2 = loadVoyage(s);
    expect(a.kind === 'aside' && a2.kind === 'aside' && a2.backupKey).toBe(a.kind === 'aside' && a.backupKey);
    s.data[SAVE_KEY] = '{b';
    const b = loadVoyage(s);
    if (a.kind !== 'aside' || b.kind !== 'aside') throw new Error('aside');
    expect(b.backupKey).not.toBe(a.backupKey);
    expect(s.data[a.backupKey!]).toBe('{a');
    expect(s.data[b.backupKey!]).toBe('{b');
  });

  it('erase removes the save but not a backup', () => {
    const s = store({ [SAVE_KEY]: '{x' });
    const r = loadVoyage(s);
    eraseVoyage(s);
    expect(SAVE_KEY in s.data).toBe(false);
    expect(r.kind === 'aside' && r.backupKey! in s.data).toBe(true);
  });

  it('survives a storage that throws', () => {
    const bad: VoyageStorage = {
      getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('full'); }, removeItem: () => { throw new Error('no'); },
    };
    expect(loadVoyage(bad).kind).toBe('none');
    expect(saveVoyage(bad, newVoyage(1))).toBe(false);
    expect(() => eraseVoyage(bad)).not.toThrow();
  });
});

describe('save hooks', () => {
  it('arrival, jump, pause and leave each write, adding the elapsed time to the clock', () => {
    const s = store();
    const v = newVoyage(4);
    v.stamp(0);
    onArrive(v, s, 10_000);
    expect(v.clock).toBe(10);
    expect(SAVE_KEY in s.data).toBe(true);
    onJump(v, s, 5, 15_000);
    expect(v.clock).toBe(15);
    expect(v.galaxy.st.current).toBe(5);
    expect(v.galaxy.st.visited).toContain(5);
    onPause(v, s, 20_000);
    expect(v.clock).toBe(20);
    onLeave(v, s, 21_000);
    const r = loadVoyage(s);
    expect(r.kind === 'ok' && r.voyage.clock).toBe(21);
  });

  it('caps one stretch of the clock so a sleeping tab does not count', () => {
    const v = new Voyage(4);
    v.stamp(0); v.stamp(1e9);
    expect(v.clock).toBeLessThanOrEqual(120);
  });
});

describe('a copy that cannot be made', () => {
  it('reports no backup key when the store refuses the copy, and leaves the save', () => {
    const s = store({ [SAVE_KEY]: '{broken' });
    const refusing: VoyageStorage = { ...s, setItem: () => { throw new Error('full'); } };
    const r = loadVoyage(refusing);
    expect(r.kind).toBe('aside');
    expect(r.kind === 'aside' && r.backupKey).toBeNull();
    expect(s.data[SAVE_KEY]).toBe('{broken');
  });
});

describe('data, scrap, hull and shield (M4 D1)', () => {
  it('start at nothing and a whole ship', () => {
    const v = newVoyage(1);
    expect(v.data).toBe(0); expect(v.scrap).toBe(START_SCRAP);
    expect(v.hull.hull).toBe(WREN.hullMax); expect(v.hull.shield).toBe(WREN.shieldMax);
  });

  it('round trip through the save', () => {
    const v = newVoyage(2);
    v.data = 41; v.scrap = 7; v.hull.hull = 33; v.hull.shield = 4;
    const r = parseVoyage(serialiseVoyage(v));
    if (r.kind !== 'ok') throw new Error('not ok');
    expect(r.voyage.data).toBe(41); expect(r.voyage.scrap).toBe(7);
    expect(r.voyage.hull.hull).toBe(33); expect(r.voyage.hull.shield).toBe(4);
  });

  it('a loaded hull does not heal for free: its waits start again but nothing is added', () => {
    const v = newVoyage(2); v.hull.hull = 10; v.hull.shield = 0;
    const r = parseVoyage(serialiseVoyage(v));
    if (r.kind !== 'ok') throw new Error('not ok');
    expect(r.voyage.hull.hull).toBe(10); expect(r.voyage.hull.shield).toBe(0);
    expect(r.voyage.hull.calm).toBe(0);
  });

  it('an older save (version 1) loads with no data or scrap and a whole ship', () => {
    const o = JSON.parse(serialiseVoyage(newVoyage(5)));
    o.v = 1; delete o.data; delete o.scrap; delete o.hull; delete o.shield;
    const r = parseVoyage(JSON.stringify(o));
    if (r.kind !== 'ok') throw new Error('not ok');
    expect(r.voyage.data).toBe(0); expect(r.voyage.scrap).toBe(0);
    expect(r.voyage.hull.hull).toBe(WREN.hullMax); expect(r.voyage.hull.shield).toBe(WREN.shieldMax);
    expect(r.voyage.fuel).toBe(WREN_FUEL);
  });

  it('clamps nonsense: negative stocks to 0, hull to its range, a hull of 0 or less to a live 1', () => {
    const o = JSON.parse(serialiseVoyage(newVoyage(5)));
    Object.assign(o, { data: -3, scrap: 'x', hull: 1e9, shield: -4 });
    const r = parseVoyage(JSON.stringify(o));
    if (r.kind !== 'ok') throw new Error('not ok');
    expect(r.voyage.data).toBe(0); expect(r.voyage.scrap).toBe(0);
    expect(r.voyage.hull.hull).toBe(WREN.hullMax); expect(r.voyage.hull.shield).toBe(0);
    o.hull = 0;
    const z = parseVoyage(JSON.stringify(o));
    if (z.kind !== 'ok') throw new Error('not ok');
    expect(z.voyage.hull.hull).toBe(1);
  });

  it('a destruction: unsold data lost, scrap kept, back at HELIX with a reserve tank, saved', () => {
    const v = newVoyage(3);
    v.galaxy.arrive(4); v.data = 30; v.scrap = 12; v.fuel = 2; v.hull.hull = 0;
    const s = store();
    expect(onDestroyed(v, s, 5000)).toBe(true);
    const r = loadVoyage(s);
    if (r.kind !== 'ok') throw new Error('not ok');
    const w = r.voyage;
    expect(w.data).toBe(0); expect(w.scrap).toBe(12);
    expect(w.galaxy.st.current).toBe(0); expect(w.galaxy.st.visited).toContain(4);
    expect(w.fuel).toBe(WREN.fuelMax * 0.25);
    expect(w.hull.hull).toBe(WREN.hullMax); expect(w.hull.shield).toBe(WREN.shieldMax);
  });
});

describe('jumps counted', () => {
  it('a quiet Continue arrival is not a jump the pilot made', () => {
    const v = newVoyage(1), st = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
    onJump(v, st, 3, 0, true); expect(v.stats.jumps).toBe(0);
    onJump(v, st, 0, 0); expect(v.stats.jumps).toBe(1);
  });
});

describe('names and scan order in the save (v3)', () => {
  const helix = makeSystem();
  const keyOf = (i: number) => bodyKey(helix.bodies[i].seed, Math.round(helix.bodies[i].radius / SCALE.radiusK));
  const made = () => {
    const v = newVoyage(4);
    for (const i of [0, 2]) { v.galaxy.scannedIn(0).push(keyOf(i)); }
    v.noteScan(0);
    return v;
  };

  it('is version 3, and loads a version 2 save (no names, no order) with none, its scans untouched', () => {
    expect(SAVE_VERSION).toBe(14);
    const o = JSON.parse(serialiseVoyage(made()));
    delete o.names; delete o.recent; o.v = 2;
    const r = parseVoyage(JSON.stringify(o));
    if (r.kind !== 'ok') throw new Error('not ok');
    expect(r.voyage.names.size).toBe(0);
    expect(r.voyage.galaxy.scannedIn(0)).toEqual([keyOf(0), keyOf(2)]);
    expect(r.voyage.recent).toEqual([0]);   // made from the scans held
    expect(r.voyage.galaxy.st.named).toBe(0);
  });

  it('loads a version 1 save the same way', () => {
    const o = JSON.parse(serialiseVoyage(made()));
    delete o.names; delete o.recent; delete o.data; delete o.scrap; delete o.hull; delete o.shield; o.v = 1;
    const r = parseVoyage(JSON.stringify(o));
    expect(r.kind).toBe('ok');
    if (r.kind === 'ok') { expect(r.voyage.names.size).toBe(0); expect(r.voyage.recent).toEqual([0]); }
  });

  it('keeps names and the order, and the named count of the galaxy', () => {
    const v = made();
    v.galaxy.scannedIn(7).push(99); v.noteScan(7); v.noteScan(0);
    v.rename(0, keyOf(2), 'my rock');
    const r = parseVoyage(serialiseVoyage(v));
    if (r.kind !== 'ok') throw new Error('not ok');
    expect(Object.fromEntries(r.voyage.names)).toEqual({ [`0:${keyOf(2)}`]: 'MY ROCK' });
    expect(r.voyage.recent).toEqual([7, 0]);
    expect(r.voyage.galaxy.st.named).toBe(1);
  });

  it('drops names that are badly made or of scans never made, and keeps the rest', () => {
    const o = JSON.parse(serialiseVoyage(made()));
    o.names = { [`0:${keyOf(0)}`]: 'GOOD', [`0:${keyOf(2)}`]: 'lower case', '0:1': 'NO SCAN', 'x': 'BAD ID', [`0:${keyOf(1)}`]: 5,
      [`0:${keyOf(3)}`]: 'WAY TOO LONG A NAME FOR THIS' };
    const r = parseVoyage(JSON.stringify(o));
    if (r.kind !== 'ok') throw new Error('not ok');
    expect([...r.voyage.names.keys()]).toEqual([`0:${keyOf(0)}`]);
  });

  it('survives names and recent that are not what they should be', () => {
    for (const bad of [null, 5, 'x', [], [1, 'a', null], { a: 1 }]) {
      const o = JSON.parse(serialiseVoyage(made()));
      o.names = bad; o.recent = bad;
      const r = parseVoyage(JSON.stringify(o));
      expect(r.kind).toBe('ok');
    }
  });

  it('writes the save at once on a rename-ready hook', () => {
    const s = store(), v = made();
    v.rename(0, keyOf(0), 'Zed');
    expect(onScan(v, s, 5)).toBe(true);
    const r = loadVoyage(s);
    expect(r.kind === 'ok' && r.voyage.names.get(`0:${keyOf(0)}`)).toBe('ZED');
  });
});

describe('site progress (version 4)', () => {
  it('is saved and loaded, never lowered, and checked on load', () => {
    const v = newVoyage(1);
    v.setTaken(3, 'p', 1, 5); v.setTaken(3, 'p', 1, 2); v.setTaken(7, 'b', 0, 80);
    expect(v.takenAt(3, 'p', 1)).toBe(5); expect(v.takenAt(9, 'b', 0)).toBe(0);
    const p = parseVoyage(serialiseVoyage(v));
    if (p.kind !== 'ok') throw new Error('bad');
    expect(p.voyage.takenAt(3, 'p', 1)).toBe(5); expect(p.voyage.takenAt(7, 'b', 0)).toBe(80);
    const o = JSON.parse(serialiseVoyage(v)); o.taken = { 'x:y': 3, '1:p1': 99999, '2:b0': -4, '3:p0': 'a' };
    const q = parseVoyage(JSON.stringify(o));
    if (q.kind !== 'ok') throw new Error('bad');
    expect([...q.voyage.taken.entries()]).toEqual([['1:p1', 1000], ['2:b0', 0]]);
  });
  it('a version 3 save loads with none', () => {
    const o = JSON.parse(serialiseVoyage(newVoyage(1))); o.v = 3; delete o.taken;
    const p = parseVoyage(JSON.stringify(o));
    if (p.kind !== 'ok') throw new Error('bad');
    expect(p.voyage.taken.size).toBe(0);
  });
});

describe('stations (version 5)', () => {
  it('a new voyage begins docked at HELIX; the place and the stations docked at are saved and checked on load', () => {
    const v = newVoyage(1);
    expect(v.docked).toBe(true); expect(v.docks).toEqual([0]);
    v.docked = false; v.galaxy.arrive(4); v.dock(); v.dock();
    expect(v.docks).toEqual([0, 4]);
    const p = parseVoyage(serialiseVoyage(v));
    if (p.kind !== 'ok') throw new Error('bad');
    expect(p.voyage.docked).toBe(true); expect(p.voyage.docks).toEqual([0, 4]);
    const o = JSON.parse(serialiseVoyage(v)); o.docked = 'yes'; o.docks = [1, 1, -2, 99, 2.5, 'x', 3];
    const q = parseVoyage(JSON.stringify(o));
    if (q.kind !== 'ok') throw new Error('bad');
    expect(q.voyage.docked).toBe(false); expect(q.voyage.docks).toEqual([1, 3]);
  });
  it('a version 4 save loads flying, with none docked at', () => {
    const o = JSON.parse(serialiseVoyage(newVoyage(1))); o.v = 4; delete o.docked; delete o.docks;
    const p = parseVoyage(JSON.stringify(o));
    if (p.kind !== 'ok') throw new Error('bad');
    expect(p.voyage.docked).toBe(false); expect(p.voyage.docks).toEqual([]);
  });
  it('a destroyed ship relaunches docked at HELIX\'s station', () => {
    const v = newVoyage(1), s = store();
    v.docked = false; v.galaxy.arrive(5);
    onDestroyed(v, s, 1000);
    const p = parseVoyage(s.data[SAVE_KEY]);
    if (p.kind !== 'ok') throw new Error('bad');
    expect(p.voyage.galaxy.st.current).toBe(0); expect(p.voyage.docked).toBe(true);
  });
});

describe('lifetime stats (save v6)', () => {
  it('a new voyage has all zeros and they round trip', () => {
    const v = newVoyage(1);
    expect(v.stats).toEqual({ scans: 0, survey: 0, delivered: 0, systems: 1, kills: 0, bosses: 0, scrap: 0, maxTier: 0, jumps: 0, distance: 0, trades: 0, deaths: 0, earned: 0 });
    v.stats.scans = 7; v.stats.survey = 40; v.stats.jumps = 3;
    const p = parseVoyage(serialiseVoyage(v));
    if (p.kind !== 'ok') throw new Error('bad');
    expect(p.voyage.stats).toEqual(v.stats);
  });
  it('collect adds scrap and counts it as collected; selling does not count', () => {
    const v = newVoyage(1);
    v.scrap = 0; v.collect(30); v.collect(-5); v.collect(NaN);
    expect(v.scrap).toBe(30); expect(v.stats.scrap).toBe(30);
  });
  it('a jump counts a jump, and a new system counts once', () => {
    const v = newVoyage(1), s = store();
    onJump(v, s, 3, 0); onJump(v, s, 0, 0); onJump(v, s, 3, 0);
    expect(v.stats.jumps).toBe(3); expect(v.stats.systems).toBe(2);
  });
  it('a version 5 save migrates: stats from what the save holds, nothing else changed', () => {
    const v = newVoyage(1);
    v.galaxy.arrive(2); v.galaxy.recordScan(5); v.galaxy.recordScan(6); v.scrap = 12;
    const o = JSON.parse(serialiseVoyage(v)); o.v = 5; delete o.stats;
    const p = parseVoyage(JSON.stringify(o));
    if (p.kind !== 'ok') throw new Error('bad');
    expect(p.voyage.stats.systems).toBe(2); expect(p.voyage.stats.scans).toBe(2); expect(p.voyage.stats.jumps).toBe(0);
    expect(p.voyage.scrap).toBe(12); expect(p.voyage.stats.scrap).toBe(0);
  });
  it('a hand-made stats object is cleaned', () => {
    const o = JSON.parse(serialiseVoyage(newVoyage(1))); o.stats = { scans: -4, survey: 'x', jumps: 2.9, systems: 1e9 };
    const p = parseVoyage(JSON.stringify(o));
    if (p.kind !== 'ok') throw new Error('bad');
    expect(p.voyage.stats.scans).toBe(0); expect(p.voyage.stats.survey).toBe(0); expect(p.voyage.stats.jumps).toBe(2);
  });

  it('a version 6 save migrates to 7: ten module levels at 0 and no parts, the rest unchanged', () => {
    const v = newVoyage(1); v.scrap = 77; v.stats.jumps = 4;
    const o = JSON.parse(serialiseVoyage(v)); o.v = 6; delete o.levels; delete o.parts;
    const p = parseVoyage(JSON.stringify(o));
    if (p.kind !== 'ok') throw new Error('bad');
    expect(p.voyage.levels).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]); expect(p.voyage.parts).toBe(0);
    expect(p.voyage.scrap).toBe(77); expect(p.voyage.stats.jumps).toBe(4);
  });
  it('levels and parts round trip; hand-made ones are cleaned (0 to 5, whole, ten)', () => {
    const v = newVoyage(1); v.levels[1] = 3; v.levels[9] = 5; v.parts = 4;
    const back = parseVoyage(serialiseVoyage(v));
    if (back.kind !== 'ok') throw new Error('bad');
    expect(back.voyage.levels[1]).toBe(3); expect(back.voyage.levels[9]).toBe(5); expect(back.voyage.parts).toBe(4);
    const o = JSON.parse(serialiseVoyage(v)); o.levels = [9, -2, 'x', 2.7]; o.parts = -3;
    const p = parseVoyage(JSON.stringify(o));
    if (p.kind !== 'ok') throw new Error('bad');
    expect(p.voyage.levels).toEqual([5, 0, 0, 2, 0, 0, 0, 0, 0, 0]); expect(p.voyage.parts).toBe(0);
  });
  it('fuel and hull are kept up to the maxima the levels give, not the plain ones', () => {
    const v = newVoyage(1); v.levels[9] = 2; v.levels[1] = 1; v.fuel = 130; v.hull.hull = 110;
    const back = parseVoyage(serialiseVoyage(v));
    if (back.kind !== 'ok') throw new Error('bad');
    expect(back.voyage.fuel).toBe(130); expect(back.voyage.hull.hull).toBe(110);
    const o = JSON.parse(serialiseVoyage(v)); o.levels = null; // no tanks: the plain cap
    const p = parseVoyage(JSON.stringify(o));
    if (p.kind !== 'ok') throw new Error('bad');
    expect(p.voyage.fuel).toBe(WREN_FUEL);
  });
});

import { parseSeed, randomSeed } from './voyage';
describe('seeds for new voyages (B4)', () => {
  it('random seeds differ and stay short; typed ones parse', () => {
    expect(randomSeed(0)).toBe(1); expect(randomSeed(0.999999)).toBe(999_999);
    expect(new Set([0.1, 0.5, 0.9].map(randomSeed)).size).toBe(3);
    expect(parseSeed('482913')).toBe(482913); expect(parseSeed(' 7 ')).toBe(7);
    expect(parseSeed('0')).toBeNull(); expect(parseSeed('')).toBeNull();
    const w = parseSeed('helix'); expect(w).toBeGreaterThan(0); expect(parseSeed('HELIX')).toBe(w);
  });
  it('a new voyage on any seed starts docked at HELIX with its seed kept in the save', () => {
    for (const seed of [2, 77, 482913, parseSeed('PIRATE')!]) {
      const v = newVoyage(seed);
      expect(v.galaxy.st.current).toBe(0);
      expect(JSON.parse(serialiseVoyage(v)).seed).toBe(seed);
    }
  });
});
