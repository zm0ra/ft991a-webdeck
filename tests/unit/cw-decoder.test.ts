// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';
import { parseCwWav } from '../../src/lib/features/cw-decode/wav';
import { CwRxWorkerClient, type CwWorkerLike } from '../../src/lib/features/cw-decode/worker-client';

function monoWav(samples: Int16Array): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2), view = new DataView(buffer);
  const tag = (offset: number, value: string) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)); };
  tag(0, 'RIFF'); view.setUint32(4, buffer.byteLength - 8, true); tag(8, 'WAVE'); tag(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 48_000, true); view.setUint32(28, 96_000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  tag(36, 'data'); view.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, index) => view.setInt16(44 + index * 2, sample, true));
  return buffer;
}

class FakeCwWorker implements CwWorkerLike {
  listener: ((event: { data: unknown }) => void) | null = null;
  requests: Record<string, unknown>[] = [];
  postMessage(value: unknown) {
    const request = value as Record<string, unknown>; this.requests.push(request);
    const action = request.action;
    queueMicrotask(() => this.listener?.({ data: { ...request, ok: true,
      status: action === 'reset' ? 'reset' : action === 'start' ? 'started' : action === 'finish' ? 'decoded' : action === 'cancel' ? 'canceled' : 'decoded',
      words: action === 'push' ? [{ text: `CQ${Number(request.sampleIndex)}`, wpm: 16.7, pitch: 700 }] : [] } }));
  }
  addEventListener(_type: 'message', listener: (event: { data: unknown }) => void) { this.listener = listener; }
  removeEventListener(_type: 'message', listener: (event: { data: unknown }) => void) { if (this.listener === listener) this.listener = null; }
  terminate() { this.listener = null; }
}

describe('CW PCM WAV decoder bridge', () => {
  it('parses signed PCM16 mono 48 kHz WAV and rejects unsupported format', () => {
    const pcm = new Int16Array([-32768, -1, 0, 32767]);
    expect(parseCwWav(monoWav(pcm))).toEqual(pcm);
    const stereo = monoWav(pcm); new DataView(stereo).setUint16(22, 2, true);
    expect(() => parseCwWav(stereo)).toThrow('PCM16, mono, 48 kHz');
  });

  it('streams offline PCM in bounded indexed blocks and collects CW words', async () => {
    const worker = new FakeCwWorker(), client = new CwRxWorkerClient(worker);
    const result = await client.decodeOffline(new Int16Array(32_769));
    expect(result.words).toEqual([
      { text: 'CQ0', wpm: 16.7, pitch: 700 },
      { text: 'CQ32768', wpm: 16.7, pitch: 700 }
    ]);
    expect(worker.requests.filter(request => request.action === 'push').map(request => [request.sampleIndex, (request.pcm as Int16Array).length])).toEqual([[0, 32768], [32768, 1]]);
    client.dispose();
  });

  it('marks live frame discontinuities and refuses non-48-kHz audio', async () => {
    const worker = new FakeCwWorker(), client = new CwRxWorkerClient(worker);
    const operation = await client.startSession();
    await client.pushBlock(operation, { pcm: new Int16Array(2048), rate: 48_000, frame: 0 });
    const afterGap = await client.pushBlock(operation, { pcm: new Int16Array(2048), rate: 48_000, frame: 4096 });
    expect(afterGap.gap).toBe(true);
    const pushes = worker.requests.filter(request => request.action === 'push');
    expect(pushes.map(request => request.gap)).toEqual([false, true]);
    await expect(client.pushBlock(operation, { pcm: new Int16Array(2048), rate: 44_100, frame: 6144 })).rejects.toThrow('48 kHz');
    await client.finishSession(operation);
    client.dispose();
  });
});
