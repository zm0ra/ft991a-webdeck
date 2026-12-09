// SPDX-License-Identifier: GPL-3.0-only
/** Sample-clock transmit gate. It contains no device, CAT, or playback APIs. */
export const TX_GATE_POLICY = {
  maxLeaseMs: 250,
  maxGrantMs: 120_000,
  maxChunkFrames: 32_768,
  maxQueuedMs: 2_000,
  maxQueuedChunks: 128
} as const;

export interface TxGateTarget { epoch: number; generation: number }
export type TxGateCommand =
  | ({ type: 'grant'; leaseFrames: number } & TxGateTarget)
  | ({ type: 'renew'; leaseFrames: number } & TxGateTarget)
  | ({ type: 'pcm'; pcm: Int16Array } & TxGateTarget)
  | ({ type: 'stop' } & TxGateTarget);

interface Chunk { samples: Float32Array; offset: number }
interface ActiveGrant extends TxGateTarget { expiresAtFrame: number; hardDeadlineFrame: number }

const validCounter = (value: number) => Number.isSafeInteger(value) && value >= 0;
const same = (a: TxGateTarget, b: TxGateTarget) => a.epoch === b.epoch && a.generation === b.generation;

export class TxGateEngine {
  private active: ActiveGrant | null = null;
  private floor: TxGateTarget | null = null;
  private chunks: Chunk[] = [];
  private queuedFrames = 0;
  private lastFrame = -1;
  private readonly maxLeaseFrames: number;
  private readonly maxGrantFrames: number;
  private readonly maxQueuedFrames: number;

  constructor(sampleRate: number) {
    if (!Number.isFinite(sampleRate) || sampleRate < 8000 || sampleRate > 192000) throw new Error('Unsupported sample rate.');
    this.maxLeaseFrames = Math.ceil(sampleRate * TX_GATE_POLICY.maxLeaseMs / 1000);
    this.maxGrantFrames = Math.ceil(sampleRate * TX_GATE_POLICY.maxGrantMs / 1000);
    this.maxQueuedFrames = Math.ceil(sampleRate * TX_GATE_POLICY.maxQueuedMs / 1000);
  }

  command(command: TxGateCommand, frame: number): boolean {
    if (!command || typeof command !== 'object' || !['grant', 'renew', 'pcm', 'stop'].includes(command.type)
        || !validCounter(frame) || frame < this.lastFrame || !validCounter(command.epoch) || !validCounter(command.generation)) return false;
    this.lastFrame = frame;
    this.expire(frame);
    if (command.type === 'stop') {
      if (this.floor && !same(command, this.floor) && !this.isNewer(command)) return false;
      this.floor = { epoch: command.epoch, generation: command.generation };
      this.clearActive();
      return true;
    }
    if (command.type === 'grant') {
      if (this.active || !this.isNewer(command) || !this.validLease(command.leaseFrames)) return false;
      this.floor = { epoch: command.epoch, generation: command.generation };
      this.active = {
        epoch: command.epoch, generation: command.generation,
        expiresAtFrame: Math.min(frame + command.leaseFrames, frame + this.maxGrantFrames),
        hardDeadlineFrame: frame + this.maxGrantFrames
      };
      this.clearQueue();
      return true;
    }
    if (!this.active || !same(command, this.active)) return false;
    if (command.type === 'renew') {
      if (!this.validLease(command.leaseFrames) || frame >= this.active.expiresAtFrame || frame >= this.active.hardDeadlineFrame) return false;
      this.active.expiresAtFrame = Math.min(Math.max(this.active.expiresAtFrame, frame + command.leaseFrames), this.active.hardDeadlineFrame);
      return this.active.expiresAtFrame > frame;
    }
    if (!(command.pcm instanceof Int16Array) || command.pcm.length < 1 || command.pcm.length > TX_GATE_POLICY.maxChunkFrames
        || this.chunks.length >= TX_GATE_POLICY.maxQueuedChunks || command.pcm.length + this.queuedFrames > this.maxQueuedFrames) return false;
    const samples = new Float32Array(command.pcm.length);
    for (let i = 0; i < command.pcm.length; i++) samples[i] = command.pcm[i] / 32768;
    this.chunks.push({ samples, offset: 0 });
    this.queuedFrames += samples.length;
    return true;
  }

  render(outputs: Float32Array[][], frame: number, input: Float32Array[] = [], inputGain = 1): boolean {
    for (const output of outputs) for (const channel of output) channel.fill(0);
    if (!validCounter(frame) || frame < this.lastFrame) {
      this.clearActive();
      return false;
    }
    this.lastFrame = frame;
    this.expire(frame);
    if (!this.active) return false;
    let length = Number.MAX_SAFE_INTEGER;
    let channelCount = 0;
    for (let outputIndex = 0; outputIndex < outputs.length; outputIndex++) {
      const output = outputs[outputIndex];
      for (let channelIndex = 0; channelIndex < output.length; channelIndex++) {
        length = Math.min(length, output[channelIndex].length);
        channelCount++;
      }
    }
    if (!channelCount) return true;
    for (let i = 0; i < length; i++) {
      const sampleFrame = frame + i;
      if (sampleFrame >= this.active.expiresAtFrame || sampleFrame >= this.active.hardDeadlineFrame) {
        this.clearActive();
        break;
      }
      const queuedSample = this.takeSample();
      const inputSample = this.readInput(input, i);
      const sample = queuedSample ?? (inputSample === null ? null : Math.max(-1, Math.min(1, inputSample * inputGain)));
      if (sample === null) continue;
      for (let outputIndex = 0; outputIndex < outputs.length; outputIndex++) {
        const output = outputs[outputIndex];
        for (let channelIndex = 0; channelIndex < output.length; channelIndex++) output[channelIndex][i] = sample;
      }
    }
    return this.active !== null;
  }

  snapshot(): { active: TxGateTarget | null; queuedFrames: number; expiresAtFrame: number | null; hardDeadlineFrame: number | null } {
    return { active: this.active && { epoch: this.active.epoch, generation: this.active.generation }, queuedFrames: this.queuedFrames,
      expiresAtFrame: this.active?.expiresAtFrame ?? null, hardDeadlineFrame: this.active?.hardDeadlineFrame ?? null };
  }

  private validLease(frames: number): boolean { return Number.isSafeInteger(frames) && frames > 0 && frames <= this.maxLeaseFrames; }
  private isNewer(target: TxGateTarget): boolean {
    if (!this.floor) return true;
    return target.epoch > this.floor.epoch || (target.epoch === this.floor.epoch && target.generation > this.floor.generation);
  }
  private expire(frame: number): void { if (this.active && frame >= this.active.expiresAtFrame) this.clearActive(); }
  private takeSample(): number | null {
    const chunk = this.chunks[0];
    if (!chunk) return null;
    const sample = chunk.samples[chunk.offset++];
    this.queuedFrames--;
    if (chunk.offset === chunk.samples.length) this.chunks.shift();
    return sample;
  }
  private readInput(channels: Float32Array[], index: number): number | null {
    if (!channels.length) return null;
    let total = 0;
    let count = 0;
    for (const channel of channels) {
      const value = channel[index];
      if (Number.isFinite(value)) { total += value; count++; }
    }
    return count ? total / count : null;
  }
  private clearQueue(): void { this.chunks = []; this.queuedFrames = 0; }
  private clearActive(): void { this.active = null; this.clearQueue(); }
}
