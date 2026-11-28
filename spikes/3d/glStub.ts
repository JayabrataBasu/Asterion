/** For tests only: a WebGL2 context that draws nothing and writes down every call, so that a test can compare the
 *  call sequences of two renderers or check that a frame creates no graphics object. Objects are numbered as made;
 *  arrays are written as their type, length and a hash of their contents; numbers to 6 significant digits. */

export interface GlStub {
  gl: WebGL2RenderingContext;
  /** Every call so far, one line each. */
  readonly log: string[];
  /** Calls whose name starts with "create" so far. */
  creates(): number;
  /** Makes the context answer as a lost one does (calls do nothing, isContextLost is true). */
  lose(): void;
  /** How an object made by the stub is written in the log ('@n'). */
  id(o: unknown): string;
}

const hashText = (s: string): string => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
};
export { hashText };

function hashArray(a: ArrayLike<number>): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < a.length; i++) {
    const v = a[i], n = Number.isFinite(v) ? Math.round(v * 1e5) | 0 : 0x7fffffff;
    h = Math.imul(h ^ n, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

export function glStub(): GlStub {
  const log: string[] = [];
  let next = 1, made = 0, lost = false;
  const ids = new WeakMap<object, number>();
  const show = (v: unknown): string => {
    if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(6)));
    if (v === null || v === undefined || typeof v === 'boolean') return String(v);
    if (typeof v === 'string') return v.length > 40 ? `src#${hashText(v)}` : JSON.stringify(v);
    if (ArrayBuffer.isView(v)) {
      const a = v as unknown as ArrayLike<number> & { constructor: { name: string } };
      return `${a.constructor.name}[${a.length}]#${hashArray(a)}`;
    }
    if (Array.isArray(v)) return `[${v.map(show).join(',')}]`;
    if (typeof v === 'object') {
      const id = ids.get(v as object);
      if (id !== undefined) return `@${id}`;
      return 'obj';
    }
    return typeof v;
  };
  const constant = (name: string): number => {
    let h = 7;
    for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 1000003;
    return 0x10000 + h;
  };
  const answer = (name: string, args: unknown[]): unknown => {
    if (lost) return name === 'isContextLost' ? true : name.startsWith('create') || name === 'getExtension' ? null : undefined;
    if (name.startsWith('create')) { const o = {}; ids.set(o, next++); made++; return o; }
    switch (name) {
      case 'getShaderParameter': case 'getProgramParameter': return true;
      case 'checkFramebufferStatus': return constant('FRAMEBUFFER_COMPLETE');
      case 'getExtension': return args[0] === 'EXT_color_buffer_float' ? {} : null;
      case 'getUniformLocation': { const o = {}; ids.set(o, next++); return o; }
      case 'isContextLost': return false;
      case 'getShaderInfoLog': case 'getProgramInfoLog': return '';
      case 'getParameter': return 0;
      default: return undefined;
    }
  };
  const target: Record<string, unknown> = {};
  const gl = new Proxy(target, {
    get(_t, prop) {
      if (typeof prop !== 'string') return undefined;
      if (prop === 'canvas') return undefined;
      if (/^[A-Z0-9_]+$/.test(prop)) return constant(prop);
      return (...args: unknown[]) => {
        log.push(`${prop}(${args.map(show).join(', ')})`);
        return answer(prop, args);
      };
    },
  }) as unknown as WebGL2RenderingContext;
  return { gl, log, creates: () => made, lose: () => { lost = true; }, id: show };
}

/** A canvas whose 'webgl2' context is the stub's. */
export function stubCanvas(s: GlStub): HTMLCanvasElement {
  return { width: 0, height: 0, getContext: () => s.gl } as unknown as HTMLCanvasElement;
}
