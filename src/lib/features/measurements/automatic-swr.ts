import { runTxSweep, SwrLimitExceeded, type SweepIo, type SweepRequest } from './tx-sweep';
import { SWR_50W_ADMISSION, SWR_50W_STOP, type SwrPoint, type SwrTrace } from './swr-map';

export interface AutomaticSwrIo {
  sweep: SweepIo;
  prepare(): Promise<() => Promise<void>>;
  setTuner(on: boolean): Promise<void>;
  confirmTuner(on: boolean): Promise<void>;
  tuneAt(hz: number, afterTune: () => Promise<void>): Promise<void>;
  with50W?(measure: () => Promise<void>): Promise<void>;
}

export async function runAutomaticSwr(
  io: AutomaticSwrIo,
  points: readonly SwrPoint[],
  tuneHz: number,
  request: Omit<SweepRequest, 'frequenciesHz' | 'onSample' | 'continueAtSwrLimit' | 'allowSinglePoint'>,
  onSample: (hz: number, trace: SwrTrace, value: number, pointType?: 'grid' | 'planned' | 'pre-tune' | 'tuned') => void,
  now = Date.now,
  onTuneConfirmed?: (hz: number, off: number) => void
): Promise<string | undefined> {
  const allows = (hz: number) => request.allowedRangesHz.some(([low, high]) => low <= hz && hz <= high);
  const frequenciesHz = points.map(point => point.hz).filter(hz => allows(hz) && hz !== tuneHz);
  if (!allows(tuneHz) || points.filter(point => allows(point.hz)).length < 2 || frequenciesHz.length < 1) throw new Error('Profil stanowiska nie dopuszcza środka pasma lub wystarczającej liczby punktów.');
  const checkCancelled = () => {
    if (request.signal.aborted) throw new Error('Pomiar SWR przerwany.');
  };
  checkCancelled();
  const restore = await io.prepare();
  try {
    checkCancelled();
    await io.setTuner(false);
    let belowTune: number | undefined;
    let aboveTune: number | undefined;
    let offAtTune: number | undefined;
    let actualTuneHz = tuneHz;
    let centerTuneReason: string | undefined;
    const atLimit = { off: 0, on: 0 };
    const eligible50: number[] = [];
    const offReadings = new Map<number, number>();
    const measure = (trace: 'off' | 'on', sweepFrequencies = frequenciesHz, pointType: 'grid' | 'planned' | 'pre-tune' | 'tuned' = 'grid') => runTxSweep(io.sweep, {
      ...request, frequenciesHz: sweepFrequencies, allowSinglePoint: true, continueAtSwrLimit: true,
      onSample: sample => {
        if (sample.swr >= request.maxSWR) atLimit[trace]++;
        if (trace === 'off') offReadings.set(sample.frequencyHz, sample.swr);
        if (trace === 'off' && pointType === 'grid') {
          // The native ATU matching range is 3:1. Measuring SWR can go higher.
          if (sample.frequencyHz <= tuneHz) belowTune = sample.swr;
          if (sample.frequencyHz >= tuneHz) aboveTune ??= sample.swr;
        }
        if (trace === 'off' && pointType === 'planned') offAtTune = sample.swr;
        if (trace === 'on' && sample.swr <= SWR_50W_ADMISSION) eligible50.push(sample.frequencyHz);
        onSample(sample.frequencyHz, trace, sample.swr, pointType);
      }
    }, now);
    await measure('off');
    await measure('off', [tuneHz], 'planned');
    checkCancelled();
    const centerCovered = offAtTune !== undefined && offAtTune <= 3 && offAtTune < request.maxSWR &&
      belowTune !== undefined && aboveTune !== undefined &&
      Math.max(belowTune, aboveTune) <= 3 && Math.max(belowTune, aboveTune) < request.maxSWR;
    if (centerCovered) actualTuneHz = tuneHz;
    else {
      const candidates = [...offReadings.entries()]
        .filter(([hz, swr]) => hz !== tuneHz && swr <= 3 && swr < request.maxSWR && allows(hz));
      candidates.sort((a, b) => Math.abs(a[0] - tuneHz) - Math.abs(b[0] - tuneHz) || a[0] - b[0]);
      if (!candidates.length) {
        centerTuneReason = 'Brak punktu OFF do 3:1 w siatce. Wybrano planowany środek do jednej próby TUNE.';
        actualTuneHz = tuneHz;
      } else actualTuneHz = candidates[0]![0];
    }
    if (actualTuneHz !== tuneHz) {
      await measure('off', [actualTuneHz], 'pre-tune');
      const freshOff = offReadings.get(actualTuneHz);
      if (freshOff === undefined || freshOff > 3 || freshOff >= request.maxSWR) {
        centerTuneReason = `Świeży OFF punktu zastępczego ${(actualTuneHz / 1e6).toFixed(6)} MHz przekroczył 3:1. Ponownie zmierzono planowany środek i wybrano go do jednej próby TUNE.`;
        actualTuneHz = tuneHz;
        await measure('off', [tuneHz], 'planned');
      }
    }
    let nativeTuneConfirmed = false;
    try {
      await io.tuneAt(actualTuneHz, async () => {
        checkCancelled();
        await io.confirmTuner(true);
        nativeTuneConfirmed = true;
        onTuneConfirmed?.(actualTuneHz, offReadings.get(actualTuneHz)!);
        await measure('on', [actualTuneHz], 'tuned');
      });
    } catch (error) {
      if (centerTuneReason && !nativeTuneConfirmed) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(`${centerTuneReason} Nie potwierdzono TUNE ${(actualTuneHz / 1e6).toFixed(6)} MHz. ATU OFF ${offReadings.get(actualTuneHz)?.toFixed(2) ?? 'brak'} zachowano. ${detail}`);
      }
      throw error;
    }
    checkCancelled();
    await measure('on', frequenciesHz.filter(hz => hz !== actualTuneHz));
    const status = [
      ...(centerTuneReason ? [centerTuneReason] : []),
      ...(actualTuneHz !== tuneHz ? [`Planowany środek i jego okolica nie spełniały warunku TUNE (środek OFF ${offAtTune?.toFixed(2) ?? 'brak'}; limit 3). Wybrano najbliższy punkt OFF do 3 przy ${(actualTuneHz / 1e6).toFixed(6)} MHz i potwierdzono go świeżym odczytem bezpośrednio przed TUNE.`] : []),
      ...(atLimit.off || atLimit.on
      ? [`Obie serie 5 W zakończone. Punkty na granicy SWR ${request.maxSWR.toFixed(1)}: ATU OFF ${atLimit.off}, ATU ON ${atLimit.on}.`]
      : [])
    ];
    if (io.with50W) {
      checkCancelled();
      if (!eligible50.length) {
        status.push(`Pominięto 50 W: brak punktów ATU ON z SWR do ${SWR_50W_ADMISSION} przy 5 W.`);
      } else {
        try {
          const eligible = [...new Set(eligible50)].sort((a, b) => a - b);
          await io.with50W(async () => {
            checkCancelled();
          await runTxSweep(io.sweep, {
              ...request, frequenciesHz: eligible, allowSinglePoint: true, continueAtSwrLimit: false, maxPowerW: 50, maxSWR: SWR_50W_STOP,
              onSample: sample => onSample(sample.frequencyHz, 'on50', sample.swr)
            }, now);
          });
          status.push(`50 W · ATU ON: zapisano odczyty (${eligible.length}).`);
        } catch (error) {
          if (!(error instanceof SwrLimitExceeded)) throw error;
          status.push(`Przerwano 50 W. ${error.message}`);
        }
      }
    }
    return status.length ? status.join(' ') : undefined;
  } finally {
    await restore();
  }
}
