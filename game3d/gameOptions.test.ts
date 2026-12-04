import { describe, expect, it } from 'vitest';
import { DOG } from './dogConfig';
import { CHOICES, CLOSE_LAG, choiceOf, parseSaved, reloadWhenRestored, serialise, withChoice } from './gameOptions';

describe('remembered choices', () => {
  it('start from the dogfight defaults at the home planet', () => {
    const s = parseSaved(null);
    expect(s.dest).toBe('home');
    expect(s.start).toBe('orbit');
    expect(s.options).toEqual({ seed: 1, assist: true, steer: 'rate', cam: 'near', lag: null, hud: 'min', foes: DOG.foes, sound: true, blast: 'ramp' });
  });
  it('survive storing', () => {
    let s = parseSaved(null);
    for (const c of CHOICES) s = { ...s, options: withChoice(s.options, c.field, c.choices[c.choices.length - 1][0]) };
    s = { ...s, dest: 'ringed', start: 'coast' };
    expect(parseSaved(serialise(s))).toEqual(s);
    expect(s.options).toMatchObject({ steer: 'aim', cam: 'far', lag: CLOSE_LAG, hud: 'full', foes: 8, assist: false, blast: 'block', sound: false });
  });
  it('each choice of each option takes, and reads back', () => {
    const s = parseSaved(null);
    for (const c of CHOICES) {
      for (const [value] of c.choices) expect(choiceOf(withChoice(s.options, c.field, value), c.field), `${c.field} ${value}`).toBe(value);
    }
  });
  it('are taken over from the old menu', () => {
    const old = JSON.stringify({ 'steer=rate': false, 'steer=aim': true, 'cam=far': true, lag: true, 'hud=full': true, foes: '4', assist: '0',
      'blast=block': true, 'sound=1': false, 'sound=0': true, 'start=valley': true });
    const s = parseSaved(null, old);
    expect(s.options).toMatchObject({ steer: 'aim', cam: 'far', lag: CLOSE_LAG, hud: 'full', foes: 4, assist: false, blast: 'block', sound: false });
    expect(s.start).toBe('valley');
    // once the game has stored its own, the old one is not read
    expect(parseSaved(serialise(parseSaved(null)), old).options.steer).toBe('rate');
  });
  it('give way to the address, and ignore what is not allowed', () => {
    const stored = JSON.stringify({ foes: 4, steer: 'aim', dest: 'gas', start: 'space' });
    const s = parseSaved(stored, null, new URLSearchParams('game=ringed&start=chain&foes=2&seed=9'));
    expect([s.dest, s.start, s.options.foes, s.options.steer, s.options.seed]).toEqual(['ringed', 'chain', 2, 'aim', 9]);
    expect(parseSaved('not json').dest).toBe('home');
    expect(parseSaved(JSON.stringify({ foes: 99, dest: 'sun' })).options.foes).toBe(DOG.foes);
    expect(parseSaved(stored, null, new URLSearchParams('game=gas&start=coast')).start).toBe('arrive');
    expect(serialise(s)).not.toContain('seed');
  });
});

describe('a page brought back by the browser (Back, Forward)', () => {
  it('is loaded anew, so that it cannot show or store choices changed since', () => {
    const page = new EventTarget();
    let loads = 0;
    reloadWhenRestored(page, () => { loads++; });
    page.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: false })); // an ordinary load
    expect(loads).toBe(0);
    page.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    expect(loads).toBe(1);
  });

  it('key hints are on for a new player, and the keys used are remembered', () => {
    const fresh = parseSaved(null);
    expect(fresh.hints).toBe(true); expect(fresh.hintsUsed).toEqual([]);
    const back = parseSaved(serialise({ ...fresh, hints: false, hintsUsed: ['Tab', 'KeyT'] }));
    expect(back.hints).toBe(false); expect(back.hintsUsed).toEqual(['Tab', 'KeyT']);
    expect(parseSaved(null, null, new URLSearchParams('hints=0')).hints).toBe(false);
    // an old record without them reads as a new player
    expect(parseSaved('{"steer":"aim"}').hints).toBe(true);
    // rubbish is dropped
    expect(parseSaved('{"hintsUsed":"Tab,,<b>,KeyT"}').hintsUsed).toEqual(['Tab', 'KeyT']);
  });
  it('the debug readout is off unless chosen, and remembered', () => {
    expect(parseSaved(null).debug).toBe(false);
    expect(parseSaved(serialise({ ...parseSaved(null), debug: true })).debug).toBe(true);
    expect(parseSaved(null, null, new URLSearchParams('debug=1')).debug).toBe(true);
  });

  it('UI SIZE is Large for a new player and for options saved before it existed; the address and the store set it', () => {
    expect(parseSaved(null).ui).toBe('large');
    expect(parseSaved('{"steer":"aim","hints":"0"}').ui).toBe('large');
    expect(parseSaved('{"ui":"junk"}').ui).toBe('large');
    for (const l of ['normal', 'large', 'xl'] as const) expect(parseSaved(serialise({ ...parseSaved(null), ui: l })).ui).toBe(l);
    expect(parseSaved('{"ui":"normal"}', null, new URLSearchParams('ui=xl')).ui).toBe('xl');
    expect(parseSaved(null, '{"steer=aim":true}').ui).toBe('large');   // the oldest menu's record
  });

  it('ship radio is on unless switched off, and remembered', () => {
    expect(parseSaved(null).radio).toBe(true); expect(parseSaved('{"radio":"0"}').radio).toBe(false); expect(parseSaved('{"radio":false}').radio).toBe(false);
    expect(parseSaved('{"radio":true}').radio).toBe(true); expect(parseSaved(null, null, new URLSearchParams('radio=0')).radio).toBe(false);
  });
  it('the radar legend is auto for a new player and for old options, and remembers what the player chose and the sessions begun', () => {
    const d = parseSaved(null);
    expect(d.legend).toBe('auto'); expect(d.runs).toBe(0);
    expect(parseSaved('{"steer":"aim"}')).toMatchObject({ legend: 'auto', runs: 0 });
    expect(parseSaved('{"legend":"junk","runs":"x"}')).toMatchObject({ legend: 'auto', runs: 0 });
    expect(parseSaved(serialise({ ...d, legend: 'off', runs: 4 }))).toMatchObject({ legend: 'off', runs: 4 });
    expect(parseSaved(serialise({ ...d, legend: 'on' })).legend).toBe('on');
    expect(parseSaved('{"legend":"off"}', null, new URLSearchParams('legend=on')).legend).toBe('on');
    expect(parseSaved('{"runs":"-3"}').runs).toBe(0);
  });
});
