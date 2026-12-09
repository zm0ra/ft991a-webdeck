// SPDX-License-Identifier: GPL-3.0-only
// This module performs baseband DSP only. It has no CAT, PTT or media API.
export const MODEM_ABI_VERSION = 1 as const;
export const MODEM_LIMITS = {
  maxBlockSamples: 32768, maxAPRSBytes: 2048, maxPNGBytes: 8 * 1024 * 1024,
  maxResultSamples: 48000 * 150, maxAPRSSamples: 48000 * 150, maxSSTVSamples: 48000 * 150, maxOperationIds: 256
} as const;
export type ModemMode = 'aprs' | 'cw' | 'sstv' | 'rtty';
export type ModemAction = 'reset' | 'encode' | 'start' | 'push' | 'finish' | 'cancel' | 'tune';
export interface ModemRequest {
  abiVersion: 1; requestId: string; operationId: string; epoch: string; generation: number;
  mode: ModemMode; action: ModemAction; rate: number; sampleIndex?: number; gap?: boolean;
  rttyTone?:number; rttyBaud?:number; rttyShift?:number; reverse?:boolean; cwPitch?: number; cwMaxHz?: number; text?: string; sstvMode?: string; pcm?: Int16Array; bytes?: Uint8Array;
}
export interface ModemResponse {
  abiVersion: 1; requestId: string; operationId: string; epoch: string; generation: number;
  mode?: ModemMode; ok: boolean; status: string; rate?: number; format?: string; samples?: number;
  rttyStatus?:{locked:boolean;accepted:number;rejected:number;markHz:number;reverse:boolean};
  texts?: string[]; words?: { text: string; wpm: number; pitch: number }[];
  width?: number; height?: number; partial?: boolean; pcm?: Int16Array; bytes?: Uint8Array;
  error?: { code: string; message: string };
}
export interface ModemKernel {
  call(request: Omit<ModemRequest, 'pcm' | 'bytes'>, data: Uint8Array): { response: ModemResponse; data: Uint8Array };
}
interface RawGoResult { header: string; data: Uint8Array }
interface GoRuntime { importObject: WebAssembly.Imports; run(instance: WebAssembly.Instance): Promise<void> }
type GoHost = typeof globalThis & {
  Go?: new () => GoRuntime;
  __webDeckModemCall?: (header: string, data: Uint8Array) => RawGoResult;
};

function failure(q: ModemRequest, code: string, message: string): ModemResponse {
  return { abiVersion: 1, requestId: q.requestId, operationId: q.operationId,
    epoch: q.epoch, generation: q.generation, mode: q.mode,
    ok: false, status: 'error', error: { code, message } };
}
function validIdentity(q: ModemRequest): boolean {
  return [q.requestId, q.operationId, q.epoch].every(v => typeof v === 'string' && v.length > 0 && v.length <= 128)
    && Number.isSafeInteger(q.generation) && q.generation >= 0;
}
function toLittleEndian(pcm: Int16Array): Uint8Array {
  const data = new Uint8Array(pcm.length * 2);
  const view = new DataView(data.buffer);
  for (let i = 0; i < pcm.length; i++) view.setInt16(i * 2, pcm[i], true);
  return data;
}
function fromLittleEndian(data: Uint8Array): Int16Array {
  const pcm = new Int16Array(data.byteLength / 2);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  for (let i = 0; i < pcm.length; i++) pcm[i] = view.getInt16(i * 2, true);
  return pcm;
}

export function wrapGoCall(call: (header: string, data: Uint8Array) => RawGoResult): ModemKernel {
  return { call(q, data) {
    const raw = call(JSON.stringify(q), data);
    return { response: JSON.parse(raw.header) as ModemResponse, data: raw.data };
  } };
}

export async function loadGoKernel(): Promise<ModemKernel> {
  const host = globalThis as GoHost;
  const runtimeURL = '/wasm/wasm_exec.js';
  if (!host.Go) await import(/* @vite-ignore */ runtimeURL);
  if (!host.Go) throw new Error('Go runtime unavailable');
  const go = new host.Go();
  const response = await fetch('/wasm/modem.wasm', { credentials: 'omit' });
  if (!response.ok) throw new Error('Modem WASM unavailable');
  const wasm = await WebAssembly.instantiate(await response.arrayBuffer(), go.importObject);
  // The Go entry point registers the callback before its select{} yields.
  void go.run(wasm.instance).catch(() => { host.__webDeckModemCall = undefined; });
  if (!host.__webDeckModemCall) throw new Error('Modem ABI entry point unavailable');
  return wrapGoCall((header, data) => {
    if (!host.__webDeckModemCall) throw new Error('Modem runtime stopped');
    return host.__webDeckModemCall(header, data);
  });
}

// Startup may be asynchronous. Validate again after waiting, so a replacement
// context/cancel cannot publish a late result from initialization. Synchronous
// dispatched WASM cannot process a later cancel message until it returns; the
// caller must also reject obsolete replies or terminate the worker. This is not
// RF STOP, CPU preemption, or evidence of hardware completion.
export function createModemProcessor(load: () => Promise<ModemKernel> = loadGoKernel) {
  let loading: Promise<ModemKernel> | undefined;
  let epoch = '', generation = -1, revision = 0;
  const canceled = new Set<string>();
  const stale = (q: ModemRequest, captured: number) => captured !== revision || q.epoch !== epoch || q.generation !== generation;
  return { async process(q: ModemRequest): Promise<ModemResponse> {
    if (!q || q.abiVersion !== 1) return failure(q || {} as ModemRequest, 'ABI_MISMATCH', 'Unsupported modem ABI');
    if (!validIdentity(q)) return failure(q, 'INVALID_ARGUMENT', 'Invalid request identity');
    if (!['aprs', 'cw', 'sstv', 'rtty'].includes(q.mode) || !['reset', 'encode', 'start', 'push', 'finish', 'cancel', 'tune'].includes(q.action))
      return failure(q, 'UNSUPPORTED_ACTION', 'Unsupported modem request');
    if (q.action === 'reset') { epoch = q.epoch; generation = q.generation; revision++; canceled.clear(); }
    else if (q.epoch !== epoch || q.generation !== generation) return failure(q, 'STALE_CONTEXT', 'Current context required');
    const captured = revision;
    if (q.action === 'cancel') {
      if (!canceled.has(q.operationId) && canceled.size >= MODEM_LIMITS.maxOperationIds)
        return failure(q, 'RESOURCE_LIMIT', 'Reset context before allocating more operation IDs');
      canceled.add(q.operationId);
    } else if (canceled.has(q.operationId)) return failure(q, 'CANCELED', 'Operation canceled');
    if (q.text !== undefined && (typeof q.text !== 'string' || new TextEncoder().encode(q.text).length > MODEM_LIMITS.maxAPRSBytes))
      return failure(q, 'RESOURCE_LIMIT', 'TNC2 text exceeds budget');
    if (q.pcm !== undefined && (!(q.pcm instanceof Int16Array) || q.pcm.length > MODEM_LIMITS.maxBlockSamples))
      return failure(q, 'RESOURCE_LIMIT', 'PCM block exceeds budget');
    if (q.bytes !== undefined && (!(q.bytes instanceof Uint8Array) || q.bytes.byteLength > MODEM_LIMITS.maxPNGBytes))
      return failure(q, 'RESOURCE_LIMIT', 'Binary payload exceeds budget');
    if (q.action === 'tune' && (q.mode !== 'rtty' || q.bytes?.byteLength !== 48000 * 3 * 2))
      return failure(q, 'INVALID_ARGUMENT', 'RTTY tuning requires three seconds of mono PCM');
    if (q.pcm !== undefined && q.bytes !== undefined) return failure(q, 'INVALID_ARGUMENT', 'Choose one binary payload');
    if (q.action === 'push' && (!Number.isSafeInteger(q.sampleIndex) || q.sampleIndex! < 0))
      return failure(q, 'INVALID_ARGUMENT', 'Safe sample index required');
    if (q.action === 'push' && q.mode === 'aprs' && q.pcm !== undefined
        && q.sampleIndex! + q.pcm.length > MODEM_LIMITS.maxAPRSSamples)
      return failure(q, 'RESOURCE_LIMIT', 'APRS decode exceeds150s; cancel or reset explicitly');
    if (q.action === 'push' && q.mode === 'sstv' && q.pcm !== undefined
        && q.sampleIndex! + q.pcm.length > MODEM_LIMITS.maxSSTVSamples)
      return failure(q, 'RESOURCE_LIMIT', 'SSTV decode exceeds150s; cancel or reset explicitly');
    try {
      const kernel = await (loading ??= load());
      if (stale(q, captured)) return failure(q, 'STALE_CONTEXT', 'Context replaced during initialization');
      if (q.action !== 'cancel' && canceled.has(q.operationId)) return failure(q, 'CANCELED', 'Operation canceled');
      const { pcm, bytes, ...header } = q;
      const data = pcm ? toLittleEndian(pcm) : bytes ?? new Uint8Array();
      const result = kernel.call(header, data);
      if (stale(q, captured)) return failure(q, 'STALE_CONTEXT', 'Obsolete result');
      if (q.action !== 'cancel' && canceled.has(q.operationId)) return failure(q, 'CANCELED', 'Obsolete result');
      const r = result.response;
      if (!r || r.abiVersion !== 1 || r.requestId !== q.requestId || r.operationId !== q.operationId || r.epoch !== q.epoch || r.generation !== q.generation)
        return failure(q, 'BAD_RESPONSE', 'Modem response identity mismatch');
      if (!(result.data instanceof Uint8Array)) return failure(q, 'BAD_RESPONSE', 'Invalid binary response');
      if (!r.ok) return { ...r, pcm: undefined, bytes: undefined };
      if (r.format === 'pcm-s16le') {
        if (r.rate !== 48000 || !Number.isSafeInteger(r.samples) || r.samples! < 1 || r.samples! > MODEM_LIMITS.maxResultSamples || result.data.byteLength !== r.samples! * 2)
          return failure(q, 'BAD_RESPONSE', 'Invalid PCM result');
        return { ...r, pcm: fromLittleEndian(result.data) };
      }
      if (r.format === 'png') {
        if (q.mode !== 'sstv' || q.action !== 'finish' || r.status !== 'decoded' || !Number.isSafeInteger(r.width) || !Number.isSafeInteger(r.height) || r.width! < 1 || r.height! < 1 || r.width! > 4096 || r.height! > 4096 || r.width! * r.height! > 4194304 || result.data.byteLength > MODEM_LIMITS.maxPNGBytes || result.data.byteLength < 24)
          return failure(q, 'BAD_RESPONSE', 'Invalid PNG result');
        return { ...r, bytes: result.data };
      }
      if (result.data.byteLength) return failure(q, 'BAD_RESPONSE', 'Unexpected payload');
      return r;
    } catch {
      return failure(q, 'INITIALIZATION_FAILED', 'Modem runtime failed; replace worker and reset context');
    }
  } };
}

const scope = globalThis as unknown as {
  document?: unknown; importScripts?: unknown;
  postMessage?: (value: ModemResponse, transfer: Transferable[]) => void;
  addEventListener: (name: string, listener: (event: MessageEvent<ModemRequest>) => void) => void;
};
if (scope.document === undefined && typeof scope.importScripts === 'function' && typeof scope.postMessage === 'function') {
  const processor = createModemProcessor();
  scope.addEventListener('message', event => {
    void processor.process(event.data).then(result => {
      const transfers: Transferable[] = [];
      if (result.pcm) transfers.push(result.pcm.buffer as ArrayBuffer);
      if (result.bytes) transfers.push(result.bytes.buffer as ArrayBuffer);
      scope.postMessage!(result, transfers);
    });
  });
}
