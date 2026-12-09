import { describe, expect, it, vi, afterEach } from 'vitest';
import { fetchPropagationFeed, geomagneticLabel, geomagneticObservations, observationStale, solarObservations } from '../../src/lib/ui/propagation';

const now = Date.parse('2026-12-03T12:00:00Z');
afterEach(() => vi.unstubAllGlobals());

describe('NOAA propagation observations', () => {
  it('selects latest observations independent of feed ordering and treats unzoned timestamps as UTC', () => {
    const rows = solarObservations([
      { time_tag: '2026-12-02T22:00:00', frequency: 2800, flux: 114 },
      { time_tag: '2026-12-02T20:00:00', frequency: 2800, flux: 113 }
    ], now);
    expect(rows.at(-1)).toEqual({ value: 114, time: Date.parse('2026-12-02T22:00:00Z') });
  });
  it('does not convert missing, null, wrong-frequency or future values into observations', () => {
    expect(solarObservations([
      { time_tag: '2026-12-02T22:00:00', frequency: 2800, flux: null },
      { time_tag: '2026-12-02T22:00:00', frequency: 14000, flux: 114 },
      { time_tag: '2026-12-05T22:00:00', frequency: 2800, flux: 114 },
      null, { time_tag: 'broken', frequency: 2800, flux: 114 }
    ], now)).toEqual([]);
  });
  it('accepts valid Kp zero, omits missing a and rejects out-of-range Kp', () => {
    expect(geomagneticObservations([
      { time_tag: '2026-12-03T09:00:00', Kp: 0, a_running: null },
      { time_tag: '2026-12-03T06:00:00', Kp: 2, a_running: 7 },
      { time_tag: '2026-12-03T09:00:00', Kp: 10, a_running: 400 }
    ], now)).toEqual([
      { value: 2, time: Date.parse('2026-12-03T06:00:00Z'), a: 7 },
      { value: 0, time: Date.parse('2026-12-03T09:00:00Z'), a: undefined }
    ]);
  });
  it('marks freshness from source observation time and keeps storm labels separate from HF predictions', () => {
    expect(observationStale({ value: 2, time: now - 7 * 3600000 }, 6, now)).toBe(true);
    expect(observationStale({ value: 114, time: now - 14 * 3600000 }, 36, now)).toBe(false);
    expect(geomagneticLabel(5)).toBe('Burza geomagnetyczna');
    expect(geomagneticLabel(4)).toBe('Pole aktywne');
    expect(geomagneticLabel(0)).toBe('Pole spokojne');
  });
  it('fails HTTP errors and forwards cancellation without sending browser credentials or referrer', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: false, status: 503 });
    vi.stubGlobal('fetch', fetch);
    const controller = new AbortController();
    await expect(fetchPropagationFeed('https://services.swpc.noaa.gov/test', controller.signal)).rejects.toThrow('503');
    expect(fetch).toHaveBeenCalledWith('https://services.swpc.noaa.gov/test', { signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  });
});
