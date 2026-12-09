import type { ManualIf } from './manual-ptt';
import type { MemoryChannel } from '../cat/memory-codec';
export interface Reading<T> { value: T; at: number; epoch: string }
export interface ExReading { number: number; raw: string; display: string; at: number; epoch: string; status: 'read' | 'pending' | 'confirmed' | 'mismatch' | 'error' | 'unknown'; error?: string }
export interface ManualTxState { phase: 'idle' | 'checking' | 'starting' | 'on' | 'stopping' | 'unknown'; error: string }
export interface MemorySnapshot {
  epoch: string;
  status: 'idle' | 'cached' | 'reading' | 'complete' | 'cancelled' | 'error';
  channels: MemoryChannel[];
  scanCounts?: Record<MemoryChannel['status'], number>;
  pmsEdges?: MemoryChannel[];
  tones?: { completed: number; total: number };
  completed: number;
  total: number;
  error: string;
}
export interface SemiRevState {
  recovery?: boolean;
  originHz: number;
  inputHz: number;
  mode: string;
  confirmed: boolean;
}
export interface CwTuneReference {
  epoch: string;
  mode: 'CW-U' | 'CW-L';
  vfoHz: number;
  pitchHz: number;
}
export interface RadioSnapshot {
  pmsScan?: Reading<'active'|'off'|'unknown'>;
  nativeVoxSession?: Reading<'disarmed'|'arm-requested'|'armed-rx'|'triggered-tx'|'disarming'|'stop-unconfirmed'>;
  cwWidth?: Reading<number>;
  cwPitchHz?: Reading<number>;
  cwApfOffsetHz?: Reading<number>;
  panelMeter?: Reading<'COMP' | 'ALC' | 'PO' | 'SWR' | 'ID' | 'VDD'>;
  semiRev?: SemiRevState;
  radioClock?: Reading<import('../cat/station-settings').ClockValues>;
  speechProcessor?: Reading<boolean>;
  microphoneEq?: Reading<boolean>;
  memories: MemorySnapshot;
  manualTx: ManualTxState;
  settingBusy?:boolean;
  connectionProgress?: string;
  connectionProfile?: { baudRate: number; flowControl: 'none' | 'hardware'; source: 'manual' | 'detected' };
  txOrigin?: Reading<'rx' | 'cat' | 'external'>;
  status: 'disconnected' | 'choosing' | 'connecting' | 'identifying' | 'ready' | 'error';
  epoch: string;
  error: string;
  sent: number;
  received: number;
  lastResponseAt: number | null;
  identity?: Reading<string>;
  controlCycleMs?: Reading<number>;
  tx?: Reading<boolean>;
  vox?: Reading<boolean>;
  frequencyA?: Reading<number>;
  frequencyB?: Reading<number>;
  mode?: Reading<string>;
  rxVfo?: Reading<string>;
  txVfo?: Reading<string>;
  modeB?: Reading<string>;
  cwSpeed?: Reading<number>;
  sMeter?: Reading<number>;
  rfPower?: Reading<number>;
  afGain?: Reading<number>;
  rfGain?: Reading<number>;
  squelch?: Reading<number>;
  micGain?: Reading<number>;
  agc?: Reading<string>;
  swrRaw?: Reading<number>;
  lastSwrRaw?: Reading<number>;
  powerOutputRaw?: Reading<number>;
  alcRaw?: Reading<number>;
  vddRaw?: Reading<number>;
  processorLevel?: Reading<number>;
  monitorLevel?: Reading<number>;
  ctcssHz?: Reading<number>;
  clarifierHz?: Reading<number>;
  vfoMode?: Reading<number>;
  memoryChannel?: Reading<number>;
  operatingFrequency?: Reading<number>;
  position?: Reading<ManualIf>;
  toneMode?: Reading<string>;
  dcsCode?: Reading<string>;
  shiftDirection?: Reading<string>;
  monitorEnabled?: Reading<boolean>;
  ritEnabled?: Reading<boolean>;
  xitEnabled?: Reading<boolean>;
  noiseBlanker?: Reading<boolean>;
  noiseReduction?: Reading<boolean>;
  noiseReductionLevel?: Reading<number>;
  autoNotch?: Reading<boolean>;
  manualNotch?: Reading<boolean>;
  notchFrequency?: Reading<number>;
  contour?: Reading<boolean>;
  contourFrequency?: Reading<number>;
  ifShift?: Reading<number>;
  attenuator?: Reading<boolean>;
  preamp?: Reading<string>;
  narrow?: Reading<boolean>;
  ex: Record<number, ExReading>;
}
export interface ConnectionOptions { baudRate: number; flowControl: 'none' | 'hardware'; autodetect?: boolean; reuseConfirmedPort?: boolean }
export function emptySnapshot(): RadioSnapshot { return { nativeVoxSession:{value:'disarmed',at:Date.now(),epoch:''}, memories: { epoch: '', status: 'idle', channels: [], completed: 0, total: 99, error: '' }, manualTx: { phase: 'idle', error: '' }, status: 'disconnected', epoch: '', error: '', sent: 0, received: 0, lastResponseAt: null, ex: {} }; }
export function readingIsFresh<T>(state: RadioSnapshot, reading: Reading<T> | undefined, now = Date.now()): reading is Reading<T> {
  return state.status === 'ready' && reading !== undefined && reading.epoch === state.epoch && reading.at <= now && now - reading.at < 6000;
}

export function needsNativeVoxStop(radio: RadioSnapshot, now: number): boolean {
  if (radio.status !== 'ready') return false;
  return radio.nativeVoxSession?.epoch !== radio.epoch ||
    radio.nativeVoxSession.value !== 'disarmed' ||
    !readingIsFresh(radio, radio.vox, now) || radio.vox.value;
}
