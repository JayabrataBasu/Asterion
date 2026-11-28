/** ?check=dogrender: hand-made dogfight views through the real renderer (made with `dog`) and the real painters.
 *  Each occlusion case compares the finished screen, pixel by pixel and character by character, with the picture
 *  without the objects: behind an occluder nothing may change; in front every cell the painters took must show its
 *  character; the control (cell occlusion switched off) shows them behind, so they were on screen. Cases: a raider
 *  and its marks behind the planet and behind a rock (as a far marker and as a near mesh); your tracer and an
 *  instrument over your own ship while an enemy mark there is hidden. Then the patched shaders: hit edge flash,
 *  gun light, raider hit flash, no star shapes. It ends on a busy view for screenshots (&show=1 leaves the picture
 *  uncovered; &boom=<frames> adds an explosion that many frames old, &blast=block in block characters). The result
 *  is logged and put in the report text; the title becomes 'done'. */
import { CHARSET, gi } from '../../src/gfx/atlas';
import { newSwarm } from './combat';
import { CellCanvas, COLOUR, CRISP, DARK, NEVER_HIDDEN, NOT_BY_SHIP, Pri, Projector, Role } from './dogCells';
import { DogFx } from './dogFx';
import { paintDust } from './dogDust';
import { newHudState, paintHud } from './dogHud';
import type { DogFrame } from './dogLayer';
import { fillSwarm, newMarkState, paintMarks } from './dogMarks';
import { lenS, normS, qLookS } from './dogMath';
import { DogEv, type DogView, EState, ROOM, newView } from './dogTypes';
import { newFlare } from './flare';
import { type Quat, type Vec3, add, dot, qRotate, scale, sub, v3 } from './math';
import { CANNONS } from './meshes';
import { type Page, element, params } from './page';

const UNKNOWN = 2; // dogMarks.ts: marker state not yet decided
import { FOV_Y, type Frame3 } from './render';

interface Shot { pixels: Uint8Array; glyphs: Uint8Array }
const TAN = Math.tan(FOV_Y / 2);

export function runDogProbe(page: Page): void {
  const { renderer, planet, info } = page, gl = renderer.gl;
  page.fit();
  const { cols, rows, W, H } = renderer;
  const lines: string[] = [];
  let failed = 0, passed = 0;
  const verdict = (ok: boolean, text: string): void => {
    if (ok) passed++; else failed++;
    lines.push((ok ? 'PASS  ' : 'FAIL  ') + text);
  };

  // the camera out in space, turned so that the planet's limb runs down the middle: planet left, sky right
  const R = planet.radius, D = R + 1500, a = Math.asin(R / D);
  const camPos = add(v3(), planet.center, v3(0, 0, D));
  const camQ: Quat = { x: 0, y: 0, z: 0, w: 1 };
  qLookS(camQ, v3(Math.sin(a), 0, -Math.cos(a)), v3(0, 1, 0));
  const proj = new Projector();
  proj.set(camPos, camQ, cols, rows, TAN);

  /** The camera-space ray through the centre of a cell (row from the bottom), with length 1 along the view axis. */
  const ray = (x: number, y: number): Vec3 =>
    v3(((x + 0.5) / cols * 2 - 1) * TAN * cols / (rows * 2), ((y + 0.5) / rows * 2 - 1) * TAN, -1);
  /** The world point at the centre of cell (x, y) at view depth `depth`. */
  const at = (x: number, y: number, depth: number): Vec3 => add(v3(), qRotate(v3(), camQ, scale(v3(), ray(x, y), depth)), camPos);

  // ------------------------------------------------------------------ the frame

  const view = newView(), swarm = newSwarm({ ships: ROOM.enemies, bolts: 0, particles: 0 });
  const flash = new Float32Array(ROOM.enemies), canvas = new CellCanvas();
  const dog: DogFrame = { swarm, meshes: 0, flash, hit: { amount: 0, x: 0, y: 0, shield: false }, gunLight: new Float32Array(4), rocks: view.rocks };
  const frame: Frame3 = { camPos, camQ, ship: null, planet, time: 1, stab: 1, dog, overlay: canvas };
  const marks = newMarkState();
  /** Extra cells a case puts by hand, after the painters. */
  let extra: ((c: CellCanvas) => void) | null = null;
  /** Draw enemy 0 as a mesh whatever its size (the marker rule would make a far one a marker). */
  let forceMesh = false;

  /** Clears the view: no enemy, bolt or rock, no flash or light. */
  function clear(): void {
    view.foes = 0; view.boltCount = 0; view.rocks.count = 0; view.time = 1;
    for (const e of view.enemies) { e.state = EState.Dead; e.flash = 0; e.charge = 0; }
    dog.hit.amount = 0; dog.gunLight[3] = 0; frame.ship = null; extra = null;
    marks.marker.fill(UNKNOWN); marks.lastTime = -Infinity; forceMesh = false;
  }
  /** Enemy 0 at `p`, turned three-quarters away; optionally one of its bolts beside it. */
  function enemy(p: Vec3, bolt: boolean): void {
    const e = view.enemies[0];
    view.foes = 1; e.state = EState.Attack; e.hull = 18;
    e.pos.x = p.x; e.pos.y = p.y; e.pos.z = p.z;
    const toCam = normS(v3(), sub(v3(), camPos, p)), side = qRotate(v3(), camQ, v3(1, 0, 0));
    qLookS(e.q, add(v3(), scale(v3(), toCam, -0.6), side), qRotate(v3(), camQ, v3(0, 1, 0)));
    marks.marker.fill(UNKNOWN);
    if (bolt) {
      view.boltCount = 1;
      const b = add(v3(), p, scale(v3(), side, 30));
      view.boltHead[0] = b.x; view.boltHead[1] = b.y; view.boltHead[2] = b.z;
      const v = scale(v3(), side, 400);
      view.boltVel[0] = v.x; view.boltVel[1] = v.y; view.boltVel[2] = v.z;
      view.boltAge[0] = 0.3; view.boltMine[0] = 0; view.boltOwner[0] = 0;
    }
  }
  function rock(p: Vec3, r: number): void {
    const k = view.rocks;
    k.count = 1; k.pos[0] = p.x; k.pos[1] = p.y; k.pos[2] = p.z; k.r[0] = r; k.kind[0] = 1;
    k.q[0] = 0; k.q[1] = 0; k.q[2] = 0; k.q[3] = 1;
  }
  /** The player's ship 40 ahead of the camera at cell (x, y). */
  function ship(x: number, y: number): void {
    frame.ship = { pos: at(x, y, 40), q: { ...camQ }, flare: { ...newFlare(), level: 0.8 } };
  }
  function paint(): void {
    canvas.begin(cols, rows);
    dog.meshes = fillSwarm(swarm, flash, view, proj, marks);
    if (forceMesh) {
      const e = view.enemies[0], { x, y, z, w } = e.q, r = swarm.shipRot;
      swarm.shipPos[0] = e.pos.x; swarm.shipPos[1] = e.pos.y; swarm.shipPos[2] = e.pos.z;
      r[0] = 1 - 2 * (y * y + z * z); r[1] = 2 * (x * y + w * z); r[2] = 2 * (x * z - w * y);
      r[3] = 2 * (x * y - w * z); r[4] = 1 - 2 * (x * x + z * z); r[5] = 2 * (y * z + w * x);
      r[6] = 2 * (x * z + w * y); r[7] = 2 * (y * z - w * x); r[8] = 1 - 2 * (x * x + y * y);
      flash[0] = e.flash; dog.meshes = 1;
    }
    paintMarks(canvas, proj, view, marks);
    extra?.(canvas);
  }
  /** Draws the frame and reads the screen and the characters. */
  function shot(): Shot {
    paint();
    renderer.render(frame);
    const pixels = new Uint8Array(W * H * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const glyphs = new Uint8Array(cols * rows);
    renderer.readGlyphs(glyphs);
    return { pixels, glyphs };
  }
  /** The winning cells of the last painting: [column, row from the bottom, atlas index]. */
  function winners(): [number, number, number][] {
    const out: [number, number, number][] = [];
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      const w = canvas.at(x, y);
      if (w) out.push([x, y, gi(w.glyph) ?? 0]);
    }
    return out;
  }
  const glyphAt = (s: Shot, x: number, y: number): number => s.glyphs[(rows - 1 - y) * cols + x];
  const shows = (s: Shot, cells: [number, number, number][]): number => cells.filter(([x, y, g]) => glyphAt(s, x, y) === g).length;
  function difference(a: Shot, b: Shot): { pixels: number; glyphs: number } {
    let pixels = 0, glyphs = 0;
    for (let i = 0; i < a.pixels.length; i += 4) {
      if (a.pixels[i] !== b.pixels[i] || a.pixels[i + 1] !== b.pixels[i + 1] || a.pixels[i + 2] !== b.pixels[i + 2]) pixels++;
    }
    for (let i = 0; i < a.glyphs.length; i++) if (a.glyphs[i] !== b.glyphs[i]) glyphs++;
    return { pixels, glyphs };
  }
  async function settle(): Promise<void> {
    clear();
    for (let i = 0; i < 1000; i++) {
      paint(); renderer.render(frame);
      await new Promise(requestAnimationFrame);
      if (i > 2 && renderer.settled) return;
    }
    throw new Error('the view never settled');
  }

  /** One occlusion case: `setup(front)` places the objects behind (false) or in front (true). */
  function occlusion(name: string, setup: (front: boolean) => void, base: () => void): void {
    const title = name.padEnd(44);
    clear(); base();
    const empty = shot();
    clear(); base(); setup(false);
    const behind = shot(), hidden = winners(), d = difference(empty, behind);
    renderer.dogOcclude = false;
    const off = shot();
    renderer.dogOcclude = true;
    clear(); base(); setup(true);
    const front = shot(), seen = winners(), df = difference(empty, front);
    const nOff = shows(off, hidden), nFront = shows(front, seen);
    const miss = seen.filter(([x, y, g]) => glyphAt(front, x, y) !== g).map(([x, y, g]) => `${CHARSET[g]} at ${x},${y} shows ${CHARSET[glyphAt(front, x, y)]}`);
    verdict(hidden.length > 0 && d.pixels === 0 && d.glyphs === 0 && nOff === hidden.length && nFront === seen.length && df.pixels > 0,
      `${title} behind: ${d.pixels} pixels, ${d.glyphs} characters changed (${hidden.length} cells, ${dog.meshes} meshes in front) | ` +
      `control, occlusion off: ${nOff}/${hidden.length} | in front: ${nFront}/${seen.length} show, ${df.pixels} pixels` +
      (miss.length ? ` (missing: ${miss.join('; ')})` : ''));
  }

  /** The view depth, along cell (x, y)'s ray, of the middle of its chord through the planet (deep inside it). */
  function insidePlanet(x: number, y: number): number {
    const r = ray(x, y), d = normS(v3(), qRotate(v3(), camQ, r));
    return dot(sub(v3(), planet.center, camPos), d) / lenS(r);
  }

  async function all(): Promise<void> {
    await settle();
    const xp = Math.round(cols * 0.2), yp = Math.round(rows * 0.5), xs = Math.round(cols * 0.75);

    // the planet: a far raider (a marker) with a bolt, and a near one (a mesh), each behind and in front
    const deep = insidePlanet(xp, yp);
    occlusion('raider, marks and bolt vs planet (far)', front => enemy(at(xp, yp, front ? 600 : deep), true), () => {});
    occlusion('raider mesh and lights vs planet (near)', front => {
      enemy(at(xp, yp, front ? 150 : deep), false);
      forceMesh = true;
      extra = c => c.put(xp + 12, yp, '─', Pri.MineTracer, Role.Mine, COLOUR.mine, 1, front ? 150 : deep, NOT_BY_SHIP);
    }, () => {});

    // a rock in the sky half
    occlusion('raider marker vs rock', front => enemy(at(xs, yp, front ? 150 : 450), false), () => rock(at(xs, yp, 250), 30));
    occlusion('raider mesh vs rock', front => enemy(at(xs, yp, front ? 70 : 180), false), () => rock(at(xs, yp, 110), 30));

    // your own ship: tracer and instrument over it, an enemy mark under it
    clear(); const empty = shot();
    clear(); ship(xs, yp); const own = shot();
    const covered: [number, number][] = [];
    for (let y = 1; y < rows - 1; y++) for (let x = 1; x < cols - 1; x++) {
      let all9 = true;
      for (let j = -1; j <= 1 && all9; j++) for (let i = -1; i <= 1; i++) if (glyphAt(own, x + i, y + j) === glyphAt(empty, x + i, y + j)) { all9 = false; break; }
      if (all9) covered.push([x, y]);
    }
    if (covered.length < 3) verdict(false, `own ship: only ${covered.length} fully covered cells found`);
    else {
      const [c1, c2, c3] = [covered[0], covered[covered.length >> 1], covered[covered.length - 1]];
      const put = (c: CellCanvas): void => {
        c.put(c1[0], c1[1], '─', Pri.MineTracer, Role.Mine, COLOUR.mine, 1, 300, NOT_BY_SHIP);
        c.put(c2[0], c2[1], '│', Pri.Hud, Role.Hud, COLOUR.hud, 1, 0, NEVER_HIDDEN);
        c.put(c3[0], c3[1], 'o', Pri.EnemyHead, Role.EnemyFire, COLOUR.enemyFire, 1, 300, CRISP | DARK);
      };
      clear(); ship(xs, yp); extra = put;
      const s = shot();
      renderer.dogOcclude = false;
      const off = shot();
      renderer.dogOcclude = true;
      const g = (c: string): number => gi(c) ?? 0;
      const ok1 = glyphAt(s, c1[0], c1[1]) === g('─'), ok2 = glyphAt(s, c2[0], c2[1]) === g('│');
      const ok3 = glyphAt(s, c3[0], c3[1]) === glyphAt(own, c3[0], c3[1]), ok4 = glyphAt(off, c3[0], c3[1]) === g('o');
      verdict(ok1 && ok2 && ok3 && ok4, `${'own ship: tracer, instrument over it'.padEnd(44)} tracer ${ok1 ? 'shows' : 'HIDDEN'}, ` +
        `instrument ${ok2 ? 'shows' : 'HIDDEN'}, enemy mark ${ok3 ? 'hidden' : 'SHOWS'} | control, occlusion off: ${ok4 ? 'shows' : 'HIDDEN'}` +
        ` (${covered.length} covered cells)`);

      // gun light at the right-hand top cannon
      clear(); ship(xs, yp);
      const cn = CANNONS[0], off3 = qRotate(v3(), camQ, v3(cn[0], cn[1], cn[2]));
      dog.gunLight[0] = off3.x; dog.gunLight[1] = off3.y; dog.gunLight[2] = off3.z; dog.gunLight[3] = 1;
      const lit = shot(), dl = difference(own, lit);
      verdict(dl.pixels > 0, `${'gun light on the wing'.padEnd(44)} ${dl.pixels} pixels changed`);
    }

    // raider hit flash
    clear(); enemy(at(xs, yp, 60), false);
    const calm = shot();
    clear(); enemy(at(xs, yp, 60), false); view.enemies[0].flash = 1;
    const hitE = shot(), dh = difference(calm, hitE);
    verdict(dh.pixels > 0 && dog.meshes === 1, `${'raider hit flash'.padEnd(44)} ${dh.pixels} pixels changed`);

    // edge flash from the right, red, then blue
    for (const shield of [false, true]) {
      clear(); dog.hit.amount = 1; dog.hit.x = 1; dog.hit.y = 0; dog.hit.shield = shield;
      const hit = shot();
      let left = 0, right = 0, red = 0, blue = 0;
      for (let y = 0; y < H; y += 4) for (const [x0, side] of [[0, -1], [W - 40, 1]] as const) for (let x = x0; x < x0 + 40; x++) {
        const i = (y * W + x) * 4, dv = hit.pixels[i] + hit.pixels[i + 1] + hit.pixels[i + 2] - empty.pixels[i] - empty.pixels[i + 1] - empty.pixels[i + 2];
        if (side < 0) left += Math.abs(dv); else right += Math.abs(dv);
        if (side > 0) { red += hit.pixels[i] - empty.pixels[i]; blue += hit.pixels[i + 2] - empty.pixels[i + 2]; }
      }
      const hue = shield ? blue > red : red > blue;
      verdict(right > left * 1.5 && hue, `${(`edge flash from the right, ${shield ? 'shield (blue)' : 'hull (red)'}`).padEnd(44)} ` +
        `right edge change ${right}, left ${left}; red ${red}, blue ${blue}`);
    }

    // no star shapes in the dogfight's sky
    clear(); const sky = shot();
    const star = gi('*') ?? -1;
    let stars = 0;
    for (let y = 0; y < rows; y++) for (let x = Math.round(cols * 0.55); x < cols; x++) if (glyphAt(sky, x, y) === star) stars++;
    verdict(stars === 0, `${'no star shapes (*) in the sky'.padEnd(44)} ${stars} cells`);
  }

  /** A busy moment for screenshots: three raiders, bolts both ways, instruments, dust, a hit. */
  function showcase(): void {
    clear();
    const v: DogView = view, xs = cols * 0.62, yp = rows * 0.45;
    const shipPos = at(xs, yp, 40);
    frame.ship = { pos: shipPos, q: { ...camQ }, flare: { ...newFlare(), level: 0.8 } };
    v.shipPos.x = shipPos.x; v.shipPos.y = shipPos.y; v.shipPos.z = shipPos.z;
    v.shipQ.x = camQ.x; v.shipQ.y = camQ.y; v.shipQ.z = camQ.z; v.shipQ.w = camQ.w;
    const fwd = qRotate(v3(), camQ, v3(0, 0, -1));
    scale(v.shipVel, fwd, 150);
    v.foes = 3; v.time = 5; v.player.alive = true; v.player.hull = 74; v.player.shield = 9; v.player.aliveSince = 0;
    const spots: [number, number, number][] = [[xs + 16, yp + 14, 160], [xs - 24, yp + 4, 420], [xs + 30, yp - 8, 900]];
    spots.forEach(([x, y, d], i) => {
      const e = v.enemies[i], p = at(x, y, d);
      e.state = EState.Attack; e.hull = 18; e.flash = i === 0 ? 0.6 : 0; e.charge = i === 1 ? 0.5 : 0;
      e.pos.x = p.x; e.pos.y = p.y; e.pos.z = p.z;
      qLookS(e.q, add(v3(), qRotate(v3(), camQ, v3(1, 0.2, 0.5)), v3()), qRotate(v3(), camQ, v3(0, 1, 0)));
      scale(e.vel, qRotate(v3(), camQ, v3(-1, 0, 0)), 140);
    });
    v.aim.target = 0; v.aim.range = 160; v.aim.closing = 30; v.aim.converge = 160; v.aim.hasLead = true;
    const lead = at(xs + 14, yp + 14, 160); v.aim.lead.x = lead.x; v.aim.lead.y = lead.y; v.aim.lead.z = lead.z;
    v.boltCount = 0;
    const bolt = (p: Vec3, vel: Vec3, age: number, mine: boolean, owner: number): void => {
      const n = v.boltCount++;
      v.boltHead[n * 3] = p.x; v.boltHead[n * 3 + 1] = p.y; v.boltHead[n * 3 + 2] = p.z;
      v.boltVel[n * 3] = vel.x; v.boltVel[n * 3 + 1] = vel.y; v.boltVel[n * 3 + 2] = vel.z;
      v.boltAge[n] = age; v.boltMine[n] = mine ? 1 : 0; v.boltOwner[n] = owner;
    };
    const conv = add(v3(), shipPos, scale(v3(), fwd, 160));
    for (let k = 0; k < 8; k++) {
      const owner = k & 3, cn = CANNONS[owner], from = add(v3(), shipPos, qRotate(v3(), camQ, v3(cn[0], cn[1], cn[2])));
      const dir = normS(v3(), sub(v3(), conv, from)), age = 0.02 + k * 0.07;
      const vel = add(v3(), scale(v3(), dir, 500), v.shipVel);
      bolt(add(v3(), from, scale(v3(), vel, age)), vel, age, true, owner);
    }
    const e1 = v.enemies[1].pos, toShip = normS(v3(), sub(v3(), shipPos, e1));
    for (let k = 1; k <= 3; k++) bolt(add(v3(), e1, scale(v3(), toShip, 60 * k)), scale(v3(), toShip, 540), 0.1 * k, false, 1);
    const ev = v.events, n = ev.total % ROOM.events;
    ev.kind[n] = DogEv.EnemyHit; ev.t[n] = 4.98; ev.who[n] = 0;
    ev.pos[n * 3] = v.enemies[0].pos.x; ev.pos[n * 3 + 1] = v.enemies[0].pos.y; ev.pos[n * 3 + 2] = v.enemies[0].pos.z;
    ev.total++;
    // &boom=<frames>: enemy 2 blew up that many frames ago, nearer (&blast=block for the block style)
    const boom = Number(params.get('boom') ?? NaN);
    if (boom >= 0) {
      const e2 = v.enemies[2], p = at(xs + 30, yp - 8, 300), m = ev.total % ROOM.events;
      e2.state = EState.Dead;
      ev.kind[m] = DogEv.EnemyKill; ev.t[m] = 5 - boom / 60; ev.who[m] = 2;
      ev.pos[m * 3] = p.x; ev.pos[m * 3 + 1] = p.y; ev.pos[m * 3 + 2] = p.z;
      ev.vel[m * 3] = e2.vel.x; ev.vel[m * 3 + 1] = e2.vel.y; ev.vel[m * 3 + 2] = e2.vel.z;
      ev.total++;
    }
    dog.hit.amount = 0.35; dog.hit.x = -1; dog.hit.y = 0.3; dog.hit.shield = true;
    dog.gunLight[3] = 0.8;
    const cn = CANNONS[0], g = qRotate(v3(), camQ, v3(cn[0], cn[1], cn[2]));
    dog.gunLight[0] = g.x; dog.gunLight[1] = g.y; dog.gunLight[2] = g.z;
    canvas.begin(cols, rows);
    dog.meshes = fillSwarm(swarm, flash, v, proj, marks);
    paintDust(canvas, proj, v);
    new DogFx(1, params.get('blast') === 'block' ? 'block' : 'ramp').paint(canvas, proj, v);
    paintMarks(canvas, proj, v, marks);
    paintHud(canvas, proj, v, newHudState(), params.get('hud') === 'full' ? 'full' : 'min');
    frame.time = 5;
    renderer.render(frame);
  }

  const done = (): void => {
    const text = [
      'ASTERION 3D spike: dogfight rendering check',
      `${page.gpuName}`,
      `canvas ${W}x${H}  grid ${cols}x${rows}  characters: ${CHARSET.length} in the set`,
      ...lines,
      failed === 0 ? `all ${passed} cases passed` : `${failed} of ${failed + passed} cases FAILED`,
    ].join('\n');
    element('reportText').textContent = text;
    element('reportHint').textContent = '';
    const show = params.get('show') === '1';
    element('report').hidden = show;
    info.hidden = true;
    console.log(text);
    try { showcase(); } catch (e) { console.error('showcase', e); }
    document.title = 'done';
  };
  all().catch(e => { verdict(false, String(e instanceof Error ? e.stack : e)); }).finally(done);
}
