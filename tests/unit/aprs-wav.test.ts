// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';
import { parseAprsWav } from '../../src/lib/features/aprs/wav';

function wav(samples: number[], options: { encoding?: number; channels?: number; rate?: number } = {}): ArrayBuffer {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const tag = (at: number, text: string) => { for (let i = 0; i < text.length; i++) view.setUint8(at + i, text.charCodeAt(i)); };
  tag(0, 'RIFF'); view.setUint32(4, buffer.byteLength - 8, true); tag(8, 'WAVE'); tag(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, options.encoding ?? 1, true); view.setUint16(22, options.channels ?? 1, true);
  const rate = options.rate ?? 48_000;
  view.setUint32(24, rate, true); view.setUint32(28, rate * (options.channels ?? 1) * 2, true);
  view.setUint16(32, (options.channels ?? 1) * 2, true); view.setUint16(34, 16, true); tag(36, 'data'); view.setUint32(40, dataBytes, true);
  samples.forEach((sample, index) => view.setInt16(44 + index * 2, sample, true));
  return buffer;
}

describe('bounded local APRS WAV parser', () => {
  it('accepts PCM16 mono 48 kHz and preserves signed samples', () => {
    expect(parseAprsWav(wav([-32768, -1, 0, 32767]))).toEqual(new Int16Array([-32768, -1, 0, 32767]));
  });
  it.each([
    [{ channels: 2 }, 'PCM16, mono, 48 kHz'],
    [{ rate: 44_100 }, 'PCM16, mono, 48 kHz'],
    [{ encoding: 3 }, 'PCM16, mono, 48 kHz']
  ])('rejects unsupported format %#', (options, message) => {
    expect(() => parseAprsWav(wav([0, 1], options))).toThrow(message);
  });
  it('rejects truncated chunks and non RIFF files', () => {
    const malformed = wav([0, 1]).slice(0, 43);
    expect(() => parseAprsWav(malformed)).toThrow();
    const wrong = wav([0, 1]); new DataView(wrong).setUint8(0, 0);
    expect(() => parseAprsWav(wrong)).toThrow('RIFF/WAVE');
  });
  it('rejects WAV data longer than the 150 second decode budget', () => {
    const samples = 48_000 * 150 + 1;
    const buffer = new ArrayBuffer(44 + samples * 2);
    const view = new DataView(buffer);
    const tag = (at: number, text: string) => { for (let i = 0; i < text.length; i++) view.setUint8(at + i, text.charCodeAt(i)); };
    tag(0, 'RIFF'); view.setUint32(4, buffer.byteLength - 8, true); tag(8, 'WAVE'); tag(12, 'fmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, 48_000, true);
    view.setUint32(28, 96_000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); tag(36, 'data'); view.setUint32(40, samples * 2, true);
    expect(() => parseAprsWav(buffer)).toThrow('150 sekund');
  });
});
