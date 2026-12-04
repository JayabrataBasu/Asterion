import { describe, expect, it } from 'vitest';
import { CHARSET } from '../src/gfx/atlas';
import { GLYPH } from './radarKinds';
import { SITE_GLYPH } from './sites';
import { CAT_RGB, LOOKS, ROW_INFO, lookOf, rowInfo, standingRgb } from './stationLook';
import { StationType } from './stations';

const hue = (c: readonly number[]): number => { const s = c[0] + c[1] + c[2]; return Math.atan2(Math.sqrt(3) * (c[1] - c[2]) / s, (2 * c[0] - c[1] - c[2]) / s); };
const apart = (a: readonly number[], b: readonly number[]): number => { const d = Math.abs(hue(a) - hue(b)); return Math.min(d, 2 * Math.PI - d); };

describe('station looks per type', () => {
  it('three types, each its own glyph from the atlas, none a site\'s or another radar mark', () => {
    expect(LOOKS.length).toBe(3);
    const g = LOOKS.map(l => l.glyph);
    expect(new Set(g).size).toBe(3);
    for (const x of g) {
      expect(CHARSET.includes(x)).toBe(true);
      expect(SITE_GLYPH.includes(x)).toBe(false);
      expect(Object.entries(GLYPH).filter(([k]) => k !== 'station').map(([, v]) => v)).not.toContain(x);
    }
    expect(lookOf(StationType.Depot).glyph).toBe('╬');
    expect(lookOf(99)).toBe(LOOKS[0]);
  });
  it('a colour code per type: the tags, accents and slots differ in hue', () => {
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) {
      expect(apart(LOOKS[i].tag, LOOKS[j].tag), `tag ${i} ${j}`).toBeGreaterThan(0.6);
      expect(apart(LOOKS[i].accent, LOOKS[j].accent), `accent ${i} ${j}`).toBeGreaterThan(0.6);
    }
    // armory reads red/orange, black market violet and green, depot blue
    const a = LOOKS[StationType.Armory], b = LOOKS[StationType.BlackMarket], d = LOOKS[StationType.Depot];
    expect(a.accent[0]).toBeGreaterThan(a.accent[2] * 3);
    expect(b.accent[2]).toBeGreaterThan(b.accent[1]); expect(b.accent2[1]).toBeGreaterThan(b.accent2[0]);
    expect(d.hull[2]).toBeGreaterThan(d.hull[0]);
  });
  it('emblems are a few lines of equal width, atlas glyphs only', () => {
    for (const l of LOOKS) {
      expect(l.emblem.length).toBeGreaterThanOrEqual(3);
      for (const line of l.emblem) {
        expect(line.length).toBe(l.emblem[0].length);
        for (const ch of line) expect(CHARSET.includes(ch), `${l.word} "${ch}"`).toBe(true);
      }
      expect(l.emblem[0].length).toBeLessThanOrEqual(13);
      for (const ch of l.blurb) expect(CHARSET.includes(ch)).toBe(true);
    }
  });
});

describe('station screen rows', () => {
  it('each row has its category: money scrap gold, market green, jobs amber, ship cyan, leave grey', () => {
    expect(rowInfo('sell').cat).toBe('money');
    expect(rowInfo('trade').cat).toBe('market');
    expect(rowInfo('jobs').cat).toBe('jobs');
    expect(rowInfo('modules').cat).toBe('ship');
    expect(rowInfo('refuel').cat).toBe('ship');
    expect(rowInfo('undock').cat).toBe('leave');
    expect(rowInfo('nope').cat).toBe('menu');
    expect(CAT_RGB.market[1]).toBeGreaterThan(CAT_RGB.market[0] * 2);
    expect(CAT_RGB.ship[2]).toBeGreaterThan(CAT_RGB.ship[0] * 2);
    expect(CAT_RGB.jobs[0]).toBeGreaterThan(CAT_RGB.jobs[2] * 4);
    expect(Math.max(...CAT_RGB.leave) - Math.min(...CAT_RGB.leave)).toBeLessThan(0.1);
  });
  it('descriptions are one line in a panel (at most 62 cells) and glyphs are the atlas\'s', () => {
    for (const [id, r] of Object.entries(ROW_INFO)) {
      expect(r.desc.length, id).toBeLessThanOrEqual(62);
      expect(r.desc.length, id).toBeGreaterThan(5);
      for (const ch of r.desc + r.glyph) expect(CHARSET.includes(ch), `${id} "${ch}"`).toBe(true);
    }
  });
  it('the standing word has a colour: friendly green, hostile red', () => {
    expect(standingRgb('FRIENDLY')).toBe(CAT_RGB.market);
    expect(standingRgb('HOSTILE')[0]).toBeGreaterThan(2);
  });
});
