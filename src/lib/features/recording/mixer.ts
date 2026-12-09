/** Bounded mono PCM mixer. Call appendSilence for gaps on the shared sample timeline. */
export class PcmTimelineMixer {
  private position = 0;
  constructor(readonly sampleRate: number, private readonly emit: (chunk: Int16Array) => Promise<void>, readonly maxChunkSamples = 16_384) {
    if (!Number.isInteger(sampleRate) || sampleRate < 1) throw new Error('Invalid PCM sample rate.');
    if (!Number.isInteger(maxChunkSamples) || maxChunkSamples < 1 || maxChunkSamples > 65_536) throw new Error('Invalid chunk size.');
  }
  get samplesWritten(): number { return this.position; }
  async append(rx: Float32Array, tx: Float32Array = new Float32Array(0)): Promise<void> {
    if (rx.length !== tx.length && tx.length !== 0) throw new Error('RX and TX chunks must share a timeline.');
    const length = Math.max(rx.length, tx.length);
    for (let offset = 0; offset < length; offset += this.maxChunkSamples) {
      const count = Math.min(this.maxChunkSamples, length - offset);
      const mixed = new Int16Array(count);
      for (let index = 0; index < count; index++) {
        const value = (rx[offset + index] ?? 0) + (tx[offset + index] ?? 0);
        mixed[index] = Math.round(Math.max(-1, Math.min(1, value)) * (value < 0 ? 32768 : 32767));
      }
      await this.emit(mixed);
      this.position += count;
    }
  }
  async appendSilence(sampleCount: number): Promise<void> {
    if (!Number.isSafeInteger(sampleCount) || sampleCount < 0) throw new Error('Invalid silence duration.');
    while (sampleCount > 0) {
      const count = Math.min(sampleCount, this.maxChunkSamples);
      await this.emit(new Int16Array(count));
      this.position += count;
      sampleCount -= count;
    }
  }
}
