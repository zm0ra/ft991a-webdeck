import { describe, expect, it } from 'vitest';
import { parseSwrMap, planSwrMap } from '../../src/lib/features/measurements/swr-map';

const base = {
  id: 'legacy-map', createdAt: 1_798_900_000_000, band: '80 m', density: 'fine' as const,
  tuneHz: 3_650_000,
  points: Array.from({ length: 30 }, (_, index) => ({ hz: 3_501_000 + index * 10_000, off: 1.2, on: 1.1 }))
};

describe('SWR map tune point persistence', () => {
  it('keeps old 30-point IndexedDB and JSON maps valid without tune pair fields', () => {
    const parsed = parseSwrMap(base);
    expect(parsed.points).toHaveLength(30);
    expect(parsed.tunePoint).toBeUndefined();
  });

  it('round-trips an exact pair and accepts a partial pair after an interrupted run', () => {
    expect(parseSwrMap({ ...base, tunePoint: { off: 1.3, on: 1.1 } }).tunePoint).toEqual({ off: 1.3, on: 1.1 });
    expect(parseSwrMap({ ...base, tunePoint: { off: 1.3, on: null } }).tunePoint).toEqual({ off: 1.3, on: null });
  });

  it('keeps the planned 80 m center at exactly 3.650 MHz and stores fallback TUNE separately', () => {
    const plan = planSwrMap(3_650_000, 'fine')!;
    expect(plan.tuneHz).toBe(3_650_000);
    const actualTuneHz = base.points[12]!.hz;
    const parsed = parseSwrMap({ ...base, tuneHz: plan.tuneHz, actualTuneHz, plannedOff: 4.2, tuneFallback: true,
      tunePoint: { off: 2.7, on: 1.4 } });
    expect(parsed.actualTuneHz).toBe(actualTuneHz);
    expect(parsed.tuneHz).toBe(3_650_000);
    expect(parsed.tuneFallback).toBe(true);
    expect(parsed.plannedOff).toBe(4.2);
  });

  it('rejects invalid tune point readings', () => {
    expect(() => parseSwrMap({ ...base, tunePoint: { off: 0.9, on: null } })).toThrow('nieprawidłowe');
  });
});
