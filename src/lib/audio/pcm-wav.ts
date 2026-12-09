// SPDX-License-Identifier: GPL-3.0-only
export const MONO_WAV_MAX_SAMPLES = 48_000 * 150;
export const MONO_WAV_MAX_BYTES = 16 * 1024 * 1024;

/** Parse a bounded RIFF/WAVE PCM16 mono 48 kHz file without opening audio APIs. */
export function parseMono48kWav(buffer: ArrayBuffer): Int16Array {
  return parseMonoPcm16(buffer, [48_000]).pcm;
}

export function parseMonoPcm16(buffer: ArrayBuffer, rates: readonly number[]): { pcm: Int16Array; rate: number } {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 44 || buffer.byteLength > MONO_WAV_MAX_BYTES) {
    throw new Error('WAV musi mieć od 44 bajtów do 16 MiB.');
  }
  const view = new DataView(buffer);
  const tag = (offset: number) => String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE' || view.getUint32(4, true) + 8 !== buffer.byteLength) throw new Error('Niepoprawny nagłówek RIFF/WAVE.');

  let format: { encoding: number; channels: number; rate: number; byteRate: number; align: number; bits: number } | null = null;
  let dataOffset = -1;
  let dataLength = -1;
  let offset = 12;
  while (offset < buffer.byteLength) {
    if (offset + 8 > buffer.byteLength) throw new Error('Niekompletny nagłówek chunk WAV.');
    const name = tag(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    const end = body + size;
    if (end > buffer.byteLength || end < body) throw new Error('Chunk WAV wykracza poza plik.');
    if (name === 'fmt ') {
      if (format || size < 16) throw new Error('Brakuje poprawnego formatu WAV.');
      format = {
        encoding: view.getUint16(body, true), channels: view.getUint16(body + 2, true),
        rate: view.getUint32(body + 4, true), byteRate: view.getUint32(body + 8, true),
        align: view.getUint16(body + 12, true), bits: view.getUint16(body + 14, true)
      };
    } else if (name === 'data') {
      if (dataOffset >= 0) throw new Error('WAV musi zawierać jeden blok danych.');
      dataOffset = body;
      dataLength = size;
    }
    offset = end + (size & 1);
    if (offset > buffer.byteLength) throw new Error('Brakuje bajtu wyrównania chunk WAV.');
  }
  if (!format || dataOffset < 0 || dataLength < 2 || dataLength % 2 !== 0) throw new Error('Brakuje poprawnych próbek WAV.');
  if (format.encoding !== 1 || format.channels !== 1 || !rates.includes(format.rate) || format.byteRate !== 2 * format.rate || format.align !== 2 || format.bits !== 16) {
    throw new Error(`Wybierz WAV PCM16, mono, ${rates.map(rate => rate / 1000).join(' / ')} kHz.`);
  }
  const samples = dataLength / 2;
  if (samples > format.rate * 150) throw new Error('WAV przekracza limit 150 sekund.');
  const pcm = new Int16Array(samples);
  for (let i = 0; i < samples; i++) pcm[i] = view.getInt16(dataOffset + i * 2, true);
  return {pcm, rate: format.rate};
}
