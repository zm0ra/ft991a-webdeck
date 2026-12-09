import { describe, expect, it } from 'vitest';
import { SpeechEnhancer, type SpeechEnhancementMode } from '../../src/lib/audio/speech-enhancer';

const rate = 48000, latency = 1024;

// A synthetic modulated, voiced harmonic complex mixed with reproducible colored noise.
function fixture() {
  const clean = new Float32Array(rate * 4);
  const mixed = new Float32Array(clean.length);
  let seed = 4711, phase = 0, filtered = 0;
  for (let i = 0; i < clean.length; i++) {
    const t = i / rate;
    phase += 2 * Math.PI * (151 + 6 * Math.sin(t * 3)) / rate;
    const envelope = t > 1 ? 0.25 + 0.75 * Math.abs(Math.sin(t * 10)) : 0;
    clean[i] = envelope * (Math.sin(3 * phase) + 0.8 * Math.sin(6 * phase) + 0.6 * Math.sin(11 * phase)) * 0.035;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    filtered = 0.76 * filtered + 0.24 * (seed / 2 ** 31 - 1);
    mixed[i] = clean[i] + 0.20 * filtered;
  }
  return { clean, mixed };
}
function render(mode: SpeechEnhancementMode, input: Float32Array) {
  const processor = new SpeechEnhancer();
  processor.setMode(mode);
  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i += 128) {
    processor.process(input.subarray(i, i + 128), out.subarray(i, i + 128));
  }
  return out;
}
function energy(buffer: Float32Array, start: number, end: number) {
  let sum = 0;
  for (let i = start; i < end; i++) sum += buffer[i] ** 2;
  return sum;
}
function snr(clean: Float32Array, observed: Float32Array, delay: number) {
  let residual = 0;
  const start = rate * 2, end = observed.length - latency;
  for (let i = start; i < end; i++) residual += (clean[i] - observed[i + delay]) ** 2;
  return 10 * Math.log10(energy(clean, start, end) / residual);
}
describe('RX monitoring speech reduction', () => {
  it('does not replay buffered audio when level zero resumes on silence after bypass', () => {
    const processor = new SpeechEnhancer();
    processor.setContinuous(true);
    // Stop partway through an FFT hop, as an AudioWorklet control message can.
    const tone = Float32Array.from({ length: 4096 + 128 }, (_, i) =>
      0.1 * Math.sin(2 * Math.PI * 730 * i / rate));
    const heard = new Float32Array(tone.length);
    processor.process(tone, heard);
    expect(heard.some(sample => Math.abs(sample) > 0.001)).toBe(true);

    processor.setContinuous(false);
    const silence = new Float32Array(rate);
    processor.process(silence, new Float32Array(rate));
    processor.setContinuous(true);
    const resumed = new Float32Array(4096).fill(NaN);
    for (let i = 0; i < resumed.length; i += 128) {
      processor.process(silence.subarray(0, 128), resumed.subarray(i, i + 128));
    }
    expect(resumed.every(sample => sample === 0)).toBe(true);
  });

  it('passes unprocessed off-mode PCM exactly, handles silence without NaNs or stale samples', () => {
    const { mixed } = fixture();
    expect(render('off', mixed)).toEqual(mixed);
    const processor = new SpeechEnhancer();
    processor.setMode('strong');
    for (let i = 0; i < 2048; i += 128) processor.process(mixed.subarray(i, i+128), new Float32Array(128));
    processor.setMode('off'); processor.setMode('normal');
    const silence = new Float32Array(3072);
    processor.process(undefined, silence);
    expect(silence.every(value => value === 0)).toBe(true);
  });
  it('attenuates noise more in strong mode and improves weak modulated harmonic SNR', () => {
    const { clean, mixed } = fixture();
    const normal = render('normal', mixed), strong = render('strong', mixed);
    const noise = (signal: Float32Array) => energy(signal, rate / 2, rate * 0.95);
    expect(noise(normal)).toBeLessThan(noise(mixed) * 0.4);
    expect(noise(strong)).toBeLessThan(noise(normal));
    const input = snr(clean, mixed, 0);
    expect(input).toBeLessThan(0);
    expect(snr(clean, normal, latency)).toBeGreaterThan(input + 3);
    expect(snr(clean, strong, latency)).toBeGreaterThan(input + 3);
  });
});
