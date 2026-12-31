/** The front page (index.html): the game's own title look, drawn by the 3D game's renderer: the sky and a planet behind, the
 *  ASTERION logo, and two panels in the menu's style, 2D (a flat label) and 3D (an extruded label that sways). Click or
 *  hover, arrows or WASD and Enter, or the keys 1 and 2, pick one. Without WebGL2 the page keeps its two plain links. */
import { COLOUR, CRISP, CellCanvas, DARK, NEVER_HIDDEN, Pri, type Rgb, Role, SOLID } from './dogCells';
import { type Quat, type Vec3, cross, norm, qFromBasis, sub, v3 } from './math';
import { swayCamera } from './camera';
import { type ChooserLayout, ENTRIES, chooserKey, chooserLayout, entryAt, layers, sway, wordCells } from './chooserLayout';
import { paintLogo } from './logo';
import { type Frame3, Renderer3 } from './render';
import { makePlanet } from './planet';
import { SUN_DIR } from './terrain/sun';
import { STYLE, cellAt } from './uiPanel';
import { levelFor } from './uiSize';
import { detectTouch, touch, viewDpr } from './mobile';

const FLAGS = NEVER_HIDDEN | CRISP | DARK, SOLID_FLAGS = FLAGS | SOLID;
const AMBER: Rgb = [2.0, 1.6, 0.5], DIM = 0.6;
/** The label colours: 2D in the instruments' mint, 3D's face in the logo's cyan with its sides sinking into blue. */
const FLAT: Rgb = COLOUR.hudSel, FACE: Rgb = [1.1, 2.3, 3.0], SIDE: Rgb = [0.25, 0.6, 2.0];
/** The first layer behind the face is lit: a bright edge round the letters. */
const EDGE: Rgb = [0.9, 1.9, 2.8];
const SIDE_GLYPH = "%%%==::";

const status = document.getElementById('status');
const canvas = document.getElementById('c') as HTMLCanvasElement | null;

function start(cv: HTMLCanvasElement): void {
  // P12: a phone taps a panel to enter; its picture is made at a capped pixel ratio
  touch.on = detectTouch(location.search, matchMedia('(pointer: coarse)').matches, matchMedia('(pointer: fine)').matches, navigator.maxTouchPoints | 0);
  if (touch.on) document.documentElement.classList.add('touch');
  const renderer = new Renderer3(cv, { sync: false, overlay: true });
  const planet = makePlanet(7);
  const ui = new CellCanvas();
  const camPos: Vec3 = v3(), viewPos: Vec3 = v3(), pivot: Vec3 = planet.center;
  const camQ: Quat = { x: 0, y: 0, z: 0, w: 1 }, viewQ: Quat = { x: 0, y: 0, z: 0, w: 1 };
  const frame: Frame3 = { camPos: viewPos, camQ: viewQ, ship: null, planet, time: 0, stab: 2, ui };
  let layout: ChooserLayout = chooserLayout(80, 30), sel = 0, dpr = 0, cw = 0, ch = 0, reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const tilt = { x: 0, y: 0 };
  const grid = { get rows() { return renderer.uiRows; }, get H() { return renderer.H; }, get cwPx() { return renderer.uiCwPx; },
    get chPx() { return renderer.uiChPx; }, get ox() { return renderer.uiOx; }, get oy() { return renderer.uiOy; } };

  /** The camera: the planet clear of the panels, lit from the side. It goes in the free space to the right of them, as big
   *  as fits (never behind a panel), or, where they fill the width, small in the top corner. */
  function aim(): void {
    const W = renderer.W, H = renderer.H, R = planet.radius;
    const back = norm(v3(), { x: SUN_DIR.x * 0.55 + 0.6, y: SUN_DIR.y * 0.4 + 0.12, z: SUN_DIR.z * 0.55 - 0.35 });
    const right = norm(v3(), cross(v3(), v3(0, 1, 0), back)), up = cross(v3(), back, right);
    let pr = 0, pt = H;
    for (const b of layout.boxes) { pr = Math.max(pr, renderer.uiOx + (b.x + b.w) * renderer.uiCwPx); pt = Math.min(pt, renderer.uiOy + b.y * renderer.uiChPx); }
    // the planet's radius on screen at distance d radii, and where its centre then goes
    let d = 4.2, cx = W * 0.8, cy = H * 0.55;
    for (; d <= 16; d += 0.4) {
      const r = H / 2 / (d * 0.577);
      if (pr + r + 12 <= W + 0.35 * r) { cx = Math.max(pr + r + 12, W - r * 1.2); cy = H * 0.55; break; }
      if (2 * r + 24 <= pt) { cx = W - r - 12; cy = r + 12; break; }
    }
    const h = d * R * 0.577, hw = h * W / H, nx = cx / W * 2 - 1, ny = 1 - cy / H * 2;
    const eye = v3(planet.center.x + back.x * R * d, planet.center.y + back.y * R * d, planet.center.z + back.z * R * d);
    const target = v3(planet.center.x - right.x * nx * hw - up.x * ny * h, planet.center.y - right.y * nx * hw - up.y * ny * h, planet.center.z - right.z * nx * hw - up.z * ny * h);
    const f = norm(v3(), sub(v3(), eye, target));
    const r2 = norm(v3(), cross(v3(), v3(0, 1, 0), f)), u2 = cross(v3(), f, r2);
    Object.assign(camPos, eye);
    Object.assign(camQ, qFromBasis(r2, u2, f));
    renderer.resetHistory();
  }

  function fit(): void {
    const d = viewDpr(devicePixelRatio, touch.on, 'balanced');
    if (d === dpr && innerWidth === cw && innerHeight === ch) return;
    dpr = d; cw = innerWidth; ch = innerHeight;
    renderer.resize(cw, ch, dpr);
    renderer.setUi('normal');
    renderer.setUi(levelFor('large', renderer.W, renderer.H, renderer.cwPx, { cols: 78, rows: 30 }));
    layout = chooserLayout(renderer.uiCols, renderer.uiRows);
    aim();
  }

  // ---- painting
  const text = (x: number, y: number, s: string, rgb: Rgb, flags = SOLID_FLAGS): void => ui.text(x, ui.rows - 1 - y, s, Pri.Panel, Role.Panel, rgb, 1, flags);
  const centred = (b: { x: number; w: number }, y: number, s: string, rgb: Rgb, flags = SOLID_FLAGS): void => text(b.x + ((b.w - s.length) >> 1), y, s, rgb, flags);

  function paintLabel(i: number, t: number): void {
    const l = layout, k = l.k, at = l.label[i], on = i === sel, bright = on ? 1 : DIM, cells = wordCells(ENTRIES[i].word, k), up = ui.rows - 1;
    if (i === 0) {
      for (let c = 0; c < cells.length; c += 2) ui.put(at.x + cells[c], up - (at.y + cells[c + 1]), '#', Pri.Panel, Role.Panel, FLAT, bright, 0, FLAGS);
      return;
    }
    // the face in front, the sides behind it in steps that sway, shading from the face's colour into blue
    sway(reduce ? 0 : t, tilt);
    const n = layers(k);
    for (let z = n; z >= 0; z--) {
      const px = Math.round(at.x + tilt.x * z * (k === 1 ? 0.6 : 0.4)), py = Math.round(at.y + tilt.y * z * 0.5), f = z / n;
      const g = z === 0 ? '#' : SIDE_GLYPH[Math.min(SIDE_GLYPH.length - 1, Math.floor(f * SIDE_GLYPH.length))];
      const rgb: Rgb = z === 1 ? EDGE : z === 0 ? FACE : [FACE[0] + (SIDE[0] - FACE[0]) * f, FACE[1] + (SIDE[1] - FACE[1]) * f, FACE[2] + (SIDE[2] - FACE[2]) * f];
      ui.sk = bright * (z === 0 ? 1 : z === 1 ? 0.95 : 1.1 - 0.65 * f); ui.sd = z;
      for (let c = 0; c < cells.length; c += 2) ui.putS(px + cells[c], up - (py + cells[c + 1]), g, Pri.Panel, Role.Panel, rgb, FLAGS);
    }
    ui.sk = 1; ui.sd = 0;
  }

  function paint(t: number): void {
    const l = layout, up = ui.rows - 1;
    ui.begin(renderer.uiCols, renderer.uiRows);
    if (l.logo) paintLogo(ui, l.logo.x, l.logo.y);
    else centred({ x: 0, w: l.cols }, l.titleY, 'A S T E R I O N', STYLE.title, FLAGS);
    for (let i = 0; i < 2; i++) {
      const b = l.boxes[i], e = ENTRIES[i], on = i === sel, border = on ? STYLE.sel : STYLE.border;
      const across = '═'.repeat(b.w - 2);
      text(b.x, b.y, `╔${across}╗`, border); text(b.x, b.y + b.h - 1, `╚${across}╝`, border);
      for (let y = 1; y < b.h - 1; y++) { text(b.x, b.y + y, '║', border); text(b.x + b.w - 1, b.y + y, '║', border); }
      if (l.k) paintLabel(i, t);
      const hy = b.y + l.headingY;
      centred(b, hy, `${on ? '> ' : '  '}${e.word}  ${e.heading}${on ? ' <' : '  '}`, on ? STYLE.sel : STYLE.title);
      const lines = l.desc[i];
      for (let d = 0; d < lines.length; d++) centred(b, b.y + l.descY + d, lines[d], on ? [0.75, 0.9, 1.0] : STYLE.text);
      centred(b, b.y + l.keyY, touch.on ? '[ tap ]' : `[ press ${e.key} ]`, on ? AMBER : STYLE.footer);
      for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) ui.gap(x, up - y, Pri.Panel, Role.Panel, SOLID_FLAGS);
    }
    centred({ x: 0, w: l.cols }, l.footerY, touch.on ? 'Tap a panel to play' : 'Arrows or WASD move   Enter select   1 or 2 pick   or click', STYLE.footer, FLAGS);
  }

  // ---- the choice
  let gone = false;
  const open = (i: number): void => { if (!gone) { gone = true; location.href = ENTRIES[i].href; } };
  addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const r = chooserKey(sel, e.code);
    if (!r) return;
    e.preventDefault(); sel = r.sel;
    if (r.go >= 0) open(r.go);
  });
  cv.addEventListener('mousemove', e => { const c = cellAt(e.clientX, e.clientY, dpr, grid), i = entryAt(layout, c.col, c.row); if (i >= 0) sel = i; cv.style.cursor = i >= 0 ? 'pointer' : 'default'; });
  cv.addEventListener('click', e => { const c = cellAt(e.clientX, e.clientY, dpr, grid), i = entryAt(layout, c.col, c.row); if (i >= 0) { sel = i; open(i); } });
  cv.addEventListener('webglcontextlost', () => { gone = true; fallback('The graphics context was lost. Reload the page, or use the links.'); });

  // ---- the loop: nothing runs while the tab is hidden
  let raf = 0;
  const t0 = performance.now();
  const loop = (now: number): void => {
    raf = 0;
    if (gone || document.hidden) return;
    fit();
    const t = (now - t0) / 1000;
    frame.time = reduce ? 0 : t;
    swayCamera(viewPos, viewQ, camPos, camQ, pivot, reduce ? 0 : t);
    paint(t);
    renderer.render(frame);
    raf = requestAnimationFrame(loop);
  };
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !raf && !gone) raf = requestAnimationFrame(loop); });
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', e => { reduce = e.matches; });
  document.body.classList.add('gl');
  raf = requestAnimationFrame(loop);
}

/** Where the picture cannot start: the two plain links stay, with the reason. */
function fallback(reason: string): void {
  document.body.classList.remove('gl');
  document.body.classList.add('plain');
  if (status) status.textContent = reason;
}

if (canvas) {
  try { start(canvas); } catch (e) { fallback(`The 3D picture could not start (${e instanceof Error ? e.message : e}).`); }
}
