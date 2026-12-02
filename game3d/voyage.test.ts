import { describe, expect, it } from 'vitest';
import { WREN } from '../src/sim/ships';
import {
  BACKUP_PREFIX, SAVE_KEY, SAVE_VERSION, type VoyageStorage, Voyage, WREN_FUEL, eraseVoyage, loadVoyage,
  newVoyage, onArrive, onDestroyed, onJump, onLeave, onPause, parseVoyage, saveVoyage, serialiseVoyage,
} from './voyage';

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
    expect(v.data).toBe(0); expect(v.scrap).toBe(0);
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
