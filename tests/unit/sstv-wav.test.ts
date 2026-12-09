import { describe, expect, it } from 'vitest';
import { parseSstvWav } from '../../src/lib/features/sstv/wav';
import { pcmToWav } from '../../src/lib/modem/client';

describe('bounded SSTV WAV input', () => {
  it('reads only signed mono PCM16 at 48 kHz', () => {
    const wav = pcmToWav(new Int16Array([-32768, 0, 32767]), 48000);
    expect([...parseSstvWav(wav)]).toEqual([-32768, 0, 32767]);
  });

  it('rejects non-WAV, stereo, wrong-rate and malformed data before decoding', () => {
    const good = pcmToWav(new Int16Array([1, 2]), 48000);
    const badHeader = good.slice(); badHeader[0] = 0;
    const stereo = good.slice(); new DataView(stereo.buffer).setUint16(22, 2, true); new DataView(stereo.buffer).setUint32(28, 192000, true); new DataView(stereo.buffer).setUint16(32, 4, true);
    const wrongRate = good.slice(); new DataView(wrongRate.buffer).setUint32(24, 44100, true); new DataView(wrongRate.buffer).setUint32(28, 88200, true);
    const truncated = good.slice(0, -1);
    for (const bytes of [badHeader, stereo, wrongRate, truncated]) expect(() => parseSstvWav(bytes)).toThrow();
  });

  it('rejects captures above 150 seconds and partial samples', () => {
    const tooLong = new Uint8Array(44 + 48000 * 150 * 2 + 2);
    tooLong.set(new TextEncoder().encode('RIFF'), 0); new DataView(tooLong.buffer).setUint32(4, tooLong.length - 8, true); tooLong.set(new TextEncoder().encode('WAVEfmt '), 8);
    const view = new DataView(tooLong.buffer); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, 48000, true); view.setUint32(28, 96000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); tooLong.set(new TextEncoder().encode('data'), 36); view.setUint32(40, tooLong.length - 44, true);
    expect(() => parseSstvWav(tooLong)).toThrow('150 sekund');
    const partial = pcmToWav(new Int16Array([1]), 48000).slice(0, -1);
    expect(() => parseSstvWav(partial)).toThrow();
  });
});
