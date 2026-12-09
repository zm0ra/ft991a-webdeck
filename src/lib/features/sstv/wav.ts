import { MONO_WAV_MAX_SAMPLES, parseMono48kWav } from '../../audio/pcm-wav';

export const SSTV_SAMPLE_RATE = 48000;
export const SSTV_MAX_SECONDS = 150;
export const SSTV_MAX_SAMPLES = MONO_WAV_MAX_SAMPLES;

/** SSTV's offline RX accepts the shared strict PCM16 mono 48 kHz WAV contract. */
export function parseSstvWav(input: ArrayBuffer | Uint8Array): Int16Array {
  if (input instanceof ArrayBuffer) return parseMono48kWav(input);
  if (!(input instanceof Uint8Array)) throw new Error('WAV wejściowy musi być bajtami.');
  return parseMono48kWav(input.slice().buffer as ArrayBuffer);
}
