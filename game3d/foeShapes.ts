/** The hostile ships' hulls (M6 I4): one design for each of the eight kinds of the 2D roster, in the style of the
 *  traffic's fighter and corvette (shipShapes.ts) and the player's ship: a fuselage, wings, a canopy, engines and gun
 *  pods built from many small parts (hullKit.ts), never one block. Frame: x ahead (the nose near +50), y up, z to
 *  starboard; built about 100 long and scaled to the kind's length (foeTable.ts FOES). Each kind has its own
 *  silhouette and accent colour so a glance tells them apart:
 *  - drone: a small dart on forward-swept blades with one red sensor eye and one engine (orange);
 *  - gunship: a thick armoured body on broad straight wings carrying four gun pods, a dorsal turret, twin engines (yellow);
 *  - minelayer: a wide flat arrowhead on twin tail booms, a rack of glowing mines between them (amber);
 *  - sniper: a long thin lance with a railgun barrel longer than its nose, ringed by glowing coils, small rear deltas (cyan);
 *  - splitter: two pod hulls joined by a bridge wing and a small cockpit, a glowing seam where it breaks apart (lime);
 *  - rammer: a sharp armoured wedge prow with ram spikes, a cluster of three big engines, stubby fins (red);
 *  - tender: a fat rounded hull inside a glowing repair halo, two emitter arms forward (teal);
 *  - dreadnought: a capital ship: long hull and prow, stepped superstructure and bridge, side sponsons, four twin turrets,
 *    a hangar strip below, a bank of six engines, a dorsal fin (violet).
 *  The faction's (or the pirates') colour comes in through `livery` stripes; engines are `pulse` parts (they glow with the
 *  thrust); accents above 1 glow. Pure; made once at load. */
import { type Built, type C, Kit, livery, pulse, tone } from './hullKit';
import type { FoeKind } from './foeTable';

/** The pirates' livery (a dark blood red), and a hostile patrol's comes from its faction (shipShapes.ts FACTION_RGB). */
export const PIRATE_RGB: readonly [number, number, number] = [0.95, 0.16, 0.12];

export interface FoeShape {
  readonly name: string; readonly mesh: Built;
  /** Where the engines' glow and the nose are (built frame), for the cell painter. */
  readonly engine: readonly [number, number, number]; readonly nose: readonly [number, number, number];
}

const STEEL: C = [0.5, 0.52, 0.56], LIGHT: C = [0.74, 0.74, 0.76], DARK: C = [0.2, 0.21, 0.24], GLASS: C = [0.12, 0.22, 0.42];
const GUN: C = [0.16, 0.16, 0.18];
const accent = (r: number, g: number, b: number): C => [r, g, b];

/** A wing plate from root (x0..x1 at z0, y0) to tip (x2..x3 at z1, y1), `t` half thick (as shipShapes.ts). */
function wing(k: Kit, x0: number, x1: number, z0: number, y0: number, x2: number, x3: number, z1: number, y1: number, t: number, col: C | readonly C[]): void {
  k.hexa([[x0, y0 - t, z0], [x1, y0 - t, z0], [x3, y1 - t, z1], [x2, y1 - t, z1], [x0, y0 + t, z0], [x1, y0 + t, z0], [x3, y1 + t, z1], [x2, y1 + t, z1]], col);
}
/** A fin standing up: root (x0..x1 at y0, z0) to tip (x2..x3 at y1, z1), `t` half thick across z. */
function fin(k: Kit, x0: number, x1: number, y0: number, z0: number, x2: number, x3: number, y1: number, z1: number, t: number, col: C | readonly C[]): void {
  k.hexa([[x0, y0, z0 - t], [x1, y0, z0 - t], [x3, y1, z1 - t], [x2, y1, z1 - t], [x0, y0, z0 + t], [x1, y0, z0 + t], [x3, y1, z1 + t], [x2, y1, z1 + t]], col);
}
const shape = (name: string, k: Kit, engine: [number, number, number], nose: [number, number, number]): FoeShape => ({ name, mesh: k.done(), engine, nose });

function drone(): FoeShape {
  const k = new Kit(), A = accent(0.85, 0.38, 0.1), EYE: C = [2.8, 0.35, 0.15], ENG = pulse(2.2, 0.9, 0.3);
  k.prism([-32, 0, 0], [22, 0, 0], 7, 5.5, 6, (i: number) => (i % 2 ? STEEL : DARK), DARK, null, Math.PI / 6);
  k.prism([22, 0, 0], [50, -0.5, 0], 5.5, 0.6, 6, LIGHT, null, null, Math.PI / 6);
  k.prism([36, -3.6, 0], [42, -3.6, 0], 2.4, 2.0, 6, EYE, EYE, EYE);   // the sensor eye under the nose
  k.taper(-4, 16, 4.5, 0, 1.6, 2.6, GLASS, 0.35, -1.6);                  // a slit canopy
  for (const s of [-1, 1]) {
    wing(k, -24, 4, s * 5, -1, 6, 18, s * 44, 2.0, 1.5, [DARK, A, STEEL, DARK, STEEL, DARK]);   // forward-swept blades
    wing(k, -18, -4, s * 6, 0.2, 0, 10, s * 34, 2.9, 1.4, livery(0.95));                      // the livery on top
    k.prism([8, 1.8, s * 45], [22, 2.2, s * 45], 1.6, 1.0, 4, GUN, null, [1.8, 0.7, 0.25]);       // tip guns
    fin(k, -32, -22, 4, s * 2, -40, -34, 13, s * 7, 0.7, [STEEL, STEEL, A, DARK, A, DARK]);      // canted tail fins
  }
  k.prism([-32, 0, 0], [-44, 0, 0], 5.0, 4.6, 8, DARK, null, ENG);
  return shape('drone', k, [-45, 0, 0], [50, 0, 0]);
}

function gunship(): FoeShape {
  const k = new Kit(), A = accent(0.85, 0.7, 0.12), MUZ: C = [1.7, 1.0, 0.35], ENG = pulse(2.2, 1.0, 0.4), PLATE = tone(STEEL, 0.8);
  k.taper(-40, 26, 0, 0, 8, 10, [DARK, STEEL, LIGHT, STEEL, LIGHT, STEEL], 0.85);
  k.taper(26, 48, 0, 0, 6.8, 8.5, [STEEL, DARK, LIGHT, STEEL, LIGHT, STEEL], 0.2, -2, 0.3);   // the armoured nose
  for (let i = 0; i < 4; i++) k.box([-32 + i * 14, 7.2, 0], [5.8, 0.5, 7.6], i % 2 ? PLATE : STEEL);
  k.box([-8, 0, 0], [5, 8.3, 10.3], livery(0.95));
  k.taper(10, 30, 6.5, 0, 3, 4.5, GLASS, 0.4, -1.5);   // canopy
  k.prism([-14, 7.5, 0], [-14, 12.5, 0], 4.5, 3.8, 8, DARK, null, STEEL);   // the dorsal turret
  for (const s of [-1, 1]) k.prism([-12, 11, s * 1.5], [8, 11, s * 1.5], 0.8, 0.7, 4, GUN, null, MUZ);
  for (const s of [-1, 1]) {
    wing(k, -28, 10, s * 9, -2, -26, -2, s * 52, 0.5, 2.4, [DARK, LIGHT, STEEL, DARK, LIGHT, DARK]);   // broad wings, a little swept and raised
    wing(k, -22, -12, s * 12, 0.2, -22, -14, s * 48, 2.6, 2.5, A);                                 // the yellow band
    for (const z of [22, 40]) {
      k.prism([-20, -4, s * z], [14, -4, s * z], 3.2, 3.0, 6, DARK, DARK, DARK);   // the pods under the wing
      k.prism([14, -4, s * z], [32, -4, s * z], 1.1, 0.9, 4, GUN, null, MUZ);     // barrels
    }
    k.prism([-40, 0, s * 6.5], [-50, 0, s * 6.5], 3.4, 2.8, 8, DARK, null, ENG);
    fin(k, -40, -28, 7, s * 7, -46, -40, 18, s * 11, 1.0, STEEL);
  }
  return shape('gunship', k, [-51, 0, 0], [48, 0, 0]);
}

function minelayer(): FoeShape {
  const k = new Kit(), RUST: C = [0.48, 0.3, 0.18], A = accent(0.85, 0.5, 0.15), MINE: C = [2.4, 1.3, 0.3], ENG = pulse(2.2, 1.4, 0.5);
  k.taper(-18, 30, 0, 0, 5.5, 17, [DARK, RUST, STEEL, RUST, STEEL, RUST], 0.4, -0.5, 0.25);   // a wide flat arrowhead
  k.taper(30, 46, -0.5, 0, 2.6, 4.6, [STEEL, DARK, LIGHT, STEEL, LIGHT, STEEL], 0.2, -0.5, 0.2);
  k.taper(6, 26, 4.5, 0, 2.2, 4.5, GLASS, 0.4, -1.5);
  k.box([0, 5.8, 0], [9, 0.5, 9], livery(0.9));
  for (const s of [-1, 1]) {
    wing(k, -16, 12, s * 15, 0, -24, -10, s * 36, 1.5, 1.6, [DARK, A, STEEL, DARK, STEEL, DARK]);
    k.prism([-14, 0, s * 15], [-48, 0, s * 15], 3.6, 3.0, 8, (i: number) => (i % 2 ? STEEL : RUST), DARK, null, Math.PI / 8);   // twin tail booms
    k.prism([-48, 0, s * 15], [-54, 0, s * 15], 3.0, 2.6, 8, DARK, null, ENG);
    fin(k, -46, -36, 3, s * 15, -52, -46, 12, s * 16, 0.6, [STEEL, STEEL, A, DARK, A, DARK]);
  }
  // the mine rack between the booms: two rows of three, each a short drum with a glowing cap
  k.box([-34, -1.5, 0], [12, 0.8, 11], DARK);
  for (let r = 0; r < 3; r++) for (const s of [-1, 1]) {
    const x = -26 - r * 7.5, z = s * 5;
    k.prism([x, -2.3, z], [x, -7.2, z], 3.0, 3.0, 8, RUST, null, MINE);
  }
  k.prism([-8, 5.5, 0], [-12, 16, 0], 0.5, 0.35, 4, DARK, null, [2.6, 0.5, 0.3]);   // a mast with a red tip
  return shape('minelayer', k, [-55, 0, 15], [46, 0, 0]);
}

function sniper(): FoeShape {
  const k = new Kit(), A = accent(0.15, 0.6, 0.8), COIL: C = [0.4, 2.0, 2.6], ENG = pulse(0.8, 1.8, 2.8);
  k.prism([-46, 0, 0], [16, 0, 0], 4.6, 4.0, 8, (i: number) => (i % 2 ? LIGHT : STEEL), DARK, null, Math.PI / 8);
  k.prism([16, 0, 0], [24, 0, 0], 4.0, 2.4, 8, DARK, null, null, Math.PI / 8);
  k.prism([22, 0, 0], [56, 0, 0], 1.5, 1.2, 6, GUN, null, [2.2, 2.6, 3.0]);   // the railgun, longer than the nose
  for (const x of [26, 34, 42]) k.prism([x, 0, 0], [x + 2.4, 0, 0], 2.9, 2.9, 8, COIL, COIL, COIL);
  k.taper(-22, -2, 4, 0, 2.0, 3.0, GLASS, 0.4, -1.2);   // the canopy, set far back
  k.box([-10, 0, 0], [4, 4.7, 4.7], livery(0.95));
  k.box([-30, 0, 0], [6, 4.4, 4.9], A);
  for (const s of [-1, 1]) {
    wing(k, -44, -16, s * 4, -0.5, -52, -44, s * 22, 1.0, 1.3, [DARK, LIGHT, A, DARK, LIGHT, DARK]);   // swept rear deltas
    wing(k, 0, 8, s * 4, 0, -2, 2, s * 11, 0, 0.6, STEEL);                                             // canards
  }
  fin(k, -44, -30, 4, 0, -52, -44, 15, 0, 0.7, [STEEL, STEEL, A, DARK, A, DARK]);
  k.prism([-46, 0, 0], [-53, 0, 0], 3.6, 3.0, 8, DARK, null, ENG);
  return shape('sniper', k, [-55, 0, 0], [56, 0, 0]);
}

function splitter(): FoeShape {
  const k = new Kit(), A = accent(0.45, 0.85, 0.15), SEAM: C = [0.9, 2.8, 0.5], ENG = pulse(1.4, 2.6, 0.6);
  for (const s of [-1, 1]) {
    k.prism([-36, 0, s * 13], [22, 0, s * 13], 6.2, 5.6, 8, (i: number) => (i % 2 ? STEEL : DARK), DARK, null, Math.PI / 8);   // two pod hulls
    k.prism([22, 0, s * 13], [44, -0.5, s * 13], 5.6, 0.7, 8, LIGHT, null, null, Math.PI / 8);
    k.prism([-36, 0, s * 13], [-45, 0, s * 13], 4.4, 3.8, 8, DARK, null, ENG);
    wing(k, -30, -4, s * 18, 0, -42, -28, s * 48, -5, 1.4, [DARK, A, STEEL, DARK, STEEL, DARK]);   // outer wings, drooping and swept
    k.prism([-10, -5, s * 38], [10, -5, s * 38], 1.2, 1.0, 4, GUN, null, [2.2, 2.6, 0.6]);
    k.box([-10, 5.8, s * 13], [10, 0.5, 2.4], livery(0.95));
    fin(k, -36, -26, 5, s * 13, -42, -36, 13, s * 13, 0.6, STEEL);
  }
  wing(k, -24, 6, 0, 0, -24, 6, 7.5, 0, 1.3, [DARK, STEEL, LIGHT, DARK, LIGHT, DARK]);   // the bridge, in two halves
  wing(k, -24, 6, 0, 0, -24, 6, -7.5, 0, 1.3, [DARK, STEEL, LIGHT, DARK, LIGHT, DARK]);
  k.box([-9, 1.5, 0], [15, 0.4, 0.5], SEAM); k.box([-9, -1.5, 0], [15, 0.4, 0.5], SEAM);   // the glowing seam
  k.prism([-12, 2.5, 0], [18, 2.5, 0], 3.6, 2.6, 6, LIGHT, DARK, DARK);   // a small cockpit
  k.taper(0, 16, 5.5, 0, 1.4, 2.0, GLASS, 0.4, -1);
  return shape('splitter', k, [-47, 0, 13], [44, 0, 0]);
}

function rammer(): FoeShape {
  const k = new Kit(), A = accent(0.85, 0.15, 0.12), WHITE: C = [0.86, 0.86, 0.84], ENG = pulse(2.4, 0.8, 0.35);
  k.taper(-30, 8, 0, 0, 8.5, 11, [DARK, STEEL, STEEL, DARK, STEEL, DARK], 1.0);
  k.taper(8, 46, 0, 0, 8.5, 11, [STEEL, DARK, WHITE, A, WHITE, A], 0.08, -1, 0.06);   // the wedge prow, sharp
  for (const s of [-1, 1]) {
    k.obox([22, 4.2, s * 5.6], [12, 0, 0], [0, 0.5, 0], [0, 0, 1.2], A);   // red chevrons on the prow
    k.prism([30, 0, s * 4], [56, 0, s * 1.5], 1.4, 0.2, 4, LIGHT, null, null);   // ram spikes
    k.obox([-10, 0, s * 11.6], [16, 0, 0], [0, 7, 0], [0, 0, 0.9], [DARK, DARK, STEEL, STEEL, STEEL, STEEL]);   // side armour
    wing(k, -26, -6, s * 11, -2, -38, -28, s * 26, -5, 1.6, [DARK, A, STEEL, DARK, STEEL, DARK]);   // swept fins
    k.prism([-30, -2, s * 6.5], [-44, -2, s * 6.5], 4.8, 4.2, 8, DARK, null, ENG);
  }
  k.prism([-30, 6, 0], [-44, 6, 0], 4.4, 3.8, 8, DARK, null, ENG);   // the third engine, above
  k.box([-12, 8.8, 0], [10, 0.5, 6], livery(0.95));
  k.taper(-6, 8, 8.5, 0, 1.6, 3.5, GLASS, 0.5, -0.8);   // a vision slit
  for (const s of [-1, 1]) k.box([40, 0.6, s * 1.6], [3, 0.5, 0.6], [2.8, 0.5, 0.3]);   // warning lights on the prow
  return shape('rammer', k, [-45, 0, 0], [56, 0, 0]);
}

function tender(): FoeShape {
  const k = new Kit(), A = accent(0.15, 0.7, 0.6), HALO: C = [0.4, 2.4, 2.0], WHITE: C = [0.84, 0.86, 0.86], ENG = pulse(0.8, 2.2, 2.0);
  k.prism([-36, 0, 0], [26, 0, 0], 9.5, 9.5, 12, (i: number) => (i % 3 ? WHITE : STEEL), DARK, null);
  k.prism([26, 0, 0], [44, 0, 0], 9.5, 3.5, 12, WHITE, null, DARK);
  k.taper(18, 38, 8, 0, 2.6, 5, GLASS, 0.4, -2);
  k.prism([-6, 0, 0], [4, 0, 0], 9.8, 9.8, 12, livery(0.95), null, null);
  k.prism([12, 0, 0], [16, 0, 0], 9.8, 9.8, 12, A, null, null);
  // the repair halo and its four struts
  k.ring(-14, 18.5, 1.6, 1.4, 16, s => (s % 2 ? HALO : tone(HALO, 0.55)));
  for (let q = 0; q < 4; q++) { const a = q * Math.PI / 2 + Math.PI / 4, c = Math.cos(a), s = Math.sin(a); k.prism([-14, c * 10, s * 10], [-14, c * 17.5, s * 17.5], 0.9, 0.9, 4, STEEL, null, null); }
  for (const s of [-1, 1]) {
    k.prism([8, -3, s * 9], [34, -4, s * 22], 1.6, 1.2, 6, STEEL, null, HALO);   // the emitter arms
    k.prism([34, -4, s * 22], [38, -4, s * 23], 2.4, 1.2, 6, HALO, null, HALO);
    k.prism([-36, -3, s * 5.5], [-48, -3, s * 5.5], 4.6, 4.0, 8, DARK, null, ENG);
    wing(k, -30, -8, s * 9, -2, -40, -30, s * 28, -3, 1.4, [DARK, A, STEEL, DARK, STEEL, DARK]);
  }
  return shape('tender', k, [-49, -3, 0], [44, 0, 0]);
}

function dreadnought(): FoeShape {
  const k = new Kit(), A = accent(0.6, 0.2, 0.8), WIN: C = [2.2, 1.6, 2.4], ENG = pulse(1.8, 1.4, 2.8), HANGAR: C = [2.0, 0.6, 2.4], PLATE = tone(STEEL, 0.75);
  k.taper(-44, 30, 0, 0, 6, 11, [DARK, STEEL, LIGHT, STEEL, LIGHT, STEEL], 0.75);
  k.taper(30, 50, 0, 0, 4.5, 8.25, [STEEL, DARK, LIGHT, STEEL, LIGHT, STEEL], 0.15, -1, 0.1);   // the prow
  for (let i = 0; i < 6; i++) k.box([-38 + i * 11, 6.3, 0], [4.6, 0.5, 9], i % 2 ? PLATE : STEEL);   // deck plates
  // stepped superstructure and the bridge tower with lit windows
  k.box([-20, 8.5, 0], [14, 2.2, 6], LIGHT);
  k.box([-24, 12, 0], [8, 1.5, 4.5], STEEL);
  k.box([-26, 15.5, 0], [4, 2.2, 3], LIGHT);
  for (const z of [-2, 0, 2]) k.quad([-21.9, 15, z - 0.7], [-21.9, 15, z + 0.7], [-21.9, 16.4, z + 0.7], [-21.9, 16.4, z - 0.7], WIN, [-26, 15.5, z]);
  k.prism([-28, 17.7, 0], [-28, 24, 0], 0.4, 0.3, 4, DARK, null, [2.6, 0.5, 0.4]);   // a mast
  fin(k, -44, -30, 6, 0, -50, -42, 18, 0, 1.0, [STEEL, STEEL, A, DARK, A, DARK]);   // the dorsal fin
  for (const s of [-1, 1]) {
    k.box([-6, 0, s * 12.5], [24, 3.6, 2.2], [DARK, DARK, STEEL, A, STEEL, DARK]);   // side sponsons
    k.box([-6, 0, s * 14.8], [22, 1.0, 0.3], livery(0.95));                          // the livery along the side
    for (const x of [-22, -6, 10]) k.quad([x - 2, 1.5, s * 14.75], [x + 2, 1.5, s * 14.75], [x + 2, 2.4, s * 14.75], [x - 2, 2.4, s * 14.75], WIN, [x, 2, s * 12]);   // portholes
    wing(k, -40, -26, s * 11, -1, -46, -38, s * 22, -4, 1.0, [DARK, STEEL, A, DARK, STEEL, DARK]);
  }
  // four twin turrets: two on the deck ahead, one on each sponson
  const turret = (x: number, y: number, z: number, up: number): void => {
    k.prism([x, y, z], [x, y + up * 2.6, z], 3.2, 2.6, 8, DARK, null, STEEL);
    for (const s of [-1, 1]) k.prism([x + 1, y + up * 1.6, z + s * 1.1], [x + 12, y + up * 1.6, z + s * 1.1], 0.55, 0.5, 4, GUN, null, [2.4, 0.8, 2.6]);
  };
  turret(20, 6.5, 0, 1); turret(6, 6.8, 0, 1); turret(-8, 3.6, 12.5, 1); turret(-8, 3.6, -12.5, 1);
  k.box([-4, -6.2, 0], [12, 0.4, 3.5], HANGAR);   // the hangar's glowing slot below
  for (let r = 0; r < 2; r++) for (let c = -1; c <= 1; c++) k.prism([-44, -2 + r * 4.5, c * 6.5], [-51, -2 + r * 4.5, c * 6.5], 2.6, 3.0, 8, DARK, null, ENG);
  return shape('dreadnought', k, [-52, 0, 0], [50, 0, 0]);
}

/** FOE_SHAPES[kind] for the eight 2D kinds (FoeKind 0..7); a patrol is drawn with the traffic's own hull. */
export const FOE_SHAPES: readonly FoeShape[] = [drone(), gunship(), minelayer(), sniper(), splitter(), rammer(), tender(), dreadnought()];
export const foeShape = (k: FoeKind): FoeShape => FOE_SHAPES[k];
export const foeLength = (s: FoeShape): number => s.mesh.max[0] - s.mesh.min[0];
