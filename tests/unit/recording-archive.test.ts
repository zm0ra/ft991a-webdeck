import { describe, expect, it } from 'vitest';
import {
  RECORDING_LIMITS, associateRecording, recoverRecordings, readRecordingTrack, startRecording,
  type RecordingChunk, type RecordingSummary, type RecordingStore, type RecordingTrackName, type RecordingTrackSummary
} from '../../src/lib/features/recording/archive';
import { createPcmWavHeader } from '../../src/lib/features/recording/wav-writer';

class MemoryStore implements RecordingStore {
  records = new Map<string, RecordingSummary>();
  chunks: RecordingChunk[] = [];
  failAfterIndex: number | null = null;
  async create(record: RecordingSummary) { this.records.set(record.id, structuredClone(record)); }
  async update(id: string, patch: Partial<RecordingSummary>) {
    const current = this.records.get(id); if (!current) throw new Error('missing');
    const value = { ...current, ...patch, updatedAt: patch.updatedAt ?? Date.now() }; this.records.set(id, structuredClone(value)); return structuredClone(value);
  }
  async updateTrack(id: string, track: RecordingTrackName, value: RecordingTrackSummary) {
    const current = this.records.get(id); if (!current) throw new Error('missing');
    const updated = { ...current, tracks: { ...current.tracks, [track]: value }, updatedAt: Date.now() };
    this.records.set(id, structuredClone(updated)); return structuredClone(updated);
  }
  async appendChunk(id: string, track: RecordingTrackName, index: number, bytes: Uint8Array, maxBytes: number) {
    if (this.failAfterIndex !== null && index >= this.failAfterIndex) throw new Error('quota');
    const current = this.records.get(id); if (!current || current.bytes + bytes.length > maxBytes) throw new Error('quota');
    this.chunks.push({ recordingId: id, track, index, bytes: bytes.slice() });
    this.records.set(id, { ...current, bytes: current.bytes + bytes.length, updatedAt: Date.now() });
  }
  async patchChunk(id: string, track: RecordingTrackName, index: number, bytes: Uint8Array) {
    const chunk = this.chunks.find(item => item.recordingId === id && item.track === track && item.index === index);
    if (!chunk || chunk.bytes.length !== bytes.length) throw new Error('missing chunk'); chunk.bytes = bytes.slice();
  }
  async list() { return [...this.records.values()].map(record => structuredClone(record)); }
  async readChunks(id: string, track: RecordingTrackName) { return this.chunks.filter(item => item.recordingId === id && item.track === track).map(item => ({ ...item, bytes: item.bytes.slice() })).sort((a, b) => a.index - b.index); }
  async delete(id: string) { this.records.delete(id); this.chunks = this.chunks.filter(item => item.recordingId !== id); }
}
const block = (pcm: number[], frame: number, rate = 8000) => ({ pcm: new Int16Array(pcm), frame, rate });
const wavData = async (blob: Blob) => new DataView(await blob.arrayBuffer());

describe('local RX/TX recording archive', () => {
  it('links a finished QSO recording afterward and refuses changes while active', async () => {
    const store = new MemoryStore();
    await store.create({ id: 'active', createdAt: Date.now(), updatedAt: Date.now(), status: 'active', bytes: 0, tracks: {} });
    await store.create({ id: 'finished', createdAt: Date.now(), updatedAt: Date.now(), status: 'complete', bytes: 0, tracks: {} });
    await expect(associateRecording('active', 'qso-1', store)).rejects.toThrow('po zakończeniu');
    expect(await associateRecording('finished', 'qso-1', store)).toMatchObject({ id: 'finished', qsoId: 'qso-1' });
    expect(await associateRecording('finished', undefined, store)).toMatchObject({ id: 'finished', qsoId: undefined });
  });

  it('persists bounded separate WAV timelines, silence gaps, rate and QSO link', async () => {
    const store = new MemoryStore();
    const session = await startRecording({ qsoId: 'qso-1', maxBytes: 1024 * 1024 }, store);
    await Promise.all([
      session.appendRxBlock(block([1000, -1000], 100)),
      session.appendTxBlock(block([300, 400], 700))
    ]);
    await session.appendRxBlock(block([2000, 2500], 106));
    const record = await session.stop();
    expect(record).toMatchObject({ qsoId: 'qso-1', status: 'complete', tracks: { rx: { rate: 8000, samples: 8, firstFrame: 100, lastFrame: 108 }, tx: { rate: 8000, samples: 2, firstFrame: 700, lastFrame: 702 } } });
    const rx = await readRecordingTrack(session.id, 'rx', store); const tx = await readRecordingTrack(session.id, 'tx', store);
    expect(rx).not.toBeNull(); expect(tx).not.toBeNull();
    const rxData = await wavData(rx!); expect(rxData.getUint32(24, true)).toBe(8000); expect(rxData.getUint32(40, true)).toBe(16);
    expect(Array.from({ length: 8 }, (_, index) => rxData.getInt16(44 + index * 2, true))).toEqual([1000, -1000, 0, 0, 0, 0, 2000, 2500]);
    const txData = await wavData(tx!); expect(txData.getUint32(40, true)).toBe(4); expect(txData.getInt16(44, true)).toBe(300);
    expect(store.chunks.every(chunk => chunk.bytes.length <= RECORDING_LIMITS.maxBlockSamples * 2)).toBe(true);
  });

  it('discards a truly empty session instead of listing an empty WAV', async () => {
    const store = new MemoryStore(); const session = await startRecording({}, store);
    expect(await session.stop()).toBeNull(); expect(await store.list()).toEqual([]);
  });

  it('recovers a stale active journal and patches a playable partial WAV header', async () => {
    const store = new MemoryStore();
    const id = 'stale-recording';
    await store.create({ id, createdAt: Date.now() - 60_000, updatedAt: Date.now() - 60_000, status: 'active', bytes: 0, tracks: {} });
    await store.updateTrack(id, 'rx', { rate: 8000, samples: 0, firstFrame: 50, lastFrame: 50 });
    await store.appendChunk(id, 'rx', 0, createPcmWavHeader(8000, 0), 1024 * 1024);
    const pcm = new Uint8Array(6); const data = new DataView(pcm.buffer); [12, 34, 56].forEach((value, index) => data.setInt16(index * 2, value, true));
    await store.appendChunk(id, 'rx', 1, pcm, 1024 * 1024);
    const active = store.records.get(id)!; active.updatedAt = Date.now() - 60_000; store.records.set(id, active);
    const recovered = await recoverRecordings(store);
    expect(recovered.find(record => record.id === id)).toMatchObject({ status: 'incomplete', tracks: { rx: { rate: 8000, samples: 3, firstFrame: 50, lastFrame: 53 } } });
    const partial = await readRecordingTrack(id, 'rx', store); expect(partial).not.toBeNull();
    const view = await wavData(partial!); expect(view.getUint32(40, true)).toBe(6); expect(view.getInt16(48, true)).toBe(56);
  });

  it('retains committed chunks as incomplete when quota fails on a later write', async () => {
    const store = new MemoryStore(); const session = await startRecording({}, store);
    await session.appendRxBlock(block([10, 20], 0)); store.failAfterIndex = 2;
    await expect(session.appendRxBlock(block([30, 40], 2))).rejects.toThrow('quota');
    const record = store.records.get(session.id);
    expect(record?.status).toBe('incomplete'); expect(record?.error).toContain('quota'); expect(record?.bytes).toBe(48);
    const partial = await readRecordingTrack(session.id, 'rx', store);
    expect(partial).not.toBeNull(); const view = await wavData(partial!); expect(view.getUint32(40, true)).toBe(4); expect(view.getInt16(46, true)).toBe(20);
  });

  it('rejects overlap, changed sample rates and oversized storage limits', async () => {
    const store = new MemoryStore(); const session = await startRecording({}, store);
    await session.appendRxBlock(block([1, 2], 10));
    await expect(session.appendRxBlock(block([3], 11))).rejects.toThrow('cofnął oś');
    await expect(startRecording({ maxBytes: RECORDING_LIMITS.maxArchiveBytes + 1 }, store)).rejects.toThrow('limit archiwum');
    await session.fail('synthetic validation');
  });
});
