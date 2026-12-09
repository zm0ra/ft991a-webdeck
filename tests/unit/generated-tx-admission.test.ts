import { describe, expect, it } from 'vitest';
import { admitGeneratedTx, type GeneratedTxAdmission } from '../../src/lib/features/transmit/generated-path';
import type { TxProfile } from '../../src/lib/safety/tx-profile';

const binding = { model: 'FT-991A' as const, firmware: '1.XX', os: 'test', browser: 'Chrome', usbMapping: 'USB', catProfile: 'test' };
const pathProfile = {
  status: 'accepted' as const, noRekey: 'pass' as const, cutoffMs: 1200, evidenceHash: 'sha256:radio-receipt',
  audio: 'generator' as const, swrPolicy: 'accepted' as const, allowedModes: ['FM'],
  txRangesHz: [[144_000_000, 148_000_000]], maxPowerW: 5
};
const profile: TxProfile = { binding, status: 'accepted', maxObservationAgeMs: 5000, paths: { aprs: pathProfile, sstv: pathProfile } };
const admitted: GeneratedTxAdmission = {
  connected: true, owner: true, epoch: 'session-1', binding, profile, profileConfirmed: true,
  radio: { epoch: 'session-1', queryId: 'q-1', receivedAtMs: 1000, ptt: false, vox: false, effectiveTxHz: 145_500_000, mode: 'FM', powerW: 3 },
  audio: { microphone: false, txOutput: true, generator: true }, inhibited: false,
  stopUnconfirmed: false, busy: false, now: 1001
};

describe('generated modem TX admission', () => {
  it('keeps APRS and SSTV blocked without an accepted station-bound profile', () => {
    expect(admitGeneratedTx({ ...admitted, profile: null }, 'aprs')).toEqual({ allowed: false, reason: 'profile-unaccepted' });
    expect(admitGeneratedTx({ ...admitted, profileConfirmed: false }, 'sstv')).toEqual({ allowed: false, reason: 'profile-unaccepted' });
  });

  it('checks current frequency, mode, power and readback freshness for each path', () => {
    expect(admitGeneratedTx(admitted, 'aprs')).toEqual({ allowed: true });
    expect(admitGeneratedTx({ ...admitted, radio: { ...admitted.radio!, effectiveTxHz: 430_000_000 } }, 'aprs')).toEqual({ allowed: false, reason: 'frequency' });
    expect(admitGeneratedTx({ ...admitted, radio: { ...admitted.radio!, mode: 'USB' } }, 'sstv')).toEqual({ allowed: false, reason: 'mode' });
    expect(admitGeneratedTx({ ...admitted, radio: { ...admitted.radio!, powerW: 10 } }, 'sstv')).toEqual({ allowed: false, reason: 'power' });
    expect(admitGeneratedTx({ ...admitted, radio: { ...admitted.radio!, receivedAtMs: -5000 } }, 'aprs')).toEqual({ allowed: false, reason: 'radio-unknown' });
    expect(admitGeneratedTx({ ...admitted, profile: { ...profile, paths: { aprs: { ...pathProfile, audio: 'voice' } } } }, 'aprs')).toEqual({ allowed: false, reason: 'path-unaccepted' });
  });
});
