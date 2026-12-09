// SPDX-License-Identifier: GPL-3.0-only
import { PcmWavWriter, createPcmWavHeader, type RandomAccessByteSink } from './wav-writer';
import type { RxPcmBlock } from '../../audio/rx-pcm';

export type RecordingTrackName = 'rx' | 'tx';
export type RecordingStatus = 'active' | 'complete' | 'incomplete';
export interface RecordingTrackSummary { rate: number; samples: number; firstFrame: number; lastFrame: number }
export interface RecordingSummary {
  id: string; qsoId?: string; createdAt: number; updatedAt: number; status: RecordingStatus;
  bytes: number; tracks: Partial<Record<RecordingTrackName, RecordingTrackSummary>>; error?: string;
}
export interface RecordingChunk { recordingId: string; track: RecordingTrackName; index: number; bytes: Uint8Array }
export interface RecordingStore {
  create(record: RecordingSummary): Promise<void>;
  update(id: string, patch: Partial<RecordingSummary>): Promise<RecordingSummary>;
  updateTrack(id: string, track: RecordingTrackName, value: RecordingTrackSummary): Promise<RecordingSummary>;
  appendChunk(id: string, track: RecordingTrackName, index: number, bytes: Uint8Array, maxBytes: number): Promise<void>;
  patchChunk(id: string, track: RecordingTrackName, index: number, bytes: Uint8Array): Promise<void>;
  list(): Promise<RecordingSummary[]>;
  readChunks(id: string, track: RecordingTrackName): Promise<RecordingChunk[]>;
  delete(id: string): Promise<void>;
}
export interface RecordingOptions { qsoId?: string; maxBytes?: number }
export interface RecordingSession {
  readonly id: string;
  readonly status: RecordingStatus | 'stopping';
  appendRxBlock(block: RxPcmBlock): Promise<void>;
  appendTxBlock(block: RxPcmBlock): Promise<void>;
  stop(): Promise<RecordingSummary | null>;
  fail(reason: string): Promise<RecordingSummary>;
}

export const RECORDING_LIMITS = { maxArchiveBytes: 256 * 1024 * 1024, maxBlockSamples: 32_768, maxQueuedBlocksPerTrack: 4, maxGapSeconds: 60 } as const;
const ARCHIVE_LOCK = 'ft991a-webdeck-recording-archive';
const RECOVERY_GRACE_MS = 30_000;
const DB_NAME = 'ft991a-webdeck-recordings';
const DB_VERSION = 1;
const RECORDS = 'recordings';
const CHUNKS = 'chunks';
const tracks: RecordingTrackName[] = ['rx', 'tx'];

function request<T>(value: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    value.onsuccess = () => resolve(value.result);
    value.onerror = () => reject(value.error ?? new Error('IndexedDB request failed.'));
  });
}
function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed.'));
  });
}
function copyBytes(bytes: Uint8Array): ArrayBuffer { return bytes.slice().buffer as ArrayBuffer; }

class IndexedDbRecordingStore implements RecordingStore {
  private dbPromise: Promise<IDBDatabase> | null = null;
  private open(): Promise<IDBDatabase> {
    if (typeof indexedDB === 'undefined') return Promise.reject(new Error('Lokalne archiwum nagrań wymaga IndexedDB.'));
    this.dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open(DB_NAME, DB_VERSION);
      open.onupgradeneeded = () => {
        const db = open.result;
        if (!db.objectStoreNames.contains(RECORDS)) db.createObjectStore(RECORDS, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(CHUNKS)) {
          const chunks = db.createObjectStore(CHUNKS, { keyPath: ['recordingId', 'track', 'index'] });
          chunks.createIndex('recordingId', 'recordingId', { unique: false });
        }
      };
      open.onsuccess = () => { open.result.onversionchange = () => open.result.close(); resolve(open.result); };
      open.onerror = () => reject(open.error ?? new Error('Nie można otworzyć lokalnego archiwum nagrań.'));
      open.onblocked = () => reject(new Error('Inna karta blokuje aktualizację archiwum nagrań.'));
    }).catch(error => { this.dbPromise = null; throw error; });
    const result = this.dbPromise;
    if (!result) throw new Error('Nie można otworzyć lokalnego archiwum nagrań.');
    return result;
  }
  async create(record: RecordingSummary): Promise<void> {
    const db = await this.open(); const tx = db.transaction(RECORDS, 'readwrite');
    tx.objectStore(RECORDS).add(record); await transactionDone(tx);
  }
  async update(id: string, patch: Partial<RecordingSummary>): Promise<RecordingSummary> {
    const db = await this.open(); const tx = db.transaction(RECORDS, 'readwrite'); const store = tx.objectStore(RECORDS);
    const current = await request(store.get(id)) as RecordingSummary | undefined;
    if (!current) { tx.abort(); throw new Error('Nagranie nie istnieje w lokalnym archiwum.'); }
    const updated = { ...current, ...patch, id, updatedAt: Date.now() };
    store.put(updated); await transactionDone(tx); return updated;
  }
  async updateTrack(id: string, track: RecordingTrackName, value: RecordingTrackSummary): Promise<RecordingSummary> {
    const db = await this.open(); const tx = db.transaction(RECORDS, 'readwrite'); const store = tx.objectStore(RECORDS);
    const current = await request(store.get(id)) as RecordingSummary | undefined;
    if (!current) { tx.abort(); throw new Error('Nagranie nie istnieje w lokalnym archiwum.'); }
    const updated = { ...current, tracks: { ...current.tracks, [track]: value }, updatedAt: Date.now() };
    store.put(updated); await transactionDone(tx); return updated;
  }
  async appendChunk(id: string, track: RecordingTrackName, index: number, bytes: Uint8Array, maxBytes: number): Promise<void> {
    const db = await this.open(); const tx = db.transaction([RECORDS, CHUNKS], 'readwrite'); const records = tx.objectStore(RECORDS);
    const current = await request(records.get(id)) as RecordingSummary | undefined;
    if (!current || current.status !== 'active') { tx.abort(); throw new Error('Nagranie nie jest aktywne.'); }
    if (current.bytes + bytes.byteLength > maxBytes) { tx.abort(); throw new Error('Przekroczono lokalny limit miejsca na nagranie.'); }
    tx.objectStore(CHUNKS).add({ recordingId: id, track, index, bytes: copyBytes(bytes) });
    records.put({ ...current, bytes: current.bytes + bytes.byteLength, updatedAt: Date.now() });
    await transactionDone(tx);
  }
  async patchChunk(id: string, track: RecordingTrackName, index: number, bytes: Uint8Array): Promise<void> {
    const db = await this.open(); const tx = db.transaction(CHUNKS, 'readwrite'); const store = tx.objectStore(CHUNKS);
    const key = [id, track, index]; const current = await request(store.get(key)) as { recordingId: string; track: RecordingTrackName; index: number; bytes: ArrayBuffer } | undefined;
    if (!current || current.bytes.byteLength !== bytes.byteLength) { tx.abort(); throw new Error('Nie można poprawić nagłówka nagrania.'); }
    store.put({ ...current, bytes: copyBytes(bytes) }); await transactionDone(tx);
  }
  async list(): Promise<RecordingSummary[]> {
    const db = await this.open(); const tx = db.transaction(RECORDS, 'readonly');
    const result = await request(tx.objectStore(RECORDS).getAll()) as RecordingSummary[]; await transactionDone(tx);
    return result.sort((a, b) => b.createdAt - a.createdAt);
  }
  async readChunks(id: string, track: RecordingTrackName): Promise<RecordingChunk[]> {
    const db = await this.open(); const tx = db.transaction(CHUNKS, 'readonly');
    const all = await request(tx.objectStore(CHUNKS).index('recordingId').getAll(id)) as Array<{ recordingId: string; track: RecordingTrackName; index: number; bytes: ArrayBuffer }>;
    await transactionDone(tx);
    return all.filter(chunk => chunk.track === track).sort((a, b) => a.index - b.index).map(chunk => ({ ...chunk, bytes: new Uint8Array(chunk.bytes) }));
  }
  async delete(id: string): Promise<void> {
    const db = await this.open(); const tx = db.transaction([RECORDS, CHUNKS], 'readwrite');
    tx.objectStore(RECORDS).delete(id);
    const index = tx.objectStore(CHUNKS).index('recordingId'); const cursorRequest = index.openKeyCursor(IDBKeyRange.only(id));
    cursorRequest.onsuccess = () => { const cursor = cursorRequest.result; if (cursor) { tx.objectStore(CHUNKS).delete(cursor.primaryKey); cursor.continue(); } };
    await transactionDone(tx);
  }
}

let defaultStore: RecordingStore | null = null;
export function browserRecordingStore(): RecordingStore { return defaultStore ??= new IndexedDbRecordingStore(); }

interface QueuedBlock { block: RxPcmBlock; resolve: () => void; reject: (error: Error) => void }
class TrackRecorder {
  private writer: PcmWavWriter | null = null;
  private nextChunkIndex = 0;
  private nextFrame: number | null = null;
  private rate: number | null = null;
  private firstFrame: number | null = null;
  private queue: QueuedBlock[] = [];
  private drainPromise: Promise<void> | null = null;
  private closed = false;
  private failure: Error | null = null;
  constructor(private readonly sessionId: string, private readonly track: RecordingTrackName, private readonly store: RecordingStore, private readonly maxBytes: number) {}
  get samples(): number { return this.writer?.samplesWritten ?? 0; }
  get hasSamples(): boolean { return this.samples > 0; }
  append(input: RxPcmBlock): Promise<void> {
    if (this.closed || this.failure) return Promise.reject(this.failure ?? new Error('Nagranie zostało zamknięte.'));
    if (!(input.pcm instanceof Int16Array) || input.pcm.length < 1 || input.pcm.length > RECORDING_LIMITS.maxBlockSamples
      || !Number.isInteger(input.rate) || input.rate < 8000 || input.rate > 192000
      || !Number.isSafeInteger(input.frame) || input.frame < 0) return Promise.reject(new Error('Niepoprawny blok PCM nagrania.'));
    if (this.rate !== null && input.rate !== this.rate) return Promise.reject(new Error('Częstotliwość próbek zmieniła się w trakcie nagrania.'));
    if (this.nextFrame !== null && input.frame < this.nextFrame) return Promise.reject(new Error('Blok PCM cofnął oś czasu albo nakłada się na poprzedni.'));
    if (this.queue.length >= RECORDING_LIMITS.maxQueuedBlocksPerTrack) return Promise.reject(new Error('Zapis nagrania nie nadąża za próbkami. Zachowano dotychczasowy fragment.'));
    const block = { pcm: input.pcm.slice(), rate: input.rate, frame: input.frame };
    this.rate ??= block.rate; this.nextFrame = block.frame + block.pcm.length;
    return new Promise((resolve, reject) => { this.queue.push({ block, resolve, reject }); void this.drain(); });
  }
  async finish(): Promise<void> { this.closed = true; await this.drain(); if (this.failure) throw this.failure; await this.writer?.finalize(); }
  summary(): RecordingTrackSummary | null {
    if (!this.rate || this.firstFrame === null || !this.writer?.samplesWritten) return null;
    return { rate: this.rate, samples: this.writer.samplesWritten, firstFrame: this.firstFrame, lastFrame: this.firstFrame + this.writer.samplesWritten };
  }
  private drain(): Promise<void> {
    if (this.drainPromise) return this.drainPromise;
    this.drainPromise = this.runDrain().finally(() => {
      this.drainPromise = null;
      if (this.queue.length) return this.drain();
    });
    return this.drainPromise;
  }
  private async runDrain(): Promise<void> {
    while (this.queue.length) {
      const entry = this.queue.shift()!;
      try { await this.write(entry.block); entry.resolve(); }
      catch (error) { const failure = error instanceof Error ? error : new Error('Zapis bloku PCM nie powiódł się.'); this.failure = failure; entry.reject(failure); this.queue.splice(0).forEach(pending => pending.reject(failure)); break; }
    }
  }
  private async write(block: RxPcmBlock): Promise<void> {
    if (!this.writer) {
      this.firstFrame = block.frame;
      await this.store.updateTrack(this.sessionId, this.track, { rate: block.rate, samples: 0, firstFrame: block.frame, lastFrame: block.frame });
      const sink: RandomAccessByteSink = {
        write: bytes => this.store.appendChunk(this.sessionId, this.track, this.nextChunkIndex++, bytes, this.maxBytes),
        patch: (offset, bytes) => {
          if (offset !== 0 || this.nextChunkIndex < 1) throw new Error('Nagłówek WAV nie może być poprawiony.');
          return this.store.patchChunk(this.sessionId, this.track, 0, bytes);
        }
      };
      this.writer = new PcmWavWriter(sink, block.rate);
    }
    const gap = block.frame - (this.nextFrameForWritten ?? block.frame);
    if (gap > block.rate * RECORDING_LIMITS.maxGapSeconds) throw new Error('Przerwa w osi nagrania przekracza limit 60 sekund.');
    let remaining = gap;
    while (remaining > 0) { const count = Math.min(remaining, RECORDING_LIMITS.maxBlockSamples); await this.writer.append(new Int16Array(count)); remaining -= count; }
    await this.writer.append(block.pcm);
    const summary = this.summaryFor(block.frame + block.pcm.length);
    await this.store.updateTrack(this.sessionId, this.track, summary);
  }
  private nextFrameForWritten: number | null = null;
  private summaryFor(endFrame: number): RecordingTrackSummary {
    if (!this.rate || this.firstFrame === null || !this.writer) throw new Error('Brak częstotliwości ścieżki nagrania.');
    this.nextFrameForWritten = endFrame;
    return { rate: this.rate, samples: this.writer.samplesWritten, firstFrame: this.firstFrame, lastFrame: endFrame };
  }
}

class RecordingSessionImpl implements RecordingSession {
  readonly id = crypto.randomUUID();
  private currentStatus: RecordingSession['status'] = 'active';
  private readonly rx: TrackRecorder;
  private readonly tx: TrackRecorder;
  private readonly maxBytes: number;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private finishing: Promise<RecordingSummary | null> | null = null;
  private releaseLock: (() => void) | null = null;
  constructor(private readonly store: RecordingStore, private readonly options: RecordingOptions) {
    this.maxBytes = options.maxBytes ?? RECORDING_LIMITS.maxArchiveBytes;
    this.rx = new TrackRecorder(this.id, 'rx', store, this.maxBytes);
    this.tx = new TrackRecorder(this.id, 'tx', store, this.maxBytes);
  }
  get status(): RecordingSession['status'] { return this.currentStatus; }
  async initialize(): Promise<void> {
    this.releaseLock = await acquireArchiveLock();
    try {
      await this.store.create({ id: this.id, qsoId: this.options.qsoId, createdAt: Date.now(), updatedAt: Date.now(), status: 'active', bytes: 0, tracks: {} });
      this.heartbeat = setInterval(() => { void this.store.update(this.id, {}).catch(() => undefined); }, 5000);
    }
    catch (error) { this.releaseActiveLock(); throw error; }
  }
  appendRxBlock(block: RxPcmBlock): Promise<void> { return this.append(this.rx, block); }
  appendTxBlock(block: RxPcmBlock): Promise<void> { return this.append(this.tx, block); }
  private async append(track: TrackRecorder, block: RxPcmBlock): Promise<void> {
    if (this.currentStatus !== 'active') throw new Error('Nagranie nie jest aktywne.');
    try { await track.append(block); } catch (error) { await this.fail(error instanceof Error ? error.message : 'Zapis nagrania nie powiódł się.'); throw error; }
  }
  stop(): Promise<RecordingSummary | null> {
    if (this.finishing) return this.finishing;
    if (this.currentStatus === 'incomplete') return this.store.list().then(items => items.find(item => item.id === this.id) ?? null);
    if (this.currentStatus === 'complete') return Promise.resolve(null);
    this.currentStatus = 'stopping'; if (this.heartbeat !== null) clearInterval(this.heartbeat);
    this.finishing = this.finish(); return this.finishing;
  }
  async fail(reason: string): Promise<RecordingSummary> {
    if (!this.finishing && this.currentStatus === 'active') {
      this.currentStatus = 'stopping';
      if (this.heartbeat !== null) clearInterval(this.heartbeat);
      this.finishing = this.markIncomplete(reason);
    }
    const summary = await this.finishing?.catch(() => undefined) ??
      (await this.store.list()).find(item => item.id === this.id && item.status !== 'active');
    if (!summary) throw new Error('Nie można potwierdzić zapisania przerwanego nagrania.');
    return summary;
  }
  private async markIncomplete(reason: string): Promise<RecordingSummary> {
    try {
      await Promise.allSettled([this.rx.finish(), this.tx.finish()]);
      const summary = await this.store.update(this.id, { status: 'incomplete', error: reason.slice(0, 500), tracks: this.trackSummaries() });
      this.currentStatus = 'incomplete';
      return summary;
    } finally { this.releaseActiveLock(); }
  }
  private async finish(): Promise<RecordingSummary | null> {
    try {
      await Promise.all([this.rx.finish(), this.tx.finish()]);
      if (!this.rx.hasSamples && !this.tx.hasSamples) { await this.store.delete(this.id); this.currentStatus = 'complete'; return null; }
      const summary = await this.store.update(this.id, { status: 'complete', error: undefined, tracks: this.trackSummaries() });
      this.currentStatus = 'complete'; return summary;
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Finalizacja nagrania nie powiodła się.';
      const summary = await this.store.update(this.id, { status: 'incomplete', error: reason.slice(0, 500), tracks: this.trackSummaries() });
      this.currentStatus = 'incomplete'; throw Object.assign(new Error(reason), { recording: summary });
    } finally { this.releaseActiveLock(); }
  }
  private trackSummaries(): Partial<Record<RecordingTrackName, RecordingTrackSummary>> {
    const result: Partial<Record<RecordingTrackName, RecordingTrackSummary>> = {};
    for (const [name, track] of [['rx', this.rx], ['tx', this.tx]] as const) { const summary = track.summary(); if (summary) result[name] = summary; }
    return result;
  }
  private releaseActiveLock(): void { if (this.heartbeat !== null) clearInterval(this.heartbeat); this.heartbeat = null; this.releaseLock?.(); this.releaseLock = null; }
}

async function acquireArchiveLock(): Promise<(() => void) | null> {
  if (typeof navigator === 'undefined' || !navigator.locks) return null;
  let release!: () => void; let acquired!: (value: boolean) => void;
  let rejectRequest!: (reason: unknown) => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const ready = new Promise<boolean>((resolve, reject) => { acquired = resolve; rejectRequest = reject; });
  void navigator.locks.request(ARCHIVE_LOCK, { ifAvailable: true }, async lock => {
    if (!lock) { acquired(false); return; }
    acquired(true); await held;
  }).catch(rejectRequest);
  if (!await ready) throw new Error('Nagrywanie jest już aktywne w innej karcie.');
  return release;
}

export async function startRecording(options: RecordingOptions = {}, store: RecordingStore = browserRecordingStore()): Promise<RecordingSession> {
  const maxBytes = options.maxBytes ?? RECORDING_LIMITS.maxArchiveBytes;
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1024 || maxBytes > RECORDING_LIMITS.maxArchiveBytes) throw new Error('Niepoprawny limit archiwum nagrania.');
  const session = new RecordingSessionImpl(store, { ...options, maxBytes });
  await session.initialize(); return session;
}

export async function listRecordings(store: RecordingStore = browserRecordingStore()): Promise<RecordingSummary[]> { return store.list(); }
export async function associateRecording(id: string, qsoId: string | undefined, store: RecordingStore = browserRecordingStore()): Promise<RecordingSummary> {
  const record = (await store.list()).find(item => item.id === id);
  if (!record) throw new Error('Nagranie nie istnieje w lokalnym archiwum.');
  if (record.status === 'active') throw new Error('Powiązanie QSO można zmienić po zakończeniu nagrania.');
  return store.update(id, { qsoId: qsoId || undefined });
}
export async function deleteRecording(id: string, store: RecordingStore = browserRecordingStore()): Promise<void> { await store.delete(id); }
export async function readRecordingTrack(id: string, track: RecordingTrackName, store: RecordingStore = browserRecordingStore()): Promise<Blob | null> {
  const chunks = await store.readChunks(id, track);
  if (!chunks.length || chunks[0]!.bytes.byteLength !== 44) return null;
  const record = (await store.list()).find(item => item.id === id); const info = record?.tracks[track];
  if (!info) return null;
  const dataBytes = chunks.slice(1).reduce((total, chunk) => total + chunk.bytes.byteLength, 0);
  if (!dataBytes) return null;
  const header = createPcmWavHeader(info.rate, dataBytes);
  return new Blob([copyBytes(header), ...chunks.slice(1).map(chunk => copyBytes(chunk.bytes))], { type: 'audio/wav' });
}

export async function recoverRecordings(store: RecordingStore = browserRecordingStore()): Promise<RecordingSummary[]> {
  const recover = async (allowFresh: boolean) => {
    const records = await store.list();
    for (const record of records) {
      if (record.status !== 'active' || (!allowFresh && Date.now() - record.updatedAt < RECOVERY_GRACE_MS)) continue;
      const recoveredTracks: Partial<Record<RecordingTrackName, RecordingTrackSummary>> = {};
      for (const track of tracks) {
        const chunks = await store.readChunks(record.id, track); const info = record.tracks[track];
        if (!info || chunks[0]?.bytes.byteLength !== 44) continue;
        const dataBytes = chunks.slice(1).reduce((total, chunk) => total + chunk.bytes.byteLength, 0);
        if (!dataBytes || dataBytes % 2 || dataBytes > 0xffff_ffff - 36) continue;
        await store.patchChunk(record.id, track, 0, createPcmWavHeader(info.rate, dataBytes));
        recoveredTracks[track] = { ...info, samples: dataBytes / 2, lastFrame: info.firstFrame + dataBytes / 2 };
      }
      await store.update(record.id, { status: 'incomplete', error: 'Nagranie zostało odzyskane po przerwaniu strony.', tracks: recoveredTracks });
    }
    return store.list();
  };
  if (typeof navigator === 'undefined' || !navigator.locks) return recover(false);
  let result: RecordingSummary[] = [];
  await navigator.locks.request(ARCHIVE_LOCK, { ifAvailable: true }, async lock => { if (lock) result = await recover(true); else result = await store.list(); });
  return result;
}
