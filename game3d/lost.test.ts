import { describe, expect, it } from 'vitest';
import { LOST_TEXT, TERRAIN_TEXT, guardedFrame, noStartText, terrainFailed, watchContext, watchTerrain } from './lost';

describe('a lost graphics context', () => {
  const lose = (target: EventTarget): Event => {
    const e = new Event('webglcontextlost', { cancelable: true });
    target.dispatchEvent(e);
    return e;
  };
  it('asks for a reload', () => {
    expect(LOST_TEXT).toMatch(/reload the page/i);
  });
  it('shows the message and says so to the loop', () => {
    const canvas = new EventTarget(), shown: string[] = [];
    const lost = watchContext(canvas, text => shown.push(text));
    expect(lost()).toBe(false);
    expect(shown).toEqual([]);
    lose(canvas);
    expect(lost()).toBe(true);
    expect(shown).toEqual([LOST_TEXT]);
  });
  it('leaves the context lost: nothing restores it', () => {
    const canvas = new EventTarget();
    watchContext(canvas, () => {});
    expect(lose(canvas).defaultPrevented).toBe(false);
  });
});

describe('terrain that cannot be built', () => {
  it('says so, with what to do', () => {
    const canvas = new EventTarget(), shown: string[] = [];
    watchTerrain(canvas, text => shown.push(text));
    expect(shown).toEqual([]);
    terrainFailed(canvas);
    expect(shown).toEqual([TERRAIN_TEXT]);
    expect(TERRAIN_TEXT).toMatch(/reload the page/i);
  });
});

describe('a view that cannot start', () => {
  it('says why and what to do', () => {
    const text = noStartText('WebGL2 not available');
    expect(text).toContain('WebGL2 not available');
    expect(text).toMatch(/hardware\s+acceleration/);
    expect(text).toContain('try again');
  });
});

describe('the frame loop', () => {
  it('reports a throw from any frame, not only the first, and lets it go on', () => {
    const failed: unknown[] = [], queue: ((now: number) => void)[] = [], seen: number[] = [], error = new Error('bad link');
    const loop: (now: number) => void = guardedFrame(now => {
      if (now === 3) throw error;
      seen.push(now);
      queue.push(loop);
    }, e => failed.push(e));
    loop(1);
    queue.shift()!(2);
    expect(failed).toEqual([]);
    expect(() => queue.shift()!(3)).toThrow(error);
    expect(seen).toEqual([1, 2]);
    expect(failed).toEqual([error]);
    expect(queue).toHaveLength(0);
  });
});
