// SPDX-License-Identifier: GPL-3.0-only
import { CwCarrierEvidence } from './selected-trace';

const windowSamples = 3072;
const window = Float64Array.from({ length: windowSamples }, (_, i) =>
  .5 - .5 * Math.cos(2 * Math.PI * i / (windowSamples - 1)));
const offsets = [-96,-48,-24,-12,0,12,24,48,96];

// Track only small, continuous changes near the operator's selected carrier.
// Demodulating and remodulating at a fixed pitch leaves the modem session and
// Morse timing intact. This object has no access to the radio or audio output.
export class CwTraceFollower {
  private center: number;
  private phase = 0;
  private outputPhase = 0;
  private i1 = 0;
  private q1 = 0;
  private i2 = 0;
  private q2 = 0;
  private frame = new Float64Array(windowSamples);
  private fill = 0;
  private sinceMark = Infinity;
  private goodFrames = 0;
  private evidence: CwCarrierEvidence;
  private readonly alpha: number;

  constructor(private readonly nominal:number, private readonly rate:number) {
    this.center = nominal;
    this.evidence = new CwCarrierEvidence(nominal, rate);
    this.alpha = 1 - Math.exp(-2 * Math.PI * 28 / rate);
  }

  get measuredHz():number | null {
    return this.goodFrames >= 2 && this.sinceMark < this.rate * .9 ? Math.round(this.center) : null;
  }

  get toneHz() { return this.center; }
  consumeWord() { return this.evidence.consumeWord(); }

  private measure() {
    const powers = offsets.map(offset => {
      const c = 2 * Math.cos(2 * Math.PI * (this.center + offset) / this.rate);
      let a=0, b=0;
      for (let i=0; i<this.frame.length; i++) {
        const y=this.frame[i]*window[i]+c*a-b;
        b=a; a=y;
      }
      return Math.max(1,a*a+b*b-c*a*b);
    });
    this.sinceMark += this.frame.length;
    const [farL,outerL,left,l,c,r,right,outerR,farR] = powers;
    // The local peak must be centered; never chase a stronger neighboring bin.
    // Nearby competing peaks and broadband/noise-only windows suspend tracking.
    if (c<7e7 || c<l || c<r || c<Math.max(left,right)*1.6 ||
        Math.max(outerL,outerR)>c || Math.max(farL,farR)>32*c) return;
    const L=Math.log(l), C=Math.log(c), R=Math.log(r);
    const delta=6*(L-R)/(L-2*C+R);
    if (!Number.isFinite(delta) || Math.abs(delta)>6 || Math.abs(this.center+delta-this.nominal)>50) return;
    if (this.sinceMark > 2*this.rate) this.goodFrames = 0;
    this.goodFrames++;
    this.sinceMark=0;
    this.center+=Math.max(-.55,Math.min(.55,delta*.45));
    this.evidence.tune(this.center);
  }

  process(input:Int16Array):Int16Array {
    const out=new Int16Array(input.length);
    const factor=2*Math.PI/this.rate, outputStep=factor*this.nominal;
    let offset=0;
    while (offset<input.length) {
      const n=Math.min(input.length-offset,windowSamples-this.fill);
      const samples=input.subarray(offset,offset+n);
      this.evidence.push(samples);
      this.frame.set(samples,this.fill);
      const step=factor*this.center;
      for(let j=0;j<n;j++){
        const s=samples[j];
        this.i1+=this.alpha*(s*Math.cos(this.phase)-this.i1);
        this.q1+=this.alpha*(s*Math.sin(this.phase)-this.q1);
        this.i2+=this.alpha*(this.i1-this.i2);
        this.q2+=this.alpha*(this.q1-this.q2);
        const y=2*(this.i2*Math.cos(this.outputPhase)+this.q2*Math.sin(this.outputPhase));
        out[offset+j]=Math.min(32767,Math.max(-32768,Math.round(y)));
        this.phase=(this.phase+step)%(2*Math.PI);
        this.outputPhase=(this.outputPhase+outputStep)%(2*Math.PI);
      }
      this.fill+=n; offset+=n;
      if(this.fill===windowSamples){this.measure();this.fill=0;}
    }
    return out;
  }
}
