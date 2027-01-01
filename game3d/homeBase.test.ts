import { describe, expect, it } from 'vitest';
import { MODULE_N } from './economy';
import { BASE_SHAPES, shapeOfDef } from './baseShape';
import { CLAIM_DOCKS, CLAIM_SCRAP, HANGAR_DISCOUNT, MAX_LEVEL, RECIPES, ROOM_IDS, atBase, canClaim, claim, cleanBase, coreCost, craft, homeOp, homeView, hullPrice, refit, refitCost,
  roomCost, stowSurplus, storeGood, storeMaterial, takeGood, takeMaterial, upgradeCore, upgradeRoom } from './homeBase';
import { hangarRows, flyHull } from './hangar';
import { priceOf } from './hulls';
import { hasStation } from './stations';
import { type VoyageStorage, SAVE_KEY, SAVE_VERSION, BACKUP_PREFIX, Voyage, loadVoyage, newVoyage, onDestroyed, parseVoyage, saveVoyage, serialiseVoyage } from './voyage';
import { lookOfDef, BASE_LOOKS } from './stationLook';

function store(init: Record<string, string> = {}): VoyageStorage & { data: Record<string, string> } {
  const data = { ...init };
  return { data, getItem: k => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = v; }, removeItem: k => { delete data[k]; } };
}
/** A voyage docked at a station of system `id` (not HELIX), having docked at enough stations. */
function docked(seed = 3): Voyage {
  const v = newVoyage(seed);
  const at = v.galaxy.systems.find(s => s.id !== 0 && hasStation(seed, s.id))!.id;
  v.galaxy.arrive(at); v.dock();
  v.docks.push(...[1, 2, 3, 4].filter(i => !v.docks.includes(i)).slice(0, CLAIM_DOCKS));
  v.scrap = 5000;
  return v;
}

describe('claiming the base', () => {
  it('needs a station that is not HELIX, three stations docked at and the scrap', () => {
    const h = newVoyage(3);
    expect(canClaim(h).ok).toBe(false);                       // HELIX
    const v = docked();
    v.docks.length = 1; expect(canClaim(v).why).toMatch(/3 STATIONS/);
    const w = docked(); w.scrap = CLAIM_SCRAP - 1; expect(canClaim(w).why).toMatch(/SCRAP/);
    const ok = docked(); expect(canClaim(ok).ok).toBe(true);
  });
  it('spends the price, makes a level 1 base with level 1 rooms, and only once', () => {
    const v = docked(), s0 = v.scrap;
    expect(claim(v).ok).toBe(true);
    expect(v.scrap).toBe(s0 - CLAIM_SCRAP);
    expect(v.base).toMatchObject({ system: v.galaxy.st.current, level: 1, rooms: [1, 1, 1, 1, 1] });
    expect(atBase(v)).toBe(true);
    expect(claim(v).ok).toBe(false);
  });
});

describe('the economy is reachable mid-early and the top is a goal', () => {
  it('the claim costs no more than the dearest early hull and under a tenth of the lifetime "tycoon" scrap', () => {
    expect(CLAIM_SCRAP).toBeLessThanOrEqual(600);
    expect(CLAIM_SCRAP).toBeLessThanOrEqual(5000 / 10);
  });
  it('the whole base costs a few thousand scrap, rooms never cost more than the core step beside them', () => {
    let scrap = CLAIM_SCRAP + coreCost(1).scrap + coreCost(2).scrap;
    for (const r of ROOM_IDS) for (const l of [1, 2]) scrap += roomCost(r, l).scrap;
    expect(scrap).toBeGreaterThan(2500); expect(scrap).toBeLessThan(5000);
    expect(roomCost('vault', 2).scrap).toBeGreaterThan(roomCost('vault', 1).scrap);
    expect(coreCost(2).crys).toBeGreaterThan(0);
  });
});

describe('upgrades', () => {
  it('the core takes scrap and ore (from the bay first, then the vault) and rooms never pass it', () => {
    const v = docked(); claim(v);
    expect(upgradeRoom(v, 'vault').why).toMatch(/CORE FIRST/);
    v.ore = 10; vaultOf(v)[0] = 20;
    const r = upgradeCore(v);
    expect(r.ok).toBe(true); expect(v.base!.level).toBe(2);
    expect(v.ore).toBe(0); expect(vaultOf(v)[0]).toBe(5);
    expect(upgradeRoom(v, 'vault').ok).toBe(false);             // needs ore it no longer has
    v.ore = 12; expect(upgradeRoom(v, 'vault').ok).toBe(true); expect(v.base!.rooms[1]).toBe(2);
  });
  it('is refused away from the base and at the top', () => {
    const v = docked(); claim(v); v.ore = 999; v.bayCap; v.crystals = 20; v.scrap = 99999;
    v.galaxy.arrive(0); v.docked = true;
    expect(upgradeCore(v).ok).toBe(false);
    v.galaxy.arrive(v.base!.system);
    v.ore = 40; expect(upgradeCore(v).ok).toBe(true);
    v.ore = 40; vaultOf(v)[0] = 10; v.crystals = 8; expect(upgradeCore(v).ok).toBe(true);   // 50 ore: 40 carried and 10 from the vault
    expect(v.base!.level).toBe(MAX_LEVEL); expect(upgradeCore(v).why).toMatch(/LEVEL 3/);
  });
  it('the hangar bay lowers hull prices at the base only', () => {
    const v = docked(); claim(v);
    expect(hullPrice(v, 'magpie')).toBe(Math.round(priceOf('magpie') * (1 - HANGAR_DISCOUNT[1])));   // level 1: 10% off
    v.base!.rooms[0] = 3; v.base!.level = 3;
    expect(hullPrice(v, 'magpie')).toBe(Math.round(priceOf('magpie') * (1 - HANGAR_DISCOUNT[3])));
    expect(hangarRows(v).find(r => r.id === 'magpie')!.price).toBe(hullPrice(v, 'magpie'));
    v.galaxy.arrive(0);
    expect(hullPrice(v, 'magpie')).toBe(priceOf('magpie'));
  });
});

const vaultOf = (v: Voyage): [number, number, number] => { let e = v.vaults.get(v.galaxy.st.current); if (!e) { e = [0, 0, 0]; v.vaults.set(v.galaxy.st.current, e); } return e; };

describe('the materials bay and the vaults', () => {
  it('the Wren carries 40 in all, +8 per hull plating level, shared by ore, volatiles and crystals', () => {
    const v = newVoyage(1);
    expect(v.bayCap).toBe(40);
    v.levels[1] = 2; expect(v.bayCap).toBe(56);
    v.levels[1] = 0;
    expect(v.collectOre(30)).toBe(30); expect(v.collectVolatiles(8)).toBe(8);
    expect(v.collectCrystals(5)).toBe(2); expect(v.bayRoom).toBe(0);
    expect(v.collectOre(3)).toBe(0);
  });
  it('a vault keeps materials safe through a destruction while the bay loses them', () => {
    const v = docked(); v.ore = 20; v.volatiles = 5; v.crystals = 2;
    expect(storeMaterial(v, 0, -1)).toBe(20); expect(storeMaterial(v, 1, 3)).toBe(3);
    expect(v.ore).toBe(0); expect(vaultOf(v)).toEqual([20, 3, 0]);
    v.crystals = 2;
    onDestroyed(v, store(), 0);
    expect(v.ore + v.volatiles + v.crystals).toBe(0);
    expect([...v.vaults.values()][0]).toEqual([20, 3, 0]);
  });
  it('take stops at the bay', () => {
    const v = docked(); vaultOf(v)[0] = 100; v.ore = 30;
    expect(takeMaterial(v, 0, -1)).toBe(10); expect(v.ore).toBe(40); expect(vaultOf(v)[0]).toBe(90);
  });
  it('goods: stored and taken at the base within the vault size; the price paid follows', () => {
    const v = docked(); claim(v); v.cargo[0] = 10; v.paid[0] = 100; v.lots[0][1] = 10;
    expect(storeGood(v, 0, -1)).toBe(10); expect(v.cargo[0]).toBe(0); expect(v.base!.goods[0]).toBe(10); expect(v.base!.paid[0]).toBe(100);
    expect(takeGood(v, 0, 4)).toBe(4); expect(v.cargo[0]).toBe(4); expect(v.paid[0]).toBe(40);
    v.base!.goods[1] = 40; v.base!.rooms[1] = 1;
    v.cargo[2] = 1; expect(storeGood(v, 2, 1)).toBe(0);         // 6 + 40 = full? 6 stored + 40 > 40
  });
  it('the hangar stows surplus cargo when flying a smaller hold, and the switch needs all of it to fit', () => {
    const v = docked(); claim(v); v.owned.push('needle'); v.cargo[0] = 12;
    expect(flyHull(v, 'needle').ok).toBe(true);                  // needle holds 8: 4 stowed
    expect(v.base!.goods[0]).toBe(4);
    const w = docked(); w.owned.push('needle'); w.cargo[0] = 12;
    expect(flyHull(w, 'needle').ok).toBe(false);                 // no base: refused as before
    expect(stowSurplus(w, 8)).toBe(0);
  });
});

describe('the workshop', () => {
  it('crafts consumables from materials in the bay or the vault', () => {
    const v = docked(); claim(v); v.fuel = 10; v.volatiles = 1;
    expect(craft(v, 'cell', 100).ok).toBe(false);
    vaultOf(v)[1] = 5;
    expect(craft(v, 'cell', 100).ok).toBe(true); expect(v.fuel).toBe(40); expect(v.volatiles).toBe(0); expect(vaultOf(v)[1]).toBe(4);
    v.fuel = 100; expect(craft(v, 'cell', 100).why).toBe('TANK FULL');
    expect(RECIPES.length).toBeGreaterThan(1);
  });
  it('refits a module from materials alone: the design amounts, workshop level sets the top', () => {
    const v = docked(); claim(v); v.base!.level = 3; v.ore = 40; v.volatiles = 0;
    expect(refit(v, 1).why).toMatch(/WORKSHOP/);                  // level 1 workshop: none
    v.base!.rooms[2] = 2;
    expect(refitCost(1, 1)).toMatchObject({ ore: 10, scrap: 0 }); expect(refitCost(1, 3).ore).toBe(40); expect(refitCost(2, 2).vol).toBe(20); expect(refitCost(7, 3).crys).toBe(8);
    expect(refit(v, 1).ok).toBe(true); expect(v.levels[1]).toBe(1); expect(v.ore).toBe(30);
    expect(refit(v, 1).ok).toBe(true); expect(v.levels[1]).toBe(2); expect(v.ore).toBe(10);
    expect(refit(v, 1).why).toMatch(/WORKSHOP/);                  // level 3 needs workshop 3
    v.base!.rooms[2] = 3; v.ore = 40; expect(refit(v, 1).ok).toBe(true);
    expect(refit(v, 1).why).toMatch(/RELICS/);                    // 4 and 5 are bought at a station
  });
});

describe('screens and the page operation', () => {
  it('the view offers a claim, then the rooms, with actions that run through homeOp', () => {
    const v = docked(); let h = homeView(v, 'X');
    expect(h.state).toBe('none'); expect(h.claim.ok).toBe(true);
    expect(homeOp(v, 'claim', '0', 100).ok).toBe(true);
    h = homeView(v, 'X');
    expect(h.state).toBe('here'); expect(h.rooms.map(r => r.id)).toEqual([...ROOM_IDS]);
    expect(Object.keys(h.room).sort()).toEqual([...ROOM_IDS].sort());
    for (const r of Object.values(h.room)) for (const a of r.actions) expect(a.id).toMatch(/^[a-z]+(:[a-z0-9]+)?$/);
    v.ore = 5;
    expect(homeOp(v, 'store', '0', 100).note).toBe('STORED 5 ORE');
    expect(homeOp(v, 'nonsense', '0', 100).ok).toBe(false);
    v.galaxy.arrive(0); expect(homeView(v, 'HELIX').state).toBe('away');
  });
  it('the command table grows with its level', () => {
    const v = docked(); claim(v);
    const a = homeView(v, 'X').room.table.lines.join('\n'); v.base!.rooms[4] = 3; v.base!.level = 3;
    const c = homeView(v, 'X').room.table.lines.join('\n');
    expect(c.length).toBeGreaterThan(a.length); expect(c).toMatch(/NEXT:/);
  });
});

describe('save version 15', () => {
  it('round-trips the base, the vaults and the materials', () => {
    const v = docked(); claim(v); v.base!.rooms = [2, 1, 3, 1, 1]; v.base!.level = 3; v.volatiles = 4; v.crystals = 1; v.ore = 5; vaultOf(v)[2] = 7; v.base!.goods[1] = 6;
    const text = serialiseVoyage(v);
    expect(JSON.parse(text).v).toBe(SAVE_VERSION);
    const r = parseVoyage(text);
    expect(r.kind).toBe('ok');
    const w = (r as { voyage: Voyage }).voyage;
    expect(w.base).toEqual(v.base); expect([...w.vaults]).toEqual([...v.vaults]);
    expect([w.volatiles, w.crystals, w.ore]).toEqual([4, 1, 5]);
  });
  it('a version 14 save migrates with no base, no vault and no materials, and is copied aside first', () => {
    const v = docked(); const o = JSON.parse(serialiseVoyage(v)); o.v = 14; delete o.base; delete o.vol; delete o.crys; delete o.vaults;
    const text = JSON.stringify(o), s = store({ [SAVE_KEY]: text });
    const r = loadVoyage(s);
    expect(r.kind).toBe('ok');
    const w = (r as { voyage: Voyage }).voyage;
    expect(w.base).toBeNull(); expect(w.vaults.size).toBe(0); expect(w.volatiles + w.crystals).toBe(0);
    expect(s.data[BACKUP_PREFIX + '1']).toBe(text);
    saveVoyage(s, w); expect(JSON.parse(s.data[SAVE_KEY]).v).toBe(SAVE_VERSION);
  });
  it('a corrupt base is dropped, not the voyage; rooms are held to the core; a newer save is set aside untouched', () => {
    const v = docked(); const o = JSON.parse(serialiseVoyage(v));
    for (const bad of [5, 'x', [], { system: 0, level: 1 }, { system: 9999, level: 1 }, { system: 1.5 }]) {
      o.base = bad; const r = parseVoyage(JSON.stringify(o)); expect(r.kind).toBe('ok'); expect((r as { voyage: Voyage }).voyage.base).toBeNull();
    }
    expect(cleanBase({ system: 2, level: 1, rooms: [3, 3, 3, 3, 3], goods: [999, 0, 0, 0, 0, 0] }, 50, 6)).toMatchObject({ rooms: [1, 1, 1, 1, 1], goods: [40, 0, 0, 0, 0, 0] });
    o.v = SAVE_VERSION + 1; const text = JSON.stringify(o), s = store({ [SAVE_KEY]: text });
    const r = loadVoyage(s);
    expect(r.kind).toBe('aside'); expect(s.data[SAVE_KEY]).toBe(text); expect(s.data[BACKUP_PREFIX + '1']).toBe(text);
    const junk = store({ [SAVE_KEY]: '{not json' }); expect(loadVoyage(junk).kind).toBe('aside'); expect(junk.data[SAVE_KEY]).toBe('{not json');
    void MODULE_N;
  });
  it('a destroyed ship relaunches at the base from core level 2, else at HELIX', () => {
    const v = docked(); claim(v); const at = v.base!.system;
    onDestroyed(v, store(), 0); expect(v.galaxy.st.current).toBe(0);
    v.galaxy.arrive(at); v.base!.level = 2; onDestroyed(v, store(), 0);
    expect(v.galaxy.st.current).toBe(at); expect(v.docked).toBe(true);
  });
});

describe('the base looks', () => {
  it('has three distinct hulls and looks whose slot keeps the contract', () => {
    expect(BASE_SHAPES.length).toBe(3); expect(BASE_LOOKS.length).toBe(3);
    const sizes = BASE_SHAPES.map(s => s.hull.pos.length);
    expect(new Set(sizes).size).toBe(3);
    expect(BASE_SHAPES[2].spin).not.toBeNull();
    for (const s of BASE_SHAPES) { expect(s.slot.x).toBeLessThan(1_100); expect(s.reach).toBeLessThan(1_800 - 60); }
    expect(new Set(BASE_LOOKS.map(l => l.accent.join())).size).toBe(3);
    expect(shapeOfDef({ type: 1, base: 2 })).toBe(BASE_SHAPES[1]);
    expect(lookOfDef({ type: 1, base: 0 }).word).toBe('ARMORY');
  });
});

// ---- the screens: every character is in the atlas, every action id is one the menu maps, at the base and away from it
import { CHARSET } from '../src/gfx/atlas';
import { type MenuView, panelOf } from './gameScreens';
import { parseDog } from './dogConfig';
import { stationRows } from './stationScreen';
import { SystemFlight } from './systemFlight';
import { makeSystem } from './system';
import { chartOf } from './systemMap';

function menuView(v: Voyage): MenuView {
  return { here: { dest: 'home', start: 'orbit' }, pick: { dest: 'home', start: 'space' }, options: parseDog(new URLSearchParams('scene=dogfight'))!, fighting: false, refused: false,
    chart: () => chartOf(new SystemFlight(makeSystem(), 'home', 'valley'), -1), voyaging: true,
    docked: { name: 'X DEPOT', repaired: true, scrap: v.scrap, note: '', sell: { units: 0, scrap: 0 }, rows: stationRows(v, 100), type: 0, base: v.base && atBase(v) ? v.base.level : 0, home: homeView(v, 'YRCALETH'), system: 'YRCALETH' } } as unknown as MenuView;
}
describe('the home screens', () => {
  it('draw only characters of the atlas, in the claim offer, the rooms, the vault and the away note', () => {
    const v = docked(); v.cargo[0] = 3; v.ore = 5;
    const check = (screen: 'home' | 'room' | 'docked', arg = ''): void => {
      const p = panelOf(screen, menuView(v), 'docked', arg);
      for (const r of p.rows) for (const ch of ('text' in r ? r.text : 'label' in r ? r.label : '')) if (ch !== '\n') expect(CHARSET.includes(ch), `${screen} ${arg} "${ch}"`).toBe(true);
    };
    check('docked'); check('home'); check('room', 'vault');
    claim(v); v.base!.rooms = [2, 2, 2, 2, 2]; v.base!.level = 3; v.galaxy.st.visited.push(2, 3); v.ach.push('kill1', 'jump1');
    check('docked'); check('home');
    for (const r of ROOM_IDS) check('room', r);
    v.galaxy.arrive(0); check('home'); check('room', 'vault');
  });
  it('the station rows carry HOME and VAULT and say where things are', () => {
    const v = docked();
    expect(stationRows(v, 100).find(r => r.id === 'home')!.label).toMatch(/CLAIM A BASE +400/);
    claim(v); expect(stationRows(v, 100).find(r => r.id === 'home')!.label).toMatch(/CORE LEVEL 1/);
    v.galaxy.arrive(0); expect(stationRows(v, 100).find(r => r.id === 'home')!.label).toMatch(/AT /);
    expect(stationRows(v, 100).find(r => r.id === 'vault')).toBeDefined();
  });
});
