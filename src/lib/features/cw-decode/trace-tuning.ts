import { readingIsFresh, type RadioSnapshot, type CwTuneReference } from '../../radio/session-types';

export type CwTuneOrigin = CwTuneReference;
export const TRACE_MIN_HZ = 300;
export const TRACE_DEFAULT_MAX_HZ = 2500;
export const TRACE_MAX_HZ = 4000;
export type CwAudioMaxHz = typeof TRACE_DEFAULT_MAX_HZ | typeof TRACE_MAX_HZ;

export function estimatedCwFrequency(origin: CwTuneOrigin, toneHz: number): number {
  if (!Number.isFinite(toneHz) || toneHz < TRACE_MIN_HZ || toneHz > TRACE_MAX_HZ ||
      !Number.isInteger(origin.pitchHz) || origin.pitchHz < 300 || origin.pitchHz > 1050 ||
      (origin.pitchHz - 300) % 10 || !Number.isInteger(origin.vfoHz) ||
      !['CW-U','CW-L'].includes(origin.mode)) throw new Error('Nieprawidłowy ton lub odczyt VFO CW.');
  const direction = origin.mode === 'CW-U' ? 1 : -1;
  const target = origin.vfoHz + direction * Math.round(toneHz - origin.pitchHz);
  if (target <= 0 || target > 999999999) throw new Error('Cel poza zakresem VFO.');
  return target;
}

// A single 8192-sample FFT bin at 48 kHz spans about 6 Hz.
export function cwTunedVfo(origin: CwTuneOrigin, toneHz: number): number {
  return cwDialFrequency(estimatedCwFrequency(origin,toneHz));
}

export function cwDialFrequency(hz: number): number {
  const kilohertz = Math.round(hz/1000)*1000;
  if (kilohertz > 0 && kilohertz <= 999999999 && Math.abs(kilohertz-hz)<=25) return kilohertz;
  const channel = Math.round(hz/100)*100;
  return channel > 0 && channel <= 999999999 && Math.abs(channel-hz)<=6 ? channel : hz;
}

export function receiveTraceOrigin(radio: RadioSnapshot, now: number): CwTuneOrigin | null {
  const { mode, frequencyA, position, cwPitchHz, vox, tx } = radio;
  if (!readingIsFresh(radio, mode, now) || (mode.value !== 'CW-U' && mode.value !== 'CW-L') ||
      !readingIsFresh(radio, frequencyA, now) || !readingIsFresh(radio, cwPitchHz, now) ||
      !readingIsFresh(radio, position, now) || position.value.mode !== mode.value ||
      position.value.memoryMode !== 0 || position.value.frequencyHz !== frequencyA.value ||
      position.value.rit || position.value.xit || position.value.shift !== 0 ||
      !readingIsFresh(radio, vox, now) || vox.value || !readingIsFresh(radio, tx, now) || tx.value ||
      radio.manualTx.phase !== 'idle' || radio.semiRev) return null;
  return { epoch: radio.epoch, mode: mode.value, vfoHz: frequencyA.value, pitchHz: cwPitchHz.value };
}

export function traceOrigin(radio: RadioSnapshot, now: number): CwTuneOrigin | null {
  return readingIsFresh(radio, radio.txVfo, now) && radio.txVfo.value === 'A'
    ? receiveTraceOrigin(radio, now) : null;
}

export interface CwPeak { hz: number; level: number }

// Interpolate the top of a local FFT lobe in dB. A peak needs both a useful
// absolute level and contrast against the noise across the displayed CW band.
export function cwPeaks(bins: Float32Array, binHz: number, maxHz: CwAudioMaxHz = TRACE_DEFAULT_MAX_HZ): CwPeak[] {
  if (!Number.isFinite(binHz) || binHz <= 0) return [];
  const first = Math.max(1, Math.floor(TRACE_MIN_HZ / binHz));
  const last = Math.min(bins.length - 2, Math.ceil(maxHz / binHz));
  const levels = bins.slice(first, last + 1).sort();
  if (!levels.length) return [];
  const threshold = Math.max(-90, levels[Math.floor(levels.length / 2)] + 12);
  const peaks: CwPeak[] = [];
  for (let i = first; i <= last; i++) {
    const l = bins[i - 1], c = bins[i], r = bins[i + 1];
    if (!Number.isFinite(c) || c < threshold || c <= l || c <= r) continue;
    const curve = l - 2 * c + r;
    const offset = Number.isFinite(curve) && curve < 0 ? (l - r) / (2 * curve) : 0;
    const hz = (i + offset) * binHz;
    if (hz >= TRACE_MIN_HZ && hz <= maxHz) peaks.push({ hz, level: c });
  }
  return peaks;
}

export function clickedPeak(peaks: CwPeak[], pointerHz: number, toleranceHz: number): CwPeak | undefined {
  return peaks.reduce<CwPeak | undefined>((best, p) => {
    const distance = Math.abs(p.hz - pointerHz);
    return distance <= toleranceHz && (!best || distance < Math.abs(best.hz - pointerHz)) ? p : best;
  }, undefined);
}
