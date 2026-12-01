import { describe, expect, it } from 'vitest';
import { len, sub, v3 } from './math';
import { Moon } from './moon';
import { makePlanet } from './planet';

const DT = 1 / 60;
const run = (m: Moon, pos: ReturnType<typeof v3>, n: number) => { for (let i = 0; i < n; i++) m.step(pos, DT); };

describe('a held orbit', () => {
  it('stands still, carries nothing, and goes on from there without a jump', () => {
    const planet = makePlanet(1), moon = new Moon(planet, 1);
    const pos = v3();
    run(moon, pos, 60);
    moon.place(moon.time);
    const at = { ...moon.body.center };
    const ship = v3(at.x + moon.body.radius * 1.5, at.y, at.z), was = { ...ship };
    moon.hold();
    moon.hold(); // a second hold changes nothing
    run(moon, ship, 600);
    moon.place(moon.time - DT / 2); // as a frame between steps asks
    expect(moon.body.center).toEqual(at);
    expect(ship).toEqual(was);
    moon.release();
    moon.place(moon.time);
    expect(len(sub(v3(), moon.body.center, at))).toBeLessThan(1e-9);
    run(moon, ship, 1);
    const step = len(sub(v3(), moon.body.center, at));
    expect(step).toBeGreaterThan(1); expect(step).toBeLessThan(5); // one step of orbit
    expect(len(sub(v3(), ship, was))).toBeCloseTo(step, 9); // carried again
  });
});
