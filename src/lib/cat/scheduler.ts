export type CatMode = 'ascii' | 'clone';
export type CatStage = 'submitted' | 'cancelled-before-submit' | 'refused-before-submit' | 'unknown';
export type CatReason = 'epoch-mismatch' | 'epoch-invalidated' | 'queue-full' | 'invalid-payload' |
  'mode-mismatch' | 'guard-denied' | 'guard-error' | 'write-error' | 'write-timeout' | 'context-invalidated';

export interface CatSubmission {
  bytes: Uint8Array;
  mode: CatMode;
  priority?: 'normal' | 'stop';
  epoch: string;
  canSubmit?: () => boolean;
}

export interface CatReceipt { stage: CatStage; epoch: string; reason?: CatReason }

export interface SchedulerOptions {
  writer: { write(bytes: Uint8Array): Promise<void> };
  epoch: string;
  timeoutMs: number;
  minGapMs?: number;
  maxQueuedCommands: number;
  maxQueuedBytes: number;
  onEpochInvalidated?: (epoch: string) => void;
}

interface Pending extends CatSubmission {
  resolve(receipt: CatReceipt): void;
  settled: boolean;
}

/** Serializes actual writes; a receipt never claims CAT ACK, drain or RF state. */
export class CatScheduler {
  private queue: Pending[] = [];
  private queuedBytes = 0;
  private current: Pending | null = null;
  private valid = true;
  private mode: CatMode = 'ascii';
  private lastWriteEnded: number | null = null;
  private gapTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly options: SchedulerOptions) {
    if (!options.epoch || !Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0 ||
      (options.minGapMs !== undefined && (!Number.isFinite(options.minGapMs) || options.minGapMs < 0)) ||
      !Number.isSafeInteger(options.maxQueuedCommands) || options.maxQueuedCommands < 1 ||
      !Number.isSafeInteger(options.maxQueuedBytes) || options.maxQueuedBytes < 1) {
      throw new Error('Invalid CAT scheduler limits');
    }
  }

  get state() {
    return { epoch: this.options.epoch, valid: this.valid, mode: this.mode,
      inFlight: this.current !== null, queuedCommands: this.queue.length, queuedBytes: this.queuedBytes };
  }

  /** The caller enters clone before any clone bytes and leaves only after its transaction ends. */
  setMode(mode: CatMode): boolean {
    if (!this.valid || this.current || this.queue.length) return false;
    this.mode = mode;
    return true;
  }

  submit(command: CatSubmission): Promise<CatReceipt> {
    const refuse = (reason: CatReason): Promise<CatReceipt> => Promise.resolve({
      stage: 'refused-before-submit', epoch: command.epoch, reason
    });
    if (!this.valid) return Promise.resolve({ stage: 'cancelled-before-submit', epoch: command.epoch, reason: 'epoch-invalidated' });
    if (command.epoch !== this.options.epoch) return refuse('epoch-mismatch');
    if (command.mode !== this.mode) return refuse('mode-mismatch');
    if (!command.bytes.length || command.bytes.length > this.options.maxQueuedBytes ||
      (command.mode === 'ascii' && (command.bytes.at(-1) !== 59 || command.bytes.some(b => b < 32 || b > 126)))) {
      return refuse('invalid-payload');
    }
    if (this.queue.length >= this.options.maxQueuedCommands ||
      this.queuedBytes + command.bytes.length > this.options.maxQueuedBytes) return refuse('queue-full');
    return new Promise(resolve => {
      const pending: Pending = { ...command, bytes: command.bytes.slice(), resolve, settled: false };
      if (command.priority === 'stop') {
        const firstNormal = this.queue.findIndex(x => x.priority !== 'stop');
        this.queue.splice(firstNormal < 0 ? this.queue.length : firstNormal, 0, pending);
      } else this.queue.push(pending);
      this.queuedBytes += pending.bytes.length;
      this.pump();
    });
  }

  invalidate(): void { this.invalidateEpoch('context-invalidated'); }

  private settle(pending: Pending, stage: CatStage, reason?: CatReason): void {
    if (pending.settled) return;
    pending.settled = true;
    pending.resolve({ stage, epoch: pending.epoch, ...(reason ? { reason } : {}) });
  }

  private invalidateEpoch(reason: 'context-invalidated' | 'write-error' | 'write-timeout'): void {
    if (!this.valid) return;
    this.valid = false;
    if (this.gapTimer !== null) clearTimeout(this.gapTimer);
    this.gapTimer = null;
    if (this.current) this.settle(this.current, 'unknown', reason);
    for (const pending of this.queue) this.settle(pending, 'cancelled-before-submit', 'epoch-invalidated');
    this.queue = [];
    this.queuedBytes = 0;
    try { this.options.onEpochInvalidated?.(this.options.epoch); } catch { /* Telemetry cannot change write ownership. */ }
  }

  private pump(): void {
    if (this.current || !this.valid || this.gapTimer !== null || !this.queue.length) return;
    const remainingGap = this.lastWriteEnded === null ? 0 :
      (this.options.minGapMs ?? 0) - (performance.now() - this.lastWriteEnded);
    if (remainingGap > 0) {
      // Leave work queued so a STOP arriving during the gap can still take priority.
      this.gapTimer = setTimeout(() => { this.gapTimer = null; this.pump(); }, remainingGap);
      return;
    }
    const pending = this.queue.shift();
    if (!pending) return;
    this.queuedBytes -= pending.bytes.length;
    let allowed: boolean;
    try { allowed = pending.canSubmit?.() ?? true; }
    catch { this.settle(pending, 'refused-before-submit', 'guard-error'); this.pump(); return; }
    if (!allowed) { this.settle(pending, 'refused-before-submit', 'guard-denied'); this.pump(); return; }
    this.current = pending;
    const timer = setTimeout(() => this.invalidateEpoch('write-timeout'), this.options.timeoutMs);
    // No await may separate the final guard and writer invocation.
    let writing: Promise<void>;
    try { writing = this.options.writer.write(pending.bytes); }
    catch { writing = Promise.reject(new Error('CAT write failed')); }
    void Promise.resolve(writing).then(
      () => this.settle(pending, 'submitted'),
      () => this.invalidateEpoch('write-error')
    ).finally(() => {
      clearTimeout(timer);
      // A timed out write still occupies the physical slot until this point.
      this.lastWriteEnded = performance.now();
      if (this.current === pending) this.current = null;
      this.pump();
    });
  }
}
