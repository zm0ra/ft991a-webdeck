// SPDX-License-Identifier: GPL-3.0-only
import type { RxPcmBlock } from '../../audio/rx-pcm';

export const CW_RX_RATE = 48_000;
export const CW_RX_BLOCK_SAMPLES = 32_768;
export const CW_RX_MAX_OFFLINE_SAMPLES = CW_RX_RATE * 150;
const MAX_WORDS_PER_SESSION = 4096;

export interface CwDecodedWord { text: string; wpm: number; pitch: number; snr?: number }
export interface CwPushResult { words: CwDecodedWord[]; partial: boolean; gap: boolean }
export interface CwDecodeResult { words: CwDecodedWord[]; partial: boolean; samples: number }
interface WorkerMessage { data: unknown }
export interface CwWorkerLike {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: WorkerMessage) => void): void;
  removeEventListener(type: 'message', listener: (event: WorkerMessage) => void): void;
  terminate(): void;
}
interface Session { nextSample: number; expectedFrame: number | null; busy: boolean }
interface Pending { operationId: string; resolve(value: Record<string, unknown>): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }

function browserWorker(): CwWorkerLike {
  if (typeof Worker === 'undefined') throw new Error('Web Worker nie jest dostępny.');
  return new Worker(new URL('../../../workers/modem.worker.ts', import.meta.url), { type: 'module' });
}

function wordsFrom(value: unknown): CwDecodedWord[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 256) throw new Error('Niepoprawna odpowiedź dekodera CW.');
  return value.map(item => {
    if (!item || typeof item !== 'object') throw new Error('Niepoprawna odpowiedź dekodera CW.');
    const word = item as Record<string, unknown>;
    if (typeof word.text !== 'string' || word.text.length < 1 || word.text.length > 1024 || !Number.isFinite(word.wpm) || !Number.isFinite(word.pitch)) {
      throw new Error('Niepoprawna odpowiedź dekodera CW.');
    }
    return { text: word.text, wpm: word.wpm as number, pitch: word.pitch as number, ...(typeof word.snr === 'number' && Number.isFinite(word.snr) ? {snr:word.snr} : {}) };
  });
}

/** CW RX only. It feeds the existing Go decoder and has no CAT, PTT or media API. */
export class CwRxWorkerClient {
  private readonly epoch = `cw-${crypto.randomUUID()}`;
  private sequence = 0;
  private operationSequence = 0;
  private readonly pending = new Map<string, Pending>();
  private readonly sessions = new Map<string, Session>();
  private initialized: Promise<void> | null = null;
  private closed = false;
  private readonly onMessage = (event: WorkerMessage) => this.receive(event.data);

  constructor(private readonly worker: CwWorkerLike = browserWorker()) { worker.addEventListener('message', this.onMessage); }

  private receive(value: unknown): void {
    if (!value || typeof value !== 'object') return;
    const result = value as Record<string, unknown>;
    if (result.abiVersion !== 1 || result.epoch !== this.epoch || result.generation !== 1 || typeof result.requestId !== 'string') return;
    const pending = this.pending.get(result.requestId);
    if (!pending || pending.operationId !== result.operationId) return;
    this.pending.delete(result.requestId); clearTimeout(pending.timer);
    if (result.ok !== true) {
      const error = result.error as { message?: unknown } | undefined;
      pending.reject(new Error(typeof error?.message === 'string' ? error.message : 'Modem CW odrzucił operację.'));
      return;
    }
    pending.resolve(result);
  }

  private request(action: 'reset' | 'start' | 'push' | 'finish' | 'cancel', operationId: string, fields: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    if (this.closed) return Promise.reject(new Error('Worker CW jest zamknięty.'));
    if (this.pending.size >= 2) return Promise.reject(new Error('Worker CW jest zajęty.'));
    const requestId = `cw-${++this.sequence}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(requestId); reject(new Error('Worker CW nie odpowiedział w czasie.')); }, 15_000);
      this.pending.set(requestId, { operationId, resolve, reject, timer });
      try {
        this.worker.postMessage({ abiVersion: 1, requestId, operationId, epoch: this.epoch, generation: 1, mode: 'cw', action, rate: CW_RX_RATE, ...fields });
      } catch (error) {
        clearTimeout(timer); this.pending.delete(requestId);
        reject(error instanceof Error ? error : new Error('Nie udało się wysłać danych do Workera CW.'));
      }
    });
  }

  private async ensureInitialized(): Promise<void> {
    this.initialized ??= this.request('reset', 'context').then(result => {
      if (result.status !== 'reset') throw new Error('Nie udało się zainicjować modemu CW.');
    });
    await this.initialized;
  }

  async startSession(cwPitch = 0, cwMaxHz = cwPitch > 2500 ? 4000 : 2500): Promise<string> {
    await this.ensureInitialized();
    const operationId = `cw-rx-${++this.operationSequence}`;
    const result = await this.request('start', operationId, {cwPitch,cwMaxHz});
    if (result.status !== 'started') throw new Error('Nie udało się uruchomić dekodera CW.');
    this.sessions.set(operationId, { nextSample: 0, expectedFrame: null, busy: false });
    return operationId;
  }

  async pushBlock(operationId: string, block: RxPcmBlock): Promise<CwPushResult> {
    const session = this.sessions.get(operationId);
    if (!session) throw new Error('Sesja dekodera CW nie jest aktywna.');
    if (session.busy) throw new Error('Próbki CW muszą być przetwarzane kolejno.');
    if (block.rate !== CW_RX_RATE) throw new Error('Dekoder CW obsługuje wyłącznie PCM 48 kHz.');
    if (!(block.pcm instanceof Int16Array) || block.pcm.length < 1 || block.pcm.length > CW_RX_BLOCK_SAMPLES) throw new Error('Blok PCM CW przekracza limit.');
    if (!Number.isSafeInteger(block.frame) || block.frame < 0 || block.frame + block.pcm.length > Number.MAX_SAFE_INTEGER) throw new Error('Niepoprawny indeks próbek CW.');
    if (session.nextSample + block.pcm.length > Number.MAX_SAFE_INTEGER) throw new Error('Indeks próbek CW przekracza limit.');
    const gap = session.expectedFrame !== null && session.expectedFrame !== block.frame;
    session.busy = true;
    try {
      const result = await this.request('push', operationId, { sampleIndex: session.nextSample, gap, pcm: block.pcm });
      if (result.status !== 'buffered' && result.status !== 'decoded') throw new Error('Niepoprawny status odpowiedzi dekodera CW.');
      const words = wordsFrom(result.words);
      if (words.length > MAX_WORDS_PER_SESSION) throw new Error('Przekroczono limit wyników dekodera CW.');
      session.nextSample += block.pcm.length;
      session.expectedFrame = block.frame + block.pcm.length;
      return { words, partial: result.partial === true, gap };
    } finally { session.busy = false; }
  }

  async finishSession(operationId: string): Promise<CwPushResult> {
    const session = this.sessions.get(operationId);
    if (!session || session.busy) throw new Error('Sesja dekodera CW nie jest gotowa do zamknięcia.');
    const result = await this.request('finish', operationId);
    this.sessions.delete(operationId);
    if (result.status !== 'finished' && result.status !== 'decoded') throw new Error('Niepoprawny status końca dekodowania CW.');
    return { words: wordsFrom(result.words), partial: result.partial === true, gap: false };
  }

  async cancelSession(operationId: string): Promise<void> {
    const session = this.sessions.get(operationId);
    if (!session || session.busy) return;
    const result = await this.request('cancel', operationId);
    if (result.status !== 'canceled') throw new Error('Nie udało się anulować sesji CW.');
    this.sessions.delete(operationId);
  }

  async decodeOffline(pcm: Int16Array, onProgress?: (samples: number) => void, cwPitch = 0, cwMaxHz = cwPitch > 2500 ? 4000 : 2500): Promise<CwDecodeResult> {
    if (!(pcm instanceof Int16Array) || pcm.length < 1 || pcm.length > CW_RX_MAX_OFFLINE_SAMPLES) throw new Error('CW WAV musi zawierać od 1 do 150 sekund próbek.');
    const operationId = await this.startSession(cwPitch,cwMaxHz);
    const words: CwDecodedWord[] = [];
    let partial = false;
    try {
      for (let offset = 0; offset < pcm.length; offset += CW_RX_BLOCK_SAMPLES) {
        const block = pcm.subarray(offset, Math.min(offset + CW_RX_BLOCK_SAMPLES, pcm.length));
        const pushed = await this.pushBlock(operationId, { pcm: block, rate: CW_RX_RATE, frame: offset });
        words.push(...pushed.words); partial ||= pushed.partial;
        if (words.length > MAX_WORDS_PER_SESSION) throw new Error('Przekroczono limit wyników dekodera CW.');
        onProgress?.(offset + block.length);
      }
      const final = await this.finishSession(operationId);
      words.push(...final.words); partial ||= final.partial;
      if (words.length > MAX_WORDS_PER_SESSION) throw new Error('Przekroczono limit wyników dekodera CW.');
      return { words, partial, samples: pcm.length };
    } catch (error) {
      await this.cancelSession(operationId).catch(() => undefined);
      throw error;
    }
  }

  dispose(): void {
    if (this.closed) return;
    this.closed = true;
    this.worker.removeEventListener('message', this.onMessage);
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new Error('Dekodowanie CW anulowano.')); }
    this.pending.clear(); this.sessions.clear(); this.worker.terminate();
  }
}
