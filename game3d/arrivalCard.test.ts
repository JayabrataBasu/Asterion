import { describe, expect, it } from 'vitest';
import { CARD_S, cardAlpha, cardLines } from './arrivalCard';
describe('arrival card', () => {
  it('names the system, star, nebula and danger', () => {
    const l = cardLines('Helix', 'Yellow dwarf', 2, 'pillars');
    expect(l[0]).toBe('H E L I X'); expect(l[1]).toContain('PILLARS NEBULA'); expect(l[2]).toContain('PIRATE');
    expect(cardLines('x', 'y', 9, 'z')[2]).toContain('LAWLESS');
  });
  it('fades in, holds and is gone by CARD_S', () => {
    expect(cardAlpha(0)).toBe(0); expect(cardAlpha(1)).toBe(1); expect(cardAlpha(CARD_S)).toBe(0);
    expect(cardAlpha(CARD_S * 0.8)).toBeLessThan(1); expect(cardAlpha(CARD_S * 0.8)).toBeGreaterThan(0);
  });
});
