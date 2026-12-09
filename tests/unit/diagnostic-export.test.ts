import { expect, it } from 'vitest';
import { emptyAudioSnapshot } from '../../src/lib/audio/browser-audio';
import { diagnosticSnapshot } from '../../src/lib/features/diagnostics/snapshot';
import { emptySnapshot } from '../../src/lib/radio/session-types';

it('exports only bounded diagnostics with fresh current-session CAT provenance', () => {
  const epoch = 'private-serial-epoch';
  const now = 10000;
  const radio = {
    ...emptySnapshot(),
    status: 'ready' as const,
    epoch,
    sent: 15000,
    error: 'private-radio-error',
    identity: { value: 'private-response', at: now - 10, epoch },
    tx: { value: true, at: now - 7000, epoch },
    vox: { value: true, at: now - 10, epoch: 'old-epoch' },
    ex: { 1: { number: 1, raw: 'private-raw-frame', display: 'private-ex', at: now, epoch, status: 'read' as const } }
  };
  const audio = { ...emptyAudioSnapshot(), inputDeviceId: 'private-device-id', outputLabel: 'private-owner-name' };
  const report = diagnosticSnapshot({
    radio, audio, capabilities: { secure: true, serial: true, audio: true, worklet: true },
    now, version: '1.0.0-dev.7', sourceHash: 'private-unexpected-value'
  });
  expect(report.cat.identity).toEqual({ source: 'CAT', status: 'current-session', ageMs: 10 });
  expect(report.cat.tx.value).toBe('unknown');
  expect(report.cat.vox.value).toBe('unknown');
  expect(report.cat.submittedFrames).toBe(15000);
  expect(report.cat.hasError).toBe(true);
  expect(report.build.sourceSha256).toBeNull();
  expect(JSON.stringify(report)).not.toContain('private-');
  expect(JSON.stringify(report).length).toBeLessThan(2000);
});
