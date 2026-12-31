import { describe, expect, it } from 'vitest';
import { Controls } from './controls';
import { touchCell, uiCell } from './uiSize';
import {
  BUTTONS, type ButtonId, DEFAULT_PREFS, QUALITY_DPR, STICK_DEAD, STICK_RADIUS, FrameGuard, GUARD_MS, TEXT_K, detectTouch, drawerItems, layoutButtons, newTouchState, parsePrefs,
  qualitySettings, screenKeys, stickVector, touchText, viewDpr, visibleButtons, zones,
} from './mobile';

const state = (o: Partial<ReturnType<typeof newTouchState>> = {}) => ({ ...newTouchState(), view: 'flight' as const, voyage: true, ...o });

describe('detecting touch', () => {
  it('a coarse primary pointer is touch; a laptop with a touch screen (fine pointer) is not', () => {
    expect(detectTouch('', true, false, 5)).toBe(true);
    expect(detectTouch('', true, true, 5)).toBe(false);
    expect(detectTouch('', false, true, 0)).toBe(false);
    expect(detectTouch('', true, false, 0)).toBe(false);
  });
  it('?touch=1 and ?touch=0 decide either way', () => {
    expect(detectTouch('?touch=1', false, true, 0)).toBe(true);
    expect(detectTouch('?menu=1&touch=0', true, false, 5)).toBe(false);
  });
  it('the pixel ratio is capped on a phone only', () => {
    expect(viewDpr(3, false, 'low')).toBe(3);
    expect(viewDpr(3, true, 'balanced')).toBe(QUALITY_DPR.balanced);
    expect(viewDpr(1, true, 'full')).toBe(1);
    expect(viewDpr(0, true, 'full')).toBe(1);
  });
  it('full is the device\'s own ratio (capped only at 3), the default, and old "high" reads as full', () => {
    expect(DEFAULT_PREFS.quality).toBe('full');
    expect(viewDpr(3, true, 'full')).toBe(3); expect(viewDpr(2.625, true, 'auto')).toBe(2.625); expect(viewDpr(5, true, 'full')).toBe(3);
    expect(parsePrefs('{"quality":"high"}').quality).toBe('full');
  });
  it('full puts the desktop\'s effects back and nothing is lowered unasked', () => {
    expect(qualitySettings('full')).toEqual({ bloom: 1, bloomLevels: 5, chroma: 0.005, scan: 0.07, grain: 0.025 });
  });
  it('quality lowers the effects', () => {
    expect(qualitySettings('low').bloom).toBe(0);
    expect(qualitySettings('balanced').bloomLevels).toBeLessThan(qualitySettings('full').bloomLevels);
  });
});

describe('preferences', () => {
  it('unreadable text is the default; good values are kept; bad ones are not', () => {
    expect(parsePrefs('{{')).toEqual(DEFAULT_PREFS);
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('{"left":true,"sens":9,"quality":"x","steer":"stick"}')).toMatchObject({ left: true, sens: 2, quality: 'full', steer: 'stick', text: 'small' });
    expect(parsePrefs('{"text":"large","quality":"auto"}')).toMatchObject({ text: 'large', quality: 'auto' });
    expect(parsePrefs('{"text":"huge"}').text).toBe('small');
  });
  it('text sizes: small is clearly smaller than the old phone sizes, and each step grows', () => {
    expect(TEXT_K.small.flight).toBeLessThan(0.8); expect(TEXT_K.small.screen).toBeLessThan(1.25);
    expect(TEXT_K.normal.flight).toBeLessThan(TEXT_K.large.flight); expect(TEXT_K.small.screen).toBeLessThan(TEXT_K.normal.screen);
  });
  it('the phone\'s cell follows the text size, and the desktop\'s ignores it', () => {
    expect(uiCell(24, 'large')).toEqual({ cw: 30, ch: 60 });
    touchCell.k = TEXT_K.small.flight;
    try { expect(uiCell(24, 'large')).toEqual({ cw: 17, ch: 34 }); } finally { touchCell.k = 0; }
    expect(uiCell(24, 'large')).toEqual({ cw: 30, ch: 60 });
  });
});

describe('the stick', () => {
  it('has a dead zone, then reaches the rim, right and up positive', () => {
    expect(stickVector(0, 0)).toEqual({ x: 0, y: 0 });
    const d = STICK_RADIUS * STICK_DEAD * 0.9;
    expect(stickVector(d, 0)).toEqual({ x: 0, y: 0 });
    const r = stickVector(STICK_RADIUS * 3, 0);
    expect(r.x).toBeCloseTo(1); expect(r.y).toBeCloseTo(0);
    const up = stickVector(0, -STICK_RADIUS);    // a drag up the screen is nose up
    expect(up.y).toBeCloseTo(1);
    expect(Math.hypot(stickVector(500, 500).x, stickVector(500, 500).y)).toBeCloseTo(1);
  });
  it('grows smoothly from the dead zone and ignores bad numbers', () => {
    const a = stickVector(STICK_RADIUS * 0.3, 0).x, b = stickVector(STICK_RADIUS * 0.6, 0).x;
    expect(a).toBeGreaterThan(0); expect(b).toBeGreaterThan(a); expect(b).toBeLessThan(1);
    expect(stickVector(NaN, 3)).toEqual({ x: 0, y: 0 });
  });
  it('feeds the same reticle the mouse does, and only while flying', () => {
    const c = new Controls();
    c.touchStick(0.5, 0.5); expect(c.mx).toBe(0);   // paused
    c.resume(); c.touchStick(0.5, -0.25); expect([c.mx, c.my]).toEqual([0.5, -0.25]);
    c.touchStick(NaN, 1); expect(c.mx).toBe(0.5);
    c.pause(); expect([c.mx, c.my]).toEqual([0, 0]);
  });
});

describe('which buttons show', () => {
  const ids = (o: Parameters<typeof state>[0]): ButtonId[] => visibleButtons(state(o));
  it('nothing over a menu or a jump', () => { expect(visibleButtons(state({ view: 'screen' }))).toEqual([]); expect(visibleButtons(state({ view: 'none' }))).toEqual([]); });
  it('the core set is always there in flight', () => { for (const id of ['fire', 'boost', 'brake', 'target', 'menu', 'rollL', 'rollR', 'more'] as ButtonId[]) expect(ids({})).toContain(id); });
  it('dock only when it can be used', () => { expect(ids({})).not.toContain('dock'); expect(ids({ canDock: true })).toContain('dock'); expect(ids({ canDock: true, fight: true })).not.toContain('dock'); expect(ids({ canDock: true, sortie: true })).not.toContain('dock'); });
  it('stop-jump only while charging in a voyage', () => { expect(ids({ charging: true })).toContain('jumpStop'); expect(ids({})).not.toContain('jumpStop'); expect(ids({ charging: true, voyage: false })).not.toContain('jumpStop'); });
  it('fight: in free flight, voyage and an active fight (to end it), never a sortie', () => { expect(ids({})).toContain('fight'); expect(ids({ fight: true })).toContain('fight'); expect(ids({ sortie: true })).not.toContain('fight'); });
  it('missiles only where there are some; cruise not in a fight', () => { expect(ids({})).not.toContain('missile'); expect(ids({ hasMissiles: true })).toContain('missile'); expect(ids({ fight: true })).not.toContain('cruise'); });
  it('recentre only with tilt; the extras only when opened', () => {
    expect(ids({})).not.toContain('recenter'); expect(ids({ tilt: true })).toContain('recenter');
    expect(ids({})).not.toContain('strafeL'); expect(ids({ more: true })).toContain('strafeL'); expect(ids({ more: true })).toContain('scan');
    expect(ids({ more: true, sortie: true })).not.toContain('approach');
  });
});

describe('the layout', () => {
  const SIZES: readonly (readonly [number, number])[] = [[844, 390], [667, 375], [926, 428], [740, 360]];
  const all = (Object.keys(BUTTONS) as ButtonId[]);
  for (const left of [false, true]) for (const [w, h] of SIZES) {
    it(`every button is on a ${w}x${h} screen${left ? ' (left-handed)' : ''}`, () => {
      const pos = layoutButtons(w, h, all, left);
      for (const id of all) {
        const p = pos[id]!; expect(p, id).toBeDefined();
        expect(p.x - p.d / 2 >= 0 && p.x + p.d / 2 <= w && p.y - p.d / 2 >= 0 && p.y + p.d / 2 <= h, `${id} ${JSON.stringify(p)}`).toBe(true);
        expect(p.d, id).toBeGreaterThanOrEqual(44);
      }
    });
    it(`the flight buttons shown together do not overlap at ${w}x${h}${left ? ' (left-handed)' : ''}`, () => {
      for (const st of [state({ canDock: true, hasMissiles: true, tilt: true, charging: true, approach: true }), state({ fight: true, hasMissiles: true }), state({ sortie: true, voyage: false, hasMissiles: true, tilt: true })]) {
      const ids = visibleButtons(st);
      const pos = layoutButtons(w, h, ids, left);
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
        const a = pos[ids[i]]!, b = pos[ids[j]]!;
        // dock and stop-jump are the same place, never both at once in a real state (a station is near or a jump charging, not both)
        if ((ids[i] === 'dock' && ids[j] === 'jumpStop') || (ids[i] === 'jumpStop' && ids[j] === 'dock')) continue;
        expect(Math.hypot(a.x - b.x, a.y - b.y) >= (a.d + b.d) / 2 - 4, `${ids[i]} / ${ids[j]}`).toBe(true);
      }
      }
    });
  }
  it('the extras do not cover the main cluster', () => {
    const base = visibleButtons(state({ hasMissiles: true })), more = visibleButtons(state({ hasMissiles: true, more: true }));
    const pos = layoutButtons(844, 390, more, false);
    for (const a of more) for (const b of base) if (a !== b && !base.includes(a)) {
      const p = pos[a]!, q = pos[b]!;
      expect(Math.hypot(p.x - q.x, p.y - q.y) >= (p.d + q.d) / 2 - 4, `${a} / ${b}`).toBe(true);
    }
  });
  it('left-handed mirrors the thumbs', () => {
    const r = layoutButtons(800, 400, ['fire'], false).fire!, l = layoutButtons(800, 400, ['fire'], true).fire!;
    expect(l.x).toBeCloseTo(800 - r.x);
    expect(zones(800, 400, true).stick.x).toBeGreaterThan(zones(800, 400, false).stick.x);
  });
});

describe('the menu button routes to what the keyboard reaches', () => {
  it('every drawer key is one the game takes', () => {
    const c = new Controls(); c.gameKeys = true; c.gunKeys = true;
    for (const it of drawerItems({ fight: false, sortie: false, voyage: true, tilt: true })) {
      if (!it.code) { expect(it.act, it.id).toBeDefined(); continue; }
      const a = c.keyDown(it.code);
      expect(a !== null || it.code === 'Escape', `${it.id} ${it.code}`).toBe(true);
    }
  });
  it('a sortie has no chart or codex; a fight no map', () => {
    expect(drawerItems({ fight: false, sortie: true, voyage: false, tilt: false }).map(i => i.id)).not.toContain('chart');
    expect(drawerItems({ fight: true, sortie: false, voyage: false, tilt: false }).map(i => i.id)).not.toContain('map');
    expect(drawerItems({ fight: false, sortie: false, voyage: true, tilt: false }).map(i => i.id)).toEqual(expect.arrayContaining(['pause', 'map', 'chart', 'codex', 'help', 'touch', 'full']));
  });
  it('the map and chart keys are real keys', () => {
    expect(screenKeys('map', false).length).toBeGreaterThan(4);
    expect(screenKeys('chart', false).map(k => k[1])).toContain('KeyG');
    expect(screenKeys('chart', true)).toEqual([]);
    expect(screenKeys('pause', false)).toEqual([]);
  });
});

describe('words for a finger', () => {
  it('footers say tap and back', () => {
    expect(touchText('Arrows or WASD move   Enter select')).toBe('Tap or swipe   Tap selects');
    expect(touchText('Arrows or WASD move   Esc back')).toBe('Tap or swipe   BACK back');
    expect(touchText('Enter or Esc back   M closes')).toContain('OK or BACK');
    expect(touchText('Click the planet')).toBe('tap the planet');
  });
});

describe('the auto graphics guard', () => {
  const feed = (g: FrameGuard, ms: number, n: number): boolean => { let hit = false; for (let i = 0; i < n; i++) hit = g.push(ms) || hit; return hit; };
  it('stays quiet at 60 and 40 frames a second, trips on a clearly slow median', () => {
    expect(feed(new FrameGuard(), 16.7, 600)).toBe(false);
    expect(feed(new FrameGuard(), 24, 600)).toBe(false);
    expect(feed(new FrameGuard(), GUARD_MS + 8, 600)).toBe(true);
  });
  it('a few long frames (a hitch, shaders, a pause) do not trip it', () => {
    const g = new FrameGuard(); let hit = false;
    for (let i = 0; i < 600; i++) hit = g.push(i % 10 === 0 ? 120 : 16.7) || hit;
    expect(hit).toBe(false);
    expect(feed(new FrameGuard(), 900, 600)).toBe(false);   // hidden-tab gaps are not counted
  });
});
