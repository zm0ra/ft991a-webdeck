export {};

declare const sampleRate: number;
declare const currentFrame: number;
declare class AudioWorkletProcessor { readonly port: MessagePort }
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void;

/** Copies the mono input into credit-bounded PCM blocks. The output is always silent. */
class PcmTapProcessor extends AudioWorkletProcessor {
  private buffer = new Int16Array(2048);
  private count = 0;
  private firstFrame = 0;
  private credits = 4;

  constructor() {
    super();
    this.port.onmessage = event => { if (event.data === 'ack') this.credits = Math.min(this.credits + 1, 4); };
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    for (const bus of outputs) for (const channel of bus) channel.fill(0);
    const input = inputs[0]?.[0];
    const count = outputs[0]?.[0]?.length ?? input?.length ?? 0;
    for (let index = 0; index < count; index++) {
      if (this.count === 0) this.firstFrame = currentFrame + index;
      const sample = Math.max(-1, Math.min(1, input?.[index] ?? 0));
      this.buffer[this.count++] = Math.round(sample * (sample < 0 ? 32768 : 32767));
      if (this.count !== this.buffer.length) continue;
      if (this.credits > 0) {
        this.credits--;
        this.port.postMessage({ pcm: this.buffer, frame: this.firstFrame, rate: sampleRate }, [this.buffer.buffer]);
        this.buffer = new Int16Array(2048);
      }
      // A skipped block makes the next frame discontinuous, which stops the consumer.
      this.count = 0;
    }
    return true;
  }
}

registerProcessor('ft991a-pcm-tap', PcmTapProcessor);
