import type { RxPcmBlock } from '../../audio/rx-pcm';

export type FtMode = 'FT8' | 'FT4';
export type FtActivity = 'listen' | 'qso' | 'wav';
export type FtMessage = { text: string; hz: number; timeSec: number; score: number; snrDb?:number };
export const slotSeconds = (mode: FtMode) => mode === 'FT8' ? 15 : 7.5;
export const ftRates = [12000, 24000, 44100, 48000, 96000] as const;

// Anchor the first sample to UTC once. Later slots follow the sample clock,
// so main-thread scheduling jitter cannot split a received frame midway.
export class FtSlots {
  private remainingSkip?: number;
  private nextFrame?: number;
  private filled = 0;
  private startUtc = 0;
  private epochUtc?: number;
  private buffer?: Int16Array;
  private emitted = false;
  constructor(private mode: FtMode, private earlyReply?: () => boolean) {}

  push(block: RxPcmBlock, deliveredAt: number, ready: (pcm: Int16Array, utc: number) => void) {
    const {rate, pcm, frame} = block;
    if (!ftRates.some(value => value === rate)) throw new Error('Nieobsługiwana częstotliwość próbkowania USB RX.');
    const length = slotSeconds(this.mode) * rate;
    if (this.nextFrame !== undefined && (this.nextFrame !== frame || this.buffer?.length !== length))
      throw new Error('Przerwa w próbkach USB RX. Uruchom odbiór ponownie.');
    if (block.utcStartMs !== undefined) {
      // Ignore sub-slot timing jitter from the audio rendering clock. A larger
      // absolute deviation would assign samples to the wrong part of the slot.
      const epoch = block.utcStartMs - frame * 1000 / rate;
      if (!Number.isFinite(epoch) || (this.epochUtc !== undefined && Math.abs(epoch-this.epochUtc) > 250))
        throw new Error('Zegar UTC i próbki USB RX rozeszły się o ponad 250 ms. Uruchom odbiór ponownie.');
      this.epochUtc ??= epoch;
    }
    this.nextFrame = frame + pcm.length;
    if (!this.buffer) {
      this.buffer = new Int16Array(length);
      const firstUtc = block.utcStartMs ?? (deliveredAt - 1000 * pcm.length / rate);
      const duration = 1000 * slotSeconds(this.mode);
      this.startUtc = Math.ceil(firstUtc / duration) * duration;
      this.remainingSkip = Math.round((this.startUtc - firstUtc) * rate / 1000);
    }
    let offset = Math.min(this.remainingSkip ?? 0, pcm.length);
    this.remainingSkip = (this.remainingSkip ?? 0) - offset;
    while (offset < pcm.length) {
      const count = Math.min(length - this.filled, pcm.length - offset);
      this.buffer.set(pcm.subarray(offset, offset + count), this.filled);
      this.filled += count;
      offset += count;
      // During a selected contact, deliver the modulated part before the next
      // slot. The decoder pads its input. Keep counting the full slot on the
      // audio clock so an early delivery never shifts the following boundary.
      if (!this.emitted && this.filled < length && this.earlyReply?.() &&
          this.filled >= rate * (this.mode === 'FT8' ? 13.65 : 5.85)) {
        this.emitted = true;
        ready(this.buffer.slice(0, this.filled), this.startUtc);
      }
      if (this.filled === length) {
        if (!this.emitted) ready(this.buffer, this.startUtc);
        this.emitted = false;
        this.buffer = new Int16Array(length);
        this.filled = 0;
        this.startUtc += slotSeconds(this.mode) * 1000;
      }
    }
  }
}
