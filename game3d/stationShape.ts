/** The three station hulls (M5c G2, replacing M5b F4's solids) as triangle meshes built from many small parts
 *  (hullKit.ts), in the station's own frame: x along the bay's axis (+x is the bay's side), y the station's `up`, z the
 *  third (axis x up). They are drawn like the player's ship and the raiders (propLayer.ts, the ships' pass and its
 *  glyph matching), so they are shaded by the sun with a lit and a dark side; the painter (stationDraw.ts) adds the
 *  approach lane and the blinking running lights in cells.
 *
 *  - Depot: a classic wheel. A hub spine with a docking module at +x (the lit slot in its face, four pylons round it),
 *    a ring of 40 blocks on four spokes with lit windows and junction modules (it alone turns, about x), solar wings and
 *    an antenna mast with a dish behind. Steel blue and white, warm windows.
 *  - Armory: a military bastion. A long armoured spine of three octagonal sections with angled plates, six turrets
 *    with twin barrels, a flared gate at +x with hazard stripes round a wide low slot, fins and an engine block behind.
 *    Gunmetal and red-brown armour, orange and red lights.
 *  - Black market: a scrapyard cluster. An old freighter's body for a core (the slot off its centre), a tank module, a
 *    habitat box on a girder truss, a pod, bolted-on tanks, a dish, odd patches and dark panels. Violet, rust and dull
 *    green, violet and green lights.
 *
 *  The slot contract is as before: the bay face stands `slot.x` out along +x (Depot SPINDLE_HALF, Armory 820, Black
 *  market 760) and nothing of a hull leaves the keep-out sphere (stations.ts KEEP_OUT). Pure; made once at load. */
import { type Built, type C, Kit, type P, livery, pulse, tone } from './hullKit';
import { KEEP_OUT, SPINDLE_HALF, StationType } from './stations';

export interface Shape {
  readonly type: StationType;
  /** The slot: a rectangle square to x at `x`, centred at (y, z), half sizes hy (along y) and hz (along z). */
  readonly slot: { readonly x: number; readonly y: number; readonly z: number; readonly hy: number; readonly hz: number };
  /** The still hull. */
  readonly hull: Built;
  /** The part that turns about x (the Depot's ring and spokes), or null. */
  readonly spin: Built | null;
  /** Running lights, set a little off the hull: x y z each, and which of the type's two colours. */
  readonly lights: Float64Array; readonly lightSide: Uint8Array;
  /** The farthest point from the centre. */
  readonly reach: number;
}

const WINDOW: C = [2.2, 1.8, 0.9];

interface Lights { p: number[]; s: number[] }
const lit = (L: Lights, p: P, side: 0 | 1): void => { L.p.push(p[0], p[1], p[2]); L.s.push(side); };

function finish(type: StationType, slot: Shape['slot'], hull: Built, spin: Built | null, L: Lights): Shape {
  let reach = 0;
  for (const m of spin ? [hull, spin] : [hull]) for (let i = 0; i < m.pos.length; i += 3) reach = Math.max(reach, Math.hypot(m.pos[i], m.pos[i + 1], m.pos[i + 2]));
  for (let i = 0; i < L.p.length; i += 3) reach = Math.max(reach, Math.hypot(L.p[i], L.p[i + 1], L.p[i + 2]));
  return { type, slot, hull, spin, lights: Float64Array.from(L.p), lightSide: Uint8Array.from(L.s), reach };
}

/** The lit slot on a +x face at `x`: a hangar mouth. A glowing rim (the bay's glow level), a dark interior with three
 *  bright guide strips across it, a frame of four bars. */
function slotAt(k: Kit, x: number, y: number, z: number, hy: number, hz: number, glow: C, frame: C): void {
  const q = x + 3, back: P = [x - 50, y, z];
  k.quad([q, y - hy, z - hz], [q, y + hy, z - hz], [q, y + hy, z + hz], [q, y - hy, z + hz], glow, back);
  const iy = hy * 0.72, iz = hz * 0.86, d = x + 5, IN: C = [0.05, 0.05, 0.06];
  k.quad([d, y - iy, z - iz], [d, y + iy, z - iz], [d, y + iy, z + iz], [d, y - iy, z + iz], IN, back);
  for (const f of [-0.5, 0, 0.5]) {
    const sy = y + f * iy, h = Math.max(6, hy * 0.06), e = x + 7;
    k.quad([e, sy - h, z - iz * 0.9], [e, sy + h, z - iz * 0.9], [e, sy + h, z + iz * 0.9], [e, sy - h, z + iz * 0.9], glow, back);
  }
  const t = 22;
  k.box([x + 8, y + hy + t, z], [10, t, hz + 2 * t], frame); k.box([x + 8, y - hy - t, z], [10, t, hz + 2 * t], frame);
  k.box([x + 8, y, z + hz + t], [10, hy, t], frame); k.box([x + 8, y, z - hz - t], [10, hy, t], frame);
}

// ------------------------------------------------------------------ Depot: the wheel
function depot(): Shape {
  const HULL: C = [0.66, 0.71, 0.8], PANEL: C = [0.5, 0.55, 0.64], DARK: C = [0.2, 0.22, 0.27], WHITE: C = [0.82, 0.84, 0.88];
  const BLUE: C = [0.22, 0.42, 0.78], SOLAR: C = [0.1, 0.16, 0.4], SOLAR2: C = [0.15, 0.24, 0.52];
  const k = new Kit(), L: Lights = { p: [], s: [] }, X = SPINDLE_HALF;
  const stripes = (a: C, b: C) => (i: number): C => (i % 2 ? a : b);
  // the hub spine and its collars
  k.prism([-820, 0, 0], [820, 0, 0], 230, 230, 12, stripes(HULL, PANEL), DARK, null, Math.PI / 12);
  k.prism([-170, 0, 0], [170, 0, 0], 340, 340, 16, stripes(WHITE, HULL), PANEL, PANEL, Math.PI / 16);
  k.prism([-820, 0, 0], [-640, 0, 0], 300, 300, 12, stripes(PANEL, DARK), DARK, DARK);
  k.prism([420, 0, 0], [520, 0, 0], 280, 280, 12, BLUE, PANEL, PANEL);
  // the docking module: an octagonal drum, its +x face dark with the lit slot
  k.prism([800, 0, 0], [X, 0, 0], 520, 500, 8, stripes(WHITE, HULL), HULL, DARK, Math.PI / 8);
  k.prism([740, 0, 0], [800, 0, 0], 400, 520, 8, PANEL, PANEL, null, Math.PI / 8);
  const slot = { x: X, y: 0, z: 0, hy: 110, hz: 300 };
  slotAt(k, X, 0, 0, slot.hy, slot.hz, pulse(1.9, 1.5, 0.7), BLUE);
  // windows round the module's sides
  for (let i = 0; i < 8; i++) {
    const t = (i + 0.5) / 8 * 2 * Math.PI, cy = Math.cos(t), cz = Math.sin(t), r = 500 * Math.cos(Math.PI / 8) + 4;
    for (const dx of [-60, 60]) {
      const x = 950 + dx, ty = -cz * 40, tz = cy * 40;
      k.quad([x - 25, cy * r - ty, cz * r - tz], [x + 25, cy * r - ty, cz * r - tz], [x + 25, cy * r + ty, cz * r + tz], [x - 25, cy * r + ty, cz * r + tz], WINDOW, [x, 0, 0]);
    }
  }
  // four docking pylons on the module, lights at their tips
  for (let i = 0; i < 4; i++) {
    const t = (i + 0.5) / 4 * 2 * Math.PI, cy = Math.cos(t), cz = Math.sin(t);
    k.prism([960, cy * 480, cz * 480], [1_020, cy * 820, cz * 820], 45, 30, 6, PANEL, null, DARK);
    lit(L, [1_030, cy * 850, cz * 850], cz < 0 ? 0 : 1);
  }
  // the rear truss, the solar wings (three panels a side, a grid of cells), the mast and dish
  k.prism([-1_350, 0, 0], [-820, 0, 0], 90, 90, 6, DARK, DARK, null);
  for (const sy of [-1, 1]) {
    k.prism([-1_150, sy * 90, 0], [-1_150, sy * 1_060, 0], 22, 22, 6, PANEL, null, DARK);
    for (let j = 0; j < 3; j++) {
      const y0 = sy * (180 + j * 300), y1 = sy * (440 + j * 300), tc = Math.cos(0.35), ts = Math.sin(0.35);
      for (let cx = 0; cx < 2; cx++) for (let cyi = 0; cyi < 2; cyi++) {
        const xa = -1_290 + cx * 140, ya = y0 + (y1 - y0) * cyi / 2, yb = y0 + (y1 - y0) * (cyi + 1) / 2, ym = (ya + yb) / 2;
        k.obox([xa + 66, ym, (cx - 0.5) * 140 * ts], [64 * tc, 0, 64 * ts], [0, Math.abs(yb - ya) / 2 - 6, 0], [-6 * ts, 0, 6 * tc], (cx + cyi + j) % 2 ? SOLAR : SOLAR2);
      }
    }
    lit(L, [-1_150, sy * 1_090, 0], sy < 0 ? 0 : 1);
  }
  k.prism([-1_350, 0, 0], [-1_660, 0, 0], 20, 12, 6, WHITE, null, null);
  k.prism([-1_420, 0, 0], [-1_350, 0, 0], 260, 40, 12, stripes(WHITE, PANEL), null, DARK);
  lit(L, [-1_690, 0, 0], 0);
  const hull = k.done();

  // the turning part: the ring of blocks, its windows, junctions and spokes
  const s = new Kit(), R = 1_480, HW = 150, HT = 110, SEGS = 40;
  s.ring(0, R, HW, HT, SEGS, i => [HULL, HULL, i % 5 === 0 ? BLUE : PANEL, i % 2 ? HULL : WHITE, i % 5 === 0 ? BLUE : PANEL, DARK]);
  for (let i = 0; i < SEGS; i++) {
    if (i % 10 === 0 || i % 7 === 3) continue;   // junctions, and a few dark segments
    const t = (i + 0.5) / SEGS * 2 * Math.PI, cy = Math.cos(t), cz = Math.sin(t), ty = -cz, tz = cy;
    for (const x of [HW + 4, -HW - 4]) for (const rr of [R - 45, R + 45]) {
      const w = 34, h = 22;
      s.quad([x, cy * (rr - h) - ty * w, cz * (rr - h) - tz * w], [x, cy * (rr - h) + ty * w, cz * (rr - h) + tz * w],
        [x, cy * (rr + h) + ty * w, cz * (rr + h) + tz * w], [x, cy * (rr + h) - ty * w, cz * (rr + h) - tz * w], WINDOW, [0, cy * rr, cz * rr]);
    }
    const ro = R + HT + 4;
    for (const x of [-70, 70]) s.quad([x - 30, cy * ro - ty * 30, cz * ro - tz * 30], [x + 30, cy * ro - ty * 30, cz * ro - tz * 30], [x + 30, cy * ro + ty * 30, cz * ro + tz * 30], [x - 30, cy * ro + ty * 30, cz * ro + tz * 30], WINDOW, [0, cy * R, cz * R]);
  }
  for (let i = 0; i < 4; i++) {
    const t = i / 4 * 2 * Math.PI, cy = Math.cos(t), cz = Math.sin(t);
    s.prism([0, cy * 330, cz * 330], [0, cy * (R - HT), cz * (R - HT)], 60, 60, 6, (j: number) => (j % 2 ? HULL : PANEL), null, null);
    s.prism([90, cy * 330, cz * 330], [90, cy * (R - HT), cz * (R - HT)], 18, 18, 4, DARK, null, null);
    s.obox([0, cy * R, cz * R], [HW + 30, 0, 0], [0, cy * (HT + 40), cz * (HT + 40)], [0, -cz * 130, cy * 130], [WHITE, WHITE, BLUE, BLUE, WHITE, HULL]);
  }
  return finish(StationType.Depot, slot, hull, s.done(), L);
}

// ------------------------------------------------------------------ Armory: the bastion
function armory(): Shape {
  const STEEL: C = [0.42, 0.4, 0.4], ARMOUR: C = [0.58, 0.22, 0.14], PLATE: C = [0.26, 0.24, 0.25], DARK: C = [0.15, 0.13, 0.13];
  const HAZ: C = [0.95, 0.48, 0.1], BARREL: C = [0.2, 0.19, 0.19];
  const k = new Kit(), L: Lights = { p: [], s: [] }, X = 820;
  const oct = Math.PI / 8, R = 430;
  k.prism([-1_480, 0, 0], [X - 200, 0, 0], 230, 230, 8, (i: number) => (i % 2 ? STEEL : PLATE), DARK, null, oct);
  // the spine's ribs and a lit stripe along its top and bottom, seen in the gaps between the sections
  for (let x = -1_400; x < 500; x += 120) k.prism([x - 12, 0, 0], [x + 12, 0, 0], 252, 252, 8, DARK, null, null, oct);
  for (const sy of [-1, 1]) k.box([-480, sy * 236, 0], [880, 6, 26], [1.5, 0.6, 0.14]);
  // three armoured sections, chamfered at both ends, panels in two tones
  for (const cx of [-1_080, -520, 40]) {
    k.prism([cx - 150, 0, 0], [cx + 150, 0, 0], R, R, 8, (i: number) => (i % 2 ? ARMOUR : STEEL), null, null, oct);
    k.prism([cx - 230, 0, 0], [cx - 150, 0, 0], 280, R, 8, PLATE, null, null, oct);
    k.prism([cx + 150, 0, 0], [cx + 230, 0, 0], R, 280, 8, PLATE, null, null, oct);
    // angled plates on the four diagonals
    for (let i = 0; i < 4; i++) {
      const t = (i + 0.5) / 4 * 2 * Math.PI, cy = Math.cos(t), cz = Math.sin(t), r = R * Math.cos(oct) + 28;
      k.obox([cx, cy * r, cz * r], [130, 0, 0], [0, cy * 22, cz * 22], [0, -cz * 120, cy * 120], [PLATE, PLATE, STEEL, DARK, STEEL, DARK]);
    }
    // a warning light each side
    lit(L, [cx + 230, 0, -R - 30], 0); lit(L, [cx + 230, 0, R + 30], 1);
  }
  // six turrets: a ring base, a housing, twin barrels forward
  const turret = (cx: number, dir: P): void => {
    const r = R * Math.cos(oct), b: P = [cx, dir[1] * r, dir[2] * r], o: P = [cx, dir[1] * (r + 90), dir[2] * (r + 90)];
    const side: P = [0, -dir[2], dir[1]], h = r + 160;
    k.prism(b, o, 160, 140, 8, PLATE, null, STEEL);
    k.obox([cx + 10, dir[1] * h, dir[2] * h], [150, 0, 0], [0, dir[1] * 75, dir[2] * 75], [0, side[1] * 125, side[2] * 125], [STEEL, DARK, ARMOUR, STEEL, ARMOUR, ARMOUR]);
    k.box([cx - 40, dir[1] * (h + 80) + side[1] * 60, dir[2] * (h + 80) + side[2] * 60], [30, 12, 12], [2.6, 0.5, 0.3]);   // a sight light
    for (const s of [-55, 55]) {
      const y = dir[1] * h + side[1] * s, z = dir[2] * h + side[2] * s;
      k.prism([cx + 150, y, z], [cx + 640, y, z], 28, 20, 6, BARREL, null, [0.08, 0.07, 0.07]);
      k.prism([cx + 150, y, z], [cx + 260, y, z], 38, 38, 6, STEEL, DARK, null);   // the barrel's collar
    }
  };
  turret(-520, [0, 1, 0]); turret(-520, [0, -1, 0]); turret(40, [0, 1, 0]); turret(40, [0, -1, 0]);
  turret(-1_080, [0, 0, 1]); turret(-1_080, [0, 0, -1]); turret(-520, [0, 0, 1]); turret(-520, [0, 0, -1]);
  // the gate: a flared block, the slot in its face with hazard stripes round it
  k.taper(500, X, 0, 0, 300, 480, [DARK, tone(STEEL, 0.6), ARMOUR, STEEL, ARMOUR, STEEL], 1.12);
  const slot = { x: X, y: 0, z: 0, hy: 130, hz: 420 };
  slotAt(k, X, 0, 0, slot.hy, slot.hz, pulse(2.0, 0.95, 0.3), DARK);
  for (let i = 0; i < 10; i++) for (const sy of [-1, 1]) {
    const z = -470 + i * 104;
    k.box([X + 14, sy * (slot.hy + 110), z], [8, 40, 46], i % 2 ? HAZ : DARK);
  }
  lit(L, [X + 30, 300, -520], 0); lit(L, [X + 30, -300, 520], 1); lit(L, [X + 30, 300, 520], 1); lit(L, [X + 30, -300, -520], 0);
  // the rear: an engine block with a dim glow, two fins with lights
  k.prism([-1_480, 0, 0], [-1_600, 0, 0], 330, 260, 8, STEEL, null, pulse(1.4, 0.45, 0.2), oct);
  for (const sy of [-1, 1]) {
    k.hexa([[-1_450, sy * 300, -30], [-1_100, sy * 300, -30], [-1_250, sy * 880, -18], [-1_420, sy * 880, -18],
      [-1_450, sy * 300, 30], [-1_100, sy * 300, 30], [-1_250, sy * 880, 18], [-1_420, sy * 880, 18]], [ARMOUR, ARMOUR, PLATE, STEEL, PLATE, STEEL]);
    lit(L, [-1_340, sy * 905, 0], 0);
  }
  // orange accent bands at the section joins (glowing strips, always lit)
  for (const cx of [-800, -240]) k.prism([cx - 20, 0, 0], [cx + 20, 0, 0], 262, 262, 8, [1.4, 0.55, 0.12], null, null, oct);
  return finish(StationType.Armory, slot, k.done(), null, L);
}

// ------------------------------------------------------------------ Black market: the scrapyard cluster
function blackMarket(): Shape {
  const VIOLET: C = [0.46, 0.33, 0.6], RUST: C = [0.55, 0.3, 0.17], GREEN: C = [0.28, 0.45, 0.3], DARK: C = [0.1, 0.09, 0.12];
  const SCRAP: C = [0.45, 0.45, 0.42], GIRDER: C = [0.35, 0.33, 0.3];
  const k = new Kit(), L: Lights = { p: [], s: [] }, X = 760;
  // the core: an old freighter's body in three mismatched sections joined by collars
  k.box([530, 0, 0], [230, 300, 450], [DARK, VIOLET, VIOLET, RUST, tone(VIOLET, 0.8), VIOLET]);
  k.box([60, 30, -20], [210, 370, 330], [RUST, DARK, RUST, tone(RUST, 0.8), SCRAP, RUST]);
  k.box([-400, -40, 30], [200, 260, 300], [tone(VIOLET, 0.7), DARK, GREEN, tone(VIOLET, 0.7), SCRAP, VIOLET]);
  k.prism([270, 0, 0], [310, 0, 0], 260, 260, 8, GIRDER, null, null); k.prism([-210, 0, 0], [-140, 0, 0], 220, 220, 8, GIRDER, null, null);
  const slot = { x: X, y: 130, z: -90, hy: 110, hz: 300 };
  slotAt(k, X, slot.y, slot.z, slot.hy, slot.hz, pulse(0.6, 1.9, 0.75), RUST);
  // patches: odd plates proud of the sections, some dark
  const patches: [P, P, C][] = [
    [[530, 312, 150], [140, 12, 160], RUST], [[40, 412, -150], [120, 12, 140], DARK], [[-420, 0, 340], [120, 150, 12], DARK],
    [[560, -120, 462], [120, 110, 12], DARK], [[60, -352, 100], [150, 12, 160], GREEN], [[500, -312, -250], [120, 12, 120], RUST],
    [[60, 160, -362], [120, 120, 12], SCRAP], [[-380, 232, -100], [120, 12, 120], RUST], [[-420, -200, -282], [100, 120, 12], VIOLET],
  ];
  for (const [c, h, col] of patches) k.box(c, h, col);
  // a habitat drum along the +z side on two girders, its windows lit
  k.prism([-480, -160, 900], [380, -160, 900], 190, 190, 10, (i: number) => (i % 2 ? VIOLET : DARK), RUST, RUST);
  k.box([-200, -160, 560], [30, 30, 170], GIRDER); k.box([200, -160, 560], [30, 30, 170], GIRDER); k.prism([-200, -160, 420], [200, -160, 720], 14, 14, 4, GIRDER, null, null);
  // a tank module across the top on a girder
  k.prism([-150, 760, -560], [-150, 760, 480], 200, 200, 10, (i: number) => (i % 3 === 0 ? RUST : SCRAP), GREEN, GREEN);
  k.box([-150, 520, 0], [40, 130, 40], GIRDER); k.box([-150, 520, 300], [30, 130, 30], GIRDER);
  // a habitat box behind, on a truss of girders, turned a little
  const hb: P = [-1_080, -430, 380], ang = 0.22, ca = Math.cos(ang), sa = Math.sin(ang);
  k.obox(hb, [260 * ca, 0, 260 * sa], [0, 220, 0], [-240 * sa, 0, 240 * ca], [VIOLET, GREEN, DARK, VIOLET, RUST, VIOLET]);
  for (const [ya, za] of [[-250, 250], [-250, 420], [-420, 250], [-420, 420]]) k.prism([-640, ya * 0.7, za * 0.6], [hb[0] + 200, hb[1] + (ya + 335) * 0.6, hb[2] + (za - 335) * 0.6], 22, 22, 4, GIRDER, GIRDER, GIRDER);
  for (let i = 0; i < 3; i++) { const x = -720 - i * 110; k.prism([x, -170 - i * 70, 150 + i * 60], [x, -320 - i * 40, 330 + i * 30], 14, 14, 4, GIRDER, null, null); }
  // a pod below, green, a dark band
  k.prism([280, -800, -320], [280, -620, -320], 230, 260, 8, GREEN, null, null);
  k.prism([280, -1_000, -320], [280, -800, -320], 40, 230, 8, tone(GREEN, 0.8), null, null);
  k.prism([280, -820, -320], [280, -780, -320], 262, 262, 8, DARK, null, null);
  k.box([280, -500, -320], [50, 130, 50], GIRDER);
  // an open truss boom along the underside, four longerons braced every 200, three big tanks slung under it
  const by = -560;
  for (const [y, z] of [[by + 70, -110], [by + 70, 110], [by - 70, -110], [by - 70, 110]]) k.prism([-1_250, y, z], [560, y, z], 16, 16, 4, GIRDER, GIRDER, GIRDER, Math.PI / 4);
  for (let x = -1_200; x <= 500; x += 200) {
    k.obox([x, by, 0], [10, 0, 0], [0, 80, 0], [0, 0, 120], [GIRDER, GIRDER, DARK, DARK, DARK, DARK]);
    k.prism([x, by + 70, -110], [x + 200, by - 70, 110], 9, 9, 4, GIRDER, null, null);
  }
  for (const [x, col] of [[-1_050, RUST], [-750, SCRAP], [-450, GREEN]] as const) {
    k.prism([x, by - 80, 0], [x, by - 140, 0], 60, 160, 10, DARK, null, null);
    k.prism([x, by - 140, 0], [x, by - 420, 0], 160, 160, 10, (i: number) => (i % 5 === 0 ? DARK : col), null, null);
    k.prism([x, by - 420, 0], [x, by - 480, 0], 160, 70, 10, tone(col, 0.8), null, DARK);
    k.prism([x, by - 270, 0], [x, by - 250, 0], 166, 166, 10, GIRDER, null, null);   // a band
  }
  k.box([-1_200, by, 0], [60, 90, 140], RUST);   // a counterweight at the boom's end
  lit(L, [-1_250, by + 100, 0], 0);
  // bolted-on tanks on the sides
  for (const [x, y, z, r] of [[-380, -150, -420, 90], [80, 200, -470, 70], [-420, 150, -420, 80]] as const) {
    k.prism([x - 220, y, z], [x + 220, y, z], r, r, 8, (i: number) => (i % 2 ? SCRAP : RUST), DARK, DARK);
    k.box([x, y, z - Math.sign(z) * (r + 10)], [30, 20, 30], GIRDER);
  }
  // the dish on a mast, tilted toward the bay's side
  k.prism([420, 380, 250], [420, 900, 250], 22, 18, 6, GIRDER, null, null);
  k.prism([360, 1_050, 250], [470, 930, 250], 250, 30, 12, (i: number) => (i % 2 ? SCRAP : tone(SCRAP, 0.8)), null, DARK);
  // scrap spikes at odd angles
  k.prism([-640, 300, -300], [-1_150, 620, -520], 18, 10, 4, GIRDER, null, null);
  k.prism([600, -380, 380], [880, -820, 640], 16, 10, 4, GIRDER, null, null);
  // a few livery-coded trims (the type's accent) and a lit row of windows
  k.box([530, 305, -300], [200, 8, 20], livery(0.9)); k.box([-602, -40, 0], [8, 200, 20], livery(0.9));
  for (let i = 0; i < 6; i++) k.quad([-420 + i * 130, -100, 1_092], [-370 + i * 130, -100, 1_092], [-370 + i * 130, -40, 1_092], [-420 + i * 130, -40, 1_092], i === 2 ? DARK : [0.6, 2.2, 0.9], [-395 + i * 130, -160, 900]);
  lit(L, [420, 935, 250], 1); lit(L, [X + 30, 420, -460], 0); lit(L, [X + 30, -400, 460], 1); lit(L, [hb[0] - 280, hb[1] + 240, hb[2]], 0);
  lit(L, [280, -1_030, -320], 1); lit(L, [-150, 985, 0], 0);
  return finish(StationType.BlackMarket, slot, k.done(), null, L);
}

export const SHAPES: readonly Shape[] = [depot(), armory(), blackMarket()];
export const shapeOf = (type: number): Shape => SHAPES[type] ?? SHAPES[0];

/** How far the station's bay face stands out along its axis (the docked and launch poses are beyond it). */
export const slotOut = (type: number): number => shapeOf(type).slot.x;
/** Within the keep-out sphere with this margin. */
export const HULL_MARGIN = KEEP_OUT - 60;
