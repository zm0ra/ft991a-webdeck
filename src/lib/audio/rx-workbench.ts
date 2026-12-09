export type RxAudioMode = 'SSB' | 'FM';
export type RxWorkbenchPreset = 'VOICE' | 'WEAK' | 'CLEAN';
export interface RxBand { lowHz: number; highHz: number }
export interface RxWorkbenchSettings { band: RxBand; gainPercent: number; limiter: boolean }

export function rxSpectrumX(bin: number, sampleRate: number, fftSize: number, axisMaxHz = 4000): number {
  return bin * sampleRate / fftSize / axisMaxHz;
}

export function rxSpectrumBin(xRatio: number, sampleRate: number, fftSize: number, axisMaxHz = 4000): number {
  return Math.floor(xRatio * axisMaxHz * fftSize / sampleRate);
}

const PRESETS: Record<RxAudioMode, Record<RxWorkbenchPreset, RxBand>> = {
  SSB: { VOICE: { lowHz: 300, highHz: 2800 }, WEAK: { lowHz: 250, highHz: 3000 }, CLEAN: { lowHz: 400, highHz: 2400 } },
  FM: { VOICE: { lowHz: 300, highHz: 3000 }, WEAK: { lowHz: 200, highHz: 3200 }, CLEAN: { lowHz: 400, highHz: 2600 } }
};

export function getRxPreset(mode: RxAudioMode, preset: RxWorkbenchPreset): RxBand {
  const band = PRESETS[mode][preset];
  return { lowHz: band.lowHz, highHz: band.highHz };
}

export function clampRxBand(band: RxBand, maxHz: number): RxBand {
  const ceiling = Number.isFinite(maxHz) ? Math.max(100, Math.min(20_000, maxHz)) : 4000;
  const low = Number.isFinite(band.lowHz) ? Math.max(20, Math.min(ceiling - 80, band.lowHz)) : 300;
  const high = Number.isFinite(band.highHz) ? Math.max(low + 80, Math.min(ceiling, band.highHz)) : Math.min(2800, ceiling);
  return { lowHz: low, highHz: high };
}

export function validateRxWorkbench(settings: RxWorkbenchSettings, maxHz: number): RxWorkbenchSettings {
  if (!Number.isFinite(settings.gainPercent) || settings.gainPercent < 0 || settings.gainPercent > 200) {
    throw new Error('Wzmocnienie RX musi mieścić się w zakresie 0-200%.');
  }
  return { band: clampRxBand(settings.band, maxHz), gainPercent: settings.gainPercent, limiter: settings.limiter };
}
