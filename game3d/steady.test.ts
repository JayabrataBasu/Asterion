import { describe, expect, it } from 'vitest';
import { Controls } from './controls';
import { type DogParams, parseDog } from './dogConfig';
import { FOES, FoeKind } from './foeTable';
import { FOE_CAP, Foes } from './foes';
import { Game } from './game';
import type { GameRenderer } from './gameRenderer';
import { type Vec3, v3 } from './math';
import type { Frame3 } from './render';

/** L1: firing moves neither the ship nor the view (the same flight with and without the trigger held is the same to the last bit), and
 *  hostiles fly without a jump. */
type Mode = 'free flight' | 'voyage systems' | 'dogfight';
function fly(mode: Mode, fire: boolean): { path: number[]; shots: number } {
  const seen = v3(), renderer = {
    cols: 160, rows: 45, rockDir: v3(), uiCols: 160, uiRows: 45, uiCwPx: 8, uiChPx: 16, uiOx: 0, uiOy: 0, cwPx: 8, chPx: 16, W: 1280, H: 720, ui: 'normal', setUi() {},
    setWorld() {}, setSystem() {}, changeWorld() {}, prepare() { return Promise.resolve(); }, resetHistory() {}, resize() {},
    render(_f: Frame3) { Object.assign(seen, g?.camera.pos); },
  } as unknown as GameRenderer;
  const controls = new Controls(); controls.resume();
  const options: DogParams = parseDog(new URLSearchParams('scene=dogfight&foes=1'))!;
  let g: Game | null = null; g = new Game(renderer, controls, options, 'home', null);
  if (mode === 'voyage systems') { g.sites.enabled = true; g.station.enabled = true; }
  if (mode === 'dogfight') g.act('fight', 0);
  const path: number[] = [];
  for (let i = 0; i < 60 * 8; i++) {
    if (i === 60 && fire) controls.keyDown('Space');
    if (i === 90) controls.keyDown('KeyW'); if (i === 200) controls.mouseMove(60, -25); if (i === 320) controls.mouseMove(-140, 30);
    g.tick([1 / 60, 1 / 144, 1 / 45, 1 / 60][i % 4]);   // frames of uneven length, as a browser's
    const s = g.session, c = g.camera;
    path.push(s.pos.x, s.pos.y, s.pos.z, s.q.x, s.q.y, s.q.z, s.q.w, seen.x, seen.y, seen.z, c.q.x, c.q.y, c.q.z, c.q.w);
  }
  return { path, shots: g.dog ? g.dog.sim.player.shots : g.weapon.shots };
}

describe('firing moves neither the ship nor the view (L1)', () => {
  it.each(['free flight', 'voyage systems', 'dogfight'] as const)('%s', mode => {
    const a = fly(mode, false), b = fly(mode, true);
    expect(a.shots).toBe(0); expect(b.shots).toBeGreaterThan(10);
    let worst = 0; for (let i = 0; i < a.path.length; i++) worst = Math.max(worst, Math.abs(a.path[i] - b.path[i]));
    expect(worst).toBe(0);
  }, 60_000);
});

describe('hostiles fly without a jump (L1)', () => {
  it('every kind, a minute against a pilot who flies by and turns: speed, heading, hull\'s up and turn rate change a little a frame', () => {
    const dt = 1 / 60, ang = (a: Vec3, b: Vec3): number => Math.acos(Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z));
    for (let kind = 0; kind < FOES.length; kind++) {
      const f = new Foes(); f.enabled = true; f.configure(1, 1, 0.6, 0, 'C');
      f.spawn(kind as FoeKind, 0, 200, -3_000, 0, 0, 1); f.spawn(kind as FoeKind, 400, 200, -3_100, 0, 0, 1);
      const v = Array.from({ length: FOE_CAP }, () => v3()), n = Array.from({ length: FOE_CAP }, () => v3()), u = Array.from({ length: FOE_CAP }, () => v3()), p = Array.from({ length: FOE_CAP }, () => v3()), rate = new Float64Array(FOE_CAP), age = new Int32Array(FOE_CAP);
      let dv = 0, turn = 0, up = 0, jerk = 0, gap = 0, size = 0; const fade = new Float64Array(FOE_CAP), P = v3(), V = v3();
      for (let k = 0; k < 60 * 60; k++) {
        const t = k * dt; V.x = 120 * Math.cos(t * 0.2); V.z = -120 * Math.sin(t * 0.2); P.x += V.x * dt; P.z += V.z * dt;
        f.step(dt, t, P, V, null);
        for (let i = 0; i < FOE_CAP; i++) {
          if (!f.live[i]) { age[i] = 0; continue; }
          const a = f.vel[i], b = f.pos[i];
          if (age[i]++ > 0) {
            const r = ang(f.fwd[i], n[i]);
            dv = Math.max(dv, Math.abs(Math.hypot(a.x, a.y, a.z) - Math.hypot(v[i].x, v[i].y, v[i].z))); turn = Math.max(turn, r); up = Math.max(up, ang(f.upv[i], u[i]));
            if (age[i] > 2) jerk = Math.max(jerk, Math.abs(r - rate[i]) / dt / FOES[f.kind[i]].turn);
            gap = Math.max(gap, Math.hypot(b.x - p[i].x - a.x * dt, b.y - p[i].y - a.y * dt, b.z - p[i].z - a.z * dt)); size = Math.max(size, Math.abs(f.fade[i] - fade[i])); rate[i] = r;
          }
          Object.assign(v[i], a); Object.assign(n[i], f.fwd[i]); Object.assign(u[i], f.upv[i]); Object.assign(p[i], b); fade[i] = f.fade[i];
        }
      }
      const name = FOES[kind].name;
      (globalThis as unknown as { process: { stdout: { write(s: string): void } } }).process.stdout.write(`foe ${name}: speed step ${dv.toFixed(2)}, turn ${(turn * 57.3).toFixed(2)} deg a frame, up ${(up * 57.3).toFixed(2)}, turn-rate step ${jerk.toFixed(2)} of its most, jump ${gap.toFixed(3)}, size step ${size.toFixed(3)}\n`);
      expect(dv, name).toBeLessThan(4); expect(up * 57.3, name).toBeLessThan(5); expect(jerk, name).toBeLessThan(0.25); expect(gap, name).toBeLessThan(0.01); expect(size, name).toBeLessThan(0.03);
    }
  });
});
