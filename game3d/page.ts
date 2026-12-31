/** What every view of the prototype page shares: URL parameters, the planet, the canvas and its renderer, and the
 *  combat load test or world scene if the URL asks for one. */
import { touch, viewDpr } from './mobile';
import { type Capacity, type CombatConfig, CombatField, parseCombat } from './combat';
import { watchContext, watchTerrain } from './lost';
import type { Planet } from './planet';
import { Renderer3 } from './render';
import { type Scene, makeScene } from './scene';
import { makeWorld, parseWorldScene } from './world';

export const params = new URLSearchParams(location.search);
export const intParam = (name: string, lo: number, hi: number, dflt: number): number => {
  const n = Number(params.get(name));
  return params.has(name) && Number.isInteger(n) && n >= lo && n <= hi ? n : dflt;
};
/** ?stab=0|1|2, the stability mode. */
export const stabParam = (): 0 | 1 | 2 => intParam('stab', 0, 2, 2) as 0 | 1 | 2;

export const element = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

export interface Page {
  canvas: HTMLCanvasElement; info: HTMLPreElement; planet: Planet; renderer: Renderer3; sync: boolean; gpuName: string;
  /** The combat load test: what was asked for, and its motion. Both null without one. */
  combat: CombatConfig | null; field: CombatField | null;
  /** What the views fly and look at: the default planet's, or the world scene's (its name in scene.world.scene). */
  readonly scene: Scene;
  /** Rebuilds the drawing if the window size or the display scale (browser zoom) changed; true if it did. */
  fit(): boolean;
  /** True once the graphics context is gone: the loop must stop. The page then asks for a reload. */
  lost(): boolean;
}

/** How a page follows its window and its graphics context. */
export function watchScreen(canvas: HTMLCanvasElement, renderer: Pick<Renderer3, 'resize' | 'gl'>): Pick<Page, 'fit' | 'lost'> {
  let dpr = 0, cssW = 0, cssH = 0;
  const fit = (): boolean => {
    const d = viewDpr(window.devicePixelRatio, touch.on, touch.prefs.quality);
    // on a phone the canvas sits inside the safe area (touchUi.ts CSS), so its own size is the picture's
    const w = touch.on && canvas.clientWidth > 0 ? canvas.clientWidth : innerWidth, h = touch.on && canvas.clientHeight > 0 ? canvas.clientHeight : innerHeight;
    if (d === dpr && w === cssW && h === cssH) return false;
    dpr = d; cssW = w; cssH = h;
    renderer.resize(cssW, cssH, dpr);
    return true;
  };
  const say = (text: string): void => {
    const panel = element('lost');
    panel.textContent = text; panel.hidden = false;
    if (document.pointerLockElement) document.exitPointerLock();
  };
  const told = watchContext(canvas, say);
  watchTerrain(canvas, text => { if (!told()) say(text); }); // a lost context is the greater trouble
  // the context says it is lost before the event arrives: a frame in between must not run either
  return { fit, lost: () => told() || renderer.gl.isContextLost() };
}

/** `room`: room in the renderer for a swarm other than the URL's (the occlusion check places its own). `layer`: the
 *  renderer's dogfight options (render.ts `dog`, `overlay`); with `dog` there is no combat load test. */
export function openPage(sync: boolean, room?: Capacity, layer?: { dog?: boolean; overlay?: boolean }): Page {
  const canvas = element<HTMLCanvasElement>('c'), info = element<HTMLPreElement>('info');
  const combat = layer?.dog ? null : parseCombat(params);
  // the occlusion check places its own objects round the default planet
  const world = makeWorld(room ? null : parseWorldScene(params));
  const timers = intParam('timers', 6, 600, 6);
  const renderer = new Renderer3(canvas, { sync, swarm: room ?? combat, world: world.scene ? world : null, timers, ...layer });
  renderer.debug = intParam('dbg', 0, 1, 0);
  renderer.profile = params.get('profile') === '1'; // graphics time per pass
  const gl = renderer.gl, dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const gpuName = String(gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  const { fit, lost } = watchScreen(canvas, renderer);
  const field = combat ? new CombatField(combat) : null;
  let scene: Scene | undefined; // made when first asked for: the default planet's path takes a while to find
  return {
    canvas, info, planet: world.planet, renderer, sync, gpuName, combat, field, fit, lost,
    get scene() { return scene ??= makeScene(world); },
  };
}
