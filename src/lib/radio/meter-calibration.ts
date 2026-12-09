import { writable } from 'svelte/store';
import { readDevicePreference, saveDevicePreference } from '../platform/device-preferences';

export const meterKeys = ['S', 'PO', 'SWR', 'ALC'] as const;
export type MeterKey = typeof meterKeys[number];
export type MeterCurve = readonly (readonly [raw: number, value: number])[];
export const meterRange: Record<MeterKey, readonly [number, number]> = {
  S: [0, 9], PO: [0, 200], SWR: [1, 25], ALC: [0, 100]
};

export function parseMeterCurve(text: string, key: MeterKey): MeterCurve | null {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2 || lines.length > 32) return null;
  const [min, max] = meterRange[key];
  const points: [number, number][] = [];
  for (const line of lines) {
    const match = /^(\d{1,3})[ \t]+(\d{1,3}(?:[.,]\d{1,6})?)$/.exec(line.trim());
    if (!match) return null;
    const raw = Number(match[1]);
    const value = Number(match[2].replace(',', '.'));
    const previous = points.at(-1);
    if (raw > 255 || value < min || value > max ||
        (previous && (raw <= previous[0] || value < previous[1]))) return null;
    points.push([raw, value]);
  }
  return points;
}

export function meterCurve(raw: number, points: MeterCurve): number {
  if (!Number.isFinite(raw)) return Number.NaN;
  if (raw <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [rightRaw, rightValue] = points[i];
    if (raw <= rightRaw) {
      const [leftRaw, leftValue] = points[i - 1];
      return leftValue + (raw - leftRaw) / (rightRaw - leftRaw) * (rightValue - leftValue);
    }
  }
  return points[points.length - 1][1];
}

export const meterCalibration = writable<Partial<Record<MeterKey, MeterCurve>>>({});

export function loadMeterCalibration() {
  const curves: Partial<Record<MeterKey, MeterCurve>> = {};
  for (const key of meterKeys) {
    const curve = parseMeterCurve(readDevicePreference('meter.' + key) ?? '', key);
    if (curve) curves[key] = curve;
  }
  meterCalibration.set(curves);
}

export function saveMeterCalibration(key: MeterKey, curve: MeterCurve | null) {
  saveDevicePreference('meter.' + key, curve?.map(point => point.join(' ')).join('\n') ?? '');
  meterCalibration.update(curves => ({ ...curves, [key]: curve ?? undefined }));
}
