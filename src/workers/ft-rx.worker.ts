import { ftRates, slotSeconds, type FtMode, type FtMessage } from '../lib/features/ftx/rx';
import { parseMonoPcm16 } from '../lib/audio/pcm-wav';

type Codec = { decode(mode: FtMode, samples: Float32Array, replyPriority?: boolean, replyHz?: number): FtMessage[] };
type Request = { mode: FtMode; wav: ArrayBuffer } | {mode: FtMode; pcm: Int16Array; rate: number; replyPriority?: boolean; replyHz?: number};
let codec: Promise<Codec> | undefined;
const codecUrl = '/ftx/codec.js';

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    const decoder = await (codec ??= import(/* @vite-ignore */ codecUrl).then(module => module.createFtxCodec()));
    const {pcm, rate} = 'wav' in data ? parseMonoPcm16(data.wav, ftRates) : data;
    const length = slotSeconds(data.mode) * rate;
    // WSJT-X WAV files may omit the final silence of the last slot.
    const minFrame = (data.mode === 'FT8' ? 12.64 : 5.04) * rate;
    if (pcm.length < minFrame) throw new Error('Nagranie jest krótsze niż pełna ramka wybranego protokołu.');
    const rows: (FtMessage & { slot: number })[] = [];
    let slots = 0;
    for (let offset = 0; offset + minFrame <= pcm.length; offset += length) {
      const samples = new Float32Array(slotSeconds(data.mode) * 12000);
      // Integrate over each output sample interval, including fractional
      // boundaries for 44.1 kHz. Missing trailing silence stays zero.
      const ratio = rate / 12000;
      const available = Math.min(length, pcm.length - offset);
      for (let i = 0; i < samples.length && i * ratio < available; i++) {
        const lo = i * ratio, hi = Math.min((i + 1) * ratio, available);
        let sum = 0;
        for (let k = Math.floor(lo); k < hi; k++)
          sum += pcm[offset+k] * (Math.min(k+1,hi) - Math.max(k,lo));
        samples[i] = sum / (ratio * 32768);
      }
      for (const message of decoder.decode(data.mode, samples, 'pcm' in data && data.replyPriority === true,
        'pcm' in data ? data.replyHz : undefined)) rows.push({...message, slot: slots});
      slots++;
    }
    self.postMessage({rows, slots});
  } catch (error) {
    self.postMessage({error: error instanceof Error ? error.message : 'Błąd dekodowania FT.'});
  }
};
