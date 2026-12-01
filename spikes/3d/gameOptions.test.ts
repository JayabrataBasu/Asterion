import { describe, expect, it } from 'vitest';
import { DOG } from './dogConfig';
import { reloadWhenRestored } from './gameForm';
import { CHOICES, CLOSE_LAG, choiceOf, gameQuery, parseSaved, serialise, withChoice } from './gameOptions';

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
  it('name the game page', () => {
    expect(gameQuery('gas', 'space', true)).toBe('game.html?game=gas&start=space&fight=1');
    expect(gameQuery('home', 'coast', false)).toBe('game.html?game=home&start=coast');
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
});
