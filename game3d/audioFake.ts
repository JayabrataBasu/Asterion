/** A fake AudioContext for tests (P10): every create* makes a node that accepts any parameter name and records what was
 *  asked, so graphs of any shape can be built and counted. Not part of the game. */
export class FakeParam {
  value = 0; sets = 0;
  setValueAtTime(v: number): this { this.value = v; this.sets++; return this; }
  setTargetAtTime(v: number): this { this.value = v; this.sets++; return this; }
  exponentialRampToValueAtTime(v: number): this { this.value = v; this.sets++; return this; }
  linearRampToValueAtTime(v: number): this { this.value = v; this.sets++; return this; }
  cancelScheduledValues(): this { return this; }
}
export class FakeNode {
  kind: string; out: unknown[] = []; started = 0; stopped = 0; onended: (() => void) | null = null; loop = false; type = ''; buffer: unknown = null; curve: unknown = null;
  private readonly params = new Map<string, FakeParam>();
  constructor(kind: string) { this.kind = kind; }
  param(n: string): FakeParam { let p = this.params.get(n); if (!p) this.params.set(n, p = new FakeParam()); return p; }
  get gain(): FakeParam { return this.param('gain'); } get frequency(): FakeParam { return this.param('frequency'); }
  get Q(): FakeParam { return this.param('Q'); } get pan(): FakeParam { return this.param('pan'); } get detune(): FakeParam { return this.param('detune'); }
  get threshold(): FakeParam { return this.param('threshold'); } get knee(): FakeParam { return this.param('knee'); } get ratio(): FakeParam { return this.param('ratio'); }
  get attack(): FakeParam { return this.param('attack'); } get release(): FakeParam { return this.param('release'); } get delayTime(): FakeParam { return this.param('delayTime'); }
  connect(n: unknown): unknown { this.out.push(n); return n; }
  disconnect(): void { this.out.length = 0; }
  start(): void { this.started++; }
  stop(): void { this.stopped++; }
  end(): void { this.onended?.(); }
}
export class FakeCtx {
  state: 'running' | 'suspended' | 'closed' = 'running'; currentTime = 0; sampleRate = 8000; destination = new FakeNode('destination');
  nodes: FakeNode[] = []; suspends = 0; resumes = 0; closed = 0;
  private make(k: string): FakeNode { const n = new FakeNode(k); this.nodes.push(n); return n; }
  createGain(): FakeNode { return this.make('gain'); }
  createOscillator(): FakeNode { return this.make('osc'); }
  createBiquadFilter(): FakeNode { return this.make('biquad'); }
  createBufferSource(): FakeNode { return this.make('buffer'); }
  createStereoPanner(): FakeNode { return this.make('panner'); }
  createDynamicsCompressor(): FakeNode { return this.make('comp'); }
  createWaveShaper(): FakeNode { return this.make('shaper'); }
  createDelay(): FakeNode { return this.make('delay'); }
  createBuffer(_c: number, n: number): { getChannelData(): Float32Array } { const d = new Float32Array(n); return { getChannelData: () => d }; }
  close(): Promise<void> { this.closed++; this.state = 'closed'; return Promise.resolve(); }
  suspend(): Promise<void> { this.suspends++; this.state = 'suspended'; return Promise.resolve(); }
  resume(): Promise<void> { this.resumes++; this.state = 'running'; return Promise.resolve(); }
  /** Nodes that have started and not stopped (sources playing). */
  playing(): FakeNode[] { return this.nodes.filter(n => n.started > 0 && n.stopped === 0); }
  asAudio(): AudioContext { return this as unknown as AudioContext; }
}
