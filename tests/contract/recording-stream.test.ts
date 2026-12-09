import { describe, expect, it } from 'vitest';
import { PcmTimelineMixer } from '../../src/lib/features/recording/mixer';
import { PcmWavWriter, type RandomAccessByteSink } from '../../src/lib/features/recording/wav-writer';

class MemorySink implements RandomAccessByteSink {
  bytes = new Uint8Array();
  async write(chunk: Uint8Array): Promise<void> {
    const joined = new Uint8Array(this.bytes.length + chunk.length);
    joined.set(this.bytes); joined.set(chunk, this.bytes.length); this.bytes = joined;
  }
  async patch(offset: number, chunk: Uint8Array): Promise<void> { this.bytes.set(chunk, offset); }
}

describe('bounded PCM recording foundation', () => {
  it('keeps silence and RX/TX aligned at the actual sample rate in bounded chunks', async () => {
    const sink = new MemorySink();
    const wav = new PcmWavWriter(sink, 44_100);
    const sizes: number[] = [];
    const mixer = new PcmTimelineMixer(44_100, async chunk => { sizes.push(chunk.length); await wav.append(chunk); }, 2);
    await mixer.append(new Float32Array([0.5, -0.5]), new Float32Array([0.25, 0.25]));
    await mixer.appendSilence(5);
    await mixer.append(new Float32Array([1, 0]), new Float32Array([1, 0]));
    const result = await wav.finalize();
    const view = new DataView(sink.bytes.buffer);
    expect(view.getUint32(24, true)).toBe(44_100);
    expect(view.getUint32(40, true)).toBe(18);
    expect(result).toEqual({ samples: 9, bytes: 62 });
    expect(mixer.samplesWritten).toBe(9);
    expect(sizes.every(size => size <= 2)).toBe(true);
    expect(Array.from({ length: 5 }, (_, index) => view.getInt16(48 + index * 2, true))).toEqual([0, 0, 0, 0, 0]);
    expect(view.getInt16(44, true)).toBe(24_575);
    expect(view.getInt16(58, true)).toBe(32_767);
  });

  it('keeps empty sessions distinct and leaves failed finalization incomplete', async () => {
    const empty = new MemorySink();
    const emptyWriter = new PcmWavWriter(empty, 48_000);
    expect(await emptyWriter.finalize()).toEqual({ samples: 0, bytes: 0 });
    expect(empty.bytes.length).toBe(0);
    const failing: RandomAccessByteSink = { write: async () => {}, patch: async () => { throw new Error('quota'); } };
    const writer = new PcmWavWriter(failing, 48_000);
    await writer.append(new Int16Array([1]));
    await expect(writer.finalize()).rejects.toThrow('quota');
    await expect(writer.finalize()).rejects.toThrow('failed');
  });
  it('rejects overlapping writes and finalization while the sink is pending', async () => {
    const sink = new MemorySink();
    const write = sink.write.bind(sink);
    let resume: () => void = () => {};
    const pending = new Promise<void>(resolve => { resume = resolve; });
    sink.write = async chunk => { await pending; await write(chunk); };
    const writer = new PcmWavWriter(sink, 48_000);
    await expect(writer.append(new Int16Array(65_537))).rejects.toThrow('sample limit');
    const append = writer.append(new Int16Array([1]));
    await expect(writer.append(new Int16Array([2]))).rejects.toThrow('writing');
    await expect(writer.finalize()).rejects.toThrow('writing');
    resume();
    await append;
    expect(await writer.finalize()).toEqual({ samples: 1, bytes: 46 });
  });

});
