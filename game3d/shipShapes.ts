/** The ambient ships' hulls (M5c G2, replacing M5b F5's wireframes): triangle meshes from many small parts
 *  (hullKit.ts), drawn like the player's ship and the raiders (propLayer.ts). Frame: x ahead (nose at +50), y up, z to
 *  starboard; built 100 long, scaled to the role's length (traffic.ts ROLES). Two variants a role, chosen by the ship's
 *  seed (`variantOf`):
 *  - hauler: a container freighter (bridge at the bow, a spine, stacked containers of many colours, a four-nozzle engine
 *    block) or a tanker (four big tanks with livery bands);
 *  - shuttle: a streamlined shuttle (canopy, swept wings, twin engines) or a tug (a wedge hull, engine pods on stubby wings,
 *    clamp prongs; M6 J1);
 *  - patrol: a fighter (needle nose, canopy, swept wings with gun pods, twin fins, twin engines) or a corvette (longer
 *    armoured hull, a bridge, a dorsal turret, short wings with pods, three engines);
 *  - drifter: a battered pod (dented, an askew panel, a bent antenna, a sputtering engine) or a scrap wreck (a broken
 *    hull with bare girders, a lashed crate, a stub wing).
 *  The faction's colour comes in through `livery` parts (stripes, bands); engines are `pulse` parts (their glow follows
 *  the thrust). Each variant also lists its running lights for the cell painter: red to port, green to starboard, a
 *  white strobe, the engine. Pure; made once at load. */
import { type Built, type C, Kit, livery, pulse, tone } from './hullKit';

/** Hull colours by faction (the galaxy has four), as the cells drew them (above 1: the livery takes them scaled). */
export const FACTION_RGB: readonly (readonly [number, number, number])[] = [[0.75, 1.0, 1.45], [1.35, 0.95, 0.6], [0.8, 1.4, 0.85], [1.3, 0.85, 1.4]];
/** Built length. */
export const NOMINAL = 100;
export const VARIANTS = 2;
/** Light kinds: 0 red (port), 1 green (starboard), 2 strobe, 3 engine. */
export interface ShipShape { readonly name: string; readonly mesh: Built; readonly lights: Float64Array; readonly lightKind: Uint8Array }

const GREY: C = [0.62, 0.63, 0.66], LIGHT: C = [0.78, 0.78, 0.8], DARK: C = [0.24, 0.25, 0.28], GLASS: C = [0.1, 0.2, 0.4];
const WIN: C = [1.6, 1.5, 1.0];
const ENG_H: C = pulse(2.4, 1.3, 0.5), ENG_S: C = pulse(0.6, 1.8, 2.4), ENG_P: C = pulse(1.4, 1.8, 2.8), ENG_D: C = pulse(0.8, 1.4, 3.0);
const CONTAINERS: readonly C[] = [[0.7, 0.25, 0.18], [0.75, 0.55, 0.15], [0.2, 0.5, 0.52], [0.35, 0.45, 0.65], [0.3, 0.52, 0.25], [0.7, 0.7, 0.68], [0.55, 0.3, 0.5]];

interface Lt { p: number[]; k: number[] }
const L = (l: Lt, x: number, y: number, z: number, kind: 0 | 1 | 2 | 3): void => { l.p.push(x, y, z); l.k.push(kind); };
const done = (name: string, k: Kit, l: Lt): ShipShape => ({ name, mesh: k.done(), lights: Float64Array.from(l.p), lightKind: Uint8Array.from(l.k) });
const hash = (a: number, b: number): number => { let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35); h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; return (h >>> 0) / 4294967296; };

/** A wing plate from root (x0..x1 at z0, y0) to tip (x2..x3 at z1, y1), `t` half thick. */
function wing(k: Kit, x0: number, x1: number, z0: number, y0: number, x2: number, x3: number, z1: number, y1: number, t: number, col: C | readonly C[]): void {
  k.hexa([[x0, y0 - t, z0], [x1, y0 - t, z0], [x3, y1 - t, z1], [x2, y1 - t, z1], [x0, y0 + t, z0], [x1, y0 + t, z0], [x3, y1 + t, z1], [x2, y1 + t, z1]], col);
}

/** A fin: root (x0..x1 at y0, z0) to tip (x2..x3 at y1, z1), `t` half thick across z. */
function fin(k: Kit, x0: number, x1: number, y0: number, z0: number, x2: number, x3: number, y1: number, z1: number, t: number, col: C | readonly C[]): void {
  k.hexa([[x0, y0, z0 - t], [x1, y0, z0 - t], [x3, y1, z1 - t], [x2, y1, z1 - t], [x0, y0, z0 + t], [x1, y0, z0 + t], [x3, y1, z1 + t], [x2, y1, z1 + t]], col);
}

// ------------------------------------------------------------------ haulers
function bridgeAndEngine(k: Kit, l: Lt, w: number): void {
  // bridge at the bow: a block with a raked nose, a tower with a glass band and lit windows, a livery stripe
  k.taper(34, 50, 0, 0, w * 0.55, w * 0.6, [GREY, DARK, livery(0.9), LIGHT, livery(0.9), GREY], 0.5, -1.5);
  k.box([39, w * 0.55 + 2.5, 0], [5, 2.5, w * 0.45], LIGHT);
  k.box([44.2, w * 0.55 + 2.8, 0], [0.4, 1.0, w * 0.4], GLASS);
  for (const z of [-w * 0.25, 0, w * 0.25]) k.quad([44.8, w * 0.55 + 2.3, z - 1], [44.8, w * 0.55 + 2.3, z + 1], [44.8, w * 0.55 + 3.3, z + 1], [44.8, w * 0.55 + 3.3, z - 1], WIN, [40, w * 0.55 + 2.8, z]);
  k.box([42, 0, 0], [7.5, 1.0, w * 0.61], livery(0.95));
  // engine block and four nozzles, radiator fins
  k.box([-42, 0, 0], [6, w * 0.5, w * 0.55], [DARK, DARK, GREY, DARK, GREY, DARK]);
  k.box([-38, 0, 0], [1.2, w * 0.52, w * 0.57], livery(0.8));
  for (const y of [-1, 1]) for (const z of [-1, 1]) k.prism([-48, y * w * 0.25, z * w * 0.28], [-53, y * w * 0.25, z * w * 0.28], w * 0.17, w * 0.21, 8, DARK, null, ENG_H);
  k.box([-42, w * 0.5 + 3, 0], [4, 3, 0.4], GREY);
  L(l, 40, 0, -(w * 0.6 + 1), 0); L(l, 40, 0, w * 0.6 + 1, 1); L(l, 39, w * 0.55 + 6, 0, 2); L(l, -53, 0, 0, 3);
}
function freighter(): ShipShape {
  const k = new Kit(), l: Lt = { p: [], k: [] };
  k.box([0, 0, 0], [40, 2.2, 2.2], DARK);
  for (let bay = 0; bay < 6; bay++) {
    const x = -29 + bay * 11.4;
    for (const [y, z] of [[4.3, 4.3], [4.3, -4.3], [-4.3, 4.3], [-4.3, -4.3]]) {
      const h = hash(bay * 7 + (y > 0 ? 1 : 0), z > 0 ? 3 : 5);
      if (h < 0.1) continue;   // a gap: the spine shows
      k.box([x, y, z], [5.2, 4.0, 4.0], CONTAINERS[Math.floor(hash(bay, y * 3 + z) * CONTAINERS.length)]);
    }
    k.box([x + 5.9, 0, 0], [0.4, 8.6, 8.6], DARK);   // frame ribs between the stacks
  }
  bridgeAndEngine(k, l, 17);
  return done('freighter', k, l);
}
function tanker(): ShipShape {
  const k = new Kit(), l: Lt = { p: [], k: [] };
  k.box([0, 0, 0], [40, 2.5, 2.5], DARK);
  for (let i = 0; i < 4; i++) {
    const x0 = -33 + i * 16.5;
    k.prism([x0, 0, 0], [x0 + 14, 0, 0], 7.5, 7.5, 12, (j: number) => (j % 2 ? LIGHT : GREY), GREY, GREY);
    k.prism([x0 + 6, 0, 0], [x0 + 8, 0, 0], 7.8, 7.8, 12, livery(0.9), null, null);
    k.box([x0 + 15.3, 0, 0], [1.2, 3, 3], DARK);
  }
  k.box([0, 8.2, 0], [34, 0.6, 1.2], DARK);   // a pipe along the top
  bridgeAndEngine(k, l, 16);
  return done('tanker', k, l);
}

// ------------------------------------------------------------------ shuttles
function shuttle(): ShipShape {
  const k = new Kit(), l: Lt = { p: [], k: [] };
  k.prism([-34, 0, 0], [22, 0, 0], 8.5, 9, 8, (i: number) => (i % 2 ? LIGHT : GREY), DARK, null, Math.PI / 8);
  k.prism([22, 0, 0], [50, -1.2, 0], 9, 1.6, 8, LIGHT, null, DARK, Math.PI / 8);
  k.taper(8, 34, 7, 0, 2.6, 4.4, GLASS, 0.35, -2.2);   // canopy
  k.prism([-12, 0, 0], [6, 0, 0], 9.3, 9.3, 8, (i: number) => (i < 4 ? livery(0.95) : LIGHT), null, null, Math.PI / 8);
  for (const s of [-1, 1]) {
    wing(k, -26, 4, s * 7, -1.5, -40, -30, s * 40, 1.5, 0.9, [GREY, livery(0.9), LIGHT, GREY, LIGHT, GREY]);
    wing(k, -33, -26, s * 35, 1.2, -41, -36, s * 40.5, 1.6, 1.0, livery(0.9));   // wing tips in livery
    k.prism([-26, -1, s * 10.5], [-46, -1, s * 10.5], 4.2, 3.6, 8, DARK, null, ENG_S);
    L(l, -38, 1.6, s * 41.5, s < 0 ? 0 : 1);
  }
  fin(k, -34, -16, 7, 0, -44, -36, 18, 0, 0.8, GREY);   // tail fin (a wing standing up: z0 = z1 = 0)
  k.prism([-4, 8.6, 0], [-4, 13, 0], 0.4, 0.3, 4, DARK, null, null);   // an aerial
  k.box([-14, 0, 8.9], [4, 3.5, 0.3], DARK);   // the side hatch
  k.box([-14, 0, -8.9], [4, 3.5, 0.3], DARK);
  L(l, -42, 19, 0, 2); L(l, -47, -1, 0, 3);
  return done('shuttle', k, l);
}
function tug(): ShipShape {
  // a space tug (M6 J1, redrawn to read as a ship from afar): a wedge hull to a pointed cab, stubby wings carrying two big
  // striped engine pods at their tips, a centre engine, a tail fin and a pair of clamp prongs ahead
  const k = new Kit(), l: Lt = { p: [], k: [] };
  const Y: C = [0.95, 0.72, 0.15];
  k.taper(-34, 16, 0, 0, 7, 8, [DARK, GREY, LIGHT, GREY, livery(0.95), GREY], 0.85, 0);
  k.taper(16, 40, 0, 0, 5.95, 6.8, [GREY, DARK, LIGHT, GREY, LIGHT, GREY], 0.15, -1.5);   // the cab, to a point
  k.taper(4, 26, 6, 0, 2.4, 4, GLASS, 0.4, -1.5);   // the canopy
  k.box([-6, 0, 0], [3, 7.3, 8.2], Y);   // a hazard band
  for (const s of [-1, 1]) {
    wing(k, -28, -2, s * 7, 0, -36, -22, s * 30, 0, 1.2, [GREY, Y, LIGHT, DARK, LIGHT, DARK]);
    k.prism([-12, 0, s * 32], [-44, 0, s * 32], 5.5, 5, 8, (i: number) => (i % 2 ? Y : DARK), DARK, ENG_S, Math.PI / 8);   // engine pods
    k.box([46, -2, s * 5], [7, 1.5, 1.5], Y);   // clamp prongs
    k.box([53, -2, s * 4], [1.5, 2.2, 2.4], DARK);
    L(l, -20, 0, s * 38, s < 0 ? 0 : 1);
  }
  k.prism([-34, 0, 0], [-42, 0, 0], 5, 6, 8, DARK, null, ENG_S);
  fin(k, -32, -18, 6, 0, -40, -32, 16, 0, 0.8, Y);
  L(l, -36, 17, 0, 2); L(l, -45, 0, 0, 3);
  return done('tug', k, l);
}

// ------------------------------------------------------------------ patrols
function fighter(): ShipShape {
  const k = new Kit(), l: Lt = { p: [], k: [] };
  const RED: C = [0.85, 0.18, 0.12];
  k.prism([-40, 0, 0], [14, 0, 0], 7, 6, 6, (i: number) => (i % 2 ? GREY : LIGHT), DARK, null, Math.PI / 6);
  k.prism([14, 0, 0], [50, -0.5, 0], 6, 0.6, 6, LIGHT, null, null, Math.PI / 6);
  k.prism([47, -0.45, 0], [50.5, -0.5, 0], 0.9, 0.3, 4, RED, null, RED);
  k.taper(0, 24, 5, 0, 2.2, 3.6, GLASS, 0.3, -2.3);
  for (const s of [-1, 1]) {
    wing(k, -34, 8, s * 5, -1, -44, -32, s * 38, -2.5, 0.8, [DARK, GREY, LIGHT, DARK, LIGHT, DARK]);
    wing(k, -28, 4, s * 7, 0.1, -40, -26, s * 30, -1.4, 0.85, livery(0.95));   // a livery chevron on top
    k.prism([-40, -2.5, s * 38], [-10, -2.5, s * 38], 2.2, 2.0, 6, DARK, DARK, DARK);   // gun pods
    k.prism([-10, -2.5, s * 38], [12, -2.5, s * 38], 0.8, 0.7, 4, DARK, null, RED);
    fin(k, -42, -30, 4, s * 5, -48, -42, 15, s * 9, 0.7, GREY);   // canted fins
    k.prism([-38, -0.5, s * 4.5], [-50, -0.5, s * 4.5], 3.4, 2.8, 8, DARK, null, ENG_P);
    L(l, -30, -2.5, s * 41, s < 0 ? 0 : 1);
  }
  L(l, -46, 16, 0, 2); L(l, -51, 0, 0, 3);
  return done('fighter', k, l);
}
function corvette(): ShipShape {
  const k = new Kit(), l: Lt = { p: [], k: [] };
  k.taper(-44, 30, 0, 0, 7, 9, [DARK, GREY, LIGHT, GREY, LIGHT, GREY], 0.85);
  k.taper(30, 50, 0, 0, 5.95, 7.65, [GREY, DARK, LIGHT, GREY, LIGHT, GREY], 0.12, -2, 0.2);   // a wedge nose
  for (let i = 0; i < 5; i++) k.box([-34 + i * 13, 6.3, 0], [5.5, 0.5, 7.2], i % 2 ? GREY : tone(GREY, 0.8));   // armour plates
  k.box([-6, 0, 0], [12, 7.2, 9.2], livery(0.95));
  k.taper(-14, 8, 6, 0, 3.5, 4, LIGHT, 0.8, 0.5);   // the bridge
  k.box([8.3, 9.4, 0], [0.4, 0.9, 3.2], GLASS);
  k.prism([18, 6.5, 0], [18, 9.5, 0], 3.5, 3, 8, DARK, null, GREY);   // the dorsal turret
  for (const s of [-1, 1]) k.prism([20, 8.3, s * 1.4], [36, 8.3, s * 1.4], 0.7, 0.6, 4, DARK, null, DARK);
  for (const s of [-1, 1]) {
    wing(k, -30, -6, s * 8, -2, -38, -26, s * 24, -3, 0.9, [GREY, GREY, LIGHT, DARK, LIGHT, DARK]);
    k.prism([-34, -3, s * 24], [-4, -3, s * 24], 2, 1.8, 6, DARK, DARK, DARK);
    k.prism([-44, 0, s * 5.5], [-52, 0, s * 5.5], 3, 2.6, 8, DARK, null, ENG_P);
    L(l, -26, -3, s * 26.5, s < 0 ? 0 : 1);
  }
  k.prism([-44, 0, 0], [-52, 0, 0], 3.6, 3, 8, DARK, null, ENG_P);
  L(l, -10, 11, 0, 2); L(l, -53, 0, 0, 3);
  return done('corvette', k, l);
}

// ------------------------------------------------------------------ drifters
function pod(): ShipShape {
  // a battered runabout: a nose and canopy, one swept wing, the other bent down and torn short, a lone engine
  const k = new Kit(), l: Lt = { p: [], k: [] };
  const RUST: C = [0.52, 0.3, 0.17], SCORCH: C = [0.12, 0.11, 0.1];
  k.taper(-26, 14, 0, 0, 8, 10, [DARK, GREY, LIGHT, SCORCH, livery(0.75), RUST], 0.75, 0);    // the hull
  k.taper(14, 34, 0.5, 0, 6, 7.5, [GREY, DARK, LIGHT, GREY, tone(GREY, 0.8), GREY], 0.2, -1);    // the nose, to a point
  k.taper(6, 24, 7, 0, 2.6, 4.2, [GLASS, GLASS, [0.25, 0.4, 0.6], GLASS, GLASS, GLASS], 0.35, -1.2);   // the canopy
  wing(k, -20, -4, 9.5, 0, -30, -22, 34, 1.5, 0.9, [GREY, livery(0.8), LIGHT, DARK, LIGHT, DARK]);   // the good wing, swept
  wing(k, -18, -6, -9.5, 0, -24, -16, -24, -9, 0.9, [RUST, SCORCH, tone(GREY, 0.8), DARK, RUST, DARK]);   // the bent one, torn short
  k.prism([-16, -9, -24], [-22, -11, -27], 0.6, 0.4, 4, DARK, null, null);   // a ragged spar
  fin(k, -24, -14, 8, 0, -30, -25, 18, 0, 0.8, [GREY, GREY, LIGHT, DARK, LIGHT, DARK]);   // a tail fin
  k.prism([-26, 0, 0], [-34, 0, 0], 6, 6.6, 8, DARK, null, ENG_D, Math.PI / 8);   // the one engine still burning
  k.prism([-22, -6, -7], [-30, -8, -8], 2.5, 3, 6, SCORCH, null, DARK);   // a dead one
  k.box([-4, 8.6, -3], [6, 0.6, 3], RUST);   // a dented plate
  k.box([0, -7.8, 4], [7, 0.6, 3], SCORCH);  // a burn
  k.box([-12, 0, 9.4], [6, 3, 0.5], DARK);   // a hatch
  k.box([-12, 9, 2], [4, 2, 2.5], RUST);     // a bolted-on box
  k.prism([-18, 9, -2], [-26, 17, 2], 0.5, 0.4, 4, DARK, null, null);   // a bent antenna
  L(l, -26, 17, 2, 2); L(l, -35, 0, 0, 3); L(l, -26, 1.5, 34, 1); L(l, -20, -9, -24, 0);
  return done('pod', k, l);
}
function wreck(): ShipShape {
  const k = new Kit(), l: Lt = { p: [], k: [] };
  const RUST: C = [0.5, 0.28, 0.16], GIRDER: C = [0.4, 0.38, 0.34];
  k.taper(-6, 30, 0, 0, 9, 11, [DARK, GREY, RUST, GREY, tone(GREY, 0.8), DARK], 0.7, 1);   // the front half of a hull
  k.taper(30, 40, 1, 0, 6.3, 7.7, [GREY, GLASS, GREY, GREY, GREY, GREY], 0.5, 0);
  for (const y of [-6, 6]) for (const z of [-7, 7]) k.box([-20, y, z], [14, 0.9, 0.9], GIRDER);   // bare girders
  for (let i = 0; i < 3; i++) k.obox([-12 - i * 10, 0, 0], [0.8, 0, 0], [0, 6.5, 0], [0, 0, 7.5], GIRDER);
  k.box([-18, -1, 0], [6, 4.5, 4.5], [0.6, 0.42, 0.16]);   // a lashed crate
  k.box([-34, 0, 0], [3, 5, 6], DARK);
  k.prism([-37, 0, 0], [-44, 0, 0], 3.5, 4.2, 6, DARK, null, ENG_D);
  wing(k, 4, 20, 11, 0, 0, 8, 26, -3, 0.8, [GREY, GREY, RUST, DARK, RUST, DARK]);   // the one wing left, broken
  k.box([12, 9.2, 0], [12, 0.6, 3], livery(0.7));
  L(l, 6, 0, -12, 0); L(l, 4, -3, 27, 1); L(l, 20, 10, 0, 2); L(l, -45, 0, 0, 3);
  return done('wreck', k, l);
}

/** SHIP_SHAPES[role][variant] (role as traffic.ts Role: hauler, shuttle, patrol, drifter). */
export const SHIP_SHAPES: readonly (readonly ShipShape[])[] = [[freighter(), tanker()], [shuttle(), tug()], [fighter(), corvette()], [pod(), wreck()]];

/** Which of a role's variants a ship with `seed` is: fixed by the seed. */
export const variantOf = (seed: number, role: number): number => Math.floor(hash(seed | 0, 0x51ed + role) * VARIANTS) % VARIANTS;
export const shipShape = (role: number, seed: number): ShipShape => SHIP_SHAPES[role][variantOf(seed, role)];
/** A shape's built length along x (the props scale it to the role's length). */
export const lengthOf = (s: ShipShape): number => s.mesh.max[0] - s.mesh.min[0];
