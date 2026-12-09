export interface WorkerPeer {
  send(message: unknown): void;
  listen(handler: (data: unknown) => void): void;
  close(): void;
}
import { validateSstvImageHeader } from '../features/sstv/image';
import { SSTV_MAX_SAMPLES, SSTV_SAMPLE_RATE } from '../features/sstv/wav';

export const RTTY_TUNE_SAMPLES = 48000 * 3;
export interface RttyTuning {toneHz:number; shiftHz:170|450; baud:45.45|50; reverse:boolean}
export interface RttyRxStatus {offsetHz:number;locked:boolean;accepted:number;rejected:number;markHz:number;reverse:boolean;baud:number;shiftHz:number;lowerDbFS:number;upperDbFS:number;lowerSeen:boolean;upperSeen:boolean}
export interface SstvImageResult { png: Uint8Array; width: number; height: number; samples: number; rate: 48000 }
export interface SstvRxSession {
  push(pcm: Int16Array, sampleIndex: number): Promise<void>;
  finish(): Promise<SstvImageResult | null>;
  cancel(): Promise<void>;
  readonly samples: number;
}

type Pending = {
  operationId: string;
  resolve: (data: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  mode: 'aprs' | 'sstv' | 'rtty';
};

export class ModemClient {
  private sequence = 0;
  private pending = new Map<string, Pending>();
  private initialized: Promise<void> | null = null;
  private closed = false;
  private readonly epoch = `offline-${crypto.randomUUID()}`;

  constructor(private readonly peer: WorkerPeer, private readonly mode: 'aprs' | 'sstv' | 'rtty' = 'aprs') {
    peer.listen(data => this.receive(data));
  }

  private receive(value: unknown): void {
    if (!value || typeof value !== 'object') return;
    const data = value as Record<string, unknown>;
    if (data.abiVersion !== 1 || data.epoch !== this.epoch || data.generation !== 1 || typeof data.requestId !== 'string') return;
    const pending = this.pending.get(data.requestId);
    if (!pending || pending.operationId !== data.operationId || data.mode !== pending.mode) return;
    this.pending.delete(data.requestId);
    clearTimeout(pending.timer);
    if (data.ok !== true) {
      const error = data.error as { message?: string } | undefined;
      pending.reject(new Error(error?.message || 'Modem odrzucił operację.'));
      return;
    }
    pending.resolve(data);
  }

  private request(action: string, operationId: string, fields: Record<string, unknown> = {}, timeoutMs = 15000): Promise<Record<string, unknown>> {
    if (this.closed) return Promise.reject(new Error('Modem jest zamknięty.'));
    if (this.pending.size >= 2) return Promise.reject(new Error('Modem jest zajęty.'));
    const requestId = `request-${++this.sequence}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error('Upłynął czas oczekiwania na modem.'));
      }, timeoutMs);
      this.pending.set(requestId, { operationId, resolve, reject, timer, mode: this.mode });
      try {
        this.peer.send({ abiVersion: 1, requestId, operationId, epoch: this.epoch, generation: 1, mode: this.mode, action, rate: 48000, ...fields });
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(requestId);
        reject(error instanceof Error ? error : new Error('Nie udało się uruchomić modemu.'));
      }
    });
  }

  async encodeAprs(text: string): Promise<{ pcm: Int16Array; rate: number }> {
    if(this.mode!=='aprs') throw new Error('Klient nie obsługuje APRS.');
    return this.encodeText(text);
  }
  async encodeText(text:string,reverse=false):Promise<{pcm:Int16Array;rate:number}> {
    if(this.mode==='sstv') throw new Error('Nieobsługiwany modem tekstowy.');
    const bytes = new TextEncoder().encode(text).length;
    if (bytes === 0 || bytes > 2048) throw new Error('Ramka musi zawierać od 1 do 2048 bajtów.');
    this.initialized ??= this.request('reset', 'context').then(data => {
      if (data.status !== 'reset') throw new Error('Niepoprawna odpowiedź inicjalizacji modemu.');
    });
    await this.initialized;
    const operationId = `preview-${++this.sequence}`;
    const result = await this.request('encode', operationId, { text, reverse });
    if (result.status !== 'encoded' || result.format !== 'pcm-s16le' || result.rate !== 48000 || !(result.pcm instanceof Int16Array) || result.samples !== result.pcm.length || result.pcm.length === 0 || result.pcm.length > 48000 * 60) {
      throw new Error('Modem zwrócił niepoprawne lub nadmierne dane audio.');
    }
    return { pcm: result.pcm, rate: 48000 };
  }

  async tuneRtty(pcm: Int16Array): Promise<RttyTuning | null> {
    if (this.mode !== 'rtty' || pcm.length !== RTTY_TUNE_SAMPLES) throw new Error('Analiza wymaga 3 sekund audio RX.');
    this.initialized ??= this.request('reset', 'context').then(data => {
      if (data.status !== 'reset') throw new Error('Niepoprawna odpowiedź inicjalizacji modemu.');
    });
    await this.initialized;
    const bytes = new Uint8Array(pcm.length * 2);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < pcm.length; i++) view.setInt16(i * 2, pcm[i], true);
    const result = await this.request('tune', `tune-${++this.sequence}`, { bytes });
    if (result.status !== 'tuned') throw new Error('Niepoprawna odpowiedź strojenia RTTY.');
    if (result.rttyTuning === undefined) return null;
    const tuning = result.rttyTuning as RttyTuning;
    if (!tuning || !Number.isInteger(tuning.toneHz) || tuning.toneHz < 600 || tuning.toneHz > 3000 ||
        typeof tuning.reverse !== 'boolean' || !((tuning.baud === 45.45 && tuning.shiftHz === 170) ||
        (tuning.baud === 50 && tuning.shiftHz === 450))) throw new Error('Niepoprawna sugestia strojenia RTTY.');
    return tuning;
  }

  async startAprsRx() {
    if(this.mode!=='aprs') throw new Error('Klient nie obsługuje APRS.');
    return this.startTextRx();
  }
  async startTextRx(reverse=false,options?:{toneHz?:number;baud?:45.45|50;shiftHz?:170|450;onRttyStatus?:(value:RttyRxStatus)=>void}) {
    if(this.mode==='sstv') throw new Error('Nieobsługiwany modem tekstowy.');
    this.initialized ??= this.request('reset','context').then(r=>{
      if(r.status !== 'reset') throw new Error('Nie udało się przygotować odbiornika APRS.');
    });
    await this.initialized;
    const id = `aprs-rx-${++this.sequence}`;
    const toneHz=options?.toneHz??2125,baud=options?.baud??45.45,shiftHz=options?.shiftHz??170;
    if(this.mode==='rtty' && (!Number.isInteger(toneHz)||toneHz<600||toneHz>3000))throw Error('Dolny ton RTTY musi mieścić się w zakresie 600-3000 Hz.');
    if(this.mode==='rtty' && !((baud===45.45&&shiftHz===170)||(baud===50&&shiftHz===450)))throw Error('Nieobsługiwany profil odbioru RTTY.');
    const start = await this.request('start',id,{reverse,...(this.mode==='rtty'?{rttyTone:toneHz,rttyBaud:baud,rttyShift:shiftHz}:{})});
    if(start.status !== 'started') throw new Error('Nie udało się otworzyć odbiornika APRS.');
    let next=0;
    return async (pcm:Int16Array):Promise<string[]>=>{
      const r=await this.request('push',id,{sampleIndex:next,pcm});
      if(r.status!=='decoded' && r.status!=='buffered') throw new Error('Niepoprawna odpowiedź odbiornika APRS.');
      next+=pcm.length;
      if(this.mode==='rtty'){
        const signal=r.rttyStatus as RttyRxStatus|undefined;
        if(!signal || typeof signal.locked!=='boolean'||typeof signal.reverse!=='boolean'||signal.baud!==baud||signal.shiftHz!==shiftHz||signal.markHz!==toneHz||signal.reverse!==reverse||!Number.isFinite(signal.markHz)||![signal.accepted,signal.rejected].every(v=>Number.isSafeInteger(v)&&v>=0))throw Error('Brak wiarygodnego stanu dekodera RTTY.');
        options?.onRttyStatus?.(signal);
      }
      if(r.texts===undefined) return [];
      if(!Array.isArray(r.texts) || !r.texts.every(t=>typeof t==='string' && t.length<=8192)) throw new Error('Błędne ramki APRS.');
      return r.texts as string[];
    };
  }

  async decodeAprs(pcm: Int16Array): Promise<string[]> {
    if (this.mode !== 'aprs') throw new Error('Klient nie obsługuje APRS.');
    if (!(pcm instanceof Int16Array) || pcm.length < 1 || pcm.length > 48000 * 150) throw new Error('PCM APRS musi zawierać od 1 do 150 sekund próbek.');
    this.initialized ??= this.request('reset', 'context').then(data => {
      if (data.status !== 'reset') throw new Error('Niepoprawna odpowiedź inicjalizacji modemu.');
    });
    await this.initialized;
    const operationId = `decode-${++this.sequence}`;
    const start = await this.request('start', operationId);
    if (start.status !== 'started') throw new Error('Modem nie uruchomił dekodera APRS.');
    const frames: string[] = [];
    try {
      for (let sampleIndex = 0; sampleIndex < pcm.length; sampleIndex += 32768) {
        const block = pcm.subarray(sampleIndex, Math.min(sampleIndex + 32768, pcm.length));
        const result = await this.request('push', operationId, { sampleIndex, pcm: block });
        if (result.status !== 'buffered' && result.status !== 'decoded') throw new Error('Niepoprawna odpowiedź dekodera APRS.');
        if (Array.isArray(result.texts)) {
          for (const frame of result.texts) {
            if (typeof frame !== 'string' || frame.length > 8192) throw new Error('Dekoder APRS zwrócił niepoprawną ramkę.');
            frames.push(frame);
          }
        }
      }
      const finish = await this.request('finish', operationId);
      if (finish.status !== 'finished' && finish.status !== 'decoded') throw new Error('Niepoprawna odpowiedź końca dekodowania APRS.');
      if (Array.isArray(finish.texts)) {
        for (const frame of finish.texts) {
          if (typeof frame !== 'string' || frame.length > 8192) throw new Error('Dekoder APRS zwrócił niepoprawną ramkę.');
          frames.push(frame);
        }
      }
      return frames;
    } catch (error) {
      if (!this.closed) void this.request('cancel', operationId).catch(() => undefined);
      throw error;
    }
  }

  async encodeSstv(png: Uint8Array, mode: 'Martin M1' | 'Scottie S1'): Promise<{ pcm: Int16Array; rate: number }> {
    if (this.mode !== 'sstv') throw new Error('Klient nie obsługuje SSTV.');
    if (!(png instanceof Uint8Array) || png.byteLength < 1 || png.byteLength > 8 * 1024 * 1024) throw new Error('PNG przekracza limit 8 MiB.');
    this.initialized ??= this.request('reset', 'context').then(data => {
      if (data.status !== 'reset') throw new Error('Niepoprawna odpowiedź inicjalizacji modemu.');
    });
    await this.initialized;
    const result = await this.request('encode', `sstv-${++this.sequence}`, { sstvMode: mode, bytes: png });
    if (result.status !== 'encoded' || result.format !== 'pcm-s16le' || result.rate !== 48000 || !(result.pcm instanceof Int16Array) || result.samples !== result.pcm.length || result.pcm.length === 0 || result.pcm.length > 48000 * 150) {
      throw new Error('Modem zwrócił niepoprawne lub nadmierne dane SSTV.');
    }
    return { pcm: result.pcm, rate: 48000 };
  }

  async startSstvRx(): Promise<SstvRxSession> {
    if (this.mode !== 'sstv') throw new Error('Klient nie obsługuje SSTV.');
    this.initialized ??= this.request('reset', 'context').then(data => {
      if (data.status !== 'reset') throw new Error('Niepoprawna odpowiedź inicjalizacji modemu.');
    });
    await this.initialized;
    const operationId = `sstv-rx-${++this.sequence}`;
    const started = await this.request('start', operationId);
    if (started.status !== 'started') throw new Error('Modem nie uruchomił dekodera SSTV.');
    let nextSample = 0;
    let busy = false;
    let ended = false;
    const ensureOpen = () => { if (ended || this.closed) throw new Error('Sesja dekodera SSTV jest zamknięta.'); };
    return {
      get samples() { return nextSample; },
      push: async (pcm, sampleIndex) => {
        ensureOpen();
        if (busy) throw new Error('Dekoder SSTV przyjmuje jeden blok naraz.');
        if (!(pcm instanceof Int16Array) || pcm.length < 1 || pcm.length > 32768) throw new Error('Blok SSTV musi zawierać od 1 do 32768 próbek.');
        if (!Number.isSafeInteger(sampleIndex) || sampleIndex !== nextSample) throw new Error('SSTV PCM ma lukę lub próbkę poza kolejnością.');
        if (nextSample + pcm.length > SSTV_MAX_SAMPLES) throw new Error('Odbiór SSTV przekracza limit 150 sekund.');
        busy = true;
        try {
          const result = await this.request('push', operationId, { sampleIndex, pcm });
          if (result.status !== 'buffered' && result.status !== 'decoded') throw new Error('Niepoprawna odpowiedź bloku dekodera SSTV.');
          nextSample += pcm.length;
        } finally { busy = false; }
      },
      finish: async () => {
        ensureOpen();
        if (busy) throw new Error('Zaczekaj na zapis bieżącego bloku SSTV.');
        busy = true;
        try {
          const result = await this.request('finish', operationId, {}, 120000);
          if (result.status === 'no-signal') { ended = true; return null; }
          if (result.status !== 'decoded' || result.format !== 'png' || result.rate !== SSTV_SAMPLE_RATE || !(result.bytes instanceof Uint8Array) || !Number.isSafeInteger(result.width) || !Number.isSafeInteger(result.height)) throw new Error('Niepoprawny wynik dekodera SSTV.');
          const dimensions = validateSstvImageHeader(result.bytes);
          if (result.bytes[0] !== 0x89 || result.bytes[1] !== 0x50 || dimensions.width !== result.width || dimensions.height !== result.height) throw new Error('Dekoder SSTV zwrócił niespójny obraz PNG.');
          ended = true;
          return { png: result.bytes, width: dimensions.width, height: dimensions.height, samples: nextSample, rate: SSTV_SAMPLE_RATE };
        } finally { busy = false; }
      },
      cancel: async () => {
        if (ended || this.closed) return;
        ended = true;
        await this.request('cancel', operationId);
      }
    };
  }

  async decodeSstv(pcm: Int16Array): Promise<SstvImageResult | null> {
    if (!(pcm instanceof Int16Array) || pcm.length < 1 || pcm.length > SSTV_MAX_SAMPLES) throw new Error('PCM SSTV musi zawierać od 1 do 150 sekund próbek.');
    const session = await this.startSstvRx();
    try {
      for (let sampleIndex = 0; sampleIndex < pcm.length; sampleIndex += 32768) {
        await session.push(pcm.subarray(sampleIndex, Math.min(sampleIndex + 32768, pcm.length)), sampleIndex);
      }
      return await session.finish();
    } catch (error) {
      await session.cancel().catch(() => undefined);
      throw error;
    }
  }

  dispose(): void {
    if (this.closed) return;
    this.closed = true;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('Operacja modemu została anulowana.'));
    }
    this.pending.clear();
    this.peer.close();
  }
}

export function createBrowserModem(mode: 'aprs' | 'sstv' | 'rtty' = 'aprs'): ModemClient {
  const worker = new Worker(new URL('../../workers/modem.worker.ts', import.meta.url), { type: 'module' });
  return new ModemClient({
    send: message => worker.postMessage(message),
    listen: handler => worker.addEventListener('message', event => handler(event.data)),
    close: () => worker.terminate()
  }, mode);
}

export function pcmToWav(pcm: Int16Array, rate: number, maxSeconds = 60): Uint8Array<ArrayBuffer> {
  if (!Number.isInteger(rate) || rate < 8000 || rate > 192000 || !Number.isInteger(maxSeconds) || maxSeconds < 1 || maxSeconds > 150 || pcm.length > rate * maxSeconds) throw new Error('Niepoprawny rozmiar lub częstotliwość próbek WAV.');
  const buffer = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(buffer);
  const tag = (at: number, text: string) => { for (let i = 0; i < text.length; i++) view.setUint8(at + i, text.charCodeAt(i)); };
  tag(0, 'RIFF'); view.setUint32(4, buffer.byteLength - 8, true); tag(8, 'WAVE'); tag(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  tag(36, 'data'); view.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) view.setInt16(44 + i * 2, pcm[i], true);
  return new Uint8Array(buffer);
}
