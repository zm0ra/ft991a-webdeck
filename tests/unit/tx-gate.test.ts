import { describe, expect, it, vi } from 'vitest';
import { TxGateEngine } from '../../src/lib/audio/tx-gate';

const grant = (epoch: number, generation: number, leaseFrames = 12000) => ({ type: 'grant' as const, epoch, generation, leaseFrames });
const pcm = (epoch: number, generation: number, values: number[]) => ({ type: 'pcm' as const, epoch, generation, pcm: new Int16Array(values) });

describe('TX sample gate', () => {
  it('old_queued_pcm_is_zero_after_stop_and_new_generation', () => {
    const gate = new TxGateEngine(48000);
    const left = new Float32Array(2); const right = new Float32Array(2);
    expect(gate.render([[left, right]], 0)).toBe(false);
    expect([...left, ...right]).toEqual([0, 0, 0, 0]);

    expect(gate.command(grant(1, 1), 0)).toBe(true);
    expect(gate.command(pcm(1, 1, [16384, 16384, 16384, 16384]), 0)).toBe(true);
    gate.render([[left, right]], 0);
    expect([...left]).toEqual([0.5, 0.5]);
    expect(gate.snapshot().queuedFrames).toBe(2);

    expect(gate.command({ type: 'stop', epoch: 1, generation: 1 }, 2)).toBe(true);
    expect(gate.snapshot().queuedFrames).toBe(0);
    expect(gate.command(grant(1, 1), 2)).toBe(false);
    expect(gate.command(pcm(1, 1, [32767]), 2)).toBe(false);

    expect(gate.command(grant(1, 2), 2)).toBe(true);
    expect(gate.command(pcm(1, 2, [8192]), 2)).toBe(true);
    expect(gate.command({ type: 'stop', epoch: 1, generation: 1 }, 2)).toBe(false);
    gate.render([[left, right]], 2);
    expect([...left]).toEqual([0.25, 0]);
    expect([...right]).toEqual([0.25, 0]);
  });

  it('renews only before expiry and zeros the remainder of the quantum at deadline', () => {
    const gate = new TxGateEngine(48000);
    expect(gate.command(grant(3, 4, 8), 0)).toBe(true);
    expect(gate.command(pcm(3, 4, Array(16).fill(32767)), 0)).toBe(true);
    const first = new Float32Array(4);
    gate.render([[first]], 0);
    expect(first.every(value => value > 0)).toBe(true);
    expect(gate.command({ type: 'renew', epoch: 3, generation: 4, leaseFrames: 8 }, 4)).toBe(true);
    const second = new Float32Array(12).fill(1);
    gate.render([[second]], 4);
    expect([...second.slice(0, 8)].every(value => value > 0)).toBe(true);
    expect([...second.slice(8)].every(value => value === 0)).toBe(true);
    expect(gate.snapshot().active).toBeNull();
    expect(gate.command({ type: 'renew', epoch: 3, generation: 4, leaseFrames: 8 }, 12)).toBe(false);
    expect(gate.command(grant(3, 5), 12)).toBe(true);
  });

  it('expires at the 120 second sample-clock hard cap despite repeated renewal', () => {
    const gate = new TxGateEngine(8000);
    expect(gate.command(grant(7, 1, 2000), 0)).toBe(true);
    const hardDeadline = gate.snapshot().hardDeadlineFrame;
    if (hardDeadline === null) throw new Error('Grant must establish a hard deadline.');
    expect(hardDeadline).toBe(960000);
    for (let frame = 1900; frame < hardDeadline; frame += 1900) {
      expect(gate.command({ type: 'renew', epoch: 7, generation: 1, leaseFrames: 2000 }, frame)).toBe(true);
    }
    expect(gate.command({ type: 'renew', epoch: 7, generation: 1, leaseFrames: 2000 }, hardDeadline - 1)).toBe(true);
    expect(gate.command({ type: 'renew', epoch: 7, generation: 1, leaseFrames: 2000 }, hardDeadline)).toBe(false);
    expect(gate.snapshot().active).toBeNull();
  });

  it('rejects oversized chunks, queue overflow, and a backwards frame clock', () => {
    const gate = new TxGateEngine(48000);
    expect(gate.command(grant(1, 1), 0)).toBe(true);
    expect(gate.command(pcm(1, 1, Array(32769).fill(1)), 0)).toBe(false);
    expect(gate.command(pcm(1, 1, Array(32768).fill(1)), 0)).toBe(true);
    expect(gate.command(pcm(1, 1, Array(32768).fill(1)), 0)).toBe(true);
    expect(gate.command(pcm(1, 1, Array(32768).fill(1)), 0)).toBe(false);
    expect(gate.render([[new Float32Array(128)]], 100)).toBe(true);
    const invalidFrameOutput = new Float32Array(128).fill(1);
    expect(gate.render([[invalidFrameOutput]], 99)).toBe(false);
    expect(invalidFrameOutput.every(sample => sample === 0)).toBe(true);
    expect(gate.snapshot().active).toBeNull();
    expect(gate.snapshot().queuedFrames).toBe(0);
  });
  it('a STOP fences the named generation even before any grant reaches the gate', () => {
    const gate = new TxGateEngine(48000);
    expect(gate.command({ type: 'stop', epoch: 1, generation: 1 }, 0)).toBe(true);
    expect(gate.command(grant(1, 1), 0)).toBe(false);
    expect(gate.command(grant(1, 2), 0)).toBe(true);
    expect(gate.command(pcm(1, 2, [32767]), 0)).toBe(true);
    expect(gate.command({ type: 'stop', epoch: 2, generation: 0 }, 0)).toBe(true);
    expect(gate.command(grant(1, 3), 0)).toBe(false);
    const output = new Float32Array(1).fill(1);
    expect(gate.render([[output]], 0)).toBe(false);
    expect(output[0]).toBe(0);
  });
  it('applies microphone gain only inside the gate, clamps output, and keeps zero gain silent', () => {
    const unityGate = new TxGateEngine(48000);
    expect(unityGate.command(grant(1, 1), 0)).toBe(true);
    const unity = new Float32Array(1);
    unityGate.render([[unity]], 0, [new Float32Array([0.25])]);
    expect(unity[0]).toBe(0.25);
    const gate = new TxGateEngine(48000);
    expect(gate.command(grant(1, 1), 0)).toBe(true);
    const output = new Float32Array(3);
    gate.render([[output]], 0, [new Float32Array([0.25, 0.5, -0.75])], 4);
    expect([...output]).toEqual([1, 1, -1]);
    const muted = new Float32Array(3);
    gate.render([[muted]], 3, [new Float32Array([0.25, 0.5, -0.75])], 0);
    expect([...muted].every(sample => sample === 0)).toBe(true);
  });

});

it('passes the worklet sample clock to the gate and keeps the processor alive after STOP', async () => {
  const port = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    postMessage: vi.fn()
  };
  type Processor = { process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean };
  const register = vi.fn<(name: string, Constructor: new () => Processor) => void>();
  vi.stubGlobal('sampleRate', 48000);
  vi.stubGlobal('currentFrame', 0);
  vi.stubGlobal('AudioWorkletProcessor', class { readonly port = port; });
  vi.stubGlobal('registerProcessor', register);
  try {
    await import('../../src/worklets/tx-gate-processor');
    expect(register).toHaveBeenCalledWith('ft991a-tx-gate', expect.any(Function));
    const ProcessorClass = register.mock.calls[0][1];
    const processor = new ProcessorClass();
    const monitorOutput = new Float32Array(1);
    expect(processor.process([[new Float32Array([0.25])]], [[monitorOutput]])).toBe(true);
    expect(monitorOutput[0]).toBe(0);
    expect(port.postMessage).toHaveBeenCalledWith({ type: 'meter', frame: 0, peak: 0.25, clipping: false });
    port.onmessage?.({ data: { ...grant(2, 1, 2), requestId: 'grant' } });
    port.onmessage?.({ data: pcm(2, 1, [16384, 16384, 16384]) });
    expect(port.postMessage).toHaveBeenCalledWith(expect.objectContaining({ requestId: 'grant', accepted: true }));
    const output = new Float32Array(3);
    expect(processor.process([], [[output]])).toBe(true);
    expect([...output]).toEqual([0.5, 0.5, 0]);
    port.onmessage?.({ data: { type: 'gain', percent: 400, requestId: 'gain-1' } });
    expect(port.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'ack', commandType: 'gain', accepted: true, gainPercent: 400, requestId: 'gain-1' }));
    port.onmessage?.({ data: { type: 'gain', percent: 401, requestId: 'gain-invalid' } });
    expect(port.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'ack', commandType: 'gain', accepted: false, gainPercent: 400, requestId: 'gain-invalid' }));
    vi.stubGlobal('currentFrame', 3);
    port.onmessage?.({ data: { type: 'stop', epoch: 2, generation: 1 } });
    output.fill(1);
    expect(processor.process([], [[output]])).toBe(true);
    expect([...output]).toEqual([0, 0, 0]);
    port.onmessage?.({ data: { ...grant(2, 2), requestId: 'grant-2' } });
    const input = new Float32Array(4800).fill(0.5);
    const gained = new Float32Array(4800);
    vi.stubGlobal('currentFrame', 4800);
    expect(processor.process([[input]], [[gained]])).toBe(true);
    expect(gained.every(sample => sample === 1)).toBe(true);
    const meter = port.postMessage.mock.calls.map(call => call[0] as { type?: string; frame?: number; peak?: number }).filter(event => event.type === 'meter').at(-1);
    expect(meter).toEqual({ type: 'meter', frame: 4800, peak: 1, clipping: true });
    expect(port.postMessage.mock.calls.every(([event]) => !(event instanceof Float32Array) && !(event instanceof Int16Array))).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});
