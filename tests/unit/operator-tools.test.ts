import { expect, it } from 'vitest';
import { meterCurve, parseMeterCurve } from '../../src/lib/radio/meter-calibration';
import { DiagnosticTimeline } from '../../src/lib/features/diagnostics/timeline';

it('validates monotonic calibration and interpolates measured points', () => {
  const curve = parseMeterCurve('0 1\n100 2\n255 5', 'SWR')!;
  expect(meterCurve(50, curve)).toBe(1.5);
  expect(meterCurve(300, curve)).toBe(5);
  expect(parseMeterCurve('0 1\n0 2', 'SWR')).toBeNull();
  expect(parseMeterCurve('0 0\n250 2', 'SWR')).toBeNull();
  expect(parseMeterCurve('0 3\n250 2', 'SWR')).toBeNull();
});

it('captures only changed diagnostics after the marker and caps the buffer', () => {
  const timeline = new DiagnosticTimeline();
  timeline.observe('cat', 'ready', false, 1);
  timeline.mark(2);
  timeline.observe('cat', 'ready', false, 3);
  timeline.observe('cat', 'error', true, 4);
  timeline.observe('rxAudio', 'error', true, 5);
  expect(timeline.report()).toEqual({ truncated: false, events: [
    { ms: 2, source: 'cat', status: 'error', fault: true },
    { ms: 3, source: 'rxAudio', status: 'error', fault: true }
  ] });
  for (let i = 6; i < 300; i++) timeline.observe('cat', i % 2 ? 'ready' : 'error', false, i);
  expect(timeline.report().events).toHaveLength(128);
  expect(timeline.report().truncated).toBe(true);
});
