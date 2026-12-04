import { describe, expect, it } from 'vitest';
import { ARROW_S, FEED_S, HitMarks, KillFeed } from './foeDraw';
import { v3 } from './math';

describe('kill feed', () => {
  it('newest on top, three at most, each gone after FEED_S', () => {
    const f = new KillFeed();
    expect(f.shown).toBe(0);
    f.push('A'); f.push('B'); f.push('C'); f.push('D');
    expect(f.lines).toEqual(['D', 'C', 'B']);
    expect(f.shown).toBe(3);
    f.update(FEED_S + 0.1);
    expect(f.shown).toBe(0);
  });
});
describe('hit marks', () => {
  it('a new hit flashes the edge and points the arrow; both fade', () => {
    const m = new HitMarks();
    m.update(0.016, 0, v3(1, 0, 0));
    expect(m.flash).toBe(0);
    m.update(0.016, 1, v3(1, 0, 0));
    expect(m.flash).toBeGreaterThan(0.9); expect(m.arrow).toBeGreaterThan(ARROW_S - 0.1);
    expect(m.from.x).toBe(1);
    for (let i = 0; i < 200; i++) m.update(0.016, 1, v3(0, 1, 0));
    expect(m.flash).toBe(0); expect(m.arrow).toBe(0);
    expect(m.from.x).toBe(1);   // no new hit: the way kept
  });
});
