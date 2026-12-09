import { expect, it, vi } from 'vitest';

it('copies signed mono samples in bounded credited blocks while the branch output remains silent', async () => {
  type Processor = { process(input: Float32Array[][], output: Float32Array[][]): boolean };
  const register = vi.fn<(name: string, ctor: new () => Processor) => void>();
  const port = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    postMessage: vi.fn<(block: { pcm: Int16Array; frame: number; rate: number }, transfer: ArrayBuffer[]) => void>()
  };
  vi.stubGlobal('sampleRate', 48000);
  vi.stubGlobal('currentFrame', 0);
  vi.stubGlobal('AudioWorkletProcessor', class { readonly port = port; });
  vi.stubGlobal('registerProcessor', register);
  try {
    await import('../../src/worklets/pcm-tap');
    expect(register).toHaveBeenCalledWith('ft991a-pcm-tap', expect.any(Function));
    const ProcessorClass = register.mock.calls[0][1];
    const processor = new ProcessorClass();
    const input = new Float32Array(128);
    const output = new Float32Array(128);
    input[0] = -1; input[1] = 1;
    for (let quantum = 0; quantum < 5 * 16; quantum++) {
      vi.stubGlobal('currentFrame', quantum * 128);
      output.fill(1);
      expect(processor.process([[input]], [[output]])).toBe(true);
      expect(output.every(value => value === 0)).toBe(true);
    }
    expect(port.postMessage).toHaveBeenCalledTimes(4);
    const first = port.postMessage.mock.calls[0][0];
    expect(first.rate).toBe(48000);
    expect(first.frame).toBe(0);
    expect(first.pcm.length).toBe(2048);
    expect([...first.pcm.slice(0, 3)]).toEqual([-32768, 32767, 0]);

    port.onmessage?.({ data: 'ack' });
    for (let quantum = 5 * 16; quantum < 6 * 16; quantum++) {
      vi.stubGlobal('currentFrame', quantum * 128);
      processor.process([[input]], [[output]]);
    }
    expect(port.postMessage.mock.calls[4][0].frame).toBe(5 * 2048);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it.each([false, true])('interrupts recording on a gap and preserves an attached RX history consumer: %s', async withHistory => {
  const { PcmTap } = await import('../../src/lib/audio/rx-pcm');
  const port = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    onmessageerror: null,
    postMessage: vi.fn(),
    close: vi.fn()
  };
  const disconnect = vi.fn();
  const link = vi.fn();
  const node = { port, addEventListener: vi.fn(), removeEventListener: vi.fn(), disconnect, connect: link };
  const source = { connect: vi.fn(), disconnect: vi.fn() };
  const destination = {};
  const addModule = vi.fn(async () => {});
  const context = { sampleRate: 48000, currentTime: 0.25, state: 'running', destination, audioWorklet: { addModule } };
  vi.stubGlobal('AudioWorkletNode', class { constructor() { return node; } });
  try {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1600000000000);
    const tap = new PcmTap(context as unknown as AudioContext, source as unknown as AudioNode);
    const left = vi.fn(), right = vi.fn(), leftEnd = vi.fn(), rightEnd = vi.fn();
    const [unsubLeft] = await Promise.all([tap.subscribe(left, leftEnd), tap.subscribe(right, rightEnd)]);
    expect(addModule).toHaveBeenCalledTimes(1);
    expect(source.connect).toHaveBeenCalledExactlyOnceWith(node);
    expect(link).toHaveBeenCalledExactlyOnceWith(destination);

    const history = vi.fn();
    const removeHistory = withHistory ? await tap.subscribe(history, vi.fn(), true) : undefined;
    const pcm = new Int16Array(2048);
    port.onmessage?.({ data: { pcm, frame: 1234, rate: 48000 } });
    expect(left).toHaveBeenCalledExactlyOnceWith({ pcm, frame: 1234, rate: 48000, utcStartMs: 1600000000000 + (1234 / 48000 - 0.25) * 1000 });
    expect(right).toHaveBeenCalledTimes(1);
    expect(port.postMessage).toHaveBeenCalledWith('ack');
    unsubLeft();
    expect(source.disconnect).not.toHaveBeenCalled();

    context.currentTime += 0.25;
    now.mockReturnValue(1600000000250);
    port.onmessage?.({ data: { pcm, frame: 8000, rate: 48000 } });
    expect(tap.stopped).toBe(!withHistory);
    if (withHistory) {
      expect(history).toHaveBeenLastCalledWith({ pcm, frame: 8000, rate: 48000, utcStartMs: 1600000000250 + (8000 / 48000 - 0.5) * 1000 });
      port.onmessage?.({ data: { pcm, frame: 10048, rate: 48000 } });
      expect(history).toHaveBeenCalledTimes(3);
      expect(right).toHaveBeenCalledTimes(1);
      removeHistory?.();
    }
    expect(rightEnd).toHaveBeenCalledWith('Przerwa w strumieniu próbek audio.');
    expect(leftEnd).not.toHaveBeenCalled();
    expect(source.disconnect).toHaveBeenCalledExactlyOnceWith(node);
    expect(port.close).toHaveBeenCalledTimes(1);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
