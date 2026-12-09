import { meterCurve as interpolate, type MeterCurve } from './meter-calibration';

/** FT-991A CAT meter conversions adapted from the read-only Yaesu-FT991a panel. */

const S_METER: MeterCurve = [
  [24, 0], [104, 7], [130, 9]
];
const SWR: MeterCurve = [[12, 1], [39, 1.35], [65, 1.5], [89, 2], [242, 5]];
const POWER_W: MeterCurve = [[0, 0], [10, 0.8], [50, 8], [100, 26], [150, 54], [200, 92], [250, 140]];
const VDD_V: MeterCurve = [[0, 0], [192, 13.8]];

export const rawSMeterToUnits = (raw: number): number => Math.ceil(interpolate(raw, S_METER));
export const rawSMeterToDbOverS9 = (raw: number): number => Math.max(0, raw - 130) / 125 * 60;
export const rawSwrToRatio = (raw: number): number => interpolate(raw, SWR);
export const rawPowerToWatts = (raw: number): number => interpolate(raw, POWER_W);
export const rawVddToVolts = (raw: number): number => interpolate(raw, VDD_V);


export const rawAlcToPercent = (raw: number): number => raw * 100 / 255;
