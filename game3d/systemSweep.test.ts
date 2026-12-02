/** Every body of every system of the galaxy builds a world a flight can start at: its land, its focus and every start
 *  of its own (a few seconds: each land world's layout is built once). */
import { describe, expect, it } from 'vitest';
import { Galaxy } from '../src/sim/galaxy';
import { newShip } from './flight';
import { placeShip } from './gameDest';
import { len } from './math';
import { height, layoutOf } from './planet';
import { makeSystem } from './system';
import { SYSTEM_SEED } from './system';

describe('a sweep of the galaxy', () => {
  it('builds a valid world at every body of all 40 systems, with every start in reach of it', () => {
    let land = 0;
    for (const g of new Galaxy(SYSTEM_SEED).systems.slice(1)) {
      const s = makeSystem(g);
      s.bodies.forEach((b, i) => {
        const where = `${s.name} ${b.index} ${b.kind}`, d = s.destination(i), p = d.world.planet;
        expect(Number.isFinite(len(d.focus)), where).toBe(true);
        if (b.kind !== 'gas') {
          land++;
          const l = layoutOf(p);
          expect(l.continents.length, where).toBeGreaterThan(0);
          expect(Number.isFinite(height(p, d.focus)), where).toBe(true);
        }
        for (const start of b.starts) {
          const ship = newShip();
          placeShip(d, ship, start);
          const r = len(ship.pos);
          expect(Number.isFinite(r), `${where} ${start}`).toBe(true);
          expect(r, `${where} ${start}`).toBeGreaterThan(p.radius);
        }
      });
    }
    expect(land).toBeGreaterThan(60);
  }, 120_000);
});
