import { rawAlcToPercent, rawPowerToWatts, rawSwrToRatio } from '../radio/meters';
import { readingIsFresh, type RadioSnapshot } from '../radio/session-types';
import { rxSample } from './rx-monitor';

export type MeterKind = 'S' | 'PO' | 'SWR' | 'ALC';
export interface MeterSample { at: number; value: number; hz?: number; mode?: string }

const txMeters = {
  PO: { key: 'powerOutputRaw', convert: rawPowerToWatts },
  SWR: { key: 'swrRaw', convert: rawSwrToRatio },
  ALC: { key: 'alcRaw', convert: rawAlcToPercent }
} as const;

export function meterSample(kind: MeterKind, radio: RadioSnapshot, now: number): MeterSample | undefined {
  if (kind === 'S') {
    const sample = rxSample(radio, now);
    if (sample) return { at: sample.at, value: sample.raw, hz: sample.hz, mode: sample.mode };
    return;
  }
  if (!readingIsFresh(radio, radio.tx, now) || !radio.tx.value) return;
  const { key, convert } = txMeters[kind];
  const reading = radio[key];
  if (!readingIsFresh(radio, reading, now)) return;
  return {
    at: reading.at,
    value: convert(reading.value),
    hz: readingIsFresh(radio, radio.operatingFrequency, now) ? radio.operatingFrequency.value : undefined,
    mode: readingIsFresh(radio, radio.mode, now) ? radio.mode.value : undefined
  };
}
