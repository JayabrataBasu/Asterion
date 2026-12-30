import { describe, expect, it } from 'vitest';
import { CellCanvas } from './dogCells';
import { FlightHud, GUN_BAR, GUN_CELLS, linesOf, missileText, newFlightHudInput } from './flightHud';
import { UI_LEVELS, uiCell } from './uiSize';
import { SAVE_KEY, SAVE_VERSION, loadVoyage, newVoyage, parseVoyage, serialiseVoyage } from './voyage';
import { doBuyModule, moduleRows } from './modules';
import { doRefuel, stationRows } from './stationScreen';
import { PRIMARY_NAMES, loadoutFor, rearmQuote } from './weaponTable';

const base = { hull: 100, hullMax: 100, shield: 20, shieldMax: 20, boost: 100, boostMax: 100, fuel: 100, fuelMax: 100, speed: 50, speedMax: 160, cargoCap: 20, cargo: 5, gunOn: true };
const hud = (extra: object = {}): FlightHud => { const h = new FlightHud(); Object.assign(h.input, newFlightHudInput(), base, extra); return h; };

describe('the weapons row in the status block', () => {
  it('names the selected weapon with its heat bar, and the missiles after it, at three UI sizes in the same 43 x 13', () => {
    for (const lv of UI_LEVELS) {
      const cell = uiCell(8, lv), cols = Math.floor(1920 / cell.cw), rows = Math.floor(1080 / cell.ch);
      for (const extra of [{ weapon: 0 }, { weapon: 1, missiles: 8, lock: 2, heat: 0.5 }, { weapon: 2, missiles: 0, lock: 0 }, { weapon: 1, heatLocked: true, heat: 1, missiles: 4, lock: 1 }]) {
        const h = hud(extra), c = new CellCanvas(); c.begin(cols, rows); h.paint(c, 0);
        expect(h.cols).toBe(43); expect(h.rows).toBe(13);
        for (let y = 0; y < h.rows; y++) { expect(c.at(0, y)).toBeNull(); expect(c.at(h.cols, y)).toBeNull(); }
      }
    }
  });
  it('the row reads its weapon name and the missile text, the lock after the count', () => {
    const L = (o: object): ReturnType<typeof linesOf> => linesOf({ ...newFlightHudInput(), ...base, ...o });
    const alt = (o: object) => L(o).find(l => l.label === 'ALTITUDE')!.second!;
    for (let k = 0; k < 3; k++) expect(alt({ weapon: k }).label).toBe(PRIMARY_NAMES[k]);
    expect(alt({ weapon: 0 }).value).toBe('');
    expect(alt({ weapon: 0, missiles: 4 }).value).toBe('▪4'); expect(alt({ weapon: 0, missiles: 4, lock: 1 }).value).toBe('▪4~'); expect(alt({ weapon: 0, missiles: 3, lock: 2 }).value).toBe('▪3!');
    expect(missileText(-1, 2)).toBe(''); expect(alt({ missiles: 0 }).value).toBe('▪0');
    expect(alt({ weapon: 1, heatLocked: true }).label).toBe('HOT');
    expect(alt({ heat: 0.5 }).bar).toBe(Math.round(0.5 * GUN_CELLS));
  });
  it('fits the widest case inside the block: a six-letter name, a full bar, a locked missile', () => {
    const h = hud({ weapon: 1, missiles: 8, lock: 2, heat: 1 }); h.update();
    const s = linesOf(h.input).find(l => l.label === 'ALTITUDE')!.second!;
    // icon col 20; the bar starts GUN_BAR after it; the missile text takes three cells after the closing edge
    expect(s.col + GUN_BAR + GUN_CELLS + 2 + 3).toBeLessThanOrEqual(h.cols - 4 - 2 + 1);
    expect(h.cols).toBe(43);
  });
  it('is the same in Free flight (no ore, no fuel): the weapons row stays by ALTITUDE', () => {
    const i = { ...newFlightHudInput(), gunOn: true, boost: 10, boostMax: 10, weapon: 2, missiles: 6, lock: 0 };
    expect(linesOf(i).find(l => l.label === 'ALTITUDE')!.second).toMatchObject({ label: 'BEAM', value: '▪6' });
  });
});

describe('the Voyage: missiles in the save and the station', () => {
  it('saves in version 12 with the magazine, and loads it back', () => {
    const v = newVoyage(1); v.levels[6] = 2; v.missiles = 5;
    const t = serialiseVoyage(v), o = JSON.parse(t);
    expect(SAVE_VERSION).toBe(13); expect(o.v).toBe(13); expect(o.missiles).toBe(5);
    const w = parseVoyage(t); if (w.kind !== 'ok') throw new Error('no load');
    expect(w.voyage.missiles).toBe(5);
  });
  it('migrates a version 11 save: no missiles, everything else as it was, the old text kept aside and never overwritten', () => {
    const v = newVoyage(1); v.scrap = 77; v.ore = 9;
    const old = JSON.parse(serialiseVoyage(v)); old.v = 11; delete old.missiles;
    const text = JSON.stringify(old), w = parseVoyage(text);
    if (w.kind !== 'ok') throw new Error('no load');
    expect(w.voyage.missiles).toBe(0); expect(w.voyage.scrap).toBe(77); expect(w.voyage.ore).toBe(9);
    const store = new Map<string, string>([[SAVE_KEY, text]]);
    expect(loadVoyage({ getItem: k => store.get(k) ?? null, setItem: (k, x) => { store.set(k, x); }, removeItem: k => { store.delete(k); } }).kind).toBe('ok');
    expect(store.get(SAVE_KEY)).toBe(text);
    expect([...store.values()].filter(x => x === text).length).toBe(2);
  });
  it('a hand-made magazine is cut to what the Missiles module holds', () => {
    const v = newVoyage(1); v.levels[6] = 1; const o = JSON.parse(serialiseVoyage(v));
    o.missiles = 99; expect((parseVoyage(JSON.stringify(o)) as { voyage: { missiles: number } }).voyage.missiles).toBe(4);
    o.levels[6] = 0; o.missiles = 5; expect((parseVoyage(JSON.stringify(o)) as { voyage: { missiles: number } }).voyage.missiles).toBe(0);
    o.levels[6] = 3; o.missiles = -4; expect((parseVoyage(JSON.stringify(o)) as { voyage: { missiles: number } }).voyage.missiles).toBe(0);
  });
  it('buying Spread level 1 at 50 scrap opens the spread gun; Missiles level 1 the 4 magazine', () => {
    const v = newVoyage(1); v.scrap = 200;
    expect(loadoutFor(v.levels).has[1]).toBe(false);
    expect(doBuyModule(v, 5, 0).ok).toBe(true); expect(v.scrap).toBe(150); expect(loadoutFor(v.levels).has[1]).toBe(true);
    expect(doBuyModule(v, 6, 0).ok).toBe(true); expect(loadoutFor(v.levels).missile.cap).toBe(4);
    const r = moduleRows(v, 0).find(x => x.id === 'spread')!; expect(r.scrap).toBe(75);
  });
  it('the REARM row appears with the Missiles module, prices per missile at the station factor, and refills as the scrap allows', () => {
    const v = newVoyage(1); v.scrap = 100;
    expect(stationRows(v, 100).some(r => r.id === 'rearm')).toBe(false);
    v.levels[6] = 1; v.missiles = 1;
    expect(stationRows(v, 100).find(r => r.id === 'rearm')!.label).toContain('3 missiles'); expect(stationRows(v, 100).find(r => r.id === 'rearm')!.label).toContain('36 scrap');
    expect(stationRows(v, 100, 1).find(r => r.id === 'rearm')!.label).toContain('30 scrap');   // an armory: x0.8
    v.scrap = 2; expect(stationRows(v, 100).find(r => r.id === 'rearm')!.label).toContain('NO SCRAP');
    v.missiles = 4; expect(stationRows(v, 100).find(r => r.id === 'rearm')!.label).toContain('MAGAZINE FULL');
    expect(rearmQuote(0, 8, 1000, 1).units).toBe(8); void doRefuel;
  });
});

describe('the weapon keys', () => {
  it('U cycles the weapon and O launches a missile, in the joined game only; both are kept from the browser', async () => {
    const { Controls, isGameKey } = await import('./controls');
    const c = new Controls(); expect(c.keyDown('KeyU')).toBeNull(); expect(c.keyDown('KeyO')).toBeNull();
    c.gameKeys = true;
    expect(c.keyDown('KeyU')).toBe('weapon'); expect(c.keyDown('KeyO')).toBe('missile');
    expect(isGameKey('KeyU', false, true)).toBe(true); expect(isGameKey('KeyO', false, true)).toBe(true); expect(isGameKey('KeyO')).toBe(false);
  });
});
