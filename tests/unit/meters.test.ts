import { describe, expect, it } from 'vitest';
import { rawPowerToWatts, rawSMeterToDbOverS9, rawSMeterToUnits, rawSwrToRatio, rawVddToVolts } from '../../src/lib/radio/meters';
import { formatControlValue, toCatValue, toSliderValue } from '../../src/lib/radio/control-display';

describe('FT-991A CAT meter display conversions', () => {
  it('converts raw S-meter readings to the legacy panel S-unit scale', () => {
    expect(rawSMeterToUnits(104)).toBe(7);
    expect(rawSMeterToUnits(105)).toBe(8);
    expect(rawSMeterToUnits(129)).toBe(9);
    expect(rawSMeterToUnits(132)).toBe(9);
    expect(rawSMeterToDbOverS9(130)).toBe(0);
    expect(rawSMeterToDbOverS9(255)).toBe(60);
  });

  it('converts calibrated TX meters to engineering units', () => {
    expect(rawSwrToRatio(39)).toBeCloseTo(1.35);
    expect(rawPowerToWatts(100)).toBeCloseTo(26);
    expect(rawVddToVolts(192)).toBeCloseTo(13.8);
  });

  it('uses the operator scales shown by the reference panel for radio controls', () => {
    for (const value of [0, 10, 25, 32, 100]) {
      expect(toCatValue('SQUELCH', value)).toBe(value);
      expect(toSliderValue('SQUELCH', value)).toBe(value);
    }
    for (const label of ['AF GAIN', 'RF GAIN']) {
      expect(toSliderValue(label, undefined)).toBeUndefined();
      expect(toSliderValue(label, 128)).toBe(50);
      for (let value = 0; value <= 100; value++) expect(toSliderValue(label, toCatValue(label, value))).toBe(value);
    }
    expect(formatControlValue('RF GAIN', 50)).toBe('50%');
    expect(formatControlValue('RF POWER', 50)).toBe('50 W');
    expect(formatControlValue('AF GAIN', 37)).toBe('37');
  });
});
