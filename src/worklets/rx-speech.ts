import { RxNotch } from '../lib/audio/rx-notch';
import { SpeechEnhancer } from '../lib/audio/speech-enhancer';

import { VsqlDetector, pcmToVsqlSpectrum, type VsqlOptions } from '../lib/audio/vsql';

declare const sampleRate: number;
declare const currentFrame: number;
declare class AudioWorkletProcessor { readonly port: MessagePort }
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void;

class RxSpeechProcessor extends AudioWorkletProcessor {
  private readonly enhancer = new SpeechEnhancer();

  private notch = new RxNotch(sampleRate);
  private autoNotch = false;
  private notchHz = 0;
  private continuous = false;
  private detector = new VsqlDetector();
  private samples = new Float32Array(2048);
  private cursor = 0;
  private config: VsqlOptions | null = null;
  private revision = 0;
  private open = false;
  private gain = 0;

  constructor() {
    super();
    this.port.onmessage = ({ data }) => {
      if (data?.type === 'notch') {
        this.autoNotch = data.auto;
        this.notchHz = data.hz;
        this.notch.configure(this.autoNotch, this.notchHz);
      }
      if (data?.type === 'vsql') {
        this.config = data.config && {...data.config, enabled:true};
        const continuous = data.config?.threshold === 0;
        if (continuous !== this.continuous) {
          this.continuous = continuous;
          this.enhancer.setContinuous(continuous);
        }
        this.revision = data.revision;
        this.detector.reset();
        this.cursor = this.gain = 0;
        this.open = false;
      }
      if (data === 'off' || data === 'normal' || data === 'strong') this.enhancer.setMode(data);
    };
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0]?.[0];
    if (out) this.enhancer.process(inputs[0]?.[0], out);
    if (out) this.notch.process(out);
    if (out && this.config && !this.continuous) {
      const raw = inputs[1]?.[0];
      if (!raw) { out.fill(0); return true; }
      const increment = 1 / (0.008 * sampleRate);
      for (let i = 0; i < out.length; i++) {
        this.samples[this.cursor++] = raw[i];
        if (this.cursor === this.samples.length) {
          this.cursor = 0;
          const bins = pcmToVsqlSpectrum(this.samples, sampleRate);
          const open = this.detector.update(bins, this.config, (currentFrame+i)*1000/sampleRate);
          if (open !== this.open) this.port.postMessage({revision:this.revision,open});
          this.open = open;
        }
        this.gain = this.open ? Math.min(1,this.gain+increment) : Math.max(0,this.gain-increment);
        out[i] *= this.gain;
      }
    }
    return true;
  }
}
registerProcessor('ft991a-rx-speech', RxSpeechProcessor);
