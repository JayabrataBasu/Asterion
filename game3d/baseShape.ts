/** P7c: the player's home base as a station hull of three looks by core level (homeBase.ts), built like the Depot and the Armory (stationShape.ts): x along
 *  the bay's axis, +x the bay's side, the slot contract as the others'. Each level is its own silhouette and colour:
 *  1 OUTPOST: a compact bronze drum on a short spine, two solar arms, a mast; amber lights.
 *  2 STATION: the spine gains a broad static ring on four spokes and side pods; teal trim and windows.
 *  3 CITADEL: a long spine with a crown (a second, turning ring on six spokes, violet), four docking pylons, a tall mast and wide wings.
 *  Pure; made once at load (three small meshes). */
import { type Built, type C, Kit, pulse, tone } from './hullKit';
import { type Lights, type Shape, WINDOW, finish, lit, slotAt } from './stationShape';
import { StationType } from './stations';
import { shapeOf } from './stationShape';

const X = 900;
const HULLS: readonly C[] = [[0.74, 0.52, 0.3], [0.52, 0.66, 0.7], [0.62, 0.52, 0.76]];
const TRIM: readonly C[] = [[0.42, 0.28, 0.16], [0.16, 0.34, 0.38], [0.3, 0.2, 0.46]];
const GLOW: readonly C[] = [[2.4, 1.6, 0.5], [0.5, 2.2, 2.0], [1.9, 0.9, 2.6]];
const SOLAR: C = [0.1, 0.15, 0.36], SOLAR2: C = [0.16, 0.24, 0.5], DARK: C = [0.17, 0.17, 0.2];

function base(level: 1 | 2 | 3): Shape {
  const H = HULLS[level - 1], T = TRIM[level - 1], G = GLOW[level - 1];
  const k = new Kit(), L: Lights = { p: [], s: [] };
  const stripes = (a: C, b: C) => (i: number): C => (i % 2 ? a : b);
  const len = level === 3 ? 1_000 : 700;
  // the spine and its collars
  k.prism([-len, 0, 0], [X - 200, 0, 0], level === 1 ? 250 : 270, level === 1 ? 250 : 270, 8, stripes(H, tone(H, 0.78)), DARK, null, Math.PI / 8);
  for (let x = -len + 100; x < X - 300; x += 260) k.prism([x - 14, 0, 0], [x + 14, 0, 0], 290, 290, 8, T, null, null, Math.PI / 8);
  // the docking drum with the lit slot
  k.prism([X - 200, 0, 0], [X, 0, 0], 400, 380, 8, stripes(H, tone(H, 0.85)), tone(H, 0.7), DARK, Math.PI / 8);
  const slot = { x: X, y: 0, z: 0, hy: 120, hz: 300 };
  slotAt(k, X, 0, 0, slot.hy, slot.hz, pulse(G[0], G[1], G[2]), T);
  for (let i = 0; i < 8; i++) {
    const t = (i + 0.5) / 8 * 2 * Math.PI, cy = Math.cos(t), cz = Math.sin(t), r = 400 * Math.cos(Math.PI / 8) + 4;
    const x = X - 110, ty = -cz * 36, tz = cy * 36;
    k.quad([x - 22, cy * r - ty, cz * r - tz], [x + 22, cy * r - ty, cz * r - tz], [x + 22, cy * r + ty, cz * r + tz], [x - 22, cy * r + ty, cz * r + tz], WINDOW, [x, 0, 0]);
  }
  // solar arms (wings): one level-sized pair, a grid of panels
  const wing = level === 1 ? 1 : level === 2 ? 1.3 : 1.7;
  for (const sy of [-1, 1]) {
    k.prism([-260, sy * 240, 0], [-260, sy * (560 * wing), 0], 20, 20, 6, T, null, DARK);
    for (let j = 0; j < Math.round(2 * wing); j++) for (let c = 0; c < 2; c++)
      k.box([-260 + (c - 0.5) * 170, sy * (340 + j * 300), 0], [80, 135, 7], (c + j) % 2 ? SOLAR : SOLAR2);
    lit(L, [-260, sy * (580 * wing + 30), 0], sy < 0 ? 0 : 1);
  }
  // the mast at the rear
  k.prism([-len, 0, 0], [-len - 240 - 60 * level, 0, 0], 22, 10, 6, H, null, G);
  k.prism([-len - 60, 0, 0], [-len, 0, 0], 200, 30, 10, stripes(H, T), null, DARK);
  lit(L, [-len - 260 - 60 * level, 0, 0], 0);
  let spin: Built | null = null;
  if (level >= 2) {
    // the ring: static at level 2 (broad, on four spokes), with windows; side pods at the spine's ends
    const R = 1_040, ring = level === 2;
    if (ring) {
      k.ring(-40, R, 130, 95, 32, i => [H, H, i % 4 === 0 ? T : tone(H, 0.8), i % 2 ? H : tone(H, 1.1), i % 4 === 0 ? T : tone(H, 0.8), DARK]);
      for (let i = 0; i < 32; i++) {
        if (i % 8 === 0) continue;
        const t = (i + 0.5) / 32 * 2 * Math.PI, cy = Math.cos(t), cz = Math.sin(t), ty = -cz, tz = cy, rr = R, x = 130 - 40 + 4;
        for (const xx of [x, -x - 80]) k.quad([xx, cy * (rr - 20) - ty * 30, cz * (rr - 20) - tz * 30], [xx, cy * (rr - 20) + ty * 30, cz * (rr - 20) + tz * 30], [xx, cy * (rr + 20) + ty * 30, cz * (rr + 20) + tz * 30], [xx, cy * (rr + 20) - ty * 30, cz * (rr + 20) - tz * 30], WINDOW, [xx, cy * R, cz * R]);
      }
      for (let i = 0; i < 4; i++) {
        const t = i / 4 * 2 * Math.PI + Math.PI / 4, cy = Math.cos(t), cz = Math.sin(t);
        k.prism([-40, cy * 300, cz * 300], [-40, cy * (R - 95), cz * (R - 95)], 46, 46, 6, stripes(H, T), null, null);
        lit(L, [-40, cy * (R + 130), cz * (R + 130)], i % 2 as 0 | 1);
      }
    }
    for (const sz of [-1, 1]) { k.box([-len + 120, 0, sz * 340], [150, 120, 70], stripes(H, T)(sz > 0 ? 1 : 0)); lit(L, [-len + 120, 150, sz * 340], sz < 0 ? 0 : 1); }
  }
  if (level === 3) {
    // the crown: four docking pylons round the drum, and the turning ring on six spokes (its own mesh)
    for (let i = 0; i < 4; i++) {
      const t = (i + 0.5) / 4 * 2 * Math.PI, cy = Math.cos(t), cz = Math.sin(t);
      k.prism([X - 120, cy * 390, cz * 390], [X - 40, cy * 760, cz * 760], 52, 34, 6, stripes(H, T), null, G);
      lit(L, [X - 30, cy * 790, cz * 790], i % 2 as 0 | 1);
    }
    for (const sz of [-1, 1]) k.box([-len / 2, 0, sz * 330], [330, 100, 60], T);
    const s = new Kit(), R = 1_440;
    s.ring(0, R, 90, 70, 36, i => [H, H, i % 3 === 0 ? pulse(G[0], G[1], G[2]) : T, i % 2 ? H : tone(H, 1.15), T, DARK]);
    for (let i = 0; i < 6; i++) {
      const t = i / 6 * 2 * Math.PI, cy = Math.cos(t), cz = Math.sin(t);
      s.prism([0, cy * 330, cz * 330], [0, cy * (R - 70), cz * (R - 70)], 42, 42, 6, stripes(H, T), null, null);
      s.obox([0, cy * R, cz * R], [120, 0, 0], [0, cy * 110, cz * 110], [0, -cz * 100, cy * 100], [H, H, pulse(G[0], G[1], G[2]), T, H, DARK]);
    }
    spin = s.done();
  }
  const sh = finish(StationType.Depot, slot, k.done(), null, L);
  return Object.assign(sh, { spin });
}

/** The three base hulls (level 1-3) and the third's turning crown. */
export const BASE_SHAPES: readonly Shape[] = [base(1), base(2), base(3)];
/** The shape a station definition stands for: its base look when the player's base is there, else its type's. */
export const shapeOfDef = (d: { type: number; base: number }): Shape => (d.base > 0 ? BASE_SHAPES[Math.min(3, d.base) - 1] : shapeOf(d.type));
