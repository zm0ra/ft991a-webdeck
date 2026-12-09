import type { MemoryChannel } from '../../cat/memory-codec';

export type MemoryScanFilter = 'ALL' | '2M' | '70CM' | 'HF' | 'PMS';
export type MemoryScanPhase = 'stopped' | 'scanning' | 'holding' | 'error';
export interface MemoryScanParams {
  filter: MemoryScanFilter;
  dwellMs: number;
  resumeMs: number;
  threshold: number;
  stopMode: 'Carrier' | 'Timed';
  priorityChannel: number;
  direction: 1 | -1;
}
export interface MemoryScanState {
  phase: MemoryScanPhase;
  channel?: number;
  frequencyHz?: number;
  signal?: number;
  error?: string;
}
export interface MemoryScanIO {
  recall: (channel: number) => Promise<void>;
  readSignal: () => Promise<number | null>;
  available: (expectedChannel?: number) => boolean;
  onState: (state: MemoryScanState) => void;
  delay?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export function selectMemoryScanChannels(channels: readonly MemoryChannel[], filter: MemoryScanFilter): MemoryChannel[] {
  return channels.filter(channel => {
    if (channel.status !== 'read' || !Number.isInteger(channel.number) || channel.number < 1 || channel.number > 99 ||
      !Number.isFinite(channel.frequencyHz) || channel.frequencyHz! <= 0) return false;
    const hz = channel.frequencyHz!;
    if (filter === '2M') return hz >= 144e6 && hz < 148e6;
    if (filter === '70CM') return hz >= 420e6 && hz < 450e6;
    if (filter === 'HF') return hz < 30e6;
    if (filter === 'PMS') return false;
    return true;
  }).sort((a, b) => a.number - b.number);
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new Error('Scan stopped')); return; }
    const abort = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); reject(new Error('Scan stopped')); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
}

function validate(channels: readonly MemoryChannel[], params: MemoryScanParams): void {
  if (params.filter === 'PMS') throw new Error('PMS wymaga odczytu granic P-L/P-U z radia, których bieżący profil CAT nie udostępnia.');
  if (!channels.length || !Number.isFinite(params.dwellMs) || params.dwellMs < 100 || params.dwellMs > 60000 ||
    !Number.isFinite(params.resumeMs) || params.resumeMs < 0 || params.resumeMs > 600000 ||
    !Number.isFinite(params.threshold) || params.threshold < 0 || params.threshold > 255 ||
    !['Carrier', 'Timed'].includes(params.stopMode) || ![1, -1].includes(params.direction) ||
    !Number.isInteger(params.priorityChannel) || (params.priorityChannel !== 0 && !channels.some(channel => channel.number === params.priorityChannel))) {
    throw new Error('Wybierz odczytane kanały i poprawny czas, próg, kierunek oraz kanał priorytetowy.');
  }
}

/** Local RX-only memory scanner. Every late CAT reply is drained before a replacement run proceeds. */
export class MemoryScanner {
  state: MemoryScanState = { phase: 'stopped' };
  private generation = 0;
  private abort: AbortController | null = null;
  private task: Promise<void> | null = null;
  private nextIndex = 0;
  private skipped = false;
  private locked = new Set<number>();

  constructor(private readonly io: MemoryScanIO) {}

  stop(): Promise<void> {
    this.generation++;
    this.abort?.abort();
    this.abort = null;
    const pending = this.task;
    this.publish({ phase: 'stopped' });
    return pending ?? Promise.resolve();
  }
  skip(): void { this.skipped = true; }
  lockOut(): void { if (this.state.channel) this.locked.add(this.state.channel); this.skip(); }
  clearLockOuts(): void { this.locked.clear(); }

  private publish(state: MemoryScanState): void { this.state = state; this.io.onState(state); }

  async start(channels: readonly MemoryChannel[], params: MemoryScanParams): Promise<void> {
    validate(channels, params);
    const generation = ++this.generation;
    this.abort?.abort();
    this.abort = null;
    const previous = this.task;
    this.publish({ phase: 'stopped' });
    if (previous) await previous;
    if (generation !== this.generation) return;
    const controller = new AbortController();
    this.abort = controller;
    const task = this.run([...channels], { ...params }, generation, controller.signal);
    this.task = task;
    await task;
    if (this.task === task) this.task = null;
  }

  private async run(channels: MemoryChannel[], params: MemoryScanParams, generation: number, signal: AbortSignal): Promise<void> {
    const current = () => generation === this.generation && !signal.aborted;
    const ready = (expectedChannel?: number) => {
      if (!this.io.available(expectedChannel)) throw new Error('RX, VOX OFF lub bieżący kanał nie są potwierdzone. Skan zatrzymano.');
    };
    const wait = (ms: number) => (this.io.delay ?? delay)(ms, signal);
    try {
      let priorityNext = false;
      while (current()) {
        ready();
        const available = channels.filter(channel => !this.locked.has(channel.number));
        if (!available.length) throw new Error('Wszystkie wybrane kanały są pominięte.');
        const priority = priorityNext && params.priorityChannel ? available.find(channel => channel.number === params.priorityChannel) : undefined;
        const channel = priority ?? available[((this.nextIndex % available.length) + available.length) % available.length];
        if (!priority) this.nextIndex += params.direction;
        priorityNext = !priorityNext;
        this.skipped = false;
        this.publish({ phase: 'scanning', channel: channel.number, frequencyHz: channel.frequencyHz, signal: undefined });
        await this.io.recall(channel.number);
        if (!current()) return;
        ready(channel.number);
        await wait(params.dwellMs);
        if (!current()) return;
        ready(channel.number);
        if (this.skipped) continue;
        let value = await this.io.readSignal();
        if (!current()) return;
        ready(channel.number);
        if (value === null || !Number.isFinite(value)) throw new Error('Brak świeżego odczytu S-metra.');
        if (value > params.threshold) {
          this.publish({ phase: 'holding', channel: channel.number, frequencyHz: channel.frequencyHz, signal: value });
          if (params.stopMode === 'Carrier') {
            while (current() && !this.skipped && value > params.threshold) {
              await wait(250);
              if (!current()) return;
              ready(channel.number);
              value = await this.io.readSignal();
              if (!current()) return;
              ready(channel.number);
              if (value === null || !Number.isFinite(value)) throw new Error('Brak świeżego odczytu S-metra.');
              this.publish(value > params.threshold
                ? { phase: 'holding', channel: channel.number, frequencyHz: channel.frequencyHz, signal: value }
                : { phase: 'scanning', channel: channel.number, frequencyHz: channel.frequencyHz, signal: value });
            }
          }
          if (!current()) return;
          if (!this.skipped && params.resumeMs > 0) await wait(params.resumeMs);
        }
      }
    } catch (error) {
      if (current()) this.publish({ ...this.state, phase: 'error', error: error instanceof Error ? error.message : 'Błąd skanowania pamięci.' });
    }
  }
}
