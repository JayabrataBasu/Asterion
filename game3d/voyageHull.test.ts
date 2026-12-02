import { describe, expect, it } from 'vitest';
import { WREN } from '../src/sim/ships';
import {
  CHIP_DAMAGE, CONTACT_BASE, CONTACT_MAX, CRUSH_DAMAGE, HULL_MAX, REPAIR_AFTER, SHIELD_MAX, afterFight, destroyed, hurt,
  intake, newHull, newSeen, relaunch, RELAUNCH_FUEL, step, stormOut, syncSeen,
} from './voyageHull';

const ship = (o: Partial<{ hits: number; hitExcess: number; chips: number; crushDamage: number }> = {}) =>
  ({ hits: 0, hitExcess: 0, chips: 0, crushDamage: 0, ...o });

describe('the Voyage hull', () => {
  it('is the Wren of the 2D game, as the dogfight has it', () => {
    expect(HULL_MAX).toBe(WREN.hullMax);
    expect(SHIELD_MAX).toBe(WREN.shieldMax);
    const h = newHull();
    expect(h.hull).toBe(HULL_MAX); expect(h.shield).toBe(SHIELD_MAX);
  });

  it('takes damage on the shield first, then the hull; crush goes straight to the hull', () => {
    const h = newHull();
    hurt(h, 12);
    expect(h.shield).toBe(SHIELD_MAX - 12); expect(h.hull).toBe(HULL_MAX);
    hurt(h, 12);
    expect(h.shield).toBe(0); expect(h.hull).toBe(HULL_MAX - 4);
    const g = newHull();
    hurt(g, 5, true);
    expect(g.shield).toBe(SHIELD_MAX); expect(g.hull).toBe(HULL_MAX - 5);
  });

  it('is destroyed at zero and never goes below it', () => {
    const h = newHull();
    hurt(h, 1000);
    expect(h.hull).toBe(0); expect(destroyed(h)).toBe(true);
  });
});

describe('damage from the flight counters', () => {
  it('counts only what is new since the last look', () => {
    const h = newHull(), seen = newSeen();
    const s = ship({ chips: 2 });
    expect(intake(h, s, seen)).toBe(2 * CHIP_DAMAGE);
    expect(intake(h, s, seen)).toBe(0);
    s.chips = 3;
    expect(intake(h, s, seen)).toBe(CHIP_DAMAGE);
  });

  it('a contact above the threshold costs the base plus the excess speed, to a ceiling; none below', () => {
    const h = newHull(), seen = newSeen();
    expect(intake(h, ship(), seen)).toBe(0);
    const a = intake(h, ship({ hits: 1, hitExcess: 0.1 }), seen);
    expect(a).toBeGreaterThanOrEqual(CONTACT_BASE); expect(a).toBeLessThan(CONTACT_BASE + 1);
    const b = intake(h, ship({ hits: 2, hitExcess: 1000 }), seen);
    expect(b).toBe(CONTACT_MAX);
  });

  it('crush depth ticks cost hull directly', () => {
    const h = newHull(), seen = newSeen();
    intake(h, ship({ crushDamage: 3 }), seen);
    expect(h.shield).toBe(SHIELD_MAX); expect(h.hull).toBe(HULL_MAX - 3 * CRUSH_DAMAGE);
  });

  it('a fresh flight (counters back at zero) is not a refund and not a charge', () => {
    const h = newHull(), seen = newSeen();
    intake(h, ship({ chips: 5 }), seen);
    const before = h.hull + h.shield;
    expect(intake(h, ship(), seen)).toBe(0);
    expect(h.hull + h.shield).toBe(before);
    syncSeen(seen, ship({ chips: 9 }));
    expect(intake(h, ship({ chips: 9 }), seen)).toBe(0);
  });

  it('a full-speed hit leaves the Wren alive', () => {
    const h = newHull();
    intake(h, ship({ hits: 1, hitExcess: WREN.maxSpeed - 22 }), newSeen());
    expect(destroyed(h)).toBe(false);
  });
});

describe('recovery', () => {
  it('a whole hull stays whole (no NaN)', () => {
    const h = newHull(); step(h, 1); step(h, 1000);
    expect(h.hull).toBe(HULL_MAX); expect(h.shield).toBe(SHIELD_MAX);
  });

  it('the shield recharges after its delay, the hull repairs only after 20 s without damage', () => {
    const h = newHull();
    hurt(h, 40);
    step(h, WREN.shieldDelay - 0.1);
    expect(h.shield).toBe(0);
    step(h, 1);
    expect(h.shield).toBeGreaterThan(0);
    const hull = h.hull;
    step(h, REPAIR_AFTER - WREN.shieldDelay - 1.1 - 0.5);
    expect(h.hull).toBe(hull);
    step(h, 10);
    expect(h.hull).toBeGreaterThan(hull);
    for (let i = 0; i < 2000; i++) step(h, 0.5);
    expect(h.hull).toBe(HULL_MAX); expect(h.shield).toBe(SHIELD_MAX);
  });

  it('new damage restarts both waits', () => {
    const h = newHull();
    hurt(h, 40);
    step(h, 25);
    hurt(h, 1);
    const hull = h.hull;
    step(h, 10);
    expect(h.hull).toBe(hull);
  });

  it('a dead hull does not repair', () => {
    const h = newHull(); hurt(h, 1000); step(h, 100);
    expect(h.hull).toBe(0);
  });
});

describe('after a dogfight in a Voyage', () => {
  it('keeps the worse of the two and never kills', () => {
    const h = newHull(); hurt(h, 50);
    afterFight(h, 90, 20);
    expect(h.hull).toBe(HULL_MAX - 30);       // 20 shield soaked 20 of the 50
    expect(h.shield).toBe(0);
    const g = newHull();
    afterFight(g, 35, 3);
    expect(g.hull).toBe(35); expect(g.shield).toBe(3);
    const d = newHull();
    afterFight(d, 0, 0);
    expect(d.hull).toBe(1); expect(destroyed(d)).toBe(false);
  });
});

describe('relaunch', () => {
  it('refills hull and shield and gives a reserve tank, never less fuel than there was', () => {
    const h = newHull(); hurt(h, 1000);
    expect(relaunch(h, 3)).toBe(RELAUNCH_FUEL);
    expect(RELAUNCH_FUEL).toBe(WREN.fuelMax * 0.25);
    expect(relaunch(h, 80)).toBe(80);
    expect(h.hull).toBe(HULL_MAX); expect(h.shield).toBe(SHIELD_MAX);
  });
});

describe('an ion storm', () => {
  it('puts the shield out and keeps it out, and stops the hull mending, only above level 0.3', () => {
    const h = newHull();
    stormOut(h, 0.3); expect(h.shield).toBe(SHIELD_MAX);
    stormOut(h, 0.31); expect(h.shield).toBe(0);
    for (let i = 0; i < 100; i++) { stormOut(h, 1); step(h, 0.5); }
    expect(h.shield).toBe(0);
    step(h, 4); expect(h.shield).toBeGreaterThan(0);     // out of the storm it comes back after the delay
  });
  it('leaves a destroyed hull alone', () => {
    const h = newHull(); hurt(h, 1000, true); stormOut(h, 1); expect(h.hull).toBe(0);
  });
});

describe('self-repair limit (a station exists: limp home)', () => {
  it('mends only up to the limit, and never lowers a hull above it', () => {
    const h = newHull(); hurt(h, 90, true); step(h, 1000, HULL_MAX * 0.25);
    expect(h.hull).toBe(HULL_MAX * 0.25);
    const g = newHull(); hurt(g, 10, true); step(g, 1000, HULL_MAX * 0.25);
    expect(g.hull).toBe(HULL_MAX - 10);
  });
});
