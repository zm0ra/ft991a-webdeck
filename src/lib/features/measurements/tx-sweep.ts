export interface SweepRadioState {
  epoch: string;
  receivedAtMs: number;
  frequencyHz: number;
  mode: string;
  powerW: number;
  ptt: boolean | null;
  vox: boolean | null;
}
export interface SweepMeterSample {
  epoch: string;
  receivedAtMs: number;
  frequencyHz: number;
  swr: number;
  forwardPowerW: number;
  forwardPowerRawBefore: number;
  forwardPowerRawAfter: number;
  ptt: boolean | null;
}
export interface SweepIo {
  ownsEpoch(epoch: string): boolean;
  observe(): Promise<SweepRadioState>;
  tune(frequencyHz: number, canSubmit: () => boolean): Promise<void>;
  key(canSubmit: () => boolean): Promise<void>;
  readSWR(): Promise<SweepMeterSample>;
  stop(epoch: string): Promise<void>;
}
export interface SweepRequest {
  frequenciesHz: readonly number[];
  allowedRangesHz: readonly (readonly [number, number])[];
  allowedModes: readonly string[];
  maxPowerW: number;
  maxSWR: number;
  maxObservationAgeMs: number;
  maxTxOnMs: number;
  stopTimeoutMs: number;
  signal: AbortSignal;
  continueAtSwrLimit?: boolean;
  allowSinglePoint?: boolean;
  onSample?: (sample: SweepMeterSample) => void;
}
export interface SweepResult { originHz: number; samples: SweepMeterSample[] }

export class SwrLimitExceeded extends Error {
  constructor(sample: SweepMeterSample, limit: number) {
    super(`SWR osiągnął lub przekroczył limit ${limit}: ${sample.swr.toFixed(2)} przy ${(sample.frequencyHz / 1e6).toFixed(6)} MHz.`);
  }
}

function validFrequencies(values: readonly number[], minimum: number): boolean {
  return values.length >= minimum && values.length <= 30 && values.every((hz, index) => Number.isSafeInteger(hz) && hz > 0 && (!index || hz > values[index - 1]!));
}
function abortable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) { void operation.catch(() => undefined); return Promise.reject(new Error('Przemiatanie SWR przerwane.')); }
  return new Promise((resolve, reject) => {
    const abort = () => reject(new Error('Przemiatanie SWR przerwane.'));
    signal.addEventListener('abort', abort, { once: true });
    operation.then(value => { signal.removeEventListener('abort', abort); resolve(value); }, error => { signal.removeEventListener('abort', abort); reject(error); });
  });
}
function timed<T>(operation: Promise<T>, milliseconds: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), milliseconds);
    operation.then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
  });
}

/** One operator-started, bounded measurement series. RF admission and CAT effects are injected. */
export async function runTxSweep(io: SweepIo, request: SweepRequest, now: () => number): Promise<SweepResult> {
  const minimum = request.allowSinglePoint ? 1 : 2;
  if (!validFrequencies(request.frequenciesHz, minimum)) throw new Error(`Wybierz od ${minimum} do 30 rosnących punktów częstotliwości.`);
  if (!Number.isFinite(request.maxPowerW) || request.maxPowerW <= 0 || !Number.isFinite(request.maxSWR) || request.maxSWR <= 1 ||
      !Number.isFinite(request.maxObservationAgeMs) || request.maxObservationAgeMs <= 0 || !Number.isFinite(request.maxTxOnMs) || request.maxTxOnMs <= 0 || request.maxTxOnMs > 15000 ||
      !Number.isFinite(request.stopTimeoutMs) || request.stopTimeoutMs <= 0 || request.stopTimeoutMs > 5000 || !request.allowedModes.length) throw new Error('Nieprawidłowe limity pomiaru SWR.');
  const first = await abortable(io.observe(), request.signal);
  const epoch = first.epoch;
  let latestState = first;
  let lastOwnedFrequency = first.frequencyHz;
  const check = () => {
    if (request.signal.aborted) throw new Error('Przemiatanie SWR przerwane.');
  };
  const current = async (tx: boolean) => {
    check();
    const state = await abortable(io.observe(), request.signal);
    latestState = state;
    if (state.epoch !== epoch || !Number.isFinite(state.receivedAtMs) || now() - state.receivedAtMs > request.maxObservationAgeMs ||
        state.receivedAtMs > now() || !io.ownsEpoch(epoch) || state.ptt !== tx || state.vox !== false || !Number.isFinite(state.powerW) || state.powerW <= 0 || state.powerW > request.maxPowerW || state.mode !== first.mode) {
      throw new Error('Stan radia nie spełnia już warunków SWR.');
    }
    return state;
  };
  const cleanupState = async () => {
    const state = await io.observe();
    latestState = state;
    if (state.epoch !== epoch || !Number.isFinite(state.receivedAtMs) || now() - state.receivedAtMs > request.maxObservationAgeMs ||
        state.receivedAtMs > now() || !io.ownsEpoch(epoch) || state.ptt !== false || state.vox !== false) throw new Error('Nie potwierdzono świeżego RX i VOX OFF po STOP SWR.');
    return state;
  };
  if (!Number.isFinite(first.receivedAtMs) || first.receivedAtMs > now() || now() - first.receivedAtMs > request.maxObservationAgeMs || first.ptt !== false || first.vox !== false ||
      !io.ownsEpoch(epoch) || !request.allowedModes.includes(first.mode) || !Number.isFinite(first.frequencyHz) ||
      !Number.isFinite(first.powerW) || first.powerW <= 0 || first.powerW > request.maxPowerW || !request.allowedRangesHz.some(([low, high]) => Number.isSafeInteger(low) && Number.isSafeInteger(high) && low <= first.frequencyHz && first.frequencyHz <= high) ||
      request.frequenciesHz.some(hz => !request.allowedRangesHz.some(([low, high]) => Number.isSafeInteger(low) && Number.isSafeInteger(high) && low <= hz && hz <= high))) {
    throw new Error('Przemiatanie SWR wymaga świeżego RX, VOX OFF i mocy w limicie.');
  }
  const originHz = first.frequencyHz;
  const samples: SweepMeterSample[] = [];
  let txMayBeActive = false;
  let stopAttempted = false;
  let keyLease:{epoch:string;active:boolean}|null=null;
  let failure: unknown;
  try {
    for (const frequencyHz of request.frequenciesHz) {
      const beforeTune = await current(false);
      if(beforeTune.frequencyHz!==lastOwnedFrequency)throw new Error('Zmieniono częstotliwość poza przemiataną operacją; zachowano ustawienie operatora.');
      if (beforeTune.frequencyHz !== frequencyHz) await io.tune(frequencyHz, () => !request.signal.aborted && !txMayBeActive && io.ownsEpoch(epoch) && latestState.epoch===epoch &&
        latestState.frequencyHz===beforeTune.frequencyHz && latestState.mode===first.mode && latestState.ptt===false && latestState.vox===false && latestState.powerW>0 && latestState.powerW<=request.maxPowerW);
      const tuned = await current(false);
      if (tuned.frequencyHz !== frequencyHz) throw new Error('Radio nie potwierdziło częstotliwości punktu SWR.');
      lastOwnedFrequency=frequencyHz;
      const beforeKey = await current(false);
      if (beforeKey.frequencyHz !== frequencyHz) throw new Error('Częstotliwość zmieniła się przed TX1.');
      txMayBeActive = true;
      stopAttempted = false;
      keyLease={epoch,active:true};
      // performance.now is monotonic, unlike the wall clock used by CAT receipts.
      const txDeadline = performance.now() + request.maxTxOnMs;
      const canKey = () => !request.signal.aborted && io.ownsEpoch(epoch) && latestState.epoch === epoch && latestState.frequencyHz === frequencyHz &&
        performance.now()<=txDeadline && latestState.receivedAtMs <= now() && now()-latestState.receivedAtMs<=request.maxObservationAgeMs && latestState.mode === first.mode && latestState.ptt === false &&
        latestState.vox === false && latestState.powerW > 0 && latestState.powerW <= request.maxPowerW && txMayBeActive && keyLease?.epoch===epoch && keyLease.active;
      await abortable(timed(io.key(canKey), Math.max(1, txDeadline - performance.now()), 'Przekroczono limit TX punktu SWR.'), request.signal);
      const keyed = await abortable(timed(current(true), Math.max(1, txDeadline - performance.now()), 'Przekroczono limit TX punktu SWR.'), request.signal);
      if (keyed.frequencyHz !== frequencyHz) throw new Error('Częstotliwość zmieniła się przed pomiarem SWR.');
      const sample = await abortable(timed(io.readSWR(), Math.max(1, txDeadline - performance.now()), 'Przekroczono limit TX punktu SWR.'), request.signal);
      const afterSample = await abortable(timed(current(true), Math.max(1, txDeadline - performance.now()), 'Przekroczono limit TX punktu SWR.'), request.signal);
      const rawPowerBefore = sample.forwardPowerRawBefore;
      const rawPowerAfter = sample.forwardPowerRawAfter;
      if (!Number.isInteger(rawPowerBefore) || rawPowerBefore <= 0 || !Number.isInteger(rawPowerAfter) || rawPowerAfter <= 0 ||
          Math.abs(rawPowerAfter - rawPowerBefore) > Math.max(1, Math.ceil(rawPowerBefore * 0.2))) {
        throw new Error('Nie potwierdzono stabilnej nośnej: świeże odczyty PO przed i po SWR są zerowe, brakujące lub poza tolerancją 20% (minimum 1 count).');
      }
      if (sample.epoch !== epoch || sample.frequencyHz !== frequencyHz || !Number.isFinite(sample.receivedAtMs) || sample.receivedAtMs < keyed.receivedAtMs ||
          sample.receivedAtMs > now() || now() - sample.receivedAtMs > request.maxObservationAgeMs ||
          sample.ptt !== true || !Number.isFinite(sample.swr) || sample.swr < 1 || !Number.isFinite(sample.forwardPowerW) || sample.forwardPowerW <= 0 || afterSample.frequencyHz !== frequencyHz) {
        throw new Error('Odczyt SWR nie jest świeży ani przypisany do bieżącej częstotliwości.');
      }
      samples.push(sample);
      if(keyLease)keyLease.active=false;
      stopAttempted = true;
      await timed(io.stop(epoch), request.stopTimeoutMs, 'STOP SWR nie odpowiedział na czas.');
      txMayBeActive = false;
      stopAttempted = false;
      keyLease=null;
      await current(false);
      request.onSample?.(sample);
      if (sample.swr >= request.maxSWR && !request.continueAtSwrLimit) throw new SwrLimitExceeded(sample, request.maxSWR);
    }
  } catch (error) {
    failure = request.signal.aborted ? new Error('Przemiatanie SWR przerwane.') : error;
    if (txMayBeActive && !stopAttempted) {
      try {
        if(keyLease)keyLease.active=false;
        if(!io.ownsEpoch(epoch))throw new Error('Połączenie zmieniło epoch.');
        stopAttempted = true;
        await timed(io.stop(epoch), request.stopTimeoutMs, 'STOP SWR nie odpowiedział na czas.');
        txMayBeActive = false;
        stopAttempted = false;
        keyLease=null;
        await cleanupState();
      } catch {
        throw new Error('Niepotwierdzony STOP SWR. Nie wykonano restore częstotliwości.');
      }
    } else if (stopAttempted) {
      throw new Error('Niepotwierdzony STOP SWR. Nie wykonano restore częstotliwości.');
    }
  }
  if (!txMayBeActive) {
    const state = failure === undefined ? await current(false) : await cleanupState();
    if (state.frequencyHz !== originHz) {
      const priorOwnedFrequency=lastOwnedFrequency;
      if(state.frequencyHz!==priorOwnedFrequency || state.mode!==first.mode)throw new Error('Radio zmieniło się poza przemiataną operacją; zachowano ustawienie operatora.');
      await io.tune(originHz, () => !txMayBeActive && io.ownsEpoch(epoch) && latestState.epoch===epoch && latestState.frequencyHz===priorOwnedFrequency && latestState.mode===first.mode && latestState.ptt===false && latestState.vox===false);
      const restored = await cleanupState();
      if (restored.frequencyHz !== originHz) throw new Error('Nie potwierdzono powrotu do częstotliwości początkowej.');
    }
  }
  if (failure !== undefined) throw failure;
  return { originHz, samples };
}
