// SPDX-License-Identifier: GPL-3.0-only
import type {ShiftRun} from './native-fsk';
import type {FskWorkerCandidate, FskWorkerCommand, FskWorkerEvent} from './standard-worker';

export type GrantedStandardPort = FskWorkerCandidate;

/** An explicit operator STOP whose possible TX was successfully released. */
export class FskCancelledError extends Error {
  readonly code='FSK_CANCELLED';
  constructor(){super('FSK zatrzymane.');this.name='FskCancelledError';}
}
// Preserve the origin: worker crashes, local timeouts and CAT/USB failures must
// not become a successful STOP merely because cancellation was also requested.
class FskWorkerOperationError extends Error {}
function isKnownFskCancellation(error:unknown):boolean {
  if(!(error instanceof FskWorkerOperationError))return false;
  const reason=error.message.replace(/^(?:Error:\s*)+/,'');
  return reason==='FSK zatrzymane.' || reason==='FskCancelledError: FSK zatrzymane.';
}

export interface FskWorkerPeer {
  postMessage(message: unknown): void;
  addEventListener(name: 'message' | 'error', callback: (event: any) => void): void;
  terminate(): void;
}
interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
}
interface SendRun {
  id: number;
  cancelled: boolean;
  operatorStopRequested: boolean;
  possibleTx: boolean;
  verify(): Promise<void>;
  key(): Promise<void>;
  release(): Promise<void>;
  released?: Promise<void>;
}

/** The worker owns Standard USB. All CAT callbacks run on the existing caller. */
export class StandardWorkerClient {
  private peer?: FskWorkerPeer;
  private sequence = 0;
  private revision = 0;
  private connected = false;
  private connecting = false;
  private run?: SendRun;
  private readonly pending = new Map<number, Pending>();

  constructor(
    private readonly create: () => FskWorkerPeer = () => new Worker(new URL('./standard-worker.ts', import.meta.url), {type: 'module'}),
    private readonly onFault: (error: Error) => void = () => {}
  ) {}

  get ready(): boolean { return this.connected; }

  private worker(): FskWorkerPeer {
    if (!this.peer) {
      const peer = this.create();
      peer.addEventListener('message', event => { if (this.peer === peer) this.receive(event.data as FskWorkerEvent); });
      peer.addEventListener('error', event => {
        if (this.peer !== peer) return;
        const error = new Error(event.message || 'Worker Standard USB przestał działać.');
        this.connected = false;
        const run = this.run;
        if (run) { run.cancelled = true; if (run.possibleTx) void this.release(run).catch(this.onFault); }
        for (const [id, pending] of this.pending) {
          clearTimeout(pending.timer); pending.reject(error); this.pending.delete(id);
        }
        peer.terminate(); this.peer = undefined;
        this.onFault(error);
      });
      this.peer = peer;
    }
    return this.peer;
  }

  private request(action: FskWorkerCommand['action'], fields: Partial<FskWorkerCommand> = {}, id = ++this.sequence): Promise<unknown> {
    const peer = this.worker();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        if (action === 'send' || action === 'connect') this.connected = false;
        if (action === 'connect') {
          this.revision++;
          // Invalidate a worker open which completes after the caller timed out.
          try { peer.postMessage({kind: 'command', id: ++this.sequence, action: 'close'}); }
          catch (error) { this.onFault(error instanceof Error ? error : new Error(String(error))); }
        }
        const run = this.run;
        if (run?.id === id) {
          run.cancelled = true;
          if (run.possibleTx) void this.release(run).catch(this.onFault);
          peer.postMessage({kind: 'command', id: ++this.sequence, action: 'stop'});
        }
        reject(new Error('Upłynął czas operacji Standard USB.'));
      }, action === 'send' ? 90000 : 20000);
      this.pending.set(id, {resolve, reject, timer});
      try { peer.postMessage({...fields, kind: 'command', id, action}); }
      catch (error) {
        clearTimeout(timer); this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private receive(message: FskWorkerEvent): void {
    if (message.kind === 'result') {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id); clearTimeout(pending.timer);
      if (message.ok) pending.resolve(message.value);
      else pending.reject(new FskWorkerOperationError(message.error || 'Operacja FSK odrzucona.'));
      return;
    }
    if (message.kind === 'fault') { this.onFault(new Error(message.error)); return; }
    const run = this.run;
    const callback = async () => {
      if (!run || message.sendId !== run.id) throw new Error('Nieaktualna operacja FSK.');
      if (message.action === 'release') { await this.release(run); return; }
      if (run.cancelled) throw new Error('FSK zatrzymane.');
      if (message.action === 'verify') {
        await run.verify();
        if (run.cancelled) throw new Error('FSK zatrzymane.');
      } else {
        // Set this before invoking CAT, including a key operation that later fails.
        run.possibleTx = true;
        await run.key();
        if (run.cancelled) { await this.release(run); throw new Error('FSK zatrzymane.'); }
      }
    };
    const peer = this.peer;
    void callback().then(
      () => peer?.postMessage({kind: 'callback-result', id: message.id, ok: true}),
      error => peer?.postMessage({kind: 'callback-result', id: message.id, ok: false, error: String(error)})
    );
  }

  private release(run: SendRun): Promise<void> {
    return run.released ??= Promise.resolve().then(run.release);
  }

  async list(): Promise<FskWorkerCandidate[]> {
    const captured = this.revision;
    const result = await this.request('list');
    if (captured !== this.revision) throw new Error('Anulowano odczyt portów USB.');
    if (!Array.isArray(result) || !result.every(value => Number.isSafeInteger(value.id) && typeof value.label === 'string')) {
      throw new Error('Niepoprawna lista portów Standard USB.');
    }
    return result as FskWorkerCandidate[];
  }

  async connect(id: number, shift: 'DTR' | 'RTS', ptt: 'DTR' | 'RTS' | 'separate'): Promise<void> {
    if (this.connecting || this.connected) throw new Error('Port USB jest już otwarty lub trwa łączenie.');
    const captured = ++this.revision;
    this.connecting = true;
    try {
      await this.request('connect', {candidate: id, shift, ptt});
      if (captured !== this.revision) throw new Error('Anulowano połączenie Standard USB.');
      this.connected = true;
    } finally { this.connecting = false; }
  }

  async send(runs: ShiftRun[], shift: 'DTR' | 'RTS', ptt: 'DTR' | 'RTS' | 'separate', reverse: boolean,
    verify: () => Promise<void>, key: () => Promise<void>, release: () => Promise<void>): Promise<void> {
    if (!this.connected || this.run) throw new Error('Standard USB nie jest gotowy.');
    const id = ++this.sequence;
    const run: SendRun = {id, cancelled: false, operatorStopRequested:false, possibleTx: false, verify, key, release};
    this.run = run;
    try {
      try { await this.request('send', {runs, shift, ptt, reverse}, id); }
      catch(error) {
        if(!run.operatorStopRequested || !isKnownFskCancellation(error))throw error;
        if(run.possibleTx)await this.release(run);
        throw new FskCancelledError();
      }
      if(run.operatorStopRequested){
        if(run.possibleTx)await this.release(run);
        throw new FskCancelledError();
      }
    }
    finally {
      try { if (run.possibleTx) await this.release(run); }
      finally { if (this.run === run) this.run = undefined; }
    }
  }

  stopByOperator():Promise<void> {
    if(this.run)this.run.operatorStopRequested=true;
    return this.stop();
  }

  async stop(): Promise<void> {
    const run = this.run;
    if (run) run.cancelled = true;
    const released = run?.possibleTx ? this.release(run) : Promise.resolve();
    // Do not wait for the worker or SHIFT before starting the independent CAT STOP.
    if (this.peer) void this.request('stop').catch(this.onFault);
    await released;
  }

  async close(): Promise<void> {
    const peer = this.peer;
    this.revision++; this.connected = false;
    try { await this.stop(); }
    finally { if (peer && this.peer === peer) await this.request('close'); }
  }
}
