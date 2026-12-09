import type { SerialPortLike } from './window-broker';

export interface CatCandidate { readonly baudRate: number; readonly flowControl: 'none' | 'hardware' }
export interface DetectCatOptions {
  signal?: AbortSignal;
  onAttempt?: (candidate: CatCandidate) => void;
  timeoutMs?: number;
}
export class CatDetectionError extends Error {
  constructor(readonly code: 'busy' | 'aborted' | 'timeout' | 'open-failed' | 'unavailable' |
    'write-failed' | 'close-unconfirmed' | 'not-found' | 'wrong-model' | 'invalid-options',
    readonly fatal = true, options?: ErrorOptions) {
    super({ busy: 'Port jest nadal zajęty przez połączenie lub sprzątanie poprzedniej próby.',
      aborted: 'Wykrywanie CAT anulowane.', timeout: 'Próba CAT przekroczyła limit czasu.',
      'open-failed': 'Nie udało się otworzyć wybranego portu CAT.', unavailable: 'Wybrany port jest niedostępny. Zamknij inne programy używające radia.',
      'write-failed': 'Nie udało się wysłać zapytania identyfikacyjnego CAT.',
      'close-unconfirmed': 'Nie potwierdzono zamknięcia portu po próbie CAT. Nie otwieraj go ponownie.',
      'not-found': 'Nie otrzymano poprawnej identyfikacji FT-991A dla obsługiwanych profili.',
      'wrong-model': 'Wybrany port odpowiada jako inne radio niż FT-991A.',
      'invalid-options': 'Nieprawidłowy limit czasu wykrywania CAT.' }[code], options);
  }
}

const ownership = new WeakMap<SerialPortLike, { uncertain: boolean }>();
const rates = [38400, 19200, 9600, 4800] as const;
const candidates: readonly CatCandidate[] = Object.freeze((['none', 'hardware'] as const)
  .flatMap(flowControl => rates.map(baudRate => Object.freeze({ baudRate, flowControl }))));
const ID_BYTES = Uint8Array.of(73, 68, 59);

function abortError(signal?: AbortSignal): CatDetectionError {
  return new CatDetectionError('aborted', true, { cause: signal?.reason });
}

function attemptControl(signal: AbortSignal | undefined, timeoutMs: number) {
  let reason: CatDetectionError | undefined;
  let cancel!: (error: CatDetectionError) => void;
  const cancelled = new Promise<never>((_resolve, reject) => { cancel = reject; });
  // A cancellation can happen while native open/write owns the port.
  void cancelled.catch(() => undefined);
  const stop = (error: CatDetectionError) => { if (!reason) { reason = error; cancel(error); } };
  const onAbort = () => stop(abortError(signal));
  const timer = setTimeout(() => stop(new CatDetectionError('timeout', false)), timeoutMs);
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) onAbort();
  return {
    cancelled,
    check() { if (reason) throw reason; },
    // Web Serial cannot cancel port.open or an already submitted write. The
    // deadline stops probing, but ownership remains until native IO settles.
    async native<T>(operation: Promise<T>): Promise<T> {
      try {
        const value = await Promise.race([operation, cancelled]);
        if (reason) throw reason;
        return value;
      } catch (error) {
        if (reason) {
          let cause: unknown;
          await operation.catch(value => { cause = value; });
          throw new CatDetectionError(reason.code, true, { cause: cause ?? reason.cause });
        }
        throw error;
      }
    },
    dispose() { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); }
  };
}

async function readIdentity(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
  let frame: number[] = [];
  let received = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) throw new CatDetectionError('not-found', false);
    if (!(value instanceof Uint8Array) || value.length + received > 256) throw new CatDetectionError('not-found', false);
    received += value.length;
    for (const byte of value) {
      if (byte < 32 || byte > 126 || frame.length >= 64) throw new CatDetectionError('not-found', false);
      frame.push(byte);
      if (byte !== 59) continue;
      const answer = String.fromCharCode(...frame);
      if (answer === 'ID0670;') return;
      if (/^ID[0-9]{4};$/.test(answer)) throw new CatDetectionError('wrong-model');
      // Echo or unrelated auto-information is not identity evidence.
      frame = [];
    }
  }
}

async function attempt(port: SerialPortLike, candidate: CatCandidate, options: DetectCatOptions,
  timeoutMs: number, lease: { uncertain: boolean }): Promise<void> {
  const control = attemptControl(options.signal, timeoutMs);
  let opened = false;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let writer: WritableStreamDefaultWriter<Uint8Array> | undefined;
  let writing: Promise<void> | undefined;
  let reading: Promise<void> | undefined;
  let phase: 'open' | 'write' | 'read' = 'open';
  try {
    control.check();
    const opening = Promise.resolve().then(async () => {
      control.check();
      await port.open({ ...candidate, dataBits: 8, stopBits: 2, parity: 'none' });
      opened = true;
    });
    await control.native(opening);
    control.check();
    if (!port.readable || !port.writable) throw new CatDetectionError('open-failed', false);
    reader = port.readable.getReader();
    writer = port.writable.getWriter();
    reading = readIdentity(reader);
    void reading.catch(() => undefined);
    phase = 'write';
    control.check();
    writing = writer.write(ID_BYTES.slice());
    await control.native(writing);
    phase = 'read';
    control.check();
    await Promise.race([reading, control.cancelled]);
    control.check();
  } catch (error) {
    if (error instanceof CatDetectionError) throw error;
    if (phase === 'open') {
      const name = error instanceof Error ? error.name : '';
      if (['NetworkError', 'InvalidStateError', 'SecurityError', 'NotFoundError', 'TypeError'].includes(name)) {
        throw new CatDetectionError('unavailable', true, { cause: error });
      }
      throw new CatDetectionError('open-failed', false, { cause: error });
    }
    throw new CatDetectionError(phase === 'write' ? 'write-failed' : 'not-found', phase === 'write', { cause: error });
  } finally {
    control.dispose();
    const failures: unknown[] = [];
    // A stream already errored by UART framing can reject cancel. Releasing
    // its captured lock and confirming port.close still proves ownership ended.
    if (reader) { try { await reader.cancel(); } catch { /* Physical close below is authoritative. */ } }
    if (writing) await writing.catch(() => undefined);
    if (reading) await reading.catch(() => undefined);
    for (const handle of [reader, writer]) {
      try { handle?.releaseLock(); } catch (error) { failures.push(error); }
    }
    if (opened || port.readable !== null || port.writable !== null) {
      try { await port.close(); } catch (error) { failures.push(error); }
    }
    if (failures.length) {
      lease.uncertain = true;
      throw new CatDetectionError('close-unconfirmed', true, {
        cause: failures.length === 1 ? failures[0] : new AggregateError(failures, 'CAT cleanup failed')
      });
    }
  }
}

/**
 * Probe one already-selected, closed Enhanced CAT port. No chooser, port scan,
 * signal setter or command other than ID; exists here. Caller must confirm the
 * Enhanced role before invoking: hardware flow can control its RTS handshake.
 * Success means the tested communication profile worked; it does not infer the
 * radio's EX033 setting or grant H00/H04/TX acceptance. The port is closed before
 * returning, ready for the session's separate normal identity handshake.
 */
export async function detectCatProfile(port: SerialPortLike, options: DetectCatOptions = {}): Promise<CatCandidate> {
  if (options.signal?.aborted) throw abortError(options.signal);
  const timeoutMs = options.timeoutMs ?? 1000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 10000) throw new CatDetectionError('invalid-options');
  if (ownership.has(port) || port.readable !== null || port.writable !== null) throw new CatDetectionError('busy');
  const lease = { uncertain: false };
  ownership.set(port, lease);
  let firstOpenFailure: CatDetectionError | undefined;
  let openedAny = false;
  try {
    for (const candidate of candidates) {
      if (options.signal?.aborted) throw abortError(options.signal);
      try { options.onAttempt?.(candidate); } catch { /* Reporting cannot own the port. */ }
      if (options.signal?.aborted) throw abortError(options.signal);
      try {
        await attempt(port, candidate, options, timeoutMs, lease);
        if (options.signal?.aborted) throw abortError(options.signal);
        return candidate;
      } catch (error) {
        if (options.signal?.aborted && !(error instanceof CatDetectionError && error.code === 'close-unconfirmed')) throw abortError(options.signal);
        if (!(error instanceof CatDetectionError) || error.fatal) throw error;
        if (error.code === 'open-failed') firstOpenFailure ??= error;
        else openedAny = true;
      }
    }
    if (!openedAny && firstOpenFailure) throw new CatDetectionError('open-failed', true, { cause: firstOpenFailure.cause });
    throw new CatDetectionError('not-found', true, { cause: firstOpenFailure?.cause });
  } finally {
    // Unconfirmed cleanup poisons this selected port object until the caller
    // discards it; a second helper cannot silently acquire another writer.
    if (!lease.uncertain) ownership.delete(port);
  }
}
