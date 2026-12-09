export type SpeechEnhancementMode = 'off' | 'normal' | 'strong';

const FRAME = 1024;
const HOP = FRAME / 2;

/** Mono, 50%-overlapped short-time Fourier processing of the local RX monitor. */
export class SpeechEnhancer {
  private mode: SpeechEnhancementMode = 'off';
  private readonly time = new Float32Array(FRAME);
  private readonly re = new Float64Array(FRAME);
  private readonly im = new Float64Array(FRAME);
  private readonly window = new Float64Array(FRAME);
  private readonly cosine = new Float64Array(HOP);
  private readonly sine = new Float64Array(HOP);
  private readonly reversed = new Uint16Array(FRAME);
  private readonly tail = new Float32Array(HOP);
  private readonly output = new Float32Array(HOP);
  private readonly power = new Float64Array(HOP + 1);
  private readonly noise = new Float64Array(HOP + 1);
  private readonly mask = new Float64Array(HOP + 1);
  private cursor = 0;
  private first = true;
  private continuous = false;
  private toneAge = new Uint16Array(HOP + 1);
  private toneGain = new Float64Array(HOP + 1).fill(1);
  private priorClean = new Float64Array(HOP + 1);

  setContinuous(active: boolean): void {
    if (active !== this.continuous) {
      if (this.mode === 'off') this.resetBufferedAudio();
      this.priorClean.fill(0);
      this.toneAge.fill(0);
      this.toneGain.fill(1);
    }
    this.continuous = active;
  }

  constructor() {
    for (let i = 0; i < FRAME; i++) {
      // Sine window squared sums to unity across consecutive half-frames.
      this.window[i] = Math.sin(Math.PI * (i + 0.5) / FRAME);
      this.reversed[i] = (this.reversed[i >> 1] >> 1) | ((i & 1) * HOP);
    }
    for (let i = 0; i < HOP; i++) {
      this.cosine[i] = Math.cos(2 * Math.PI * i / FRAME);
      this.sine[i] = Math.sin(2 * Math.PI * i / FRAME);
    }
  }

  setMode(mode: SpeechEnhancementMode): void {
    if (this.mode === mode) return;
    if (!this.continuous && (this.mode === 'off' || mode === 'off')) this.resetBufferedAudio();
    this.mode = mode;
  }

  private resetBufferedAudio(): void {
    this.time.fill(0);
    this.tail.fill(0);
    this.output.fill(0);
    this.mask.fill(0);
    this.cursor = 0;
    this.first = true;
  }

  process(input: Float32Array | undefined, output: Float32Array): void {
    if (this.mode === 'off' && !this.continuous) {
      if (input) output.set(input); else output.fill(0);
      return;
    }
    for (let i = 0; i < output.length; i++) {
      this.time[HOP + this.cursor] = input?.[i] ?? 0;
      output[i] = this.output[this.cursor++];
      if (this.cursor === HOP) {
        this.renderFrame();
        this.time.copyWithin(0, HOP);
        this.cursor = 0;
      }
    }
  }

  private renderFrame(): void {
    for (let i = 0; i < FRAME; i++) this.re[i] = this.time[i] * this.window[i];
    this.im.fill(0);
    this.transform(false);
    const strong = this.mode === 'strong';
    for (let k = 0; k <= HOP; k++) {
      const instantaneous = this.re[k] ** 2 + this.im[k] ** 2;
      this.power[k] = this.first ? instantaneous : 0.70 * this.power[k] + 0.30 * instantaneous;
    }
    if (this.continuous) {
      // Prefer sustained narrow carriers. Short voiced peaks must pass.
      for (let k = 3; k < HOP - 3; k++) {
        const center = this.power[k];
        const flank = (this.power[k-3] + this.power[k+3]) / 2;
        const peak = center > 10 * flank && center > this.power[k-1] && center >= this.power[k+1];
        this.toneAge[k] = peak ? Math.min(120,this.toneAge[k]+1) : Math.max(0,this.toneAge[k]-4);
      }
    }
    for (let k = 0; k <= HOP; k++) {
      const power = this.power[k];
      // Bootstrap from neighboring bins to avoid learning an ongoing voiced harmonic as noise.
      const adjacent = (this.power[Math.max(0, k - 3)] + this.power[Math.min(HOP, k + 3)]) / 2;
      const previous = this.first ? Math.min(power, adjacent) : this.noise[k];
      const tracking = power < previous ? 0.075 : power < 2.4 * previous ? 0.035 : 0.001;
      const localFloor = 0.6 * Math.min(power, adjacent);
      const floor = Math.max(1e-12, localFloor, previous + tracking * (power - previous));
      this.noise[k] = floor;
      const snr = Math.max(0, power / floor - (strong ? 1.9 : 1.45));
      let target = Math.max(strong ? 0.045 : 0.13, snr / (snr + (strong ? 2 : 1)));
      if (this.continuous) {
        // Decision-directed Wiener gain. Carry clean power across adjacent
        // frames to reduce isolated musical-noise peaks between syllables.
        const posterior = (this.re[k] ** 2 + this.im[k] ** 2) / floor;
        const prior = 0.88 * this.priorClean[k] / floor + 0.12 * Math.max(0, posterior - 1);
        const wiener = prior / (prior + (strong ? 1.6 : 1));
        target = Math.max(strong ? 0.06 : 0.10, Math.sqrt(wiener * target));
        this.priorClean[k] = target * target * power;
      }
      // Preserve the onset of a consonant, then release more slowly so its
      // weaker tail does not break into a succession of narrow peaks.
      const release = this.continuous ? 0.16 : 0.32;
      this.mask[k] += (target > this.mask[k] ? 0.62 : release) * (target - this.mask[k]);
    }
    for (let k = 0; k <= HOP; k++) {
      let gain = this.mask[k];
      if (this.continuous) {
        // Smooth the suppression mask, leaving input phase and fine
        // harmonic structure intact. Apply carrier rejection afterwards.
        const left = this.mask[Math.max(0, k-1)];
        const right = this.mask[Math.min(HOP, k+1)];
        gain = Math.max(0.94 * gain, 0.60 * gain + 0.20 * (left + right));
        // A speech formant spans several bins. Share gain across that
        // region when neighbours carry signal; suppress isolated noise.
        const outerLeft = this.mask[Math.max(0, k - 2)];
        const outerRight = this.mask[Math.min(HOP, k + 2)];
        const support = (2 * (left + right) + outerLeft + outerRight) / 6;
        const presence = Math.min(1, Math.max(0, (Math.max(support, 0.75 * gain) - 0.18) / 0.32));
        const grouped = 0.68 * gain + 0.32 * support;
        gain = Math.max(0.96 * gain, grouped) * (0.86 + 0.22 * presence);
        const age = Math.max(this.toneAge[k], this.toneAge[k-1] || 0, this.toneAge[k+1] || 0);
        const wanted = age > 28 ? 0.045 : 1;
        this.toneGain[k] += (wanted < this.toneGain[k] ? 0.18 : 0.08) * (wanted - this.toneGain[k]);
        gain *= this.toneGain[k];
      }
      this.re[k] *= gain;
      this.im[k] *= gain;
      if (k > 0 && k < HOP) {
        this.re[FRAME - k] *= gain;
        this.im[FRAME - k] *= gain;
      }
    }
    this.first = false;
    this.transform(true);
    for (let i = 0; i < HOP; i++) {
      this.output[i] = this.tail[i] + this.re[i] * this.window[i] / FRAME;
      this.tail[i] = this.re[i + HOP] * this.window[i + HOP] / FRAME;
    }
  }

  private transform(inverse: boolean): void {
    const { re, im } = this;
    for (let i = 0; i < FRAME; i++) {
      const j = this.reversed[i];
      if (j <= i) continue;
      const r = re[i], v = im[i];
      re[i] = re[j]; im[i] = im[j]; re[j] = r; im[j] = v;
    }
    for (let width = 2; width <= FRAME; width *= 2) {
      const half = width / 2, stride = FRAME / width;
      for (let base = 0; base < FRAME; base += width) {
        for (let j = 0; j < half; j++) {
          const left = base + j, right = left + half;
          const c = this.cosine[j * stride], s = (inverse ? 1 : -1) * this.sine[j * stride];
          const r = c * re[right] - s * im[right], v = c * im[right] + s * re[right];
          re[right] = re[left] - r; im[right] = im[left] - v;
          re[left] += r; im[left] += v;
        }
      }
    }
  }
}
