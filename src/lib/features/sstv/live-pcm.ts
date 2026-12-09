import { SSTV_MAX_SAMPLES, SSTV_SAMPLE_RATE } from './wav';

export const SSTV_MAX_QUEUED_SAMPLES = SSTV_SAMPLE_RATE;
export interface SstvLivePcmBlock { pcm: Int16Array; rate: number; frame: number }

export function validateSstvLiveBlock(block: SstvLivePcmBlock, expectedFrame: number | null, acceptedSamples: number): void {
  if (block.rate !== SSTV_SAMPLE_RATE) throw new Error(`Odbiór ma ${block.rate} Hz; SSTV wymaga ${SSTV_SAMPLE_RATE} Hz.`);
  if (!(block.pcm instanceof Int16Array) || block.pcm.length < 1 || !Number.isSafeInteger(block.frame) || block.frame < 0) throw new Error('Wspólny odbiór przekazał niepoprawny blok SSTV PCM.');
  if (expectedFrame !== null && block.frame !== expectedFrame) throw new Error('Przerwa lub zmiana pozycji próbek w wejściu SSTV. Odbiór zatrzymano, bez uzupełniania ciszą.');
  if (acceptedSamples + block.pcm.length > SSTV_MAX_SAMPLES) throw new Error('Odbiór SSTV zatrzymano po osiągnięciu limitu 150 sekund.');
}

export function validateSstvPendingSamples(pendingSamples: number, incomingSamples: number): void {
  if (!Number.isSafeInteger(pendingSamples) || pendingSamples < 0 || !Number.isSafeInteger(incomingSamples) || incomingSamples < 1 || pendingSamples + incomingSamples > SSTV_MAX_QUEUED_SAMPLES) {
    throw new Error('Kolejka SSTV przeciążona przez ponad sekundę. Odbiór zatrzymano.');
  }
}
