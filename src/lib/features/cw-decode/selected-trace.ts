// SPDX-License-Identifier: GPL-3.0-only
// Accept self-identification only. A callsign before DE is normally the addressee.
const callPart = /^(?=[A-Z0-9]{1,5}\d[A-Z]{1,5}$)[A-Z0-9]*[A-Z][A-Z0-9]*\d[A-Z]{1,5}$/;

export function looksLikeCall(word: string) {
  const parts = word.split('/');
  return parts.length <= 3 && parts.every(part => /^[A-Z0-9]{1,12}$/.test(part))
    && parts.filter(part => callPart.test(part)).length === 1;
}

export class CwSender {
  private previous = '';
  private cqCandidate = '';
  private lastWordAt = 0;

  reset() {
    this.previous = '';
    this.cqCandidate = '';
  }

  read(text: string, at = Date.now()): string | undefined {
    if (at - this.lastWordAt > 8000) this.reset();
    this.lastWordAt = at;
    let found: string | undefined;
    for (const word of text.toUpperCase().trim().split(/\s+/)) {
      const isCall = looksLikeCall(word);
      // A repeated callsign immediately following CQ also identifies the caller.
      if (isCall && (this.previous === 'DE' || word === this.cqCandidate)) found = word;
      this.cqCandidate = this.previous === 'CQ' && isCall ? word : '';
      this.previous = word;
    }
    return found;
  }
}

// Two cascaded narrow bandpass sections isolate the clicked carrier before keying detection.
export class CwTraceFilter {
  private b = 0;
  private a1 = 0;
  private a2 = 0;
  private readonly z1 = new Float64Array(2);
  private readonly z2 = new Float64Array(2);

  constructor(hz: number, private readonly rate: number, private readonly bandwidth = 40) { this.tune(hz); }

  tune(hz:number) {
    const omega = 2 * Math.PI * hz / this.rate;
    const alpha = Math.sin(omega) * this.bandwidth / (2 * hz);
    this.b = alpha / (1 + alpha);
    this.a1 = -2 * Math.cos(omega) / (1 + alpha);
    this.a2 = (1 - alpha) / (1 + alpha);
  }

  reset() { this.z1.fill(0); this.z2.fill(0); }

  process(input: Int16Array) {
    const output = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      let x = input[i];
      for (let k = 0; k < this.z1.length; k++) {
        const y = this.b * x + this.z1[k];
        this.z1[k] = this.z2[k] - this.a1 * y;
        this.z2[k] = -this.b * x - this.a2 * y;
        x = y;
      }
      output[i] = Math.max(-32768, Math.min(32767, Math.round(x)));
    }
    return output;
  }
}

// Classify marks in the unfiltered PCM, independently of the fixed-pitch decoder.
// The Hann window rejects distant carriers, the two side probes reject a lobe
// whose actual maximum is displaced from the selected trace.
export class CwCarrierEvidence {
  private readonly frame = new Float32Array(3072);
  private readonly window = Float32Array.from({ length: 3072 }, (_, i) =>
    0.5 - 0.5 * Math.cos(2 * Math.PI * i / 3071));
  private coefficients: number[] = [];
  private fill = 0;
  private sinceMark = Infinity;
  private marks = 0;
  private offCenter = 0;

  constructor(hz: number, private readonly rate: number) { this.tune(hz); }

  tune(hz:number) {
    this.coefficients = [0,-24,24,-96,96,-192,192].map(offset =>
      2 * Math.cos(2 * Math.PI * (hz + offset) / this.rate));
  }

  reset() {
    this.fill = 0;
    this.sinceMark = Infinity;
    this.marks = this.offCenter = 0;
  }

  push(samples: Int16Array) {
    for (let offset = 0; offset < samples.length;) {
      const n = Math.min(samples.length - offset, this.frame.length - this.fill);
      for (let i=0; i<n; i++) this.frame[this.fill+i] = samples[offset+i];
      this.fill += n; offset += n; this.sinceMark += n;
      if (this.fill < this.frame.length) continue;
      const powers = this.coefficients.map(c => {
        let a = 0, b = 0;
        for (let i=0; i<this.frame.length; i++) {
          const y = this.frame[i]*this.window[i] + c*a - b;
          b = a; a = y;
        }
        return Math.max(0, a*a + b*b - c*a*b);
      });
      const [center, left, right, ...outer] = powers;
      // Peak amplitude about -70 dBFS at the detector, plus ~2.6 dB
      // separation from both shoulders and enough energy relative to other tones.
      if (center > 7e7) {
        if (center > Math.max(left,right)*1.8 && center > Math.max(...outer)*0.004) {
          this.marks++; this.sinceMark = 0;
        } else this.offCenter++;
      }
      this.frame.copyWithin(0,this.frame.length/2);
      this.fill = this.frame.length/2;
    }
  }

  consumeWord() {
    const supported = this.marks >= 2 && this.sinceMark <= 2 * 48000 && this.marks >= this.offCenter;
    this.marks = this.offCenter = 0;
    return supported;
  }
}
