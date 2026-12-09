/** Local safety facts. Profile records do not themselves grant live authority. */
export const TX_PATHS = ['voice', 'silent', 'mox', 'cw', 'tune', 'aprs', 'sstv', 'swr', 'vox', 'native-auto'] as const;
export type TxPath = typeof TX_PATHS[number];
export interface StationBinding {
  model: 'FT-991A'; firmware: string; os: string; browser: string; usbMapping: string; catProfile: string;
}
export interface TxPathProfile {
  status: 'pending' | 'accepted' | 'rejected';
  noRekey: 'pass' | 'fail' | 'not_performed';
  cutoffMs: number | null;
  evidenceHash: string;
  audio: 'none' | 'voice' | 'generator';
  swrPolicy: 'pending' | 'accepted' | 'not-required';
  allowedModes: string[];
  txRangesHz: number[][];
  maxPowerW: number;
}
export interface TxProfile {
  binding: StationBinding;
  status: 'pending' | 'accepted' | 'rejected';
  maxObservationAgeMs: number;
  paths: Partial<Record<TxPath, TxPathProfile>>;
}
export interface RadioObservation {
  epoch: string; queryId: string; receivedAtMs: number;
  ptt: boolean | null; vox: boolean | null;
  effectiveTxHz: number | null; mode: string | null; powerW: number | null;
}
export interface AudioReadiness { microphone: boolean; txOutput: boolean; generator: boolean }

export function sameBinding(a: StationBinding | null, b: StationBinding | null): boolean {
  if (!a || !b) return false;
  const keys: (keyof StationBinding)[] = ['model', 'firmware', 'os', 'browser', 'usbMapping', 'catProfile'];
  return keys.every((key) => typeof a[key] === 'string' && a[key].length > 0 && a[key] === b[key]);
}
export function freshObservation(value: RadioObservation | null, epoch: string | null, now: number, maxAgeMs: number): boolean {
  return !!value && value.epoch === epoch && value.queryId.length > 0
    && Number.isFinite(value.receivedAtMs) && Number.isFinite(now) && Number.isFinite(maxAgeMs) && maxAgeMs > 0
    && now >= value.receivedAtMs && now - value.receivedAtMs <= maxAgeMs;
}
export function sameRadioConfiguration(a: RadioObservation | null, b: RadioObservation | null): boolean {
  return !!a && !!b && a.effectiveTxHz === b.effectiveTxHz && a.mode === b.mode && a.powerW === b.powerW;
}
