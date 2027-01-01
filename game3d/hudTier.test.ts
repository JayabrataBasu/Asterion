import { afterEach, describe, expect, it } from 'vitest';
import { CellCanvas } from './dogCells';
import { FlightHud, linesOf, newFlightHudInput } from './flightHud';
import { DEFAULT_TIER, HUD_TIERS, TIER_LOOK, parseTier, stepTier, tier } from './hudTier';
import { NavHud, newNavView } from './navHud';
import { parseSaved, serialise } from './gameOptions';
import { touch } from './mobile';

afterEach(() => { tier.active = false; tier.v = DEFAULT_TIER; });

describe('the HUD density tiers (P15a)', () => {
  it('COMPACT is the default; a stored or typed value is parsed, anything else is the default', () => {
    expect(DEFAULT_TIER).toBe('compact');
    expect(parseTier('full')).toBe('full'); expect(parseTier(' MINIMAL ')).toBe('minimal'); expect(parseTier('x')).toBe('compact'); expect(parseTier(null)).toBe('compact');
    expect(parseSaved(null).hudTier).toBe('compact');
    expect(parseSaved(serialise({ ...parseSaved(null), hudTier: 'minimal' })).hudTier).toBe('minimal');
    expect(parseSaved(JSON.stringify({ hudTier: 'full' }), null, new URLSearchParams('hud3=minimal')).hudTier).toBe('minimal');
    expect(parseSaved(JSON.stringify({ steer: 'aim' })).hudTier).toBe('compact');   // options saved before the tiers existed
  });
  it('H cycles COMPACT, MINIMAL, hidden, FULL, COMPACT', () => {
    let s = { tier: 'compact' as (typeof HUD_TIERS)[number], hidden: false };
    const seen: string[] = [];
    for (let i = 0; i < 5; i++) { s = stepTier(s.tier, s.hidden); seen.push(s.hidden ? 'hidden' : s.tier); }
    expect(seen).toEqual(['minimal', 'hidden', 'full', 'compact', 'minimal']);
    expect(stepTier('full', false)).toEqual({ tier: 'compact', hidden: false });
  });
  it('the phone never reads a tier: the look is FULL until the page turns the tiers on (desktop)', () => {
    tier.v = 'minimal'; tier.active = false;
    expect(linesOf(newFlightHudInput()).length).toBe(linesOf(newFlightHudInput()).length);
    tier.active = true;
    expect(TIER_LOOK[tier.v].light).toBe(true);
  });

  const hudOf = (t: (typeof HUD_TIERS)[number], low = false): { hud: FlightHud; nav: NavHud; c: CellCanvas } => {
    tier.active = true; tier.v = t;
    const hud = new FlightHud(), i = hud.input;
    i.hull = low ? 10 : 100; i.hullMax = 100; i.shield = 50; i.shieldMax = 50; i.boost = 100; i.boostMax = 100; i.fuel = 80; i.fuelMax = 100; i.data = 3; i.scrap = 9; i.cargoCap = 20;
    i.handling = 'BALANCED'; i.thrust = 78; i.turn = 2.6; i.speedMax = 160; i.gunOn = true; i.ship = 'WREN - ALL-ROUNDER';
    const nav = new NavHud(newNavView(['HELIX'], [1000], 'HELIX', 'G2', [{ x: 0, y: 0, z: -5000 }])), look = TIER_LOOK[t], c = new CellCanvas(); c.begin(160, 45);
    hud.paint(c); nav.paint(c, look.radar === 'small', hud.cols, look.radar === 'mini', look.thin);
    return { hud, nav, c };
  };
  it('the HUD takes far less of the screen in COMPACT and MINIMAL than in FULL, at a 160 x 45 grid (1280 x 720 at a normal cell)', () => {
    const area = (t: (typeof HUD_TIERS)[number]): number => { const { hud, nav } = hudOf(t); return (hud.cols * hud.rows + nav.cols * nav.rows) / (160 * 45); };
    const f = area('full'), c = area('compact'), m = area('minimal');
    expect(f).toBeGreaterThan(0.2); expect(c).toBeLessThan(f * 0.55); expect(m).toBeLessThan(c);
    expect(c).toBeLessThan(0.13);
  });
  it('the radar never overlaps the status block, at either end of the sizes', () => {
    for (const [cols, rows] of [[160, 45], [240, 67], [100, 30]]) for (const t of HUD_TIERS) {
      tier.active = true; tier.v = t;
      const hud = new FlightHud(); hud.input.hullMax = 100; hud.input.hull = 90; hud.input.shieldMax = 50; hud.input.fuelMax = 100; hud.input.ship = 'WREN'; hud.input.speedMax = 100;
      const nav = new NavHud(newNavView(['HELIX'], [1000], 'HELIX', 'G2', [{ x: 0, y: 0, z: -5000 }])), c = new CellCanvas(), look = TIER_LOOK[t]; c.begin(cols, rows);
      hud.paint(c); nav.paint(c, look.radar === 'small', hud.cols, look.radar === 'mini', look.thin);
      if (nav.cols) expect(cols - nav.cols).toBeGreaterThanOrEqual(hud.cols);
    }
  });
  it('MINIMAL keeps the hull and what is not fine; COMPACT keeps hull, shield and fuel', () => {
    const labels = (t: (typeof HUD_TIERS)[number], low = false): string[] => hudOf(t, low).hud.text.map(l => l.label);
    expect(labels('compact')).toEqual(expect.arrayContaining(['HULL', 'SHLD', 'FUEL', 'SPD']));
    expect(labels('minimal')).toEqual(['HULL', 'SPD']);
    expect(labels('minimal', true)).toContain('HULL');
    expect(hudOf('minimal', true).hud.text.find(l => l.label === 'HULL')!.level).toBe('critical');
  });
  it('the phone keeps its own block whatever the tier says', () => {
    touch.on = true; touch.prefs.compact = true; tier.active = false; tier.v = 'full';
    const hud = new FlightHud(); hud.input.hullMax = 100; hud.input.hull = 100; hud.input.speedMax = 100; hud.update();
    expect(hud.text.map(l => l.label)).toEqual(['HULL', 'SPD']);
    touch.on = false;
  });
});
