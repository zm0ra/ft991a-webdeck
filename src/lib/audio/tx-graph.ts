import { MediaOutput } from './media-output';
import { isNamedAudioOutput } from './radio-codec';
// SPDX-License-Identifier: GPL-3.0-only
import { PcmTap, type RxPcmSubscribe } from './rx-pcm';
import type { TxGateTarget } from './tx-gate';
import gateWorkletUrl from '../../worklets/tx-gate-processor.ts?worker&url';

export interface TxAudioDevice { deviceId: string; groupId: string; kind: 'audioinput' | 'audiooutput'; label: string }
export interface TxGraphSnapshot {
  status: 'idle' | 'preparing' | 'ready' | 'open' | 'error';
  error: string;
  inputDeviceId: string;
  outputDeviceId: string;
  inputLabel: string;
  outputLabel: string;
  target: TxGateTarget | null;
  gainPercent: number;
  peak: number | null;
  clipping: boolean;
}
export type TxGraphState = TxGraphSnapshot;
export function emptyTxGraphSnapshot(): TxGraphSnapshot {
  return { status: 'idle', error: '', inputDeviceId: '', outputDeviceId: '', inputLabel: '', outputLabel: '', target: null, gainPercent: 100, peak: null, clipping: false };
}
export type TxSinkContext = AudioContext & { setSinkId?: (deviceId: string) => Promise<void>; sinkId?: string };
export interface TxGateNode extends AudioWorkletNode { port: MessagePort }
export interface TxGraphPlatform {
  mediaDevices: Pick<MediaDevices, 'getUserMedia' | 'enumerateDevices' | 'addEventListener' | 'removeEventListener'>;
  createContext(outputDeviceId?:string): TxSinkContext;
  createGateNode(context: TxSinkContext, gainPercent?: number): TxGateNode;
  lifecycleTarget?: EventTarget;
  hasUserGesture(): boolean;
}
interface Options { onState(state: TxGraphSnapshot): void; onFault?(message: string): void; platform?: TxGraphPlatform }
interface MicrophoneSelection { inputDeviceId:string; outputDeviceId:string; radioRxInputDeviceId?:string }
interface FileSelection { buffer:AudioBuffer; outputDeviceId:string; loop:boolean; onEnded:()=>void; slot?: {startUtc:number; authorized:()=>boolean} }
interface Resources {
  file?: { node:AudioBufferSourceNode; started:boolean; consumed:boolean; drainTimer?: ReturnType<typeof setTimeout>; onEnded:()=>void; slot?:FileSelection['slot'] };
  tap?: PcmTap;
  context: TxSinkContext; mediaOutput?: MediaOutput; stream: MediaStream | null; source: AudioNode; gate: TxGateNode; mute: GainNode;
  unlisten: Array<() => void>; heartbeat: ReturnType<typeof setInterval> | null; lastHeartbeat: number; lastHeartbeatFrame: number; lastMeterFrame: number; portReady: boolean; gotHeartbeat: boolean;
}
interface PendingPrepare { context: TxSinkContext | null; mediaOutput?: MediaOutput; capture: Promise<MediaStream> | null; stream: MediaStream | null; cancelled: boolean; cancelledPromise: Promise<never>; cancel: (reason: Error) => void }
const monotonicNow = (): number => globalThis.performance?.now?.() ?? Date.now();
const MAX_LEASE_MS = 250;
const HEARTBEAT_TIMEOUT_MS = 500;
const MEDIA_FILE_TAIL_MS = 350;
// Longer than normal output-buffer latency, while rejecting timestamps that stopped advancing.
const MAX_OUTPUT_TIMESTAMP_AGE_MS = 1000;
const isTarget = (value: TxGateTarget): boolean => Number.isSafeInteger(value.epoch) && value.epoch >= 0 && Number.isSafeInteger(value.generation) && value.generation >= 0;
const newer = (candidate: TxGateTarget, current: TxGateTarget | null): boolean => !current || candidate.epoch > current.epoch || (candidate.epoch === current.epoch && candidate.generation > current.generation);
function browserPlatform(): TxGraphPlatform {
  if (typeof window === 'undefined' || !window.isSecureContext || !navigator.mediaDevices?.enumerateDevices || !window.AudioContext || !('AudioWorkletNode' in window)) {
    throw new Error('Nadawczy tor audio wymaga HTTPS i obsługi AudioWorklet.');
  }
  return {
    mediaDevices: navigator.mediaDevices,
    lifecycleTarget: window,
    // Keep the browser-selected rate. The direct USB graph needs no fixed-rate wire codec.
    createContext: outputDeviceId => new AudioContext({ latencyHint: 'interactive', sinkId: outputDeviceId ?? { type: 'none' } } as AudioContextOptions) as TxSinkContext,
    createGateNode: (context, gainPercent = 100) => new AudioWorkletNode(context, 'ft991a-tx-gate', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'max', processorOptions: { gainPercent } }),
    hasUserGesture: () => navigator.userActivation?.isActive === true
  };
}
function stopTracks(stream: MediaStream | null): void { stream?.getTracks().forEach(track => track.stop()); }
function message(error: unknown): string { return error instanceof Error ? error.message : 'Nie udało się przygotować nadawczego toru audio.'; }
function scheduledSlotTime(context: TxSinkContext, slot: FileSelection['slot']): number | undefined {
  if (!slot || !slot.authorized()) return undefined;
  const leadMs = slot.startUtc - Date.now();
  if (!Number.isFinite(leadMs) || leadMs < 15) return undefined;
  const stamp = context.getOutputTimestamp?.();
  if (!stamp || typeof stamp.contextTime !== 'number' || typeof stamp.performanceTime !== 'number' ||
      !Number.isFinite(stamp.contextTime) || stamp.contextTime < 0 || stamp.contextTime > context.currentTime ||
      !Number.isFinite(stamp.performanceTime) || stamp.performanceTime <= 0) return undefined;
  const ageMs = monotonicNow() - stamp.performanceTime;
  if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > MAX_OUTPUT_TIMESTAMP_AGE_MS) return undefined;
  const when = stamp.contextTime + ageMs / 1000 + leadMs / 1000;
  if (!Number.isFinite(when) || when <= context.currentTime) return undefined;
  return when;
}

/** Routes one explicitly prepared source to the radio USB sink through the leased worklet. */
export class TxGraphController {
  private current = emptyTxGraphSnapshot();
  private generation = 0;
  private disposed = false;
  private devices: TxAudioDevice[] = [];
  private resources: Resources | null = null;
  private lastTarget: TxGateTarget | null = null;
  private deviceListener: (() => void) | null = null;
  private pageHideListener: (() => void) | null = null;
  private attachedPlatform: TxGraphPlatform | null = null;
  private heartbeatResolver: (() => void) | null = null;
  private heartbeatRejecter: ((reason: Error) => void) | null = null;
  private pendingPrepare: PendingPrepare | null = null;
  private gainRequestId = 0;
  private pendingGainRequest: number | null = null;

  constructor(private readonly options: Options) { this.publish(); }
  get state(): TxGraphSnapshot { return this.current; }
  private get platform(): TxGraphPlatform { return this.options.platform ?? browserPlatform(); }
  private publish(patch: Partial<TxGraphSnapshot> = {}): void {
    this.current = { ...this.current, ...patch };
    if (!this.disposed) this.options.onState(this.current);
  }
  private assertLive(): void { if (this.disposed) throw new Error('Kontroler nadawczego audio został zamknięty.'); }

  async enumerateDevices(): Promise<TxAudioDevice[]> {
    this.assertLive();
    const platform = this.platform;
    const all = await platform.mediaDevices.enumerateDevices();
    return this.adoptDevices(all);
  }

  /** Briefly opens the system default mic after an explicit PTT gesture so browsers
   * can reveal device labels before we select the radio's exact USB output. */
  async discoverDevicesForTransmit(): Promise<TxAudioDevice[]> {
    this.assertLive();
    const platform = this.platform;
    if (!platform.hasUserGesture()) throw new Error('Odkrywanie mikrofonu wymaga jawnego kliknięcia PTT.');
    const ticket = ++this.generation;
    let stream: MediaStream | null = null;
    try {
      stream = await platform.mediaDevices.getUserMedia({
        audio: { deviceId: { exact: 'default' }, channelCount: { ideal: 1 }, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        video: false
      });
      const tracks = stream.getAudioTracks();
      if (stream.getVideoTracks().length || tracks.length !== 1 || tracks[0].readyState !== 'live' || tracks[0].muted) {
        throw new Error('Nie potwierdzono domyślnego mikrofonu systemowego. Nie uruchomiono TX.');
      }
      if (this.disposed || ticket !== this.generation) throw new Error('Przygotowanie mikrofonu anulowano.');
      const all = await platform.mediaDevices.enumerateDevices();
      if (this.disposed || ticket !== this.generation) throw new Error('Przygotowanie mikrofonu anulowano.');
      return this.adoptDevices(all);
    } finally {
      stopTracks(stream);
    }
  }

  private adoptDevices(all: MediaDeviceInfo[]): TxAudioDevice[] {
    const devices = all.filter(device => device.kind === 'audioinput' && device.deviceId === 'default' ||
      (device.kind === 'audioinput' || device.kind === 'audiooutput') && device.deviceId && !['default', 'communications'].includes(device.deviceId))
      .map(device => ({ deviceId: device.deviceId, groupId: device.groupId, kind: device.kind as TxAudioDevice['kind'],
        label: device.deviceId === 'default' && device.kind === 'audioinput' ? 'Mikrofon domyślny systemu' : device.label }));
    this.devices = devices;
    if (this.resources && ![this.current.inputDeviceId, this.current.outputDeviceId].filter(Boolean).every(id => devices.some(device => device.deviceId === id))) {
      void this.fail('Wybrane urządzenie TX zniknęło. Brama audio została zamknięta.');
    }
    return [...devices];
  }

  prepare(selection:MicrophoneSelection):Promise<void> { return this.prepareGraph(selection); }
  prepareFile(selection:FileSelection):Promise<void> { return this.prepareGraph(selection); }
  private async prepareGraph(selection:MicrophoneSelection | FileSelection):Promise<void> {
    this.assertLive();
    if (this.resources || this.current.status === 'preparing' || this.current.status === 'ready' || this.current.status === 'open') throw new Error('Najpierw zatrzymaj bieżący tor TX audio.');
    const platform = this.platform;
    const file = 'buffer' in selection ? selection : null;
    if (!(file?.slot ? file.slot.authorized() : platform.hasUserGesture())) throw new Error('Przygotuj wejście TX świadomym kliknięciem.');
    const mic = 'inputDeviceId' in selection ? selection : null;
    const input = mic && this.devices.find(device => device.kind === 'audioinput' && device.deviceId === mic.inputDeviceId);
    const output = this.devices.find(device => device.kind === 'audiooutput' && device.deviceId === selection.outputDeviceId);
    if (!output || !isNamedAudioOutput(output)) throw new Error('Wybierz konkretne, nazwane wyjście USB radia.');
    if (mic && (!input?.label || input.deviceId === 'communications')) throw new Error('Wybierz mikrofon systemowy lub nazwane wejście.');
    if (mic && input && (input.deviceId === mic.radioRxInputDeviceId || (input.groupId && input.groupId === output.groupId))) throw new Error('Wejście TX nie może być wejściem odbiorczym radia ani należeć do tej samej grupy urządzenia co wyjście TX.');
    if (file && (!file.buffer || !(file.buffer.length > 0) || !(file.buffer.numberOfChannels > 0) || typeof file.loop !== 'boolean' || typeof file.onEnded !== 'function')) throw new Error('Plik audio nie zawiera prawidłowych próbek.');
    const ticket = ++this.generation;
    this.publish({ status: 'preparing', error: '', inputDeviceId: input?.deviceId ?? '', outputDeviceId: output.deviceId, inputLabel: input?.label ?? 'Plik audio', outputLabel: output.label, target: null, peak: null, clipping: false });
    let resources: Resources | null = null;
    let context: TxSinkContext | null = null;
    let capture: Promise<MediaStream> | null = null;
    let pending: PendingPrepare | null = null;
    let startupTimer:ReturnType<typeof setTimeout>|undefined;
    try {
      let cancel!: (reason: Error) => void;
      const cancelledPromise = new Promise<never>((_resolve, reject) => { cancel = reject; });
      void cancelledPromise.catch(() => undefined);
      pending = { context: null, capture: null, stream: null, cancelled: false, cancelledPromise, cancel };
      this.pendingPrepare = pending;
      // Bound waiting for device permissions, the OS output and the worklet before CAT.
      startupTimer = setTimeout(() => cancel(new Error('Tor audio nie uruchomił się w ciągu 8 sekund. Sprawdź zgodę na mikrofon i wybrane wyjście USB.')), 8000);
      const ctx = platform.createContext(file ? output.deviceId : undefined);
      pending.context = ctx;
      context = ctx;
      const directOutput = typeof ctx.setSinkId === 'function';
      if (file?.slot && !directOutput) throw new Error('FT4/FT8 wymaga znacznika czasu bezpośredniego wyjścia USB. Przeglądarka nie podaje go dla tego toru.');
      const resume = ctx.resume(); void resume.catch(() => undefined);
      const mediaOutput = directOutput ? undefined : new MediaOutput(ctx, output.deviceId);
      pending.mediaOutput = mediaOutput;
      const sinkReady = () => mediaOutput ? mediaOutput.ready : ctx.sinkId === output.deviceId;
      const sinkAck = mediaOutput ? mediaOutput.start() : sinkReady() ? Promise.resolve() : ctx.setSinkId!(output.deviceId);
      void sinkAck.catch(() => undefined);
      const activePrepare = pending;
      if (input) {
        capture = platform.mediaDevices.getUserMedia({ audio: { deviceId: { exact: input.deviceId }, channelCount: { ideal: 1 }, echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false });
        activePrepare.capture = capture;
        void capture.then(stream => { activePrepare.stream = stream; if (activePrepare.cancelled) stopTracks(stream); }).catch(() => undefined);
      }
      const [stream] = await Promise.race([Promise.all([capture, sinkAck]), activePrepare.cancelledPromise]);
      activePrepare.stream = stream;
      if (this.disposed || ticket !== this.generation || activePrepare.cancelled) { stopTracks(stream); await ctx.close(); if (this.pendingPrepare === activePrepare) this.pendingPrepare = null; return; }
      if (!sinkReady()) throw new Error('Przeglądarka nie potwierdziła dokładnego wyjścia USB radia.');
      // Chromium can complete a sink switch with a suspended context even if the first resume resolved.
      if (file && ctx.state !== 'running') await Promise.race([ctx.resume(), activePrepare.cancelledPromise]);
      await Promise.race([resume, activePrepare.cancelledPromise]);
      if (this.disposed || ticket !== this.generation || activePrepare.cancelled) { stopTracks(stream); await ctx.close(); if (this.pendingPrepare === activePrepare) this.pendingPrepare = null; return; }
      if (ctx.state !== 'running' || !sinkReady()) throw new Error('Przeglądarka nie potwierdziła uruchomienia wybranego wyjścia USB.');
      const tracks = stream?.getAudioTracks() ?? [];
      const actualInputId = tracks[0]?.getSettings().deviceId;
      const actualInput = this.devices.find(device => device.kind === 'audioinput' && device.deviceId === actualInputId);
      if (mic && (stream?.getVideoTracks().length || tracks.length !== 1 || !actualInput || (mic.inputDeviceId !== 'default' && actualInputId !== mic.inputDeviceId) ||
          actualInputId === mic.radioRxInputDeviceId || (actualInput.groupId && actualInput.groupId === output.groupId) || tracks[0].readyState !== 'live' || tracks[0].muted)) {
        throw new Error('Nie potwierdzono mikrofonu systemowego ani wybranego mikrofonu. Sprawdź wybrane wejście mikrofonu.');
      }
      await Promise.race([ctx.audioWorklet.addModule(gateWorkletUrl), activePrepare.cancelledPromise]);
      if (this.disposed || ticket !== this.generation || activePrepare.cancelled) { stopTracks(stream); await ctx.close(); if (this.pendingPrepare === activePrepare) this.pendingPrepare = null; return; }
      const gate = platform.createGateNode(ctx, this.current.gainPercent);
      const fileNode = file ? ctx.createBufferSource() : null;
      if (file && fileNode) { fileNode.buffer = file.buffer; fileNode.loop = file.loop; }
      const source = fileNode ?? ctx.createMediaStreamSource(stream!);
      const mute = ctx.createGain(); mute.gain.value = 0;
      resources = { context: ctx, mediaOutput, stream, source, gate, mute, file: file && fileNode ? {node:fileNode, started:false, consumed:false, onEnded:file.onEnded, slot:file.slot} : undefined, unlisten: [], heartbeat: null, lastHeartbeat: 0, lastHeartbeatFrame: -1, lastMeterFrame: -1, portReady: false, gotHeartbeat: false };
      this.resources = resources;
      // Sink acknowledgement is complete before the first edge is connected.
      if (!file) source.connect(gate);
      gate.connect(mute);
      mute.connect(mediaOutput?.destination ?? ctx.destination);
      if (mediaOutput) resources.unlisten.push(mediaOutput.watch(() => void this.fail('Wybrane wyjście TX przestało odtwarzać.')));
      gate.port.onmessage = event => this.handleWorkletMessage(resources!, event.data);
      gate.port.onmessageerror = () => { if (this.resources === resources) void this.fail('Nie można odczytać odpowiedzi AudioWorklet.'); };
      const faultTrack = () => { if (this.resources === resources) void this.fail('Mikrofon TX został wyciszony lub odłączony. Przygotuj go ponownie ręcznie.'); };
      if (tracks.length) for (const event of ['ended', 'mute']) { tracks[0].addEventListener(event, faultTrack); resources.unlisten.push(() => tracks[0].removeEventListener(event, faultTrack)); }
      const sinkChanged = () => { if (this.resources === resources && !sinkReady()) void this.fail('Wyjście TX zmieniło się lub zniknęło. Nie wybrano zastępczego wyjścia.'); };
      const contextChanged = () => { if (this.resources === resources && ctx.state !== 'running') void this.fail('Kontekst audio został wstrzymany. Tor TX zamknięto bez automatycznego wznowienia.'); };
      ctx.addEventListener('sinkchange', sinkChanged); ctx.addEventListener('statechange', contextChanged);
      resources.unlisten.push(() => ctx.removeEventListener('sinkchange', sinkChanged), () => ctx.removeEventListener('statechange', contextChanged));
      const processorError = () => { if (this.resources === resources) void this.fail('AudioWorklet zgłosił błąd procesora. Tor TX został zamknięty.'); };
      gate.addEventListener('processorerror', processorError);
      resources.unlisten.push(() => gate.removeEventListener('processorerror', processorError));
      const deviceChange = () => {
        void this.enumerateDevices().catch(() => {
          if (mediaOutput && this.resources === resources) void this.fail('Nie można potwierdzić obecności wyjścia TX.');
        });
      };
      platform.mediaDevices.addEventListener('devicechange', deviceChange);
      resources.unlisten.push(() => platform.mediaDevices.removeEventListener('devicechange', deviceChange));
      this.attachedPlatform = platform;
      if (platform.lifecycleTarget) {
        this.pageHideListener = () => { void this.stop(); };
        platform.lifecycleTarget.addEventListener('pagehide', this.pageHideListener);
      }
      const handshake = new Promise<void>((resolve, reject) => {
        this.heartbeatResolver = resolve;
        this.heartbeatRejecter = reject;
        setTimeout(() => { if (this.heartbeatResolver === resolve) this.abortHandshake(new Error('AudioWorklet nie potwierdził gotowości.')); }, file ? 2500 : HEARTBEAT_TIMEOUT_MS);
      });
      gate.port.postMessage({ type: 'ping' });
      await Promise.race([handshake, activePrepare.cancelledPromise]);
      if (this.disposed || ticket !== this.generation || this.resources !== resources) return;
      if (!sinkReady() || ctx.state !== 'running' || (mic && (tracks[0].readyState !== 'live' || tracks[0].muted))) {
        throw new Error('Tor audio zmienił się w trakcie przygotowania.');
      }
      resources.heartbeat = setInterval(() => {
        if (this.resources === resources && monotonicNow() - resources!.lastHeartbeat > HEARTBEAT_TIMEOUT_MS) void this.fail('AudioWorklet przestał odpowiadać. Brama TX została zamknięta.');
      }, 100);
      if (this.pendingPrepare === activePrepare) this.pendingPrepare = null;
      this.publish({ status: 'ready', error: '' });
    } catch (error) {
      if (this.disposed || ticket !== this.generation) return;
      ++this.generation;
      this.abortHandshake(error instanceof Error ? error : new Error(message(error)));
      if (pending) this.cancelPendingPrepare(pending);
      if (this.pendingPrepare === pending) this.pendingPrepare = null;
      if (resources) await this.release(resources);
      else { try { if (context && context.state !== 'closed') await context.close(); } catch { /* No graph was connected. */ } }
      this.publish({ status: 'error', error: message(error), target: null, peak: null, clipping: false });
      throw new Error(message(error));
    } finally { clearTimeout(startupTimer); }
  }

  subscribePcm: RxPcmSubscribe = (onBlock, onEnd) => {
    const resources = this.resources;
    if (!resources || !this.isReady()) return Promise.reject(new Error('Najpierw przygotuj tor głosowy USB TX.'));
    if (!resources.tap || resources.tap.stopped) resources.tap = new PcmTap(resources.context, resources.mute);
    return resources.tap.subscribe(onBlock, onEnd);
  };

  isReady(): boolean {
    const resources = this.resources;
    const track = resources?.stream?.getAudioTracks()[0];
    return Boolean(resources && (this.current.status === 'ready' || this.current.status === 'open')
      && (this.current.status === 'open' || this.pendingGainRequest === null)
      && resources.context.state === 'running' && (resources.mediaOutput ? resources.mediaOutput.ready : resources.context.sinkId === this.current.outputDeviceId)
      && (!resources.file?.slot || resources.file.started || scheduledSlotTime(resources.context, resources.file.slot) !== undefined)
      && (resources.file ? !resources.file.consumed || this.current.status === 'open' : track?.readyState === 'live' && !track.muted)
      && monotonicNow() - resources.lastHeartbeat <= HEARTBEAT_TIMEOUT_MS);
  }
  setGainPercent(percent: number): boolean {
    this.assertLive();
    if (!Number.isFinite(percent) || percent < 0 || percent > 400) throw new Error('Wzmocnienie mikrofonu musi mieścić się w zakresie 0-400%.');
    if (!this.resources) { this.pendingGainRequest = null; this.publish({ gainPercent: percent }); return true; }
    const requestId = ++this.gainRequestId;
    this.pendingGainRequest = requestId;
    try { this.resources.gate.port.postMessage({ type: 'gain', percent, requestId }); return true; }
    catch (error) { this.pendingGainRequest = null; void this.fail(`Nie udało się ustawić wzmocnienia mikrofonu: ${message(error)}`); return false; }
  }
  openGate(target: TxGateTarget, leaseMs = MAX_LEASE_MS): boolean {
    this.assertLive();
    const resources = this.resources;
    if (!resources || !this.isReady() || !isTarget(target) || !newer(target, this.lastTarget) || !Number.isFinite(leaseMs) || leaseMs <= 0 || leaseMs > MAX_LEASE_MS) return false;
    if (resources.file?.consumed) return false;
    if (resources.file) resources.file.consumed = true;
    const leaseFrames = Math.ceil(resources.context.sampleRate * leaseMs / 1000);
    this.lastTarget = { ...target };
    this.current.target = { ...target };
    try {
      resources.mute.gain.setValueAtTime(0, resources.context.currentTime);
      resources.gate.port.postMessage({ type: 'grant', ...target, leaseFrames });
      this.publish({ status: 'open', target: { ...target }, error: '' });
      return true;
    } catch (error) { void this.fail(`Nie udało się otworzyć bramy AudioWorklet: ${message(error)}`); return false; }
  }
  renewGate(target: TxGateTarget, leaseMs = MAX_LEASE_MS): boolean {
    const resources = this.resources;
    if (!resources || !this.isReady() || this.current.status !== 'open' || !this.current.target || this.current.target.epoch !== target.epoch || this.current.target.generation !== target.generation || !Number.isFinite(leaseMs) || leaseMs <= 0 || leaseMs > MAX_LEASE_MS) return false;
    try { resources.gate.port.postMessage({ type: 'renew', ...target, leaseFrames: Math.ceil(resources.context.sampleRate * leaseMs / 1000) }); return true; }
    catch (error) { void this.fail(`Nie udało się odnowić bramy AudioWorklet: ${message(error)}`); return false; }
  }
  closeGate(target: TxGateTarget | null = this.current.target): void {
    const resources = this.resources;
    if (!resources) { if (this.current.status === 'open') this.publish({ status: 'ready', target: null }); return; }
    resources.mediaOutput?.setMuted(true);
    // This synchronous downstream mute takes effect before the caller submits CAT STOP.
    try { resources.mute.gain.setValueAtTime(0, resources.context.currentTime); }
    catch { try { resources.mute.disconnect(); } catch { /* Emergency disconnect is best effort. */ } }
    if (resources.file) {
      const file = resources.file;
      clearTimeout(file.drainTimer);
      file.drainTimer = undefined;
      file.node.onended = null;
      if (file.started) {
        file.started = false;
        try { file.node.stop(); } catch { /* Already ended. */ }
      }
      try { file.node.disconnect(); } catch { /* The downstream mute was applied first. */ }
    }
    if (target && isTarget(target)) { try { resources.gate.port.postMessage({ type: 'stop', ...target }); } catch { try { resources.gate.disconnect(); } catch { /* Gate is already unavailable. */ } } }
    if (this.current.status === 'open') this.publish({ status: 'ready', target: null });
  }
  async stop(): Promise<void> {
    ++this.generation;
    this.pendingGainRequest = null;
    this.abortHandshake(new Error('Przygotowanie toru audio anulowano.'));
    if (this.pendingPrepare) { this.cancelPendingPrepare(this.pendingPrepare); this.pendingPrepare = null; }
    this.closeGate();
    const resources = this.resources;
    await this.release(resources);
    if (!this.disposed) this.publish({ status: 'idle', error: '', target: null, peak: null, clipping: false });
  }
  dispose(): void {
    this.disposed = true;
    ++this.generation;
    this.pendingGainRequest = null;
    this.abortHandshake(new Error('Kontroler audio został zamknięty.'));
    if (this.pendingPrepare) { this.cancelPendingPrepare(this.pendingPrepare); this.pendingPrepare = null; }
    this.closeGate();
    if (this.pageHideListener && this.attachedPlatform?.lifecycleTarget) this.attachedPlatform.lifecycleTarget.removeEventListener('pagehide', this.pageHideListener);
    this.pageHideListener = null;
    void this.release(this.resources);
  }
  private handleWorkletMessage(resources: Resources, data: unknown): void {
    if (this.resources !== resources || !data || typeof data !== 'object') return;
    const event = data as { type?: string; accepted?: boolean; frame?: number; peak?: number; clipping?: boolean; requestId?: string | number; commandType?: string; gainPercent?: number; target?: TxGateTarget };
    if (event.type === 'ready') resources.portReady = true;
    if (event.type === 'heartbeat' && Number.isSafeInteger(event.frame) && event.frame! > resources.lastHeartbeatFrame) {
      resources.lastHeartbeatFrame = event.frame!; resources.lastHeartbeat = monotonicNow(); resources.gotHeartbeat = true;
    }
    if (event.type === 'meter' && Number.isSafeInteger(event.frame) && event.frame! > resources.lastMeterFrame && Number.isFinite(event.peak)) {
      resources.lastMeterFrame = event.frame!;
      this.publish({ peak: Math.max(0, Math.min(1, event.peak!)), clipping: event.clipping === true });
    }
    if (resources.portReady && resources.gotHeartbeat) { this.heartbeatResolver?.(); this.heartbeatResolver = null; }
    if (event.type === 'ack') {
      if (event.commandType === 'gain' && event.requestId === this.pendingGainRequest) {
        this.pendingGainRequest = null;
        if (event.accepted === true && typeof event.gainPercent === 'number' && Number.isFinite(event.gainPercent) && event.gainPercent >= 0 && event.gainPercent <= 400) this.publish({ gainPercent: event.gainPercent });
        else void this.fail('AudioWorklet odrzucił zmianę wzmocnienia mikrofonu.');
        return;
      }
      const snapshot = (data as { snapshot?: { active?: TxGateTarget | null } }).snapshot;
      const currentTarget = this.current.target;
      const matchingTarget = Boolean(currentTarget && event.target?.epoch === currentTarget.epoch && event.target?.generation === currentTarget.generation);
      if (event.accepted === false && matchingTarget && this.current.status === 'open') void this.fail('AudioWorklet odrzucił zmianę bramy TX.');
      else if (event.accepted === true && event.commandType === 'grant' && matchingTarget && snapshot?.active && this.current.status === 'open' && currentTarget?.epoch === snapshot.active.epoch && currentTarget.generation === snapshot.active.generation) {
        try {
          const file = resources.file;
          if (file && !file.started) {
            file.node.onended = () => {
              if (this.resources !== resources || this.current.status !== 'open' || !file.node.onended) return;
              file.node.onended = null;
              const finish = () => {
                if (this.resources !== resources || this.current.target !== currentTarget || this.current.status !== 'open') return;
                if (!this.isReady()) { void this.fail('Utracono gotowość wyjścia USB przed zakończeniem pliku.'); return; }
                this.closeGate();
                file.onEnded();
              };
              // Source EOF precedes playback of any samples queued in the media
              // renderer. Leave a bounded silent tail, cancellable by STOP.
              if (resources.mediaOutput) file.drainTimer = setTimeout(finish, MEDIA_FILE_TAIL_MS);
              else finish();
            };
            file.node.connect(resources.gate);
            let when = 0;
            if (file.slot) {
              const scheduled = scheduledSlotTime(resources.context, file.slot);
              if (scheduled === undefined) throw new Error('Brak aktualnego znacznika czasu wyjścia USB dla slotu FT.');
              when = scheduled;
            }
            file.node.start(when,0);
            file.started = true;
          }
          resources.mediaOutput?.setMuted(false);
          resources.mute.gain.setValueAtTime(1, resources.context.currentTime);
        }
        catch (error) { void this.fail(`Nie udało się odblokować wyjścia TX: ${message(error)}`); }
      }
    }
  }
  private async fail(reason: string): Promise<void> {
    if (!this.resources) return;
    const resources = this.resources;
    this.closeGate();
    ++this.generation;
    this.pendingGainRequest = null;
    this.abortHandshake(new Error(reason));
    this.options.onFault?.(reason);
    await this.release(resources);
    if (!this.disposed) {
      this.publish({ status: 'error', error: reason, target: null, peak: null, clipping: false });
    }
  }
  private async release(resources: Resources | null): Promise<void> {
    if (!resources) return;
    this.abortHandshake(new Error('Tor audio został zamknięty.'));
    clearTimeout(resources.file?.drainTimer);
    resources.tap?.close('Tor głosowy USB TX zakończony.');
    if (this.resources === resources) this.resources = null;
    if (this.pageHideListener && this.attachedPlatform?.lifecycleTarget) this.attachedPlatform.lifecycleTarget.removeEventListener('pagehide', this.pageHideListener);
    this.pageHideListener = null;
    try { resources.mute.gain.setValueAtTime(0, resources.context.currentTime); } catch { try { resources.mute.disconnect(); } catch { /* Emergency disconnect is best effort. */ } }
    if (resources.heartbeat !== null) clearInterval(resources.heartbeat);
    resources.unlisten.forEach(remove => remove()); resources.unlisten = [];
    resources.gate.port.onmessage = null; resources.gate.port.onmessageerror = null;
    resources.mediaOutput?.close();
    stopTracks(resources.stream);
    try { resources.source.disconnect(); } catch { /* Already detached. */ }
    try { resources.gate.disconnect(); } catch { /* Already detached. */ }
    try { resources.mute.disconnect(); } catch { /* Already detached. */ }
    try { if (resources.context.state !== 'closed') await resources.context.close(); } catch { /* The graph is already muted and detached. */ }
  }
  private abortHandshake(error: Error): void {
    const reject = this.heartbeatRejecter;
    this.heartbeatResolver = null; this.heartbeatRejecter = null;
    reject?.(error);
  }
  private cancelPendingPrepare(pending: PendingPrepare): void {
    if (pending.cancelled) return;
    pending.cancelled = true;
    pending.mediaOutput?.close();
    if (pending.stream) stopTracks(pending.stream);
    pending.cancel(new Error('Przygotowanie toru audio anulowano.'));
    try { if (pending.context && pending.context.state !== 'closed') void pending.context.close().catch(() => undefined); } catch { /* Pending context teardown is best effort. */ }
  }
}
