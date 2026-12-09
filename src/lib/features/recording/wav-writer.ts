/** Incremental mono PCM16 WAV writer. The sink owns durable storage and recovery. */
export interface RandomAccessByteSink {
  write(bytes: Uint8Array): Promise<void>;
  patch(offset: number, bytes: Uint8Array): Promise<void>;
}

const HEADER_BYTES = 44;
const MAX_DATA_BYTES = 0xffff_ffff - 36;
const MAX_CHUNK_SAMPLES = 65_536;

export function createPcmWavHeader(sampleRate: number, dataBytes: number): Uint8Array {
  if (!Number.isInteger(sampleRate) || sampleRate < 1 || sampleRate > 0x7fff_ffff || !Number.isSafeInteger(dataBytes) || dataBytes < 0 || dataBytes > MAX_DATA_BYTES || dataBytes % 2 !== 0) throw new Error('Invalid WAV header dimensions.');
  const bytes = new Uint8Array(HEADER_BYTES);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index++) bytes[offset + index] = value.charCodeAt(index);
  };
  text(0, 'RIFF'); view.setUint32(4, 36 + dataBytes, true); text(8, 'WAVE');
  text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, 1, true); view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true);
  view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, dataBytes, true);
  return bytes;
}

/** Chunks are encoded and released on each append; no session-sized buffer is retained. */
export class PcmWavWriter {
  private dataBytes = 0;
  private headerWritten = false;
  private state: 'open' | 'writing' | 'finalizing' | 'complete' | 'failed' = 'open';
  constructor(private readonly sink: RandomAccessByteSink, readonly sampleRate: number) {
    if (!Number.isInteger(sampleRate) || sampleRate < 1 || sampleRate > 0x7fff_ffff) throw new Error('Invalid WAV sample rate.');
  }
  get samplesWritten(): number { return this.dataBytes / 2; }
  async append(samples: Int16Array): Promise<void> {
    this.assertOpen();
    if (!samples.length) return;
    if (samples.length > MAX_CHUNK_SAMPLES) throw new Error('WAV chunk exceeds the sample limit.');
    const bytesLength = samples.length * 2;
    if (this.dataBytes + bytesLength > MAX_DATA_BYTES) throw new Error('WAV RIFF size limit exceeded.');
    const bytes = new Uint8Array(bytesLength);
    const view = new DataView(bytes.buffer);
    for (let index = 0; index < samples.length; index++) view.setInt16(index * 2, samples[index]!, true);
    this.state = 'writing';
    try {
      if (!this.headerWritten) { await this.sink.write(createPcmWavHeader(this.sampleRate, 0)); this.headerWritten = true; }
      await this.sink.write(bytes);
      this.dataBytes += bytesLength;
      this.state = 'open';
    }
    catch (error) { this.state = 'failed'; throw error; }
  }
  async finalize(): Promise<{ samples: number; bytes: number }> {
    this.assertOpen();
    if (this.dataBytes === 0) { this.state = 'complete'; return { samples: 0, bytes: 0 }; }
    this.state = 'finalizing';
    try {
      await this.sink.patch(0, createPcmWavHeader(this.sampleRate, this.dataBytes));
      this.state = 'complete';
      return { samples: this.samplesWritten, bytes: this.dataBytes + HEADER_BYTES };
    } catch (error) { this.state = 'failed'; throw error; }
  }
  private assertOpen(): void { if (this.state !== 'open') throw new Error(`WAV writer is ${this.state}.`); }
}
