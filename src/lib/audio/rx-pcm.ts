import tapModule from '../../worklets/pcm-tap.ts?worker&url';

export interface RxPcmBlock {
  pcm: Int16Array;
  rate: number;
  frame: number;
  /** Estimated UTC of the first frame on the audio graph, before delivery to listeners. */
  utcStartMs?: number;
}
export type RxPcmSubscribe = (
  onBlock: (block: RxPcmBlock) => void,
  onEnd: (reason: string) => void
) => Promise<() => void>;

interface Subscription {
  allowFrameGaps: boolean;
  onBlock: (block: RxPcmBlock) => void;
  onEnd: (reason: string) => void;
}

const modules = new WeakMap<BaseAudioContext, Promise<void>>();

export class PcmTap {
  private node: AudioWorkletNode | null = null;
  private attaching: Promise<void> | null = null;
  private readonly listeners = new Set<Subscription>();
  private readonly processorFailed = () => this.close('Procesor próbek audio zgłosił błąd.');
  private nextFrame: number | null = null;
  private closed = false;

  constructor(private readonly context: AudioContext, private readonly source: AudioNode) {}

  get stopped(): boolean { return this.closed; }

  subscribe = async (onBlock: Subscription['onBlock'], onEnd: Subscription['onEnd'], allowFrameGaps = false) => {
    if (this.closed || this.context.state !== 'running') throw new Error('Tor audio jest zamknięty.');
    const listener = { onBlock, onEnd, allowFrameGaps };
    this.listeners.add(listener);
    try {
      if (!this.node) {
        this.attaching ??= this.attach().finally(() => { this.attaching = null; });
        await this.attaching;
      }
      if (this.closed || !this.listeners.has(listener)) throw new Error('Odbiór próbek został przerwany.');
      return () => this.remove(listener);
    } catch (error) {
      this.remove(listener);
      throw error;
    }
  };

  private async attach(): Promise<void> {
    if (!this.context.audioWorklet || typeof AudioWorkletNode !== 'function') throw new Error('Do pobierania próbek potrzebny jest AudioWorklet.');
    let module = modules.get(this.context);
    if (!module) {
      module = this.context.audioWorklet.addModule(tapModule);
      modules.set(this.context, module);
      void module.catch(() => { if (modules.get(this.context) === module) modules.delete(this.context); });
    }
    await module;
    if (this.closed || this.listeners.size === 0 || this.context.state !== 'running') throw new Error('Tor audio zatrzymano przed podłączeniem próbek.');
    const node = new AudioWorkletNode(this.context, 'ft991a-pcm-tap', {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
      channelCount: 1, channelCountMode: 'explicit'
    });
    this.node = node;
    this.nextFrame = null;
    node.port.onmessage = event => this.receive(node, event.data);
    node.port.onmessageerror = () => this.close('Nie udało się odebrać próbek audio.');
    node.addEventListener('processorerror', this.processorFailed);
    try {
      this.source.connect(node);
      node.connect(this.context.destination);
    } catch (error) {
      this.detach();
      throw error;
    }
  }

  private receive(node: AudioWorkletNode, block: Partial<RxPcmBlock> | null): void {
    if (this.closed || this.node !== node) return;
    if (!block || !(block.pcm instanceof Int16Array) || block.pcm.length !== 2048 || block.rate !== this.context.sampleRate ||
        typeof block.frame !== 'number' || !Number.isSafeInteger(block.frame) || block.frame < 0) {
      this.close('Przerwa w strumieniu próbek audio.');
      return;
    }
    const gap = this.nextFrame !== null && this.nextFrame !== block.frame;
    if (gap && ![...this.listeners].some(listener => listener.allowFrameGaps)) {
      this.close('Przerwa w strumieniu próbek audio.');
      return;
    }
    this.nextFrame = block.frame + block.pcm.length;
    // MessagePort delivery may lag behind the audio graph by several blocks.
    const utcStartMs = Date.now() + (block.frame / block.rate - this.context.currentTime) * 1000;
    for (const listener of [...this.listeners]) {
      if (!this.listeners.has(listener)) continue;
      if (gap && !listener.allowFrameGaps) {
        this.remove(listener);
        try { listener.onEnd('Przerwa w strumieniu próbek audio.'); } catch { /* Consumer detached. */ }
        continue;
      }
      try { listener.onBlock({ pcm: block.pcm, rate: block.rate, frame: block.frame, utcStartMs }); }
      catch {
        this.remove(listener);
        try { listener.onEnd('Odbiorca nie mógł przetworzyć próbek audio.'); } catch { /* Consumer is already detached. */ }
      }
    }
    if (this.node === node) node.port.postMessage('ack');
  }

  private remove(listener: Subscription): void {
    this.listeners.delete(listener);
    if (!this.listeners.size) this.detach();
  }

  private detach(): void {
    const node = this.node;
    if (!node) return;
    this.node = null;
    node.port.onmessage = null;
    node.port.onmessageerror = null;
    node.removeEventListener('processorerror', this.processorFailed);
    node.port.close();
    try { this.source.disconnect(node); } catch { /* Source already released. */ }
    try { node.disconnect(); } catch { /* Branch already released. */ }
  }

  close(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    const listeners = [...this.listeners];
    this.listeners.clear();
    this.detach();
    for (const { onEnd } of listeners) {
      try { onEnd(reason); } catch { /* The removed consumer cannot block cleanup. */ }
    }
  }
}
