import { describe, expect, it } from 'vitest';
import { BannerLanes, Lane, Prio, SLOT, Src, topRow } from './bannerLanes';

describe('the banner lanes (P15a)', () => {
  it('shows one claim per lane, the highest priority first: danger, arrival, objective, tip', () => {
    const L = new BannerLanes();
    L.post(Lane.Top, Src.Guide, Prio.Tip, 5);
    expect(L.owner(Lane.Top)).toBe(Src.Guide);
    L.post(Lane.Top, Src.SortieBanner, Prio.Objective, 5); expect(L.owner(Lane.Top)).toBe(Src.SortieBanner);
    L.post(Lane.Top, Src.Arrival, Prio.Arrival, 5); expect(L.owner(Lane.Top)).toBe(Src.Arrival);
    L.post(Lane.Top, Src.SortieWave, Prio.Danger, 5); expect(L.owner(Lane.Top)).toBe(Src.SortieWave);
    expect(L.shows(Lane.Top, Src.Arrival)).toBe(false);
  });
  it('keeps the lanes apart', () => {
    const L = new BannerLanes();
    L.post(Lane.Top, Src.Arrival, Prio.Arrival, 5); L.post(Lane.Warn, Src.Warnings, Prio.Danger, 5); L.post(Lane.News, Src.Toast, Prio.Tip, 5);
    expect([L.owner(Lane.Top), L.owner(Lane.Warn), L.owner(Lane.News)]).toEqual([Src.Arrival, Src.Warnings, Src.Toast]);
  });
  it('of the same priority the first stays until it ends; then the next one shows', () => {
    const L = new BannerLanes();
    L.post(Lane.News, Src.News, Prio.Objective, 3); L.post(Lane.News, Src.Toast, Prio.Objective, 8);
    expect(L.owner(Lane.News)).toBe(Src.News);
    L.update(2); expect(L.owner(Lane.News)).toBe(Src.News);
    L.update(1.5); expect(L.owner(Lane.News)).toBe(Src.Toast); expect(L.remaining(Lane.News)).toBeCloseTo(4.5);
    L.update(5); expect(L.owner(Lane.News)).toBe(-1);
  });
  it('a renewed claim keeps its place; a higher one pre-empts and the lower one returns after it', () => {
    const L = new BannerLanes();
    L.post(Lane.Top, Src.Guide, Prio.Objective, 0.5);
    L.post(Lane.Top, Src.SortieWave, Prio.Danger, 2);
    for (let i = 0; i < 10; i++) { L.update(0.1); L.post(Lane.Top, Src.Guide, Prio.Objective, 0.5); }
    expect(L.owner(Lane.Top)).toBe(Src.SortieWave);
    L.update(1.5); L.post(Lane.Top, Src.Guide, Prio.Objective, 0.5);
    expect(L.owner(Lane.Top)).toBe(Src.Guide);
  });
  it('drop ends a claim at once; clear ends all', () => {
    const L = new BannerLanes();
    L.post(Lane.Top, Src.Arrival, Prio.Arrival, 9); L.post(Lane.Top, Src.Guide, Prio.Tip, 9);
    L.drop(Src.Arrival); expect(L.owner(Lane.Top)).toBe(Src.Guide);
    L.clear(); expect(L.owner(Lane.Top)).toBe(-1);
    L.post(Lane.Top, Src.Guide, Prio.Tip, 0); expect(L.owner(Lane.Top)).toBe(-1);   // no time, no claim
  });
  it('a full lane drops its weakest for a stronger claim and refuses a weaker one', () => {
    const L = new BannerLanes();
    for (let i = 0; i < 6; i++) L.post(Lane.Top, i as Src, Prio.Objective, 9);
    L.post(Lane.Top, Src.Travel, Prio.Tip, 9); expect(L.shows(Lane.Top, Src.Travel)).toBe(false);
    L.post(Lane.Top, Src.Travel, Prio.Danger, 9); expect(L.owner(Lane.Top)).toBe(Src.Travel);
  });
  it('the slots: hints row 0, news row 1, the top lane under them, clear of the sortie header', () => {
    expect(SLOT.hints).toBeLessThan(SLOT.news); expect(SLOT.news).toBeLessThan(SLOT.top);
    expect(topRow(45)).toBe(SLOT.top); expect(topRow(10)).toBeLessThan(SLOT.top);
  });
});
