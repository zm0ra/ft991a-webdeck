// SPDX-License-Identifier: GPL-3.0-only
import { TxGateEngine, type TxGateCommand } from '../lib/audio/tx-gate';

declare const sampleRate: number;
declare const currentFrame: number;
declare abstract class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: AudioWorkletNodeOptions);
}
declare function registerProcessor(name: string, processorCtor: new (options?: AudioWorkletNodeOptions) => AudioWorkletProcessor): void;

class TxGateProcessor extends AudioWorkletProcessor {
  private readonly gate = new TxGateEngine(sampleRate);
  private gainPercent = 100;
  private smoothedGain = 1;
  private targetGain = 1;
  private lastHeartbeatFrame = -sampleRate / 10;
  private lastMeterFrame = -sampleRate / 10;
  private meterPeak = 0;

  constructor(options?: AudioWorkletNodeOptions) {
    super(options);
    const initialGain = options?.processorOptions && (options.processorOptions as { gainPercent?: unknown }).gainPercent;
    if (typeof initialGain === 'number' && Number.isFinite(initialGain) && initialGain >= 0 && initialGain <= 400) {
      this.gainPercent = initialGain;
      this.targetGain = initialGain / 100;
    }
    this.port.onmessage = event => {
      if (event.data?.type === 'ping') {
        this.port.postMessage({ type: 'ready', frame: currentFrame });
        return;
      }
      if (event.data?.type === 'gain') {
        const percent = event.data.percent;
        const accepted = typeof percent === 'number' && Number.isFinite(percent) && percent >= 0 && percent <= 400;
        if (accepted) { this.gainPercent = percent; this.targetGain = percent / 100; }
        this.port.postMessage({ type: 'ack', requestId: event.data.requestId, commandType: 'gain', accepted, gainPercent: this.gainPercent });
        return;
      }
      const command = event.data as TxGateCommand;
      const accepted = this.gate.command(command, currentFrame);
      this.port.postMessage({ type: 'ack', requestId: (event.data as { requestId?: unknown })?.requestId, accepted,
        commandType: command.type, target: { epoch: command.epoch, generation: command.generation }, snapshot: this.gate.snapshot() });
    };
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const input = inputs[0] ?? [];
    const quantumFrames = outputs[0]?.[0]?.length ?? 128;
    this.smoothedGain += (this.targetGain - this.smoothedGain) * (1 - Math.exp(-quantumFrames / (sampleRate * 0.02)));
    this.gate.render(outputs, currentFrame, input, this.smoothedGain);
    this.meterPeak = Math.max(this.meterPeak, this.measurePeak(input, this.smoothedGain));
    if (currentFrame - this.lastMeterFrame >= sampleRate / 10) {
      this.lastMeterFrame = currentFrame;
      this.port.postMessage({ type: 'meter', frame: currentFrame, peak: Math.min(1,this.meterPeak), clipping: this.meterPeak > 1 });
      this.meterPeak = 0;
    }
    if (currentFrame - this.lastHeartbeatFrame >= sampleRate / 10) {
      this.lastHeartbeatFrame = currentFrame;
      this.port.postMessage({ type: 'heartbeat', frame: currentFrame });
    }
    return true;
  }

  private measurePeak(channels: Float32Array[], gain: number): number {
    let peak = 0;
    if (!channels.length) return 0;
    const length = Math.min(...channels.map(channel => channel.length));
    for (let index = 0; index < length; index++) {
      let total = 0; let count = 0;
      for (const channel of channels) { const sample = channel[index]; if (Number.isFinite(sample)) { total += sample; count++; } }
      if (count) peak = Math.max(peak, Math.abs((total / count) * gain));
    }
    return peak;
  }
}

registerProcessor('ft991a-tx-gate', TxGateProcessor);
