import { describe, expect, it, vi } from 'vitest';
import { runTxSweep, type SweepIo, type SweepMeterSample, type SweepRadioState } from '../../src/lib/features/measurements/tx-sweep';

function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }

function fixture(options: { swr?: number; wrongSampleFrequency?: boolean; staleSample?: boolean; failStop?: boolean; abortAtKey?: AbortController; initial?: Partial<SweepRadioState>; modeChangeOnKey?: boolean; holdKey?:{promise:Promise<void>}; holdStop?:{promise:Promise<void>} } = {}) {
  const trace: string[] = [];
  let state: SweepRadioState = { epoch: 'fake-1', receivedAtMs: 1000, frequencyHz: 7_100_000, mode: 'FM', powerW: 5, ptt: false, vox: false, ...options.initial };
  const io: SweepIo = {
    ownsEpoch: epoch => epoch==='fake-1',
    observe: async () => ({ ...state }),
    tune: async (frequencyHz, canSubmit) => { if (!canSubmit()) throw new Error('cancelled tune'); trace.push(`FA${frequencyHz}`); state.frequencyHz = frequencyHz; },
    key: async canSubmit => { if(options.holdKey)await options.holdKey.promise; if (!canSubmit()) {trace.push('key-refused');throw new Error('cancelled key');} trace.push('TX1'); state.ptt = true; if (options.modeChangeOnKey) state.mode = 'USB'; },
    readSWR: async (): Promise<SweepMeterSample> => ({ epoch: 'fake-1', receivedAtMs: options.staleSample ? 799 : 1000,
      frequencyHz: options.wrongSampleFrequency ? state.frequencyHz + 1 : state.frequencyHz, swr: options.swr ?? 1.2, forwardPowerW: 5, forwardPowerRawBefore: 10, forwardPowerRawAfter: 11, ptt: true }),
    stop: async epoch => { expect(epoch).toBe('fake-1'); trace.push('TX0'); if(options.holdStop)await options.holdStop.promise; if (options.failStop) throw new Error('unknown stop'); state.ptt = false; }
  };
  if (options.abortAtKey) io.key = async canSubmit => { options.abortAtKey!.abort(); if (!canSubmit()) throw new Error('cancelled key'); trace.push('TX1'); state.ptt = true; };
  return { io, trace };
}
const request = (signal: AbortSignal) => ({ frequenciesHz: [7_100_000, 7_101_000], allowedRangesHz: [[7_000_000, 7_200_000] as const], allowedModes:['FM'], maxPowerW: 5, maxSWR: 2, maxObservationAgeMs: 200, maxTxOnMs:3000, stopTimeoutMs:500, signal });

describe('bounded TX SWR sweep', () => {
  it('associates fresh SWR samples with each frequency and restores the original frequency', async () => {
    const f = fixture();
    const result = await runTxSweep(f.io, request(new AbortController().signal), () => 1000);
    expect(result.samples.map(sample => [sample.frequencyHz, sample.swr])).toEqual([[7_100_000, 1.2], [7_101_000, 1.2]]);
    expect(f.trace).toEqual(['TX1', 'TX0', 'FA7101000', 'TX1', 'TX0', 'FA7100000']);
  });
  it.each([{ wrongSampleFrequency: true }, { staleSample: true }])('stops, restores and fails a mismatched or stale meter read %j', async options => {
    const f = fixture(options);
    await expect(runTxSweep(f.io, request(new AbortController().signal), () => 1000)).rejects.toThrow('SWR');
    expect(f.trace.filter(item => item === 'TX0')).toHaveLength(1);
    expect(f.trace.at(-1)).toBe('TX0');
  });
  it('stops at the SWR ceiling and restores only after RX readback', async () => {
    const f = fixture({ swr: 3 });
    await expect(runTxSweep(f.io, request(new AbortController().signal), () => 1000)).rejects.toThrow('przekroczył');
    expect(f.trace).toEqual(['TX1', 'TX0']);
  });
  it.each([{ before: 0, after: 12 }, { before: 10, after: 13 }])('stops when forward power does not confirm a stable carrier %j', async ({ before, after }) => {
    const f = fixture();
    f.io.readSWR = async () => ({ epoch: 'fake-1', receivedAtMs: 1000, frequencyHz: 7_100_000, swr: 1.2, forwardPowerW: 5,
      forwardPowerRawBefore: before, forwardPowerRawAfter: after, ptt: true });
    await expect(runTxSweep(f.io, request(new AbortController().signal), () => 1000)).rejects.toThrow('Nie potwierdzono stabilnej nośnej');
    expect(f.trace).toEqual(['TX1', 'TX0']);
    expect((await f.io.observe()).ptt).toBe(false);
  });
  it('does not retune to origin when STOP is unknown', async () => {
    const f = fixture({ failStop: true });
    await expect(runTxSweep(f.io, request(new AbortController().signal), () => 1000)).rejects.toThrow('Niepotwierdzony STOP');
    expect(f.trace).toEqual(['TX1', 'TX0']);
  });
  it('enforces point limits and increasing frequencies before CAT effects', async () => {
    const f = fixture();
    await expect(runTxSweep(f.io, { ...request(new AbortController().signal), frequenciesHz: [7_100_000] }, () => 1000)).rejects.toThrow('2 do 30');
    await expect(runTxSweep(f.io, { ...request(new AbortController().signal), frequenciesHz: [7_101_000, 7_100_000] }, () => 1000)).rejects.toThrow('2 do 30');
    expect(f.trace).toEqual([]);
  });
  it.each([NaN, 0, -1])('rejects unsafe initial power %s before any setter', async powerW => {
    const f = fixture({ initial: { powerW } });
    await expect(runTxSweep(f.io, request(new AbortController().signal), () => 1000)).rejects.toThrow('świeżego RX');
    expect(f.trace).toEqual([]);
  });
  it('rejects future observations, a changed mode and a pre-key SWR sample', async () => {
    const future = fixture({ initial: { receivedAtMs: 1001 } });
    await expect(runTxSweep(future.io, request(new AbortController().signal), () => 1000)).rejects.toThrow('świeżego RX');
    const mode = fixture({ modeChangeOnKey: true });
    await expect(runTxSweep(mode.io, request(new AbortController().signal), () => 1000)).rejects.toThrow('Stan radia');
    const early = fixture();
    early.io.readSWR = async () => ({ epoch: 'fake-1', receivedAtMs: 999, frequencyHz: 7_100_000, swr: 1.2, forwardPowerW:5, forwardPowerRawBefore: 10, forwardPowerRawAfter: 11, ptt: true });
    await expect(runTxSweep(early.io, request(new AbortController().signal), () => 1000)).rejects.toThrow('SWR');
  });
  it('aborts before keying and restores after confirming RX', async () => {
    const controller = new AbortController();
    const f = fixture({ abortAtKey: controller });
    await expect(runTxSweep(f.io, request(controller.signal), () => 1000)).rejects.toThrow('przerwane');
    expect(f.trace).toEqual(['TX0']);
  });
  it('aborts a held meter read and issues STOP immediately for its own keyed attempt', async () => {
    const controller = new AbortController();
    const hold = deferred<SweepMeterSample>();
    const f = fixture();
    f.io.readSWR = () => hold.promise;
    const running = runTxSweep(f.io, request(controller.signal), () => 1000);
    await vi.waitFor(() => expect(f.trace).toContain('TX1'));
    controller.abort();
    await expect(running).rejects.toThrow('przerwane');
    expect(f.trace.filter(item => item === 'TX0')).toHaveLength(1);
    hold.resolve({ epoch: 'fake-1', receivedAtMs: 1000, frequencyHz: 7_100_000, swr: 1.1, forwardPowerW:5, forwardPowerRawBefore: 10, forwardPowerRawAfter: 11, ptt: true });
    expect(f.trace).toEqual(['TX1', 'TX0']);
  });
  it('invalidates a queued late TX1 before issuing its owned STOP', async () => {
    const key=deferred<void>(),stop=deferred<void>();
    const f=fixture({holdKey:key,holdStop:stop});
    const running=runTxSweep(f.io,{...request(new AbortController().signal),maxTxOnMs:20,stopTimeoutMs:500},()=>1000);
    await vi.waitFor(()=>expect(f.trace).toContain('TX0'));
    key.resolve();
    await vi.waitFor(()=>expect(f.trace).toContain('key-refused'));
    expect(f.trace).not.toContain('TX1');
    stop.resolve();
    await expect(running).rejects.toThrow('limit TX');
    expect(f.trace).not.toContain('TX1');
  });
});

describe('paired automatic SWR map', () => {
  it('takes 30 points per trace, tunes between them and restores the operator setup', async () => {
    const { runAutomaticSwr } = await import('../../src/lib/features/measurements/automatic-swr');
    const f = fixture();
    const points = Array.from({ length: 30 }, (_, index) => ({ hz: 7_100_000 + index * 1000, off: null, on: null }));
    const restore = vi.fn(async () => { f.trace.push('restore'); });
    const onSample = vi.fn();
    await runAutomaticSwr({
      sweep: f.io,
      prepare: async () => { f.trace.push('prepare'); return restore; },
      setTuner: async on => { f.trace.push(`ATU ${on}`); },
      confirmTuner: async on => { f.trace.push(`confirm ATU ${on}`); },
      tuneAt: async (hz, afterTune) => { await f.io.tune(hz, () => true); f.trace.push(`TUNE ${hz}`); try { await afterTune(); } finally { await f.io.tune(7_100_000, () => true); } }
    }, points, 7_115_000, request(new AbortController().signal), onSample, () => 1000);
    expect(f.trace.slice(0, 4)).toEqual(['prepare', 'ATU false', 'TX1', 'TX0']);
    expect(f.trace.filter(command => command === 'TX1')).toHaveLength(60);
    expect(f.trace.at(-1)).toBe('restore');
    expect(f.trace[f.trace.indexOf('TUNE 7115000') - 1]).toBe('FA7115000');
    const tune = f.trace.indexOf('TUNE 7115000');
    expect(f.trace.slice(tune - 2, tune + 4)).toEqual(['FA7100000', 'FA7115000', 'TUNE 7115000', 'confirm ATU true', 'TX1', 'TX0']);
    expect(onSample.mock.calls.filter(([, , , type]) => type === 'planned' || type === 'tuned').map(([hz, trace, , type]) => [hz, trace, type])).toEqual([[7_115_000, 'off', 'planned'], [7_115_000, 'on', 'tuned']]);
    expect(onSample.mock.calls.filter(([, , , type]) => type === 'grid').map(([hz, trace]) => [hz, trace])).toEqual(
      ['off', 'on'].flatMap(trace => points.filter(point => point.hz !== 7_115_000).map(point => [point.hz, trace]))
    );
  });

  it('continues past isolated SWR 5 readings in both traces after stopping TX at each point', async () => {
    const { runAutomaticSwr } = await import('../../src/lib/features/measurements/automatic-swr');
    const f = fixture();
    const read = f.io.readSWR;
    let tunerOn = false;
    f.io.readSWR = async () => {
      const sample = await read();
      const highPoint = tunerOn ? 7_104_000 : 7_100_000;
      return { ...sample, swr: sample.frequencyHz === highPoint ? 5 : 1.2 };
    };
    const points = [7_100_000, 7_101_000, 7_102_000, 7_103_000, 7_104_000, 7_105_000]
      .map(hz => ({ hz, off: null, on: null }));
    const restore = vi.fn(async () => {});
    const onSample = vi.fn((_hz: number, _trace: 'off' | 'on' | 'on50', _value: number) => { expect(f.trace.at(-1)).toBe('TX0'); });
    const result = await runAutomaticSwr({
      sweep: f.io,
      prepare: async () => restore,
      confirmTuner: async () => {},
      setTuner: async () => {},
      tuneAt: async (hz, afterTune) => { expect(hz).toBe(7_101_500); expect((await f.io.observe()).ptt).toBe(false); tunerOn = true; await f.io.tune(hz, () => true); try { await afterTune(); } finally { await f.io.tune(7_100_000, () => true); } }
    }, points, 7_101_500, { ...request(new AbortController().signal), maxSWR: 5 }, onSample, () => 1000);
    expect(result).toContain('ATU OFF 1, ATU ON 1');
    expect(onSample.mock.calls).toHaveLength(14);
    expect(onSample).toHaveBeenCalledWith(7_101_500, 'off', 1.2, 'planned');
    expect(onSample).toHaveBeenCalledWith(7_101_500, 'on', 1.2, 'tuned');
    expect(onSample).toHaveBeenCalledWith(7_100_000, 'off', 5, 'grid');
    expect(onSample).toHaveBeenCalledWith(7_105_000, 'off', 1.2, 'grid');
    expect(onSample).toHaveBeenCalledWith(7_104_000, 'on', 5, 'grid');
    expect(onSample).toHaveBeenLastCalledWith(7_105_000, 'on', 1.2, 'grid');
    expect(restore).toHaveBeenCalledOnce();
  });

  it('uses the exact tune sample instead of transmitting twice when tuneHz is on the grid', async () => {
    const { runAutomaticSwr } = await import('../../src/lib/features/measurements/automatic-swr');
    const f = fixture();
    const points = [7_100_000, 7_101_000, 7_102_000, 7_103_000].map(hz => ({ hz, off: null, on: null }));
    const samples = vi.fn();
    await runAutomaticSwr({
      sweep: f.io, prepare: async () => async () => {}, setTuner: async () => {}, confirmTuner: async () => {},
      tuneAt: async (hz, afterTune) => { expect(hz).toBe(7_101_000); await f.io.tune(hz, () => true); try { await afterTune(); } finally { await f.io.tune(7_100_000, () => true); } }
    }, points, 7_101_000, request(new AbortController().signal), samples, () => 1000);
    expect(f.trace.filter(command => command === 'TX1')).toHaveLength(8);
    expect(samples.mock.calls.filter(([, , , type]) => type === 'planned' || type === 'tuned').map(([hz, trace, , type]) => [hz, trace, type])).toEqual([[7_101_000, 'off', 'planned'], [7_101_000, 'on', 'tuned']]);
    expect(samples.mock.calls.filter(([, , , type]) => type === 'grid').some(([hz]) => hz === 7_101_000)).toBe(false);
  });

  it('reports an OFF-only tune pair when the exact ON reading fails after TUNE', async () => {
    const { runAutomaticSwr } = await import('../../src/lib/features/measurements/automatic-swr');
    const f = fixture();
    const read = f.io.readSWR;
    let tuned = false;
    f.io.readSWR = async () => {
      if (tuned) throw new Error('simulated missing ON sample');
      return read();
    };
    const samples = vi.fn();
    await expect(runAutomaticSwr({
      sweep: f.io, prepare: async () => async () => {}, setTuner: async () => {}, confirmTuner: async () => {},
      tuneAt: async (_hz, afterTune) => { tuned = true; await afterTune(); }
    }, [7_100_000, 7_102_000].map(hz => ({ hz, off: null, on: null })), 7_101_000,
    request(new AbortController().signal), samples, () => 1000)).rejects.toThrow('simulated missing ON sample');
    expect(samples).toHaveBeenCalledWith(7_101_000, 'off', 1.2, 'planned');
    expect(samples.mock.calls.some(([, trace, , type]) => trace === 'on' && type === 'tuned')).toBe(false);
    expect(f.trace.at(-1)).toBe('FA7100000');
  });

  it('tries exactly one TUNE at the planned center when no safe grid point exists', async () => {
    const { runAutomaticSwr } = await import('../../src/lib/features/measurements/automatic-swr');
    const f = fixture({ swr: 4 });
    const tuneAt = vi.fn(async (hz: number, afterTune: () => Promise<void>) => { expect(hz).toBe(7_100_500); await afterTune(); });
    const restore = vi.fn(async () => { expect((await f.io.observe()).ptt).toBe(false); });
    const onSample = vi.fn();
    const status = await runAutomaticSwr({
      sweep: f.io, prepare: async () => restore, setTuner: async () => {}, confirmTuner: async () => {}, tuneAt
    }, [7_100_000, 7_101_000].map(hz => ({ hz, off: null, on: null })), 7_100_500,
    request(new AbortController().signal), onSample, () => 1000);
    expect(tuneAt).toHaveBeenCalledOnce();
    expect(onSample.mock.calls.filter(([, , , type]) => type === 'planned')).toEqual([[7_100_500, 'off', 4, 'planned']]);
    expect(onSample).toHaveBeenCalledWith(7_100_500, 'on', 4, 'tuned');
    expect(status).toContain('Wybrano planowany środek do jednej próby TUNE.');
    expect(restore).toHaveBeenCalledOnce();
  });

  it('keeps the exact OFF result and reports one failed center TUNE attempt', async () => {
    const { runAutomaticSwr } = await import('../../src/lib/features/measurements/automatic-swr');
    const f = fixture({ swr: 4 });
    const tuneAt = vi.fn(async () => { throw new Error('Zmieniono częstotliwość przed TUNE.'); });
    const samples = vi.fn();
    const restore = vi.fn(async () => {});
    await expect(runAutomaticSwr({
      sweep: f.io, prepare: async () => restore, setTuner: async () => {}, confirmTuner: async () => {}, tuneAt
    }, [7_100_000, 7_101_000].map(hz => ({ hz, off: null, on: null })), 7_100_500,
    request(new AbortController().signal), samples, () => 1000)).rejects.toThrow('Nie potwierdzono TUNE 7.100500 MHz. ATU OFF 4.00 zachowano. Zmieniono częstotliwość przed TUNE.');
    expect(tuneAt).toHaveBeenCalledOnce();
    expect(samples).toHaveBeenCalledWith(7_100_500, 'off', 4, 'planned');
    expect(samples.mock.calls.some(([, trace, , type]) => trace === 'on' || type === 'tuned')).toBe(false);
    expect(restore).toHaveBeenCalledOnce();
  });

  it('uses the nearest measured safe 160 m point when the planned 1.905 MHz center is above 3:1', async () => {
    const { runAutomaticSwr } = await import('../../src/lib/features/measurements/automatic-swr');
    const f = fixture({ initial: { frequencyHz: 1_905_000 } });
    const baseRead = f.io.readSWR;
    f.io.readSWR = async () => {
      const sample = await baseRead();
      return { ...sample, swr: sample.frequencyHz === 1_900_000 || sample.frequencyHz === 1_910_000 ? 2 : 4 };
    };
    const tuneAt = vi.fn(async (_hz: number, _afterTune: () => Promise<void>) => {});
    const onTuneConfirmed = vi.fn();
    const events: string[] = [];
    const samples = vi.fn((hz: number, trace: string, value: number, type?: string) => {
      if (type === 'pre-tune') events.push(`fresh OFF ${hz} ${value}`);
    });
    tuneAt.mockImplementation(async (hz, afterTune) => { events.push(`TUNE ${hz}`); await afterTune(); });
    await runAutomaticSwr({
      sweep: f.io, prepare: async () => async () => {}, setTuner: async () => {}, confirmTuner: async () => {}, tuneAt
    }, [1_900_000, 1_910_000].map(hz => ({ hz, off: null, on: null })), 1_905_000,
    { ...request(new AbortController().signal), allowedRangesHz: [[1_810_000, 2_000_000]], maxSWR: 5 }, samples, () => 1000, onTuneConfirmed);
    expect(tuneAt).toHaveBeenCalledOnce();
    expect(tuneAt).toHaveBeenCalledWith(1_900_000, expect.any(Function));
    expect(onTuneConfirmed).toHaveBeenCalledWith(1_900_000, 2);
    expect(events).toEqual(['fresh OFF 1900000 2', 'TUNE 1900000']);
    expect(f.trace.filter(command => command === 'TX1')).toHaveLength(6);
  });

  it('falls back to the exact center once when the candidate fresh OFF exceeds 3:1', async () => {
    const { runAutomaticSwr } = await import('../../src/lib/features/measurements/automatic-swr');
    const f = fixture({ initial: { frequencyHz: 1_905_000 } });
    const baseRead = f.io.readSWR;
    let safePointReads = 0;
    f.io.readSWR = async () => {
      const sample = await baseRead();
      if (sample.frequencyHz === 1_900_000) return { ...sample, swr: ++safePointReads === 1 ? 2 : 3.2 };
      return { ...sample, swr: sample.frequencyHz === 1_910_000 ? 2 : 4 };
    };
    const events: string[] = [];
    const tuneAt = vi.fn(async (hz: number, afterTune: () => Promise<void>) => { events.push(`TUNE ${hz}`); await afterTune(); });
    const samples = vi.fn((hz: number, trace: string, value: number, type?: string) => {
      if (type === 'pre-tune' || type === 'planned') events.push(`${type} ${hz} ${value}`);
    });
    const confirmTuner = vi.fn();
    const status = await runAutomaticSwr({
      sweep: f.io, prepare: async () => async () => {}, setTuner: async () => {}, confirmTuner,
      tuneAt
    }, [1_900_000, 1_910_000].map(hz => ({ hz, off: null, on: null })), 1_905_000,
    { ...request(new AbortController().signal), allowedRangesHz: [[1_810_000, 2_000_000]], maxSWR: 5 }, samples, () => 1000);
    expect(tuneAt).toHaveBeenCalledOnce();
    expect(tuneAt).toHaveBeenCalledWith(1_905_000, expect.any(Function));
    expect(events).toEqual(['planned 1905000 4', 'pre-tune 1900000 3.2', 'planned 1905000 4', 'TUNE 1905000']);
    expect(samples).toHaveBeenCalledWith(1_905_000, 'off', 4, 'planned');
    expect(samples).toHaveBeenCalledWith(1_905_000, 'on', 4, 'tuned');
    expect(status).toContain('przekroczył 3:1. Ponownie zmierzono planowany środek i wybrano go do jednej próby TUNE.');
    expect(confirmTuner).toHaveBeenCalledOnce();
    expect(f.trace.filter(command => command === 'TX1')).toHaveLength(8);
  });
});


it('qualifies only fresh low SWR readings for 50 W and stops that trial at 2', async () => {
  const { runAutomaticSwr } = await import('../../src/lib/features/measurements/automatic-swr');
  const f = fixture();
  const read = f.io.readSWR;
  const observe = f.io.observe;
  let mode: 'off' | 'on' | 'on50' = 'off';
  const lowPowerRejectedHz = 7_102_000;
  const highPowerStoppedHz = 7_101_000;
  f.io.observe = async () => ({ ...await observe(), powerW: mode === 'on50' ? 50 : 5 });
  f.io.readSWR = async () => {
    const sample = await read();
    if (mode === 'on50') return { ...sample, swr: sample.frequencyHz === highPowerStoppedHz ? 2 : 1.6 };
    return { ...sample, swr: sample.frequencyHz === lowPowerRejectedHz ? 1.9 : 1.4 };
  };
  const points = [7_100_000, 7_101_000, 7_102_000, 7_103_000]
    .map(hz => ({ hz, off: null, on: 1.01, on50: null }));
  const restore = vi.fn(async () => { expect(mode).toBe('on'); });
  const sample = vi.fn();
  const result = await runAutomaticSwr({
    sweep: f.io, prepare: async () => restore, setTuner: async () => {}, confirmTuner: async () => {},
    tuneAt: async (_hz, afterTune) => { mode = 'on'; await afterTune(); },
    with50W: async measure => { mode = 'on50'; try { await measure(); } finally { mode = 'on'; } }
  }, points, 7_101_500, { ...request(new AbortController().signal), maxSWR: 5 }, sample, () => 1000);
  expect(result).toContain('Przerwano 50 W');
  expect(sample.mock.calls.filter(([, trace]) => trace === 'on50')).toEqual([[7_100_000, 'on50', 1.6], [7_101_000, 'on50', 2]]);
  expect(restore).toHaveBeenCalledOnce();
});
