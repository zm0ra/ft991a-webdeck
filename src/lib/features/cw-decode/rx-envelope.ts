// SPDX-License-Identifier: GPL-3.0-only
import { CwTraceFilter } from './selected-trace';

// A 10 ms RMS value resolves individual dots even at 40 WPM (30 ms).
export const ENVELOPE_BINS = 250;
export const ENVELOPE_FLOOR_DBFS = -80;

export interface CwEnvelopeFrame {
  pitch: number;
  levels: number[];
}

export class CwRxEnvelope {
  private filter: CwTraceFilter | null = null;
  private pitch = 0;
  private energy = 0;
  private samples = 0;
  private values = new Float32Array(ENVELOPE_BINS);
  private size = 0;
  private head = 0;

  reset() {
    this.filter = null;
    this.energy = this.samples = this.head = this.size = 0;
  }

  push(pcm:Int16Array, hz:number, gap=false):boolean {
    if (!Number.isFinite(hz) || hz < 250 || hz > 4050) { this.reset(); return false; }
    const pitch = Math.round(hz);
    if (gap || Math.abs(pitch-this.pitch)>15) this.reset();
    if (!this.filter) this.filter = new CwTraceFilter(pitch,48000,64);
    else if (pitch !== this.pitch) this.filter.tune(pitch);
    this.pitch = pitch;
    let advanced = false;
    for (const sample of this.filter.process(pcm)) {
      this.energy += sample*sample;
      if (++this.samples < 480) continue;
      const rms2 = this.energy/(480*32768**2);
      this.values[this.head] = Math.max(ENVELOPE_FLOOR_DBFS,10*Math.log10(rms2));
      this.head = (this.head+1)%ENVELOPE_BINS;
      this.size = Math.min(ENVELOPE_BINS,this.size+1);
      this.energy = this.samples = 0;
      advanced = true;
    }
    return advanced;
  }

  snapshot():CwEnvelopeFrame|null {
    if (!this.size) return null;
    const start = (this.head-this.size+ENVELOPE_BINS)%ENVELOPE_BINS;
    const levels = Array.from({length:this.size},(_,i)=>this.values[(start+i)%ENVELOPE_BINS]);
    return {pitch:this.pitch,levels};
  }
}
