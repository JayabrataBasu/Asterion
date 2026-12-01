import { describe, expect, it } from 'vitest';
import { CHARSET, FILL_CHARS, MATCH_CHARS, RAMPS, gi } from '../../src/gfx/atlas';
import { newSwarm } from './combat';
import { GLYPH_FLOATS, SwarmList } from './combatDraw';
import { CELL_INSTANCES, COLOUR, CRISP, CellCanvas, DARK, INK, NEVER_HIDDEN, NOT_BY_SHIP, Pri, Projector, RESERVED, Role } from './dogCells';
import { ROOM } from './dogTypes';
import { qAxisAngle, qIdentity, qMul, qRotate, v3 } from './math';
import { GLYPHS3 } from './render';

const W = COLOUR.hud;

function canvas(cols = 80, rows = 25): CellCanvas { const c = new CellCanvas(); c.begin(cols, rows); return c; }
/** The finished instances as [col, row, char, depth, slot 7]. */
function instances(c: CellCanvas): [number, number, string, number, number][] {
  const f = c.finish(), n = f.hideable + f.overShip + f.free, out: [number, number, string, number, number][] = [];
  for (let i = 0; i < n; i++) {
    const o = i * GLYPH_FLOATS;
    out.push([f.data[o], f.data[o + 1], CHARSET[f.data[o + 3]], f.data[o + 2], f.data[o + 7]]);
  }
  return out;
}

describe('CellCanvas: priority, depth and fallback', () => {
  it('keeps the highest priority, and the nearest within it', () => {
    const c = canvas();
    c.put(3, 4, '·', Pri.Dust, Role.Dust, W, 1, 10, 0);
    c.put(3, 4, '●', Pri.MineHead, Role.Mine, W, 1, 50, 0);
    c.put(3, 4, 'o', Pri.EnemyHead, Role.EnemyFire, W, 1, 5, 0);
    expect(c.at(3, 4)).toMatchObject({ glyph: '●', pri: Pri.MineHead, role: Role.Mine });
    c.put(3, 4, '◆', Pri.MineHead, Role.Mine, W, 1, 40, 0);
    expect(c.at(3, 4)?.glyph).toBe('◆');
    c.put(3, 4, '●', Pri.MineHead, Role.Mine, W, 1, 40, 0); // a tie: the first stays
    expect(c.at(3, 4)?.glyph).toBe('◆');
  });
  it('a hideable high entry behind a nearer low one yields both, low first', () => {
    const c = canvas();
    c.put(5, 5, '▪', Pri.Hull, Role.Enemy, W, 1, 20, 0);
    c.put(5, 5, '●', Pri.MineHead, Role.Mine, W, 1, 80, 0);
    const got = instances(c);
    expect(got.map(g => g[2])).toEqual(['▪', '●']);
    // and the same whichever comes first
    const d = canvas();
    d.put(5, 5, '●', Pri.MineHead, Role.Mine, W, 1, 80, 0);
    d.put(5, 5, '·', Pri.Dust, Role.Dust, W, 1, 30, 0);
    d.put(5, 5, '▪', Pri.Hull, Role.Enemy, W, 1, 20, 0);
    d.put(5, 5, 'x', Pri.Trail, Role.Trail, W, 1, 25, 0);
    expect(instances(d).map(g => g[2])).toEqual(['▪', '●']);
  });
  it('gives no fallback when the lower entry is farther, or the winner is never hidden', () => {
    const c = canvas();
    c.put(1, 1, '▪', Pri.Hull, Role.Enemy, W, 1, 90, 0);
    c.put(1, 1, '●', Pri.MineHead, Role.Mine, W, 1, 80, 0);
    c.put(2, 1, '▪', Pri.Hull, Role.Enemy, W, 1, 10, 0);
    c.put(2, 1, '5', Pri.Hud, Role.Hud, W, 1, 0, NEVER_HIDDEN);
    expect(instances(c).map(g => g[2])).toEqual(['●', '5']);
  });
  it('keeps as fallback the nearest of all lower entries, even ones that came before a new winner', () => {
    const c = canvas();
    c.put(0, 0, '·', Pri.Dust, Role.Dust, W, 1, 5, 0);       // nearest of all
    c.put(0, 0, '▪', Pri.Hull, Role.Enemy, W, 1, 30, 0);     // wins, falls back on the dust
    c.put(0, 0, 'o', Pri.EnemyHead, Role.EnemyFire, W, 1, 60, 0);
    c.put(0, 0, '●', Pri.MineHead, Role.Mine, W, 1, 70, 0);
    expect(instances(c).map(g => [g[2], g[3]])).toEqual([['·', 5], ['●', 70]]);
  });
  it('orders the groups hideable, not-by-ship, never-hidden, and puts CRISP and DARK in slot 7', () => {
    const c = canvas();
    c.put(0, 0, '│', Pri.Hud, Role.Hud, W, 1, 0, NEVER_HIDDEN | CRISP | DARK);
    c.put(1, 0, '●', Pri.MineHead, Role.Mine, W, 1, 50, NOT_BY_SHIP | DARK);
    c.put(2, 0, '▪', Pri.Hull, Role.Enemy, W, 1, 50, CRISP);
    const f = c.finish();
    expect([f.hideable, f.overShip, f.free]).toEqual([1, 1, 1]);
    expect(instances(c).map(g => [g[2], g[4]])).toEqual([['▪', CRISP], ['●', DARK], ['│', CRISP | DARK]]);
  });
  it('puts INK in slot 7 with CRISP and DARK', () => {
    const c = canvas();
    c.put(0, 0, '│', Pri.Hud, Role.Hud, W, 1, 0, NEVER_HIDDEN | CRISP | DARK | INK);
    expect(instances(c).map(g => g[4])).toEqual([CRISP | DARK | INK]);
  });
  it('multiplies the colour by k and writes the atlas index', () => {
    const c = canvas();
    c.put(7, 8, '◆', Pri.Hud, Role.Hud, [1, 0.5, 0.25], 2, 0, 0);
    const d = c.finish().data;
    expect([...d.slice(0, 8)]).toEqual([7, 8, 0, gi('◆'), 2, 1, 0.5, 0]);
  });
  it('counts the cells each role wins', () => {
    const c = canvas();
    c.text(0, 0, 'AB C', Pri.Hud, Role.Hud, W, 1, 0);
    c.put(10, 0, '●', Pri.MineHead, Role.Mine, W, 1, 3, 0);
    c.put(10, 0, '·', Pri.Dust, Role.Dust, W, 1, 1, 0);
    expect([c.count(Role.Hud), c.count(Role.Mine), c.count(Role.Dust)]).toEqual([3, 1, 0]);
    expect(c.at(2, 0)).toBeNull(); // the space left alone
  });
  it('gap: an empty cell where nothing of its Pri or higher is, so text gaps hide the world', () => {
    const c = canvas();
    c.text(0, 0, 'AB C', Pri.Hud, Role.Hud, W, 1, DARK);
    c.put(5, 0, '●', Pri.MineHead, Role.Mine, W, 1, 3, 0);
    for (let x = 0; x < 6; x++) c.gap(x, 0, Pri.Hud, Role.Hud, DARK);
    expect([0, 1, 2, 3, 4, 5].map(x => c.at(x, 0)!.glyph).join('')).toBe('AB C  ');
    expect(c.at(1, 0)!.glyph).toBe('B'); // text kept
    const f = c.finish();
    const o = [...Array(f.hideable).keys()].map(i => i * GLYPH_FLOATS).find(o => f.data[o] === 2 && f.data[o + 1] === 0)!;
    expect(f.data[o + 3]).toBe(0); // the gap is glyph 0 (a space)
    expect(f.data[o + 7]).toBe(DARK);
  });
});

describe('CellCanvas: what it ignores', () => {
  it('ignores off-screen and NaN, and never throws', () => {
    const c = canvas(80, 25);
    for (const [x, y, d, k] of [[-1, 0, 1, 1], [80, 0, 1, 1], [0, -0.5, 1, 1], [0, 25, 1, 1], [NaN, 0, 1, 1], [0, NaN, 1, 1],
      [0, 0, NaN, 1], [0, 0, 1, NaN], [Infinity, 0, 1, 1]]) {
      expect(() => c.put(x, y, '●', Pri.MineHead, Role.Mine, W, k, d, 0)).not.toThrow();
    }
    c.put(1, 1, '', Pri.Hud, Role.Hud, W, 1, 0, 0);
    c.put(1, 1, '☃', Pri.Hud, Role.Hud, W, 1, 0, 0); // not in the atlas
    expect(instances(c)).toEqual([]);
    expect(c.at(-1, 0)).toBeNull(); expect(c.at(NaN, NaN)).toBeNull();
    c.put(79.9, 24.9, '●', Pri.MineHead, Role.Mine, W, 1, 1, 0);
    expect(instances(c).map(g => [g[0], g[1]])).toEqual([[79, 24]]);
  });
  it('drops puts into new cells quietly once ROOM.cells are taken, and still updates taken ones', () => {
    const c = canvas(300, 100);
    for (let i = 0; i < 300 * 100; i++) c.put(i % 300, Math.floor(i / 300), '·', Pri.Dust, Role.Dust, W, 1, 10, 0);
    expect(c.used).toBe(ROOM.cells);
    c.put(0, 0, '●', Pri.MineHead, Role.Mine, W, 1, 20, 0);
    const f = c.finish();
    expect(f.hideable + f.overShip + f.free).toBe(ROOM.cells + 1); // the dust became a fallback
    expect(f.data.length).toBe(CELL_INSTANCES * GLYPH_FLOATS);
    expect(c.at(299, 99)).toBeNull();
  });
});

describe('CellCanvas: sizes', () => {
  it('80x25, 300x100 and back leave nothing stale', () => {
    const c = new CellCanvas();
    c.begin(80, 25);
    c.put(79, 24, '●', Pri.MineHead, Role.Mine, W, 1, 1, 0);
    c.put(0, 0, '◆', Pri.Hud, Role.Hud, W, 1, 0, 0);
    expect(instances(c)).toHaveLength(2);
    c.begin(300, 100);
    expect(instances(c)).toEqual([]);
    for (let y = 0; y < 100; y++) for (let x = 0; x < 300; x++) expect(c.at(x, y)).toBeNull();
    c.put(299, 99, '●', Pri.MineHead, Role.Mine, W, 1, 1, 0);
    c.put(79, 24, 'o', Pri.EnemyHead, Role.EnemyFire, W, 1, 1, 0);
    expect(instances(c).map(g => [g[0], g[1], g[2]])).toEqual([[299, 99, '●'], [79, 24, 'o']]);
    c.begin(80, 25);
    for (let y = 0; y < 25; y++) for (let x = 0; x < 80; x++) expect(c.at(x, y)).toBeNull();
    c.put(79, 24, '×', Pri.Blast, Role.Hit, W, 1, 1, 0);
    expect(instances(c).map(g => [g[0], g[1], g[2]])).toEqual([[79, 24, '×']]);
    c.put(80, 0, '×', Pri.Blast, Role.Hit, W, 1, 1, 0); // in range for 300 wide, not for 80
    expect(c.at(80, 0)).toBeNull();
  });
});

describe('CellCanvas: text and digits', () => {
  it('digits writes what String(n) writes and returns its width', () => {
    for (const n of [0, 7, 10, 99, 100, 1234, 65535, 1000000, -1, -45, -1000, 2 ** 31 - 1]) {
      const c = canvas(40, 2);
      const w = c.digits(3, 1, n, Pri.Hud, Role.Hud, W, 1, 0);
      let s = '';
      for (let x = 3; x < 3 + w; x++) s += c.at(x, 1)?.glyph ?? '?';
      expect([s, w]).toEqual([String(n), String(n).length]);
      expect(c.at(3 + w, 1)).toBeNull();
    }
  });
  it('rounds, and writes nothing for NaN or infinities', () => {
    const c = canvas(40, 2);
    expect(c.digits(0, 0, 12.6, Pri.Hud, Role.Hud, W, 1, 0)).toBe(2);
    expect(c.at(0, 0)?.glyph + (c.at(1, 0)?.glyph ?? '')).toBe('13');
    expect(c.digits(0, 1, NaN, Pri.Hud, Role.Hud, W, 1, 0)).toBe(0);
    expect(c.digits(0, 1, -Infinity, Pri.Hud, Role.Hud, W, 1, 0)).toBe(0);
    expect(c.at(0, 1)).toBeNull();
  });
});

describe('the reserved characters', () => {
  it('are all in the atlas, as are the digits and every colour is finite', () => {
    for (const ch of RESERVED + '0123456789-') expect(CHARSET.includes(ch), ch).toBe(true);
    for (const rgb of Object.values(COLOUR)) for (const v of rgb) expect(Number.isFinite(v) && v >= 0).toBe(true);
  });
  it('are never made by the world (GLYPHS3, the classic ramp the spike uses) or the ship matcher', () => {
    const world = new Set([...GLYPHS3, ...RAMPS[0].chars, ...MATCH_CHARS, ...FILL_CHARS]);
    for (const ch of RESERVED) expect(world.has(ch), ch).toBe(false);
    expect(new Set(RESERVED).size).toBe([...RESERVED].length);
  });
});

describe('Projector', () => {
  const COLS = 240, ROWS = 67, TAN = Math.tan(Math.PI / 6);
  it('puts 1000 points in the cell a SwarmList particle lands in', () => {
    let s = 12345;
    const rnd = (): number => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 4294967296; };
    const camQ = qMul(qIdentity(), qAxisAngle(qIdentity(), v3(0, 1, 0), 0.7), qAxisAngle(qIdentity(), v3(1, 0, 0), -0.3));
    const camPos = v3(100, -40, 2500);
    const pr = new Projector();
    pr.set(camPos, camQ, COLS, ROWS, TAN);
    const swarm = newSwarm({ ships: 0, bolts: 0, particles: 1 });
    const list = new SwarmList(swarm, c => c.charCodeAt(0));
    const view = { camPos, camQ, cols: COLS, rows: ROWS, tanY: TAN, planet: null };
    const out = { x: 0, y: 0, depth: 0 };
    let landed = 0;
    for (let i = 0; i < 1000; i++) {
      // mostly in front of the camera, some off the sides and behind
      const d = (rnd() - 0.1) * 900, local = v3((rnd() - 0.5) * 2.4 * d, (rnd() - 0.5) * 1.4 * d, -d);
      const p = qRotate(v3(), camQ, local);
      p.x += camPos.x; p.y += camPos.y; p.z += camPos.z;
      swarm.partPos[0] = p.x; swarm.partPos[1] = p.y; swarm.partPos[2] = p.z;
      list.build(swarm, view, null);
      const ahead = pr.project(p, out);
      const inside = ahead && out.x >= 0 && out.x < COLS && out.y >= 0 && out.y < ROWS;
      expect(list.candCount, `point ${i}`).toBe(inside ? 1 : 0);
      if (!inside) continue;
      landed++;
      expect([Math.floor(out.x), Math.floor(out.y)]).toEqual([list.cand[0], list.cand[1]]);
      expect(out.depth).toBeCloseTo(list.cand[2], 2);
    }
    expect(landed).toBeGreaterThan(500);
  });
  it('says false behind the near plane', () => {
    const pr = new Projector(), out = { x: 0, y: 0, depth: 0 };
    pr.set(v3(), qIdentity(), 80, 25, 0.5);
    expect(pr.project(v3(0, 0, -10), out)).toBe(true);
    expect([out.x, out.y, out.depth]).toEqual([40, 12.5, 10]);
    expect(pr.project(v3(0, 0, 10), out)).toBe(false);
    expect(pr.project(v3(0, 0, -0.4), out)).toBe(false);
  });
  it('toward: which side, also behind, and straight down when straight ahead or behind', () => {
    const pr = new Projector(), out = { x: 0, y: 0, behind: false };
    pr.set(v3(), qIdentity(), 80, 25, 0.5);
    pr.toward(v3(30, 0, 50), out);
    expect(out).toMatchObject({ behind: true }); expect(out.x).toBeCloseTo(1); expect(out.y).toBeCloseTo(0);
    pr.toward(v3(-3, 4, 50), out);
    expect(out.behind).toBe(true); expect(out.x).toBeCloseTo(-0.6); expect(out.y).toBeCloseTo(0.8);
    pr.toward(v3(0, -5, -100), out);
    expect(out.behind).toBe(false); expect(out.y).toBeCloseTo(-1);
    pr.toward(v3(0, 0, 100), out);
    expect([out.x, out.y, out.behind]).toEqual([0, -1, true]);
  });
});
