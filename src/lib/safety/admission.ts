import { freshObservation, sameBinding, type AudioReadiness, type RadioObservation, type StationBinding, type TxPath, type TxProfile } from './tx-profile';

export type DenialReason = 'disconnected' | 'not-owner' | 'inhibited' | 'stop-unconfirmed' | 'busy' | 'profile-unaccepted' | 'path-unaccepted' | 'radio-unknown' | 'rx-required' | 'vox-armed' | 'mode' | 'frequency' | 'power' | 'audio' | 'context-changed';
export type Admission = { allowed: true } | { allowed: false; reason: DenialReason };
export interface AdmissionInput {
  connected: boolean; owner: boolean; epoch: string | null; binding: StationBinding | null;
  profile: TxProfile | null; profileConfirmed: boolean; radio: RadioObservation | null;
  audio: AudioReadiness; inhibited: boolean; stopUnconfirmed: boolean; busy: boolean; now: number;
}

/** No IO or automatic rearm. The caller must repeat this at writer admission. */
export function admitTx(input: AdmissionInput, path: TxPath): Admission {
  const deny = (reason: DenialReason): Admission => ({ allowed: false, reason });
  if (!input.connected) return deny('disconnected');
  if (!input.owner) return deny('not-owner');
  if (input.inhibited) return deny('inhibited');
  if (input.stopUnconfirmed) return deny('stop-unconfirmed');
  if (input.busy) return deny('busy');
  const p = input.profile;
  if (!input.profileConfirmed || !p || p.status !== 'accepted' || !sameBinding(p.binding, input.binding)) return deny('profile-unaccepted');
  const accepted = p.paths[path];
  if (!accepted || accepted.status !== 'accepted' || accepted.noRekey !== 'pass'
      || !Number.isFinite(accepted.cutoffMs) || accepted.cutoffMs === null || accepted.cutoffMs <= 0
      || !accepted.evidenceHash || accepted.swrPolicy === 'pending') return deny('path-unaccepted');
  if (!freshObservation(input.radio, input.epoch, input.now, p.maxObservationAgeMs)) return deny('radio-unknown');
  const r = input.radio!;
  if (r.ptt !== false) return deny('rx-required');
  if (r.vox !== false) return deny('vox-armed');
  if (!r.mode || !accepted.allowedModes.includes(r.mode)) return deny('mode');
  if (!Number.isSafeInteger(r.effectiveTxHz) || r.effectiveTxHz === null || !accepted.txRangesHz.some(([low, high]) => Number.isSafeInteger(low) && Number.isSafeInteger(high) && low! <= r.effectiveTxHz! && r.effectiveTxHz! <= high!)) return deny('frequency');
  if (r.powerW === null || !Number.isFinite(r.powerW) || r.powerW <= 0 || !Number.isFinite(accepted.maxPowerW) || accepted.maxPowerW <= 0 || r.powerW > accepted.maxPowerW) return deny('power');
  const requirement = path === 'voice' ? 'voice' : path === 'aprs' || path === 'sstv' ? 'generator' : accepted.audio;
  if (requirement === 'voice' && (!input.audio.microphone || !input.audio.txOutput)) return deny('audio');
  if (requirement === 'generator' && (!input.audio.generator || !input.audio.txOutput)) return deny('audio');
  return { allowed: true };
}

/** RX-only use is independent of a TX acceptance record, but never of native VOX. */
export function admitRetune(input: AdmissionInput, maxAgeMs: number): Admission {
  if (!input.connected) return { allowed: false, reason: 'disconnected' };
  if (!input.owner) return { allowed: false, reason: 'not-owner' };
  if (input.stopUnconfirmed) return { allowed: false, reason: 'stop-unconfirmed' };
  if (input.busy) return { allowed: false, reason: 'busy' };
  if (!freshObservation(input.radio, input.epoch, input.now, maxAgeMs)) return { allowed: false, reason: 'radio-unknown' };
  if (input.radio!.ptt !== false) return { allowed: false, reason: 'rx-required' };
  if (input.radio!.vox !== false) return { allowed: false, reason: 'vox-armed' };
  return { allowed: true };
}
