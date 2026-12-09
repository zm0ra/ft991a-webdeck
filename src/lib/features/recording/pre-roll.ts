import { writable } from 'svelte/store';
import type { RxPcmBlock } from '../../audio/rx-pcm';

export const bufferChoices = [0, 5, 15, 30, 60, 120] as const;
const key = 'webdeck.recording.preRollSeconds';
function preference(): number {
  try {
    const saved = localStorage.getItem(key);
    if (saved !== null && bufferChoices.some(n => String(n) === saved)) return Number(saved);
  } catch { /* Storage is optional. */ }
  return 30;
}

export class PcmHistory {
  private blocks: RxPcmBlock[] = [];
  private count = 0;
  private generation = 0;
  private pinned?: { token: symbol; history: ReturnType<PcmHistory['snapshot']> };
  pin() {
    const token = Symbol('QSO');
    this.pinned = { token, history: this.snapshot() };
    return token;
  }
  anchorLost(token: symbol | undefined, firstFrame: number) {
    if (!token || !this.pinned?.history.blocks.length) return false;
    return this.pinned.token === token && firstFrame > this.pinned.history.blocks[0]!.frame;
  }
  release(token?: symbol) { if (this.pinned?.token === token) this.pinned = undefined; }
  constructor(private seconds: number) {}
  reset() { this.blocks = []; this.count = 0; this.generation++; this.pinned = undefined; }
  configure(seconds: number) { this.seconds = seconds; this.reset(); }
  push(block: RxPcmBlock) {
    if (!this.seconds) return;
    const last = this.blocks.at(-1);
    if (last && (last.rate !== block.rate || last.frame + last.pcm.length !== block.frame)) this.reset();
    this.blocks.push({ ...block, pcm: block.pcm.slice() });
    this.count += block.pcm.length;
    const limit = this.seconds * block.rate;
    while (this.count > limit) {
      const first = this.blocks[0]!;
      const drop = Math.min(this.count - limit, first.pcm.length);
      if (drop === first.pcm.length) this.blocks.shift();
      else this.blocks[0] = { ...first, frame: first.frame + drop, pcm: first.pcm.subarray(drop) };
      this.count -= drop;
    }
  }
  recent(seconds: number) {
    const rate = this.blocks.at(-1)?.rate;
    if (!rate || !this.count) return null;
    const pcm = new Int16Array(Math.min(this.count, Math.floor(seconds * rate)));
    let end = pcm.length;
    for (let i = this.blocks.length - 1; i >= 0 && end > 0; i--) {
      const block = this.blocks[i].pcm;
      const length = Math.min(end, block.length);
      end -= length;
      pcm.set(block.subarray(block.length - length), end);
    }
    return { rate, pcm };
  }
  private snapshot() { return { generation: this.generation, blocks: this.blocks.slice() }; }
  before(first: RxPcmBlock, token?: symbol): RxPcmBlock[] {
    const blocks = this.blocks.filter(b => b.frame < first.frame && b.rate === first.rate);
    const tail = blocks.at(-1);
    if (!tail || tail.frame + tail.pcm.length !== first.frame) return [];
    const anchor = this.pinned?.token === token ? this.pinned?.history : undefined;
    if (!anchor || anchor.generation !== this.generation || !anchor.blocks.length) return blocks;
    const cutoff = blocks[0]!.frame;
    const anchored = anchor.blocks.flatMap(b => {
      if (b.frame >= cutoff) return [];
      return [{ ...b, pcm: b.pcm.subarray(0, cutoff - b.frame) }];
    });
    const end = anchored.at(-1);
    return end && end.frame + end.pcm.length === cutoff ? [...anchored, ...blocks] : blocks;
  }
}

export const rxHistory = new PcmHistory(preference());
export const preRollSeconds = writable(preference());
export function setPreRollSeconds(value: number) {
  if (!bufferChoices.some(n => n === value)) return;
  rxHistory.configure(value);
  preRollSeconds.set(value);
  try { localStorage.setItem(key, String(value)); } catch { /* Session setting still applies. */ }
}

/** Combine small worklet blocks before replaying history to IndexedDB. */
export function* packHistory(blocks: RxPcmBlock[]): Generator<RxPcmBlock> {
  const size = 32768;
  let pcm = new Int16Array(size), used = 0, frame = 0;
  for (const block of blocks) {
    let pos = 0;
    while (pos < block.pcm.length) {
      if (!used) frame = block.frame + pos;
      const take = Math.min(size - used, block.pcm.length - pos);
      pcm.set(block.pcm.subarray(pos, pos + take), used);
      used += take; pos += take;
      if (used === size) { yield { pcm, frame, rate: block.rate }; pcm = new Int16Array(size); used = 0; }
    }
  }
  if (used) yield { pcm: pcm.subarray(0, used), frame, rate: blocks[0]!.rate };
}
