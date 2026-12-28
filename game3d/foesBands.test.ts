import { describe, expect, it } from 'vitest';
import { BANDS, FOES, FoeKind, type Pack, newPack, packAt } from './foeTable';
import { FOE_CAP, Foes, MIND, St } from './foes';
import { type Vec3, v3 } from './math';
import { Tactic, leanFrom, waitAt } from './npcSteer';
import { Dmg } from './weaponTable';

const DT = 1 / 60, say = (s: string): void => { (globalThis as unknown as { process: { stdout: { write(s: string): void } } }).process.stdout.write(s + '\n'); };
/** Hostiles alone: no packs of their own come (the epoch is spent). */
function field(seed: number): Foes { const f = new Foes(); f.enabled = true; f.spent = new Map([[1, 14]]); f.configure(seed, 1, 0.9, 0, 'C'); return f; }
type Way = 'still' | 'weave' | 'straight';
function pilot(way: Way, t: number, sp: number, pv: Vec3): void {
  const yaw = way === 'weave' ? 0.9 * Math.sin(t * 0.8) : 0, pit = way === 'weave' ? 0.5 * Math.sin(t * 0.53) : 0;
  pv.x = sp * Math.cos(yaw) * Math.cos(pit); pv.y = sp * Math.sin(pit); pv.z = sp * Math.sin(yaw) * Math.cos(pit);
}

describe('how hard each kind hits (P2 N7, N9: the documented table)', () => {
  it.each(FOES.map(d => d.kind))('kind %i alone: shots and damage a minute inside its band; it turns no harder than its thrust allows', kind => {
    const got: Record<string, [number, number]> = {}; let lat = 0;
    for (const way of ['still', 'weave'] as const) {
      let shots = 0, dmg = 0; const N = 6, secs = 120;
      for (let s = 0; s < N; s++) {
        const f = field(7 + s * 13), p = v3(), pv = v3(), i = f.spawn(kind, 900, 100, 0, -1, 0, 0), lf = v3(-1, 0, 0);
        for (let k = 0; k < secs * 60; k++) {
          pilot(way, k * DT, way === 'still' ? 0 : 206, pv); p.x += pv.x * DT; p.y += pv.y * DT; p.z += pv.z * DT;
          f.step(DT, 1_000, p, pv, null); dmg += f.damage;
          if (f.live[i]) { const a = f.fwd[i], v = f.vel[i]; lat = Math.max(lat, Math.acos(Math.min(1, a.x * lf.x + a.y * lf.y + a.z * lf.z)) / DT * Math.hypot(v.x, v.y, v.z) / FOES[kind].aLat); Object.assign(lf, a); }
          else if (kind === FoeKind.Rammer) { f.spawn(kind, p.x + 900, p.y, p.z, -1, 0, 0); lf.x = -1; lf.y = lf.z = 0; }
        }
        shots += f.fired;
      }
      got[way] = [shots * 60 / secs / N, dmg * 60 / secs / N];
    }
    const b = BANDS[kind], line = `${FOES[kind].name}: ${got.still[0].toFixed(0)} shots a minute, damage a minute still ${got.still[1].toFixed(0)}, weaving ${got.weave[1].toFixed(0)}; sideways ${lat.toFixed(2)} of its thrust`;
    say(line);
    for (const [x, [lo, hi]] of [[got.still[0], b.shots], [got.still[1], b.still], [got.weave[1], b.weave]] as const) { expect(x, line).toBeGreaterThanOrEqual(lo); expect(x, line).toBeLessThanOrEqual(hi); }
    expect(lat, line).toBeLessThanOrEqual(1.05);
  }, 60_000);

  /** A plain pilot in the starting ship: turns at 1.1 rad/s toward the nearest hostile, aims up to 0.08 rad off, fires the pulse (10 a bolt, 7 a second, half the time) in reach. */
  function duel(pk: Pack, seed: number): { won: boolean; left: number; secs: number } {
    const f = field(seed), p = v3(), pv = v3(150, 0, 0), n = v3(1, 0, 0); let hp = 120, cd = 0, r = seed * 7919 + 1;
    const rnd = (): number => { r = Math.imul(r ^ (r >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0; return ((r ^ (r >>> 13)) >>> 0) / 4294967296; };
    for (let k = 0; k < pk.n; k++) f.spawn(pk.kinds[k], 3_000 + 90 * k, 60 * (k % 3 - 1), 160 * k - 300, -1, 0, 0);
    for (let k = 0; k < 240 * 60; k++) {
      let b = -1, bd = Infinity; for (let i = 0; i < FOE_CAP; i++) if (f.live[i]) { const q = f.pos[i], d = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z); if (d < bd) { bd = d; b = i; } }
      if (b < 0) return { won: true, left: hp, secs: k * DT };
      const q = f.pos[b], w = f.vel[b], lt = bd / 900, x = q.x + w.x * lt - p.x, y = q.y + w.y * lt - p.y, z = q.z + w.z * lt - p.z, l = Math.hypot(x, y, z), c = Math.min(1, (x * n.x + y * n.y + z * n.z) / l), a = Math.acos(c), g = Math.min(1, 1.1 * DT / Math.max(a, 1e-6));
      n.x += (x / l - n.x) * g; n.y += (y / l - n.y) * g; n.z += (z / l - n.z) * g; const nl = Math.hypot(n.x, n.y, n.z); n.x /= nl; n.y /= nl; n.z /= nl;
      const sp = bd < 300 ? 120 : 200; pv.x = n.x * sp; pv.y = n.y * sp; pv.z = n.z * sp; p.x += pv.x * DT; p.y += pv.y * DT; p.z += pv.z * DT;
      cd -= DT;
      if (cd <= 0 && bd < 800 && a < 0.12) { cd = 0.28; const e = 0.08 + 0.5 * a; if (Math.hypot((rnd() + rnd() - 1) * e, (rnd() + rnd() - 1) * e) * bd < FOES[f.kind[b]].radius) f.damageFoe(b, 10, Dmg.Kinetic, true); }
      f.step(DT, 1_000, p, pv, null); hp -= f.damage; if (hp <= 0) return { won: false, left: 0, secs: k * DT };
    }
    return { won: false, left: hp, secs: 240 };
  }
  it('the fights are there to be won by a plain pilot in the starting ship', () => {
    const out: string[] = [], share: number[] = [];
    for (const tier of [0, 1, 2]) {
      let n = 0, won = 0, left = 0, secs = 0; const pk = newPack();
      for (let s = 1; n < 40; s++) if (packAt(s, 4, 1, tier, pk)) { const d = duel(pk, s); n++; if (d.won) { won++; left += d.left; } secs += d.secs; }
      share.push(won / n); out.push(`tier ${tier}: won ${(100 * won / n).toFixed(0)}%, ${(left / Math.max(1, won)).toFixed(0)} of 120 left, ${(secs / n).toFixed(0)} s`);
    }
    say('a plain pilot against the packs: ' + out.join('; '));
    expect(share[0]).toBeGreaterThanOrEqual(0.95); expect(share[1]).toBeGreaterThanOrEqual(0.75); expect(share[2]).toBeGreaterThanOrEqual(0.4);
  }, 60_000);
});

describe('hostiles with a mind (P2 N9)', () => {
  it('at most two run at the pilot at once; the rest hold places apart; every state but a ram\'s lasts MIND.least; each gets its turn', () => {
    const f = field(3), p = v3(), pv = v3(150, 0, 0), ran = new Set<number>(); for (let k = 0; k < 6; k++) f.spawn(FoeKind.Drone, 1_800, 0, 150 * k, -1, 0, 0);
    for (const t of [Tactic.Flank, Tactic.Abreast, Tactic.Pincer]) {
      f.tactic = t; let most = 0, near = 0, all = 0; const last = new Uint8Array(6), since = new Float32Array(6);
      for (let k = 0; k < 90 * 60; k++) {
        p.x += pv.x * DT; const w0 = f.state.slice(0, 6); f.step(DT, 1_000, p, pv, null); let runs = 0;
        for (let i = 0; i < 6; i++) { since[i] += DT; if (f.state[i] === St.Attack) { runs++; ran.add(i); } if (f.state[i] !== last[i]) { if (k > 600) expect(since[i]).toBeGreaterThan(last[i] === St.Attack ? 0.2 : MIND.least - 0.05); last[i] = f.state[i]; since[i] = 0; } }
        if (k > 600) most = Math.max(most, runs); void w0;
        if (k > 600) for (let i = 0; i < 6; i++) for (let j = 0; j < i; j++) if (f.state[i] === St.Hold && f.state[j] === St.Hold && f.held[i] > 6 && f.held[j] > 6) { all++; if (Math.hypot(f.pos[i].x - f.pos[j].x, f.pos[i].y - f.pos[j].y, f.pos[i].z - f.pos[j].z) < 90) near++; }
      }
      expect(most).toBeLessThanOrEqual(MIND.runs); expect(near / Math.max(1, all)).toBeLessThan(0.05);
    }
    expect(ran.size).toBe(6);
  });
  it('a run passes beside the pilot, not through them', () => {
    for (const kind of [FoeKind.Drone, FoeKind.Splitter, FoeKind.Minelayer, FoeKind.Patrol]) for (const sp of [0, 180]) {
      const f = field(9 + kind), p = v3(), pv = v3(sp, 0, 0), i = f.spawn(kind, 1_500, 40, 30, -1, 0, 0); let least = Infinity;
      for (let k = 0; k < 120 * 60; k++) { p.x += pv.x * DT; f.step(DT, 1_000, p, pv, null); least = Math.min(least, f.dist[i]); }
      expect(least, `${FOES[kind].name} ${sp}`).toBeGreaterThan(FOES[kind].radius + 16);
    }
  });
  it('breaks off under fire, and a hurt one flees, regroups and comes back', () => {
    let fled = 0, back = 0;
    for (let s = 0; s < 12; s++) {
      const f = field(20 + s), i = f.spawn(FoeKind.Gunship, 700, 0, 0, -1, 0, 0); f.damageFoe(i, 160, Dmg.Kinetic, true); let r = false, far = 0;
      for (let k = 0; k < 40 * 60; k++) { f.step(DT, 1_000, v3(), v3(), null); if (f.state[i] === St.Retreat) { r = true; far = Math.max(far, f.dist[i]); } else if (r && f.state[i] < St.Wind && f.dist[i] < 1_000) { back++; break; } }
      if (r) { fled++; expect(far).toBeGreaterThan(1_500); }
    }
    expect(fled).toBeGreaterThan(2); expect(fled).toBeLessThan(12); expect(back).toBe(fled);
    const f = field(5), i = f.spawn(FoeKind.Patrol, 1_200, 0, 0, -1, 0, 0); for (let k = 0; k < 110; k++) f.step(DT, 1_000, v3(), v3(), null);
    expect(f.state[i]).toBe(St.Attack); f.damageFoe(i, 10, Dmg.Kinetic, true); f.damageFoe(i, 10, Dmg.Kinetic, true); f.step(DT, 1_000, v3(), v3(), null); expect(f.state[i]).toBe(St.Break);
  });
  it('the shapes: one flank, abreast ahead, a pincer; and the lean: into a level turn, none in a pull up', () => {
    const a = v3(), b = v3(); waitAt(Tactic.Flank, 0, 3, 1, 0, 0, 1, 200, 800, a); waitAt(Tactic.Flank, 2, 3, 1, 0, 0, 1, 200, 800, b); expect(a.z).toBeCloseTo(800); expect(b.z).toBeCloseTo(800); expect(b.x - a.x).toBeCloseTo(400);
    waitAt(Tactic.Abreast, 0, 2, 1, 0, 0, 1, 200, 800, a); expect(a.x).toBeCloseTo(800); expect(a.z).toBeCloseTo(-100);
    waitAt(Tactic.Pincer, 0, 2, 1, 0, 0, 1, 200, 800, a); waitAt(Tactic.Pincer, 1, 2, 1, 0, 0, 1, 200, 800, b); expect(a.z).toBeCloseTo(-b.z);
    const f = v3(0, 0, -1), U = v3(0, 1, 0);   // starboard is +x
    expect(leanFrom(-80, 0, 0, f, U, 60, 1.1)).toBeGreaterThan(0.7); expect(leanFrom(80, 0, 0, f, U, 60, 1.1)).toBeLessThan(-0.7); expect(leanFrom(0, 200, 0, f, U, 60, 1.1)).toBeCloseTo(0);
  });
});
