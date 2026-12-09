// SPDX-License-Identifier: GPL-3.0-only
import {NativeFskIntent, standardShift, type ShiftRun} from './native-fsk';
import type {StandardPort} from './standard-port';

export interface FskWorkerCandidate {
  id: number;
  label: string;
  usbVendorId: number;
  usbProductId: number;
}
export type FskWorkerAction = 'list' | 'connect' | 'send' | 'stop' | 'close';
export interface FskWorkerCommand {
  kind: 'command';
  id: number;
  action: FskWorkerAction;
  candidate?: number;
  shift?: 'DTR' | 'RTS';
  ptt?: 'DTR' | 'RTS' | 'separate';
  reverse?: boolean;
  runs?: ShiftRun[];
}
export interface FskWorkerCallbackResult {
  kind: 'callback-result';
  id: number;
  ok: boolean;
  error?: string;
}
export type FskWorkerEvent = {
  kind: 'result'; id: number; ok: boolean; value?: unknown; error?: string;
} | {
  kind: 'callback'; id: number; sendId: number; action: 'verify' | 'key' | 'release';
} | {kind: 'fault'; error: string};

interface SerialWorkerScope {
  document?: unknown;
  navigator: {serial?: {getPorts(): Promise<StandardPort[]>}};
  postMessage(value: FskWorkerEvent): void;
  addEventListener(name: 'message', listener: (event: MessageEvent<FskWorkerCommand | FskWorkerCallbackResult>) => void): void;
}
const scope = globalThis as unknown as SerialWorkerScope;

if (scope.document === undefined && typeof scope.postMessage === 'function') {
  let port: StandardPort | undefined;
  let intent: NativeFskIntent | undefined;
  let revision = 0;
  let busy = false;
  let sequence = 0;
  let candidateSequence = 0;
  const candidates = new Map<number, StandardPort>();
  const callbacks = new Map<number, {
    resolve(): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout>;
  }>();

  function callback(sendId: number, action: 'verify' | 'key' | 'release'): Promise<void> {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        callbacks.delete(id);
        reject(new Error('Upłynął czas potwierdzenia CAT dla FSK.'));
      }, 15000);
      callbacks.set(id, {resolve, reject, timer});
      scope.postMessage({kind: 'callback', id, sendId, action});
    });
  }

  function waitUntil(deadline: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout>;
      const cancel = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        reject(new Error('FSK zatrzymane.'));
      };
      const wake = () => {
        if (signal.aborted) { cancel(); return; }
        const remaining = deadline - performance.now();
        // Wake ahead of the edge; keep the bounded precision tail off the UI thread.
        if (remaining > 4) { timer = setTimeout(wake, remaining - 4); return; }
        while (performance.now() < deadline) { /* At most four milliseconds. */ }
        signal.removeEventListener('abort', cancel);
        resolve();
      };
      if (signal.aborted) { cancel(); return; }
      signal.addEventListener('abort', cancel, {once: true});
      timer = setTimeout(wake, Math.max(0, deadline - performance.now() - 4));
    });
  }

  async function execute(command: FskWorkerCommand): Promise<unknown> {
    if (command.action === 'stop') {
      // Acknowledge cancellation without waiting for a stalled USB operation.
      void intent?.stop().catch(error => scope.postMessage({kind: 'fault', error: String(error)}));
      return;
    }
    if (command.action === 'close') {
      revision++;
      const active = intent;
      const selected = port;
      port = undefined;
      void active?.stop().catch(error => scope.postMessage({kind: 'fault', error: String(error)}));
      if (selected) await selected.close();
      return;
    }
    if (busy) throw new Error('Port Standard wykonuje inną operację.');
    if (command.action === 'list') {
      if (port) throw new Error('Najpierw rozłącz wybrany port USB.');
      const serial = scope.navigator.serial;
      if (!serial) throw new Error('Chrome nie udostępnia Web Serial w workerze.');
      const captured = revision;
      const granted = await serial.getPorts();
      if (captured !== revision) throw new Error('Anulowano odczyt portów USB.');
      candidates.clear();
      const result: FskWorkerCandidate[] = [];
      for (const candidate of granted) {
        const info = candidate.getInfo?.();
        if (info?.usbVendorId !== 0x10c4 || info.usbProductId !== 0xea70 || candidate.readable !== null) continue;
        const id = ++candidateSequence;
        candidates.set(id, candidate);
        result.push({id, label: 'Udostępniony port USB ' + (result.length + 1), usbVendorId: info.usbVendorId, usbProductId: info.usbProductId});
      }
      return result;
    }
    if (command.action === 'connect') {
      if (port) throw new Error('Wybrany port USB jest już otwarty.');
      const selected = candidates.get(command.candidate!);
      if (!selected) throw new Error('Odśwież listę i jawnie wybierz port USB.');
      const write = standardShift(selected, command.shift!, command.ptt!, true);
      const captured = ++revision;
      busy = true;
      let opened = false;
      try {
        await selected.open({baudRate: 9600, flowControl: 'none'});
        opened = true;
        if (captured !== revision) throw new Error('Anulowano otwieranie portu USB.');
        await selected.setSignals({dataTerminalReady: false, requestToSend: false});
        await write(true);
        if (captured !== revision) throw new Error('Anulowano otwieranie portu USB.');
        port = selected;
        opened = false;
      } finally {
        try { if (opened) await selected.close(); }
        finally { busy = false; }
      }
      return;
    }
    if (command.action === 'send') {
      if (!port) throw new Error('Wybrany port USB nie jest otwarty.');
      const selected = port;
      const captured = revision;
      const write = standardShift(selected, command.shift!, command.ptt!, !command.reverse);
      let released = false;
      const run = new NativeFskIntent({
        verifyTxRoute: async () => {
          await callback(command.id, 'verify');
          if (captured !== revision || port !== selected) throw new Error('Zmieniono port USB.');
        },
        key: () => callback(command.id, 'key'),
        shift: mark => released ? Promise.resolve() : write(mark),
        releaseAndConfirmRx: async () => {
          released = true;
          const results = await Promise.allSettled([
            Promise.resolve().then(() => selected.setSignals({dataTerminalReady: false, requestToSend: false})),
            callback(command.id, 'release')
          ]);
          const failed = results.find(result => result.status === 'rejected');
          if (failed?.status === 'rejected') throw failed.reason;
        },
        now: () => performance.now(),
        waitUntil
      });
      busy = true;
      intent = run;
      try { await run.send(command.runs ?? [], 8); }
      finally { if (intent === run) intent = undefined; busy = false; }
      return;
    }
    throw new Error('Nieznana operacja workera FSK.');
  }

  scope.addEventListener('message', event => {
    const message = event.data;
    if (message.kind === 'callback-result') {
      const pending = callbacks.get(message.id);
      if (!pending) return;
      callbacks.delete(message.id);
      clearTimeout(pending.timer);
      if (message.ok) pending.resolve();
      else pending.reject(new Error(message.error || 'CAT odrzucił FSK.'));
      return;
    }
    void execute(message).then(
      value => scope.postMessage({kind: 'result', id: message.id, ok: true, value}),
      error => scope.postMessage({kind: 'result', id: message.id, ok: false, error: String(error)})
    );
  });
}
