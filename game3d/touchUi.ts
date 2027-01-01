/** P12: the touch overlay, plain DOM over the canvas (no GPU pass): the virtual stick, the flight buttons, the one menu
 *  button and its drawer, the keys a menu screen needs (back, OK, arrows, the map's and chart's own, a keypad for names),
 *  the touch settings, the rotate-your-phone cover and the tilt prompt. Every button presses the key the keyboard would
 *  (a synthetic KeyboardEvent on the window), so each screen and rule already there works unchanged. Only made when
 *  mobile.ts says touch is on. */
import type { Controls } from './controls';
import { Sensor } from './gyro';
import {
  BUTTONS, type ButtonId, DEFAULT_PREFS, type DrawerItem, FrameGuard, PREFS_KEY, QUALITIES, STICK_RADIUS, TEXT_SIZES, type TouchPrefs, type TouchState,
  backKey, drawerItems, layoutButtons, screenKeys, stickVector, touch, visibleButtons, zones,
} from './mobile';

export interface TouchHost {
  controls: Controls;
  state: TouchState;
  /** A tap happened: browsers allow sound from here on. */
  clicked(): void;
  /** Pause the flight and be silent (the rotate cover, a hidden tab). */
  halt(): void;
  /** A menu screen scrolled by a swipe: one row each way. */
  wheel(dir: -1 | 1): void;
  /** The preferences changed (quality, HUD size): the page applies what it owns. */
  changed(): void;
}

const CSS = `
html.touch,html.touch body{touch-action:none;overscroll-behavior:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent}
html.touch body{position:fixed;inset:0;background:#000}
html.touch canvas#c{position:fixed;left:env(safe-area-inset-left,0px);top:env(safe-area-inset-top,0px);
  width:calc(100vw - env(safe-area-inset-left,0px) - env(safe-area-inset-right,0px));height:calc(100vh - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px));touch-action:none}
@supports (height:100dvh){html.touch canvas#c{height:calc(100dvh - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px))}}
#tui{position:fixed;left:env(safe-area-inset-left,0px);top:env(safe-area-inset-top,0px);right:env(safe-area-inset-right,0px);bottom:env(safe-area-inset-bottom,0px);z-index:5;pointer-events:none;
  font:bold 11px/1 ui-monospace,Menlo,Consolas,monospace;color:#cfe;touch-action:none}
#tui *{box-sizing:border-box;-webkit-user-select:none;user-select:none;touch-action:none}
#tui .b{position:absolute;display:none;align-items:center;justify-content:center;border-radius:50%;background:#0b1a1c66;border:1.5px solid #4fd8c88c;color:#bff;
  pointer-events:auto;text-align:center;letter-spacing:0;transform:translate(-50%,-50%);transition:background .06s}
#tui .b.on{display:flex}#tui .b.d{background:#4fd8c8cc;color:#012}
#tui .b.fire{border-color:#ffb94aa6;color:#ffd78a;font-size:13px;background:#2a1a0877}#tui .b.fire.d{background:#ffb94acc;color:#210}
#tui .b.pill{border-radius:24px}
#tui .b.lit{border-color:#ffd75f;color:#ffd75f}
#tui .b.ctx{border-color:#ffd75f;color:#ffd75f;background:#2a2208c0}
#tui .zone{position:absolute;pointer-events:auto;display:none}#tui .zone.on{display:block}
#tui .base{position:absolute;width:128px;height:128px;margin:-64px 0 0 -64px;border-radius:50%;border:2px solid #4fd8c855;background:#4fd8c810;display:none;pointer-events:none}
#tui .base.on{display:block}#tui .knob{position:absolute;left:50%;top:50%;width:52px;height:52px;margin:-26px 0 0 -26px;border-radius:50%;background:#4fd8c866;border:2px solid #4fd8c8cc}
#tui .ghost{opacity:.45}
#tui .sheet{position:absolute;display:none;pointer-events:auto;background:#050c10ee;border:1px solid #4fd8c8aa;padding:8px;max-height:96%;overflow:auto;gap:6px;flex-direction:column}
#tui .sheet.on{display:flex !important}#tui .sheet .it{flex:1 1 150px}
#tui .it{min-height:44px;padding:0 14px;display:flex;align-items:center;justify-content:space-between;border:1px solid #4fd8c866;background:#0b2024;color:#cfe;font-size:12px;gap:10px;white-space:nowrap}
#tui .it:active{background:#4fd8c8aa;color:#012}
#tui .it input[type=range]{width:140px;height:30px}
#tui .it.val{color:#ffd75f}
#tui .kp{position:absolute;left:0;right:0;bottom:0;display:none;pointer-events:auto;background:#050c10ee;padding:4px;flex-direction:column;gap:4px}
#tui .kp.on{display:flex}#tui .kr{display:flex;gap:4px}
#tui .kk{flex:1;min-height:34px;display:flex;align-items:center;justify-content:center;border:1px solid #4fd8c866;background:#0b2024;color:#cfe;font-size:15px}
#tui .kk:active{background:#4fd8c8aa;color:#012}
#tui .toast{position:absolute;left:50%;top:22%;transform:translateX(-50%);padding:10px 16px;background:#050c10dd;border:1px solid #ffd75f;color:#ffd75f;font-size:12px;line-height:1.4;text-align:center;
  max-width:70%;display:none;pointer-events:none;white-space:pre-line}
#tui .toast.on{display:block}
#tui .ask{position:absolute;left:50%;top:44%;transform:translate(-50%,-50%);min-width:220px;min-height:46px;padding:0 16px;display:none;align-items:center;justify-content:center;
  background:#2a2208f0;border:2px solid #ffd75f;color:#ffd75f;font-size:13px;pointer-events:auto;text-align:center;line-height:1.3}
#tui .ask.on{display:flex}
#rot{position:fixed;inset:0;z-index:9;background:#02060a;color:#8fd;display:none;flex-direction:column;align-items:center;justify-content:center;gap:18px;
  font:bold 17px/1.5 ui-monospace,Menlo,Consolas,monospace;text-align:center;touch-action:none}
#rot.on{display:flex}#rot i{display:block;width:54px;height:92px;border:3px solid #8fd;border-radius:10px;animation:rot 2.2s ease-in-out infinite}
@keyframes rot{0%,20%{transform:rotate(0)}60%,100%{transform:rotate(-90deg)}}
`;

export function loadPrefs(parse: (raw: unknown) => TouchPrefs): void {
  try { touch.prefs = parse(localStorage.getItem(PREFS_KEY)); } catch { touch.prefs = { ...DEFAULT_PREFS }; }
}
function savePrefs(): void { try { localStorage.setItem(PREFS_KEY, JSON.stringify(touch.prefs)); } catch { /* storage refused */ } }

const el = (tag: string, cls = '', text = ''): HTMLElement => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };

export class TouchUi {
  readonly sensor = new Sensor();
  private readonly root = el('div'); private readonly rot = el('div');
  private readonly btn = new Map<ButtonId, HTMLElement>();
  private readonly stickZone = el('div', 'zone'); private readonly base = el('div', 'base'); private readonly knob = el('div', 'knob');
  private readonly drawer = el('div', 'sheet'); private readonly settings = el('div', 'sheet'); private readonly keypad = el('div', 'kp');
  private readonly toast = el('div', 'toast'); private readonly ask = el('div', 'ask');
  private readonly backBtn = el('div'); private backCode = 'Escape';
  private readonly screenBtns = el('div'); private readonly screenKeysBox = el('div');
  private readonly ghost = el('div', 'base ghost');
  private readonly tmp = { x: 0, y: 0 }; private readonly vec = { x: 0, y: 0 };
  private stickId = -1; private ox = 0; private oy = 0;
  private sig = ''; private bits = -1; private sigScreen = ''; private w = 0; private h = 0;
  private wasFlight = false; private latched = false; private brakeHeld = false;
  private toastUntil = 0; private shownHint = false;
  private readonly guard = new FrameGuard(); private lastNow = 0;
  private open: 'none' | 'drawer' | 'settings' = 'none';
  private lastAngle = -1;
  /** Synthetic keys now down: all let go when the page loses focus, hides or turns (a finger lifted where no event reaches us). */
  private readonly held = new Set<string>();

  constructor(private readonly host: TouchHost) {
    const style = el('style'); style.textContent = CSS; document.head.appendChild(style);
    this.root.id = 'tui'; this.rot.id = 'rot';
    this.rot.append(el('i'), el('div', '', 'ROTATE YOUR PHONE\nto landscape to play'));
    this.rot.style.whiteSpace = 'pre-line';
    document.body.append(this.root, this.rot);
    this.buildStick(); this.buildButtons(); this.buildSheets(); this.buildScreenPad(); this.buildKeypad();
    this.root.append(this.toast, this.ask);
    this.ask.textContent = 'TAP: ENABLE MOTION STEERING\n(or use the stick)';
    this.ask.style.whiteSpace = 'pre-line';
    this.ask.addEventListener('pointerup', e => { e.preventDefault(); host.clicked(); void this.enableTilt(); });
    this.root.addEventListener('contextmenu', e => e.preventDefault());
    document.addEventListener('gesturestart', e => e.preventDefault());
    document.addEventListener('dblclick', e => e.preventDefault());
    document.addEventListener('touchmove', e => e.preventDefault(), { passive: false });
    document.addEventListener('contextmenu', e => e.preventDefault());
    document.addEventListener('selectstart', e => e.preventDefault());
    document.addEventListener('dragstart', e => e.preventDefault());
    addEventListener('blur', () => this.releaseAll());
    addEventListener('pagehide', () => this.releaseAll());
    addEventListener('orientationchange', () => this.releaseAll());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.releaseAll(); });
    screen.orientation?.addEventListener?.('change', () => this.releaseAll());
    // the swipe that scrolls a menu screen, on the picture itself
    this.buildSwipe();
    if (!touch.prefs.noSensor && touch.prefs.steer === 'tilt') this.sensor.start(performance.now());   // Android sends readings at once; iOS none until a tap
  }

  // ---------------------------------------------------------------- keys
  /** The key the keyboard would press, made on the window. */
  key(code: string, down: boolean, ch = ''): void {
    if (down) this.held.add(code); else this.held.delete(code);
    window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code, key: ch || (code.startsWith('Key') ? code.slice(3).toLowerCase() : code), bubbles: true, cancelable: true }));
  }
  /** Lets go of everything held: keys, the stick, the latched trigger, the lit buttons. */
  releaseAll(): void {
    for (const code of [...this.held]) this.key(code, false);
    this.stickId = -1; this.base.classList.remove('on'); this.ghost.style.visibility = ''; this.host.controls.touchStick(0, 0);
    this.latched = false; this.brakeHeld = false;
    for (const b of this.btn.values()) b.classList.remove('d', 'lit');
    for (const r of this.resets) r();
    if (this.host.state.view === 'flight' && touch.prefs.autoThrust && !document.hidden) this.key('KeyW', true);   // thrust is automatic: a turn of the phone must not cut it
  }
  /** What else lets go with `releaseAll` (the buttons' own pointer ids). */
  private readonly resets: (() => void)[] = [];
  private tap(code: string, ch = ''): void { this.key(code, true, ch); this.key(code, false, ch); }

  // ---------------------------------------------------------------- the stick
  private buildStick(): void {
    const z = this.stickZone;
    z.addEventListener('pointerdown', e => {
      if (this.stickId >= 0) return;
      e.preventDefault(); this.stickId = e.pointerId; z.setPointerCapture(e.pointerId); this.ghost.style.visibility = 'hidden';
      this.host.clicked();
      const r = this.root.getBoundingClientRect();
      this.ox = e.clientX; this.oy = e.clientY;
      this.base.style.left = e.clientX - r.left + 'px'; this.base.style.top = e.clientY - r.top + 'px';
      this.base.classList.add('on'); this.knob.style.transform = '';
    });
    z.addEventListener('pointermove', e => {
      if (e.pointerId !== this.stickId) return;
      const dx = e.clientX - this.ox, dy = e.clientY - this.oy, len = Math.hypot(dx, dy), k = len > STICK_RADIUS ? STICK_RADIUS / len : 1;
      this.knob.style.transform = `translate(${(dx * k).toFixed(0)}px,${(dy * k).toFixed(0)}px)`;
      stickVector(dx, dy, STICK_RADIUS, undefined, this.vec);
      this.host.controls.touchStick(this.vec.x, this.vec.y);
    });
    const end = (e: PointerEvent): void => {
      if (e.pointerId !== this.stickId) return;
      this.stickId = -1; this.base.classList.remove('on'); this.ghost.style.visibility = ''; this.host.controls.touchStick(0, 0);
    };
    z.addEventListener('pointerup', end); z.addEventListener('pointercancel', end); z.addEventListener('lostpointercapture', end);
    this.base.append(this.knob);
    this.ghost.append(el('div', 'knob'));
    this.root.append(z, this.ghost, this.base);
  }

  // ---------------------------------------------------------------- buttons
  private buildButtons(): void {
    for (const id of Object.keys(BUTTONS) as ButtonId[]) {
      const d = BUTTONS[id], b = el('div', 'b' + (id === 'fire' ? ' fire' : '') + (d.label.length > 4 ? ' pill' : ''), d.label);
      b.style.width = d.size + 'px'; b.style.height = d.size + 'px';
      if (id === 'jumpStop' || id === 'dock' || id === 'fight') b.classList.add('ctx');
      this.btn.set(id, b);
      let pid = -1;
      this.resets.push(() => { pid = -1; });
      b.addEventListener('pointerdown', e => {
        if (pid >= 0) return;
        e.preventDefault(); pid = e.pointerId; b.setPointerCapture(e.pointerId); this.host.clicked();
        this.press(id, true, b);
      });
      const up = (e: PointerEvent): void => { if (e.pointerId !== pid) return; pid = -1; this.press(id, false, b); };
      b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('lostpointercapture', up);
      this.root.append(b);
    }
  }

  private press(id: ButtonId, down: boolean, b: HTMLElement): void {
    const d = BUTTONS[id];
    b.classList.toggle('d', down && !(id === 'fire' && touch.prefs.autoFire));
    if (down && navigator.vibrate && d.kind === 'tap') navigator.vibrate(6);
    switch (id) {
      case 'menu': if (down) this.toggle('drawer'); return;
      case 'more': if (down) { this.host.state.more = !this.host.state.more; this.sig = ''; this.say(this.host.state.more ? 'MORE CONTROLS' : '', 700); } return;
      case 'recenter': if (down) { this.sensor.tilt.recenter(); this.say('TILT RECENTRED', 900); } return;
      case 'fire':
        if (touch.prefs.autoFire) { if (down) { this.latched = !this.latched; this.key('Space', this.latched); b.classList.toggle('lit', this.latched); } return; }
        this.key('Space', down); return;
      case 'brake':
        this.brakeHeld = down; this.key('KeyS', down);
        if (touch.prefs.autoThrust && this.host.state.view === 'flight') this.key('KeyW', !down);
        return;
      case 'cruise': if (down) { this.tap('KeyY'); b.classList.toggle('lit'); } return;
      default:
    }
    if (d.kind === 'hold') this.key(d.code, down); else if (down) this.tap(d.code);
  }

  // ---------------------------------------------------------------- the drawer and the settings
  private buildSheets(): void {
    this.drawer.style.cssText = 'right:20px;top:14px;width:340px;display:none;flex-direction:row;flex-wrap:wrap';
    this.settings.style.cssText = 'left:50%;top:50%;transform:translate(-50%,-50%);width:min(640px,94%);display:none;flex-direction:row;flex-wrap:wrap';
    this.root.append(this.drawer, this.settings);
    // a tap beside a sheet closes it
    this.root.addEventListener('pointerdown', e => {
      if (this.open !== 'none' && !(e.target as HTMLElement).closest('.sheet,.b')) this.toggle('none');
    }, true);
  }
  private toggle(to: 'none' | 'drawer' | 'settings'): void {
    this.open = this.open === to ? 'none' : to;
    this.drawer.classList.toggle('on', this.open === 'drawer'); this.settings.classList.toggle('on', this.open === 'settings');
    if (this.open === 'drawer') this.fillDrawer(); else if (this.open === 'settings') this.fillSettings();
  }
  private fillDrawer(): void {
    this.drawer.replaceChildren();
    const s = this.host.state;
    for (const it of drawerItems({ fight: s.fight, sortie: s.sortie, voyage: s.voyage, tilt: s.tilt })) {
      const row = el('div', 'it', it.label);
      row.addEventListener('pointerup', e => { e.preventDefault(); this.host.clicked(); this.choose(it); });
      this.drawer.append(row);
    }
  }
  private choose(it: DrawerItem): void {
    this.toggle('none');
    if (it.code) { this.tap(it.code); return; }
    switch (it.act) {
      case 'touchSettings': this.toggle('settings'); break;
      case 'recenter': this.sensor.tilt.recenter(); this.say('TILT RECENTRED', 900); break;
      case 'hud': this.tap('KeyH'); break;
      case 'fullscreen': void this.fullscreen(); break;
      default:
    }
  }
  async fullscreen(): Promise<void> {
    const d = document as Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => void };
    const r = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
    try {
      if (document.fullscreenElement || d.webkitFullscreenElement) { await (document.exitFullscreen?.() ?? d.webkitExitFullscreen?.()); return; }
      if (r.requestFullscreen) await r.requestFullscreen({ navigationUI: 'hide' }); else r.webkitRequestFullscreen?.();
      const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
      await o.lock?.('landscape').catch(() => undefined);
    } catch { this.say('Fullscreen is not available here.\nOn iPhone: Share > Add to Home Screen.', 2600); }
  }
  private fillSettings(): void {
    const p = touch.prefs, S = this.settings;
    S.replaceChildren();
    const cycle = <T,>(label: string, get: () => T, set: () => void, show: (v: T) => string): void => {
      const row = el('div', 'it'); row.append(el('span', '', label), el('span', 'val', show(get())));
      row.addEventListener('pointerup', e => { e.preventDefault(); set(); savePrefs(); this.host.changed(); this.sig = ''; this.fillSettings(); });
      S.append(row);
    };
    cycle('STEERING', () => p.steer, () => { p.steer = p.steer === 'tilt' ? 'stick' : 'tilt'; if (p.steer === 'tilt') { p.noSensor = false; this.startTilt(); this.sensor.tilt.recenter(); } }, v => (v === 'tilt' ? 'TILT (PHONE)' : 'STICK'));
    const sens = el('div', 'it'); sens.append(el('span', '', 'TILT SENSITIVITY'));
    const r = document.createElement('input'); r.type = 'range'; r.min = '0.5'; r.max = '2'; r.step = '0.1'; r.value = String(p.sens);
    r.addEventListener('input', () => { p.sens = Number(r.value); savePrefs(); });
    sens.append(r); S.append(sens);
    cycle('INVERT TILT UP/DOWN', () => p.invertY, () => { p.invertY = !p.invertY; }, v => (v ? 'ON' : 'OFF'));
    cycle('THUMBS', () => p.left, () => { p.left = !p.left; }, v => (v ? 'LEFT-HANDED' : 'RIGHT-HANDED'));
    cycle('FIRE BUTTON', () => p.autoFire, () => { p.autoFire = !p.autoFire; this.releaseFire(); }, v => (v ? 'TAP TO LATCH' : 'HOLD'));
    cycle('THRUST', () => p.autoThrust, () => { p.autoThrust = !p.autoThrust; if (this.host.state.view === 'flight') this.key('KeyW', p.autoThrust); }, v => (v ? 'AUTOMATIC' : 'HOLD GO'));
    cycle('HUD', () => p.compact, () => { p.compact = !p.compact; }, v => (v ? 'LIGHT' : 'FULL'));
    cycle('TEXT SIZE', () => p.text, () => { p.text = TEXT_SIZES[(TEXT_SIZES.indexOf(p.text) + 1) % TEXT_SIZES.length]; }, v => v.toUpperCase());
    cycle('GRAPHICS', () => p.quality, () => { p.quality = QUALITIES[(QUALITIES.indexOf(p.quality) + 1) % QUALITIES.length]; touch.dropped = false; this.guard.reset(); }, v => (v === 'full' ? 'FULL (DEVICE PIXELS)' : v === 'auto' ? 'AUTO (FULL, LOWERS IF SLOW)' : v.toUpperCase()));
    const done = el('div', 'it', 'DONE'); done.style.flexBasis = '100%'; done.style.justifyContent = 'center'; done.addEventListener('pointerup', e => { e.preventDefault(); this.toggle('none'); }); S.append(done);
  }
  private releaseFire(): void { this.latched = false; this.key('Space', false); this.btn.get('fire')?.classList.remove('lit'); }

  // ---------------------------------------------------------------- the screen pad
  private buildScreenPad(): void {
    const mk = (label: string, code: string, css: string, ch = ''): HTMLElement => {
      const b = el('div', 'b on pill', label); b.style.cssText += css; b.style.width = '56px'; b.style.height = '48px';
      b.addEventListener('pointerdown', e => { e.preventDefault(); this.host.clicked(); b.classList.add('d'); this.tap(code, ch); });
      const up = (): void => b.classList.remove('d');
      b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
      return b;
    };
    const bb = this.backBtn; bb.className = 'b on pill'; bb.textContent = 'BACK'; bb.style.cssText += 'right:20px;top:14px;background:#2a1010c0;border-color:#ff8a6a;width:56px;height:48px';
    bb.addEventListener('pointerdown', e => { e.preventDefault(); this.host.clicked(); bb.classList.add('d'); this.tap(this.backCode); });
    bb.addEventListener('pointerup', () => bb.classList.remove('d')); bb.addEventListener('pointercancel', () => bb.classList.remove('d'));
    const P = this.screenBtns;
    P.style.cssText = 'position:absolute;inset:0;display:none;pointer-events:none';
    P.append(
      this.backBtn, mk('OK', 'Enter', 'right:20px;top:68px;background:#102a18c0;border-color:#8fe8b0'),
      mk('\u25B2', 'ArrowUp', 'right:74px;bottom:68px'), mk('\u25BC', 'ArrowDown', 'right:74px;bottom:14px'),
      mk('\u25C0', 'ArrowLeft', 'right:128px;bottom:41px'), mk('\u25B6', 'ArrowRight', 'right:20px;bottom:41px'),
    );
    for (const c of Array.from(P.children) as HTMLElement[]) { c.style.transform = 'none'; c.style.width = '50px'; c.style.height = '46px'; }
    this.screenKeysBox.style.cssText = 'position:absolute;left:20px;top:14px;display:none;gap:6px;pointer-events:none;flex-wrap:wrap;width:110px';
    this.root.append(P, this.screenKeysBox);
  }
  private fillScreenKeys(screen: string, typing: boolean): void {
    const B = this.screenKeysBox; B.replaceChildren();
    for (const [label, code] of screenKeys(screen, typing)) {
      const b = el('div', 'b on pill', label); b.style.cssText = 'position:static;transform:none;width:52px;height:44px';
      b.addEventListener('pointerdown', e => { e.preventDefault(); this.host.clicked(); b.classList.add('d'); this.tap(code); });
      const up = (): void => b.classList.remove('d');
      b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
      B.append(b);
    }
  }
  private buildKeypad(): void {
    const rows = ['1234567890', 'QWERTYUIOP', 'ASDFGHJKL-', 'ZXCVBNM'];
    for (const r of rows) {
      const row = el('div', 'kr');
      for (const c of r) {
        const k = el('div', 'kk', c), code = /\d/.test(c) ? 'Digit' + c : c === '-' ? 'Minus' : 'Key' + c;
        k.addEventListener('pointerdown', e => { e.preventDefault(); this.tap(code, c); });
        row.append(k);
      }
      if (r === 'ZXCVBNM') {
        const back = el('div', 'kk', '\u232B'); back.addEventListener('pointerdown', e => { e.preventDefault(); this.tap('Backspace', 'Backspace'); });
        const sp = el('div', 'kk', 'SPACE'); sp.style.flex = '3'; sp.addEventListener('pointerdown', e => { e.preventDefault(); this.tap('Space', ' '); });
        const ok = el('div', 'kk', 'OK'); ok.addEventListener('pointerdown', e => { e.preventDefault(); this.tap('Enter', 'Enter'); });
        const bk = el('div', 'kk', 'BACK'); bk.addEventListener('pointerdown', e => { e.preventDefault(); this.tap('Escape', 'Escape'); });
        row.append(back, sp, ok, bk);
      }
      this.keypad.append(row);
    }
    this.root.append(this.keypad);
  }

  /** A swipe on the picture scrolls a menu screen (a tap is still a click). */
  private buildSwipe(): void {
    const canvas = document.getElementById('c');
    if (!canvas) return;
    let id = -1, last = 0, acc = 0;
    canvas.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse') return; id = e.pointerId; last = e.clientY; acc = 0; });
    canvas.addEventListener('pointermove', e => {
      if (e.pointerId !== id || this.host.state.view !== 'screen') return;
      acc += last - e.clientY; last = e.clientY;
      while (Math.abs(acc) >= 22) { const dir = acc > 0 ? 1 : -1; this.host.wheel(dir); acc -= dir * 22; }
    });
    const end = (e: PointerEvent): void => { if (e.pointerId === id) id = -1; };
    canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
  }

  // ---------------------------------------------------------------- the sensor
  private startTilt(): void { this.sensor.start(performance.now()); }
  private async enableTilt(): Promise<void> {
    touch.prefs.asked = true;
    const ok = await this.sensor.ask(performance.now());
    if (!ok) { touch.prefs.noSensor = true; this.say('Motion steering is off.\nThe stick steers. (Touch settings changes it.)', 3200); } else { touch.prefs.noSensor = false; this.say('TILT STEERING ON\nHold the phone as you like: it is the neutral.', 3200); }
    savePrefs(); this.sig = '';
  }

  say(text: string, ms: number): void {
    this.toast.textContent = text; this.toast.classList.toggle('on', !!text); this.toastUntil = text ? performance.now() + ms : 0;
  }

  // ---------------------------------------------------------------- each frame
  /** `now`: ms; `dt`: seconds. Sets the controls from the stick or the tilt, and brings the DOM up to date. */
  frame(now: number, dt: number): void {
    const s = this.host.state, c = this.host.controls, p = touch.prefs;
    this.sensor.settle(now);
    const gap = this.lastNow > 0 ? now - this.lastNow : 0; this.lastNow = now;
    if (p.quality === 'auto' && !touch.dropped && s.view === 'flight' && !document.hidden) {   // P13b: AUTO lowers the picture only on clearly slow frames, and says so
      if (this.guard.push(gap)) { touch.dropped = true; this.host.changed(); this.say('GRAPHICS: AUTO lowered the picture to BALANCED\n(frames were slow). Touch settings > GRAPHICS to change.', 4200); }
    } else if (s.view !== 'flight') this.guard.reset();
    if (this.sensor.state === 'none' && p.steer === 'tilt' && !p.noSensor && !this.sensor.needsPermission) { /* silently the stick */ }
    const tilt = p.steer === 'tilt' && this.sensor.usable;
    s.tilt = tilt;
    // portrait: a cover, and the flight stands
    const portrait = innerHeight > innerWidth;
    if (portrait !== this.rot.classList.contains('on')) { this.rot.classList.toggle('on', portrait); if (portrait) this.host.halt(); }
    const flight = s.view === 'flight' && !portrait;
    if (flight && !this.wasFlight) { this.onFlightStart(); }
    if (!flight && this.wasFlight) { this.stickId = -1; this.base.classList.remove('on'); this.latched = false; this.btn.get('fire')?.classList.remove('lit'); }
    this.wasFlight = flight;
    if (flight && tilt) { this.sensor.tilt.step(dt, p.sens, p.invertY, this.tmp); c.touchStick(this.tmp.x, this.tmp.y); }
    else if (flight && this.stickId < 0) c.touchStick(0, 0);
    if (this.toastUntil && now > this.toastUntil) { this.toast.classList.remove('on'); this.toastUntil = 0; }
    // the prompt: iOS wants a tap before it sends readings; asked once
    const needAsk = flight && p.steer === 'tilt' && !p.asked && !p.noSensor && this.sensor.needsPermission && this.sensor.state !== 'live' && !this.sensor.everLive && now > 2500;
    this.ask.classList.toggle('on', needAsk && this.open === 'none');
    if (flight && tilt && !this.shownHint) { this.shownHint = true; this.say('TILT STEERS\nneutral = how you hold it now\n\u2316 recentres', 3600); }
    if (portrait !== (this.w < this.h) || this.w !== innerWidth || this.h !== innerHeight || this.lastAngle !== (screen.orientation?.angle ?? 0)) { this.sig = ''; this.lastAngle = screen.orientation?.angle ?? 0; }
    // a number and a word, so that a frame makes no string
    const bits = (s.view === 'flight' ? 1 : s.view === 'screen' ? 2 : 0) | (s.typing ? 4 : 0) | (s.fight ? 8 : 0) | (s.sortie ? 16 : 0) | (s.voyage ? 32 : 0) | (s.canDock ? 64 : 0) |
      (s.charging ? 128 : 0) | (s.hasMissiles ? 256 : 0) | (tilt ? 512 : 0) | (s.more ? 1024 : 0) | (s.guns ? 2048 : 0) | (p.left ? 4096 : 0) | (p.autoThrust ? 8192 : 0) | (portrait ? 16384 : 0) | (s.approach ? 32768 : 0) | (s.travel ? 65536 : 0) | (s.travelOn ? 131072 : 0);
    if (bits !== this.bits || s.screen !== this.sigScreen || this.sig === '') { this.bits = bits; this.sigScreen = s.screen; this.sig = 'x'; this.layout(); }
  }

  private onFlightStart(): void {
    const p = touch.prefs;
    this.sensor.tilt.recenter();
    if (p.autoThrust) this.key('KeyW', true);
    if (this.brakeHeld) { this.key('KeyS', true); this.key('KeyW', false); }
  }

  private layout(): void {
    const s = this.host.state, p = touch.prefs, r = this.root.getBoundingClientRect(), w = r.width, h = r.height;
    this.w = innerWidth; this.h = innerHeight;
    const manual = !p.autoThrust;
    const ids = visibleButtons(s);
    if (manual && s.view === 'flight') ids.push('throttle');
    const pos = layoutButtons(w, h, ids, p.left);
    const live = new Set(ids);
    for (const [id, b] of this.btn) {
      const at = pos[id];
      if (!live.has(id) || !at) { b.classList.remove('on'); continue; }
      b.classList.add('on'); b.style.left = at.x + 'px'; b.style.top = at.y + 'px';
      if (id === 'throttle') b.textContent = 'GO';
      if (id === 'travel') b.textContent = s.travelOn ? 'STOP' : 'GO TO';
    }
    const z = zones(w, h, p.left), st = this.stickZone;
    const stickOn = s.view === 'flight' && !s.tilt;
    st.classList.toggle('on', stickOn);
    this.ghost.classList.toggle('on', stickOn);
    this.ghost.style.left = z.stick.x + z.stick.w / 2 + 'px'; this.ghost.style.top = z.stick.y + z.stick.h * 0.45 + 'px';
    // the stick zone leaves the corner buttons' strip: its upper-middle part
    st.style.left = z.stick.x + 'px'; st.style.top = z.stick.y + 'px'; st.style.width = z.stick.w + 'px'; st.style.height = z.stick.h + 'px';
    // the stick zone sits under the buttons (they come later in the DOM)
    const screen = s.view === 'screen' && !this.rot.classList.contains('on');
    this.screenBtns.style.display = screen ? 'block' : 'none';
    this.screenKeysBox.style.display = screen && screenKeys(s.screen, s.typing).length ? 'flex' : 'none';
    if (screen) { this.fillScreenKeys(s.screen, s.typing); this.backCode = s.typing ? 'Escape' : backKey(s.screen); this.backBtn.style.display = !s.typing && (s.screen === 'title' || s.screen === 'destroyed') ? 'none' : ''; }
    this.keypad.classList.toggle('on', screen && s.typing);
    if (s.view !== 'flight' && this.open === 'drawer') { this.open = 'none'; this.drawer.classList.remove('on'); }
  }
}
