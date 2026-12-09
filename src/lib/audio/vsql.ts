export interface VsqlOptions {
  enabled: boolean;
  threshold?: number;
  mode: string;
  frequencyHz?: number;
}

const MAX_HZ = 4000;
const DB_FLOOR = -100;
const APRS_FREQUENCY_HZ = 144_800_000;

function usesFmNoiseDetector(mode: string): boolean {
  const normalized = mode.trim().toUpperCase();
  return normalized.startsWith('FM') || normalized === 'DATA-FM';
}

/** Count distinct peaks above the local noise on both sides. An absolute
 * level or a quiet FM discriminator alone cannot establish modulation. */
function hasModulation(bins: ArrayLike<number>, previous: Uint8Array, current: Uint8Array,
  allowSingleTone: boolean, continuing: boolean, factor: number): boolean {
  const perHz = (bins.length - 1) / MAX_HZ;
  const guard = Math.max(1, Math.round(55 * perHz));
  const surround = Math.max(guard + 2, Math.round(180 * perHz));
  const left = new Float32Array(surround - guard);
  const right = new Float32Array(left.length);
  const midpoint = Math.floor(left.length / 2);
  const upper = Math.min(Math.floor(3000 * perHz), bins.length - surround);
  let peaks = 0;
  let previousPeak = -Infinity;
  current.fill(0);
  for (let i = Math.max(surround, Math.ceil(220 * perHz)); i < upper; i++) {
    // The FFT is normalized so .01 corresponds to 1 dB.
    const peak = bins[i];
    if (!Number.isFinite(peak) || peak < 0.22 || peak <= bins[i - 1] || peak < bins[i + 1]) continue;
    for (let j = 0; j < left.length; j++) {
      left[j] = bins[i - guard - j];
      right[j] = bins[i + guard + j];
    }
    left.sort(); right.sort();
    const localFloor = Math.max(left[midpoint], right[midpoint]);
    const prominence = peak - localFloor;
    if (prominence < 0.095 * factor) continue;
    const age = Math.min(3, 1 + Math.max(previous[i - 1], previous[i], previous[i + 1]));
    current[i] = age;
    // Weak peaks must recur at the same frequency. A random FFT spike can
    // be prominent in one frame but is unlikely to survive three frames.
    if (prominence < 0.18 * factor && age < (continuing ? 2 : 3)) continue;
    if (i - previousPeak < 150 * perHz) continue;
    previousPeak = i;
    peaks++;
  }
  return peaks >= (allowSingleTone ? 1 : 2);
}

// Average powers across perceptual bands: nearby speech harmonics can rise
// together even when no individual peak clears the local prominence test.
const BAND_EDGES = [80, 240, 450, 750, 1100, 1550, 2050, 2550, 3150, 3850];
class SpeechBandFloor {
  private floor = new Float64Array(BAND_EDGES.length - 1);
  private levels = new Float64Array(this.floor.length);
  private ratios = new Float64Array(this.floor.length);
  private frames = 0;

  private previousCandidate = -Infinity;

  reset(): void { this.frames = 0; this.previousCandidate = -Infinity; }

  update(bins: ArrayLike<number>, structured: boolean, continuing: boolean, now: number, ssb: boolean, factor: number): boolean {
    const scale = (bins.length - 1) / MAX_HZ;
    for (let b = 0; b < this.levels.length; b++) {
      const first = Math.ceil(BAND_EDGES[b] * scale);
      const end = Math.ceil(BAND_EDGES[b + 1] * scale);
      let power = 0;
      for (let i = first; i < end; i++) power += 10 ** (10 * (bins[i] - 1));
      this.levels[b] = power / Math.max(1, end - first);
    }
    // A disconnected or entirely silent source is not a measurement of
    // receiver noise. Calibrate only after real broadband input appears.
    if (!this.frames && this.levels.filter(power => power > 1e-9).length < 4) return false;
    const learning = this.frames < 6;
    let raised = 0, near = 0, strongest = 0;
    for (let b = 0; b < this.levels.length; b++) {
      if (!this.frames) this.floor[b] = this.levels[b];
      const ratio = this.levels[b] / Math.max(1e-10, this.floor[b]);
      this.ratios[b] = ratio;
      if (ratio > 2.0) raised++;
      if (ratio > 1.45) near++;
      strongest = Math.max(strongest, ratio);
    }
    // A gain step raises all bands together. Require a shaped change as
    // well, so switching from silence to receiver hiss cannot latch open.
    const medianRatio = this.ratios.sort()[Math.floor(this.ratios.length / 2)];
    const candidate = !learning && raised >= 2 && strongest > factor * (ssb ? 2.8 : 4) && strongest > factor * (ssb ? 2 : 2.5) * medianRatio;
    const pronounced = raised >= 3 && strongest > 12 && strongest > 5 * medianRatio;
    // Confirm isolated, marginal onsets. During a syllable allow weaker
    // formant evidence without holding the gate on flat background noise.
    const detected = candidate && (pronounced || continuing || now - this.previousCandidate <= 75) ||
      !learning && continuing && near >= 2 && strongest > 2.5 && strongest > 1.9 * medianRatio;
    if (candidate) this.previousCandidate = now;
    if (!candidate && !detected && !structured) {
      this.frames++;
      const rate = learning ? 1 / this.frames : 0.06;
      for (let b = 0; b < this.floor.length; b++) this.floor[b] += rate * (this.levels[b] - this.floor[b]);
    }
    return detected;
  }
}

export class VsqlDetector {
  private floor = new SpeechBandFloor();
  private open = false;
  private lastModulationAt = -Infinity;

  private previous = new Uint8Array(0);
  private current = new Uint8Array(0);
  private lastFrameAt = -Infinity;

  reset(): void {
    this.floor.reset();
    this.open = false;
    this.lastModulationAt = this.lastFrameAt = -Infinity;
    this.previous.fill(0);
  }
  get isOpen(): boolean { return this.open; }

  update(bins: ArrayLike<number>, options: VsqlOptions, now = Date.now()): boolean {
    const mode = options.mode.trim().toUpperCase();
    if (!options.enabled || mode === 'CW-U' || mode === 'CW-L') {
      this.reset();
      return this.open = true;
    }
    const aprs = usesFmNoiseDetector(mode) && options.frequencyHz !== undefined &&
      Math.abs(options.frequencyHz - APRS_FREQUENCY_HZ) < 5000;
    // Data modes can intentionally contain only one keyed tone.
    const keyed = /^(RTTY|DATA)/.test(mode);
    if (this.previous.length !== bins.length) {
      this.previous = new Uint8Array(bins.length);
      this.current = new Uint8Array(bins.length);
    }
    if (aprs || bins.length < 16) { this.reset(); return false; }
    if (now - this.lastFrameAt > 150) this.previous.fill(0);
    this.lastFrameAt = now;
    const continuing = this.open && now - this.lastModulationAt < 120;
    const factor = 1 + 0.12 * (Math.max(1, Math.min(5, options.threshold ?? 3)) - 3);
    const structured = hasModulation(bins, this.previous, this.current, keyed, continuing, factor);
    const ssb = mode === 'LSB' || mode === 'USB';
    const detected = this.floor.update(bins, structured, continuing, now, ssb, factor) || structured;
    let varying = false;
    if (ssb && this.open && now - this.lastModulationAt <= 260 / factor) {
      for (let i = 1; i < bins.length; i++) {
        if (Math.abs(bins[i]-bins[i-1]) > 0.015) { varying = true; break; }
      }
    }
    this.open = detected || varying;
    [this.previous, this.current] = [this.current, this.previous];
    if (detected) this.lastModulationAt = now;
    return this.open;
  }
}

/** Hann-window PCM FFT, matching the reference detector's input scale and 0-4 kHz bins. */
export function pcmToVsqlSpectrum(samples: ArrayLike<number>, sampleRate: number, outputBins = 256): Float32Array {
  const size = samples.length;
  const result = new Float32Array(outputBins);
  if (size < 2 || (size & (size - 1)) !== 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) return result;

  const real = new Float64Array(size), imaginary = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    const sample = Number.isFinite(samples[i]) ? samples[i] : 0;
    const window = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (size - 1)));
    real[i] = sample * window;
  }

  for (let i = 1, j = 0; i < size; i++) {
    let bit = size >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [real[i], real[j]] = [real[j], real[i]];
      [imaginary[i], imaginary[j]] = [imaginary[j], imaginary[i]];
    }
  }
  for (let length = 2; length <= size; length <<= 1) {
    const angle = -2 * Math.PI / length;
    const stepReal = Math.cos(angle), stepImaginary = Math.sin(angle), half = length >> 1;
    for (let offset = 0; offset < size; offset += length) {
      let factorReal = 1, factorImaginary = 0;
      for (let j = 0; j < half; j++) {
        const even = offset + j, odd = even + half;
        const oddReal = real[odd] * factorReal - imaginary[odd] * factorImaginary;
        const oddImaginary = real[odd] * factorImaginary + imaginary[odd] * factorReal;
        real[odd] = real[even] - oddReal;
        imaginary[odd] = imaginary[even] - oddImaginary;
        real[even] += oddReal;
        imaginary[even] += oddImaginary;
        const nextReal = factorReal * stepReal - factorImaginary * stepImaginary;
        factorImaginary = factorReal * stepImaginary + factorImaginary * stepReal;
        factorReal = nextReal;
      }
    }
  }

  const usable = Math.min(size >> 1, Math.floor(MAX_HZ * size / sampleRate) + 1);
  if (!usable) return result;
  const normalized = new Float32Array(usable), reference = size / 2;
  for (let i = 0; i < usable; i++) {
    const magnitude = Math.hypot(real[i], imaginary[i]) / reference;
    const db = 20 * Math.log10(magnitude + 1e-12);
    normalized[i] = Math.max(0, Math.min(1, (db - DB_FLOOR) / -DB_FLOOR));
  }
  if (usable === 1) { result.fill(normalized[0]); return result; }
  for (let i = 0; i < outputBins; i++) {
    const position = i / (outputBins - 1) * (usable - 1);
    const low = Math.floor(position), high = Math.min(usable - 1, low + 1), fraction = position - low;
    result[i] = normalized[low] * (1 - fraction) + normalized[high] * fraction;
  }
  return result;
}
