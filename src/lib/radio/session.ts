import { t } from '../i18n/language.svelte';
import { linuxEnhancedCat, isDesktopLinux, isDesktopWindows } from '../serial/linux-cat';
import { filterWidthModes, filterWidthOptions } from '../cat/filter-width';
import { cwDurationMs } from '../features/cw-decode/prepare-wav';
import { WindowSerialBroker, SerialBrokerError, type SerialPortLike, type OpenProfile } from '../serial/window-broker';
import { detectCatProfile, CatDetectionError, type CatCandidate } from '../serial/detect-cat';
import { CatByteParser } from '../cat/parser';
import { clockFields, clockTarget, decodeClockField, type ClockValues } from '../cat/station-settings';
import { CatScheduler } from '../cat/scheduler';
import { cloneReadReplyBytes, cloneReadRequest, cloneWriteRequest, parseCloneReadReply, parseCloneWriteAck } from '../cat/clone-protocol';
import { READ_COMMANDS, OPTIONAL_READ_COMMANDS, decodeObservation, responseMatches, parseTxOrigin, observationKey } from '../cat/state-codec';
import { encodeExRead, encodeExWrite, decodeExReply, formatExValue, canonicalExReadValue } from '../cat/ex-profile';
import { decodeManualIf, isSsb, MANUAL_TX_QUERIES, MANUAL_TX_PROOF_MAX_AGE_MS, validateManualPreflight, type ManualTxConfiguration, type ManualTxSource } from './manual-ptt';
import { CONTROL_KEYS, CONTROL_READ_COMMANDS, encodeControl, controlReadCommand, controlResponseMatches, decodeControlObservation, controlExpectedValue, controlValuesMatch, type ControlKey, type ControlValue } from '../cat/control-codec';
import { encodeMemoryPatch, memoryRepliesEquivalent, type MemoryPatch } from '../cat/memory-edit';
import { encodeMemoryRead, decodeMemoryReply, type MemoryChannel } from '../cat/memory-codec';
import { decodeMemoryToneWord, MEMORY_TONE_REPLY_BYTES, memoryToneDetails, memoryToneRequest, repeaterMenu, repeaterOffset } from '../cat/memory-details';
import { readDevicePreference, saveDevicePreference } from '../platform/device-preferences';
import { cwTunedVfo } from '../features/cw-decode/trace-tuning';
import { rawSwrToRatio, rawPowerToWatts } from './meters';
import { type CwTuneReference, emptySnapshot, readingIsFresh, type ConnectionOptions, type ExReading, type RadioSnapshot, type ManualTxState, type SemiRevState } from './session-types';

export interface BrowserPort extends SerialPortLike { getInfo(): { usbVendorId?: number; usbProductId?: number } }
export interface BrowserSerial {
  requestPort(options: { filters: { usbVendorId: number; usbProductId: number }[] }): Promise<BrowserPort>;
  getPorts?(): Promise<BrowserPort[]>;
}
export interface SessionOptions {
  onState(state: RadioSnapshot): void;
  serial?: BrowserSerial;
  hasUserGesture?: () => boolean;
  queryTimeoutMs?: number;
  pollIntervalMs?: number;
  // Only injected transports can override pacing for deterministic IO tests.
  commandGapMs?: number;
}
export class RejectedCommand extends Error {}
export class InterruptedQuery extends Error {}
class TxStillActive extends Error {}
type QueryContext = 'normal' | 'manual' | 'stop';
interface ReplyWaiter { command: string; epoch: string; match(frame: string): boolean; resolve(frame: string): void; reject(error: Error): void }
const encoder = new TextEncoder();
const profileId = 'ft991a-enhanced-configuration-only-v1';
const rates = [4800, 9600, 19200, 38400];
const memoryCachePreference = 'memory.channels.v1';

const semiRevPreference = 'semi-rev.pending.v1';

function pendingSemiRev(): SemiRevState | undefined {
  try {
    const saved = JSON.parse(readDevicePreference(semiRevPreference));
    if (Number.isSafeInteger(saved.originHz) && Number.isSafeInteger(saved.inputHz) &&
        repeaterMenu(saved.originHz) !== undefined && repeaterMenu(saved.originHz) === repeaterMenu(saved.inputHz) &&
        ['FM','FM-N','C4FM'].includes(saved.mode)) {
      return { originHz:saved.originHz, inputHz:saved.inputHz, mode:saved.mode, confirmed:false, recovery:true };
    }
  } catch { /* No saved monitoring intent. */ }
}

function readMemoryCache(): MemoryChannel[] {
  try {
    const parsed: unknown = JSON.parse(readDevicePreference(memoryCachePreference));
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap(row => {
      if (!row || typeof row !== 'object' || !('number' in row) || !('raw' in row) || typeof row.number !== 'number' || typeof row.raw !== 'string') return [];
      try {
        const channel = decodeMemoryReply(row.raw, row.number);
        return channel.status === 'read' ? [channel] : [];
      } catch { return []; }
    });
  } catch { return []; }
}

function saveMemoryCache(channels: readonly MemoryChannel[]): void {
  const cached = channels.filter(channel => channel.status === 'read' && channel.raw);
  if (cached.length) saveDevicePreference(memoryCachePreference, JSON.stringify(cached));
}

const radioUsbPort = { usbVendorId: 0x10c4, usbProductId: 0xea70 };

function matchesUsbPort(port: BrowserPort, expected: typeof radioUsbPort): boolean {
  const { usbVendorId, usbProductId } = port.getInfo();
  return usbVendorId === expected.usbVendorId && usbProductId === expected.usbProductId;
}
const supplementary = new Set(['RM6;', 'RM5;', 'RM4;', 'RM8;', 'PL;', 'ML1;', 'ML0;']);

/** This connection grants configuration access, never H00/H04 or TX acceptance.
 * The chooser must target Enhanced CAT. USB IDs identify the dual UART, not its interface.
 * Manual microphone PTT is a separate explicit commissioning intent, never a
 * production TX admission profile. No retune, keyer, VOX or signal-line setters.
 */
export class RadioSession {
  private current = emptySnapshot();
  private broker: WindowSerialBroker | null = null;
  private scheduler: CatScheduler | null = null;
  private parser = new CatByteParser({ maxAsciiBytes: 512, maxCloneBytes: 4096 });
  private waiting: ReplyWaiter | null = null;
  private binaryReply: { resolve(bytes: Uint8Array): void; reject(error: Error): void } | null = null;
  private memoryWord: Promise<unknown> | null = null;
  private revision = 0;
  private memoryGeneration = 0;
  private pmsGeneration = 0;
  private pmsReading = false;
  private pmsScanActive = false;
  private nativeVoxOwned = false;
  private nativeVoxArmPending = false;
  private nativeVoxIntent = 0;
  private nativeVoxStopPromise:Promise<void>|null=null;
  private workRevision = 0;
  private manualIntent = 0;
  private ftGrant?: {key:symbol; epoch:string; expires:number};
  private sweepGrant?: {key:symbol; epoch:string; expires:number; active:boolean; cancelled:boolean; stopUnknown?:boolean; restoreUnknown?:boolean; originHz?:number};
  private ownTxPossible = false;
  private stopPromise: Promise<void> | null = null;
  private stopSequence = 0;
  private monitorTimer: ReturnType<typeof setTimeout> | undefined;
  private proofTimer: ReturnType<typeof setTimeout> | undefined;
  private faulting = false;
  private connecting = false;
  private confirmedConnection?: { port: BrowserPort; profile: OpenProfile; source: 'detected' | 'manual' };
  private detectionAbort: AbortController | null = null;
  private detectionRun: Promise<CatCandidate> | null = null;
  private detectionCloseUnconfirmed = false;
  private closing: Promise<void> | null = null;
  private closeUnconfirmed = false;
  private closingNow = false;
  private queue: Promise<unknown> = Promise.resolve();
  private queued = 0;
  private pollTimer: ReturnType<typeof setTimeout> | undefined;
  private pollRound = 0;
  private unsupported = new Set<string>();
  private releaseLease: (() => void) | null = null;
  private leaseCompletion: Promise<void> = Promise.resolve();

  constructor(private readonly options: SessionOptions) { this.publish(); }
  get state(): RadioSnapshot { return this.current; }
  private publish(change: Partial<RadioSnapshot> = {}): void {
    if (change.mode && change.mode.value !== this.current.mode?.value) {
      change = {cwWidth: undefined, cwApfOffsetHz: undefined, narrow: undefined, ...change};
    } else if (change.narrow && change.narrow.value !== this.current.narrow?.value) {
      change = {cwWidth: undefined, ...change};
    }
    if (change.tx?.value === true &&
        (this.current.tx?.value !== true || !readingIsFresh(this.current, this.current.tx))) {
      change = { ...change, swrRaw: undefined, powerOutputRaw: undefined, alcRaw: undefined };
    }
    this.current = { ...this.current, ...change, ex: { ...(change.ex ?? this.current.ex) } };
    this.options.onState(this.current);
  }
  private get platform(): BrowserSerial {
    const serial = this.options.serial ?? (typeof navigator !== 'undefined' ? (navigator as Navigator & { serial?: BrowserSerial }).serial : undefined);
    if (!serial) throw new Error('Web Serial jest niedostępny. Użyj desktopowej przeglądarki z Web Serial, np. Firefox 151+, Chrome lub Edge.');
    return serial;
  }
  private active(epoch: string): boolean {
    return ['identifying', 'ready'].includes(this.current.status) && this.current.epoch === epoch;
  }
  private assertReady(): void {
    if (this.current.status !== 'ready') throw new Error('Brak aktywnego połączenia CAT.');
  }
  private async acquireLease(): Promise<void> {
    if (this.options.serial || typeof navigator === 'undefined' || !navigator.locks) return;
    if (this.releaseLease) return;
    let release!: () => void;
    let completed!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    this.leaseCompletion = new Promise<void>(resolve => { completed = resolve; });
    await new Promise<void>((resolve, reject) => {
      void navigator.locks.request('ft991a-webdeck-cat-configuration', { ifAvailable: true }, async lock => {
        if (!lock) { reject(new Error('Radio jest już obsługiwane w innej karcie tej strony.')); completed(); return; }
        this.releaseLease = release;
        resolve();
        try { await held; } finally { completed(); }
      }).catch(error => { reject(error); completed(); });
    });
  }

  async connect(options: ConnectionOptions): Promise<void> {
    if (this.connecting || this.closing || this.closeUnconfirmed || this.broker || this.current.status === 'ready') {
      throw new Error(this.closeUnconfirmed ? 'Port nie potwierdził zamknięcia. Zamknij kartę i sprawdź USB przed ponownym połączeniem.' : 'Połączenie jest już otwarte lub trwa jego zamykanie.');
    }
    if (!rates.includes(options.baudRate) || !['none', 'hardware'].includes(options.flowControl)) throw new Error('Nieprawidłowe parametry CAT.');
    const serial = this.platform;
    const linux = !this.options.serial && typeof navigator !== 'undefined' && isDesktopLinux(navigator);
    const windows = !this.options.serial && typeof navigator !== 'undefined' && isDesktopWindows(navigator);
    const windowsChrome = windows && /\bChrome\//.test(navigator.userAgent);
    const filters = linux ? [radioUsbPort, linuxEnhancedCat] : [radioUsbPort];
    const revision = ++this.revision;
    this.connecting = true;
    this.parser.reset();
    this.unsupported.clear();
    const previousUnknown = this.current.manualTx.phase === 'unknown';
    // An old connection can leave RF uncertain, but it never owns a new epoch.
    this.ownTxPossible = false;
    const pendingMonitor = this.current.semiRev ?? pendingSemiRev();
    this.publish({ ...emptySnapshot(), ...(this.nativeVoxOwned?{nativeVoxSession:{value:'stop-unconfirmed',epoch:this.current.epoch,at:Date.now()} as const}:{}), semiRev: pendingMonitor ? { ...pendingMonitor, confirmed:false, recovery:true } : undefined, radioClock: undefined, speechProcessor: undefined, microphoneEq: undefined, status: 'choosing', ...(this.pmsScanActive?{pmsScan:{value:'unknown',epoch:this.current.epoch,at:Date.now()} as const}:{}), ...(previousUnknown ? { manualTx: { phase: 'unknown', error: 'Poprzednie zakończenie TX nie zostało potwierdzone.' } as ManualTxState } : {}) });
    let selectedPort: BrowserPort | undefined;
    let reuse = false;
    let source: 'detected' | 'manual' = options.autodetect ? 'detected' : 'manual';
    const profile: OpenProfile = { id: profileId, baudRate: options.baudRate, dataBits: 8, stopBits: 2, parity: 'none', flowControl: options.flowControl };
    const broker = new WindowSerialBroker({
      epochPrefix: crypto.randomUUID(),
      serial: { requestPort: async () => {
        const confirmed = this.confirmedConnection;
        // A grant can be Standard, even when it is the only one. Reuse only
        // the exact port object that passed the CAT handshake in this session.
        if (options.reuseConfirmedPort && (confirmed || linux) && serial.getPorts) {
          const granted = await serial.getPorts().catch(() => undefined);
          if (revision !== this.revision) throw new SerialBrokerError('stale-context');
          if (confirmed && granted?.includes(confirmed.port) && filters.some(filter => matchesUsbPort(confirmed.port, filter))) {
            selectedPort = confirmed.port;
            reuse = true;
            source = confirmed.source;
            Object.assign(profile, confirmed.profile);
            return selectedPort;
          }
          this.confirmedConnection = undefined;
          const enhanced = linux ? granted?.filter(port => matchesUsbPort(port, linuxEnhancedCat)) : undefined;
          if (enhanced?.length === 1) {
            selectedPort = enhanced[0];
            return selectedPort;
          }
        }
        const port = await serial.requestPort({ filters });
        if (!filters.some(filter => matchesUsbPort(port, filter))) throw new SerialBrokerError('permission-denied');
        if (windows || (linux && !matchesUsbPort(port, linuxEnhancedCat))) {
          if (!windowsChrome) {
            const confirmed = window.confirm(t('Przeglądarka nie podała roli wybranego portu. Otwórz go tylko, jeśli wiesz, że to Enhanced CAT. Otwarcie Standard może włączyć nadawanie.\n\nOK: otwórz wskazany port. Anuluj: zostaw port zamknięty.'));
            if (!confirmed) throw new SerialBrokerError('manual-port-cancelled');
          }
          // With unknown interface metadata, make only the operator's requested
          // connection. Do not retry UART opens to discover a profile.
          source = 'manual';
        }
        selectedPort = port;
        return port;
      } },
      hasUserGesture: this.options.hasUserGesture ?? (() => typeof navigator !== 'undefined' && navigator.userActivation?.isActive === true),
      isAcceptedProfile: candidate => candidate.id === profileId && rates.includes(candidate.baudRate) &&
        candidate.dataBits === 8 && candidate.stopBits === 2 && candidate.parity === 'none' && ['none', 'hardware'].includes(candidate.flowControl),
      onBytes: (bytes, epoch) => this.receive(bytes, epoch),
      onInvalidated: (epoch, reason) => {
        if (!this.closingNow && this.active(epoch)) this.fault(new Error(`Połączenie USB przerwane (${reason}). Połącz ponownie ręcznie.`));
      }
    });
    this.broker = broker;
    try {
      // A first selection invokes the native chooser directly in the click.
      await broker.requestPort();
      if (revision !== this.revision) throw new Error('Próba połączenia została anulowana.');
      await this.acquireLease();
      if (revision !== this.revision) { this.releaseLease?.(); this.releaseLease = null; throw new Error('Próba połączenia została anulowana.'); }
      this.publish({ status: 'connecting' });
      if (source === 'detected' && !reuse) {
        if (!selectedPort) throw new Error('Nie wybrano portu CAT.');
        const controller = new AbortController();
        this.detectionAbort = controller;
        const detecting = detectCatProfile(selectedPort, { signal: controller.signal,
          onAttempt: candidate => {
            if (revision === this.revision) this.publish({ connectionProgress: `Sprawdzanie ${candidate.baudRate} bit/s, ${candidate.flowControl === 'hardware' ? 'RTS sprzętowy' : 'bez kontroli RTS'}.` });
          } });
        this.detectionRun = detecting;
        try {
          const found = await detecting;
          if (revision !== this.revision) throw new Error('Wykrywanie CAT zostało anulowane.');
          profile.baudRate = found.baudRate;
          profile.flowControl = found.flowControl;
        } catch (error) {
          if (error instanceof CatDetectionError && error.code === 'close-unconfirmed') this.detectionCloseUnconfirmed = true;
          throw error;
        } finally {
          if (this.detectionRun === detecting) this.detectionRun = null;
          if (this.detectionAbort === controller) this.detectionAbort = null;
        }
      }
      if (revision !== this.revision) throw new Error('Próba połączenia została anulowana.');
      this.publish({ connectionProgress: '', connectionProfile: { baudRate: profile.baudRate, flowControl: profile.flowControl, source } });
      const epoch = await broker.connect(profile);
      if (revision !== this.revision) throw new Error('Próba połączenia została anulowana.');
      this.scheduler = new CatScheduler({ writer: { write: bytes => broker.write(bytes, epoch) }, epoch,
        timeoutMs: this.options.queryTimeoutMs ?? 1800, minGapMs: this.options.serial ? (this.options.commandGapMs ?? 25) : 25, maxQueuedCommands: 8, maxQueuedBytes: 1024,
        onEpochInvalidated: () => { if (!this.closingNow && this.active(epoch)) this.fault(new Error('Zapis do portu CAT nie został potwierdzony.')); } });
      this.publish({ status: 'identifying', epoch });
      const cachedChannels = readMemoryCache();
      if (cachedChannels.length) this.publish({ memories: { epoch, status: 'cached', channels: cachedChannels, completed: 0, total: 99, error: '' } });
      const id = await this.observe('ID;');
      if (id !== '0670') throw new Error('Wybrany port nie potwierdził modelu FT-991A (ID0670).');
      await this.observe('TX;');
      if (this.current.txOrigin?.value === 'rx' && this.current.manualTx.phase === 'unknown') this.manualState('idle');
      try { await this.observe('VX;'); } catch (error) { if (!(error instanceof RejectedCommand)) throw error; }
      let position: ReturnType<typeof decodeManualIf> | undefined;
      try { position=await this.readPosition(); }
      catch(error) {
        if(!(error instanceof RejectedCommand))throw error;
        // The radio was identified, but rejected IF means current PMS ownership
        // cannot be excluded. Keep the port usable for diagnostics and an explicit
        // SC0 recovery attempt while fencing mutations and TX as unknown.
        this.pmsScanActive=true;
        this.publish({pmsScan:{value:'unknown',epoch:this.current.epoch,at:Date.now()}});
      }
      if(position?.memoryMode===5){
        try {
          const scan=await this.query('SC;',frame=>/^SC[012];$/.test(frame));
          this.pmsScanActive=scan!=='SC0;';
          this.publish({pmsScan:{value:this.pmsScanActive?'active':'off',epoch:this.current.epoch,at:Date.now()}});
        } catch(error) {
          if(!(error instanceof RejectedCommand))throw error;
          this.pmsScanActive=true;
          this.publish({pmsScan:{value:'unknown',epoch:this.current.epoch,at:Date.now()}});
        }
      } else if(position) {
        this.pmsScanActive=false;
        this.publish({pmsScan:{value:'off',epoch:this.current.epoch,at:Date.now()}});
      }
      if (revision !== this.revision) throw new Error('Połączenie nie jest już aktywne.');
      this.publish({ status: 'ready', error: '' });
      try { await this.refresh(); }
      catch (error) {
        // Manual PTT can deliberately preempt the initial telemetry pass after
        // identity/RX are ready. Its cancellation must not close this epoch.
        if (!(error instanceof InterruptedQuery) || revision !== this.revision || this.state.status !== 'ready') throw error;
      }
      if(this.sweepGrant&&this.sweepGrant.epoch!==this.current.epoch&&readingIsFresh(this.current,this.current.tx)&&this.current.tx.value===false&&readingIsFresh(this.current,this.current.vox)&&this.current.vox.value===false)this.sweepGrant=undefined;
      if (this.state.status !== 'ready') throw new Error(this.current.error || 'Brak odpowiedzi CAT.');
      if (selectedPort) this.confirmedConnection = { port: selectedPort, profile, source };
      this.schedulePoll();
    } catch (error) {
      if (reuse) this.confirmedConnection = undefined;
      if (revision === this.revision) await this.close('error', this.message(error));
      throw new Error(this.message(error));
    } finally { this.connecting = false; }
  }

  private receive(bytes: Uint8Array, epoch: string): void {
    if (!this.active(epoch)) return;
    try {
      for (const parsed of this.parser.push(bytes)) {
        this.publish({ received: this.current.received + 1 });
        if (parsed.kind === 'clone') {
          if (!this.binaryReply) throw new Error('Nieoczekiwana odpowiedź binarna CAT.');
          this.binaryReply.resolve(parsed.bytes);
          continue;
        }
        const pending = this.waiting;
        if (!pending || pending.epoch !== epoch) {
          if (parsed.frame === '?;' && this.cwSetter && this.cwSetter.epoch === epoch)
            this.cwSetter.rejected = true;
          continue;
        }
        if (parsed.frame === '?;') pending.reject(new RejectedCommand('Radio odrzuciło tę komendę w bieżącym trybie.'));
        else if (pending.match(parsed.frame)) pending.resolve(parsed.frame);
      }
    } catch (error) { this.fault(error); }
  }

  private get pendingReply(): ReplyWaiter | null { return this.waiting; }
  private isRead(command: string): boolean {
    if (/^KM[1-5];$/.test(command)) return true;
    if (CONTROL_READ_COMMANDS.includes(command)) return true;
    if ((READ_COMMANDS as readonly string[]).includes(command) || (OPTIONAL_READ_COMMANDS as readonly string[]).includes(command)) return true;
    const memory = /^MT(\d{3});$/.exec(command);
    if (memory) return Number(memory[1]) >= 1 && Number(memory[1]) <= 117;
    const match = /^EX(\d{3});$/.exec(command);
    return ['AC;', 'SD;', 'IF;', 'OI;', 'KM5;', 'KP;', 'KS;', 'BI;', 'FT;', 'XT;', 'DT0;', 'DT1;', 'DT2;', 'PR0;', 'PR1;', 'SC;'].includes(command) || !!match && encodeExRead(Number(match[1])) === command;
  }
  private async query(command: string, match: (frame: string) => boolean, context: QueryContext = 'normal', stillWanted: () => boolean = () => true): Promise<string> {
    if (!this.isRead(command)) throw new Error('Komenda nie należy do listy odczytów CAT.');
    if (context === 'normal' && this.manualBusy()) throw new InterruptedQuery('Odczyt przerwany przez ręczny PTT.');
    const workRevision = this.workRevision;
    const epoch = this.current.epoch;
    const scheduler = this.scheduler;
    if (!scheduler || !this.active(epoch) || this.waiting) throw new Error('Sesja CAT nie jest gotowa do odczytu.');
    let timer: ReturnType<typeof setTimeout>;
    let pending!: ReplyWaiter;
    const response = new Promise<string>((resolve, reject) => {
      const done = () => { clearTimeout(timer); if (this.waiting === pending) this.waiting = null; };
      pending = { command, epoch, match,
        resolve: frame => { done(); resolve(frame); }, reject: error => { done(); reject(error); } };
      this.waiting = pending;
      timer = setTimeout(() => pending.reject(new Error(`Brak odpowiedzi ${command.replace(';', '')}. Sprawdź port Enhanced, prędkość CAT i RTS.`)), this.options.queryTimeoutMs ?? 1800);
    });
    // Attach rejection now, including when the writer itself is still unresolved.
    void response.catch(() => undefined);
    const queryStarted=performance.now();
    try {
      const receipt = await scheduler.submit({ bytes: encoder.encode(command), mode: 'ascii', epoch, priority: context === 'stop' ? 'stop' : 'normal',
        canSubmit: () => this.active(epoch) && stillWanted() && (context === 'stop' || workRevision === this.workRevision) });
      if (receipt.stage !== 'submitted') { if (!stillWanted() || workRevision !== this.workRevision) throw new InterruptedQuery('Operacja CAT została anulowana.'); throw new Error('Nie potwierdzono wysłania zapytania CAT.'); }
      this.publish({ sent: this.current.sent + 1 });
      const frame = await response;
      if (!this.active(epoch)) throw new Error('Odpowiedź pochodzi z zakończonej sesji.');
      this.publish({controlCycleMs:{value:Math.max(0,performance.now()-queryStarted),epoch,at:Date.now()}});
      return frame;
    } catch (error) {
      pending.reject(error instanceof Error ? error : new Error('Błąd CAT.'));
      if (context !== 'stop' && !(error instanceof RejectedCommand) && !(error instanceof InterruptedQuery) && this.active(epoch)) this.fault(error);
      throw error;
    }
  }
  private async observe(command: string, context: QueryContext = 'normal'): Promise<string | number | boolean> {
    const frame = await this.query(command, reply => responseMatches(command, reply), context);
    try {
      const observation = decodeObservation(command, frame);
      if (observation.key === 'identity' && observation.value !== '0670') throw new Error('Wybrany port nie potwierdził modelu FT-991A (ID0670).');
      const reading={value:observation.value,at:Date.now(),epoch:this.current.epoch};
      const nativeVoxSession=observation.key==='vox'
        ? {value:observation.value===true?(this.nativeVoxOwned?(this.current.nativeVoxSession?.value==='stop-unconfirmed'?'stop-unconfirmed':this.current.tx?.value===true?'triggered-tx':'armed-rx'):'stop-unconfirmed'):
            this.nativeVoxOwned?(this.current.nativeVoxSession?.value==='disarming'?'disarming':'stop-unconfirmed'):'disarmed',at:Date.now(),epoch:this.current.epoch} as const
        : observation.key==='tx'&&this.nativeVoxOwned&&this.current.vox?.value===true
          ? {value:this.current.nativeVoxSession?.value==='stop-unconfirmed'?'stop-unconfirmed':observation.value===true?'triggered-tx':'armed-rx',at:Date.now(),epoch:this.current.epoch} as const
          : undefined;
      this.publish({ [observation.key]: reading, ...(nativeVoxSession?{nativeVoxSession}:{}), ...(command === 'TX;' ? { txOrigin: { value: parseTxOrigin(frame), at: Date.now(), epoch: this.current.epoch } } : {}), lastResponseAt: Date.now() });
      return observation.value;
    } catch (error) { if (context !== 'stop') this.fault(error); throw error; }
  }

  /** One fresh RX S-meter sample for the foreground memory scanner. */
  readMemoryScanSignal(): Promise<number> {
    return this.mutate(async () => {
      if (this.current.manualTx.phase !== 'idle' || await this.observe('TX;') !== false || await this.observe('VX;') !== false) {
        throw new Error('Odczyt sygnału podczas skanowania wymaga RX i VOX OFF.');
      }
      const value = await this.observe('SM0;');
      if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Radio nie zwróciło prawidłowego S-metra.');
      return value;
    });
  }
  private async observeSupplement(command: string, context: QueryContext = 'normal'): Promise<void> {
    const frame = await this.query(command, reply => responseMatches(command, reply), context);
    try {
      const observation = decodeObservation(command, frame);
      if (['swrRaw', 'powerOutputRaw', 'alcRaw'].includes(observation.key) &&
          (!readingIsFresh(this.current, this.current.tx) || this.current.tx.value !== true)) {
        this.publish({ lastResponseAt: Date.now() });
        return;
      }
      const reading = { value: observation.value, at: Date.now(), epoch: this.current.epoch };
      this.publish({
        [observation.key]: reading,
        ...(observation.key === 'swrRaw' && typeof reading.value === 'number'
          ? { lastSwrRaw: { ...reading, value: reading.value } } : {}),
        lastResponseAt: reading.at
      });
    } catch {
      const key = observationKey(command);
      if (key && !['swrRaw', 'powerOutputRaw', 'alcRaw'].includes(key)) this.publish({ [key]: undefined, lastResponseAt: Date.now() });
      else this.publish({ lastResponseAt: Date.now() });
    }
  }
  private enqueue<T>(operation: () => Promise<T>, manual = false): Promise<T> {
    this.assertReady();
    if (!manual && this.manualBusy()) return Promise.reject(new InterruptedQuery('Operacja niedostępna podczas ręcznego PTT.'));
    if (this.queued >= 12) return Promise.reject(new Error('Kolejka CAT jest zajęta. Poczekaj na bieżący odczyt.'));
    const revision = this.revision;
    const workRevision = this.workRevision;
    this.queued++;
    const running = this.queue.then(() => {
      if (revision !== this.revision || workRevision !== this.workRevision) throw new InterruptedQuery('Operacja należała do poprzedniej intencji lub połączenia.');
      this.assertReady();
      return operation();
    });
    this.queue = running.catch(() => undefined);
    return running.finally(() => { this.queued--; });
  }
  private async readModeB(): Promise<string> {
    const frame = await this.query('OI;', reply => reply.startsWith('OI'));
    const mode = decodeManualIf(frame,'OI').mode;
    this.publish({modeB:{value:mode, epoch:this.current.epoch, at:Date.now()}});
    return mode;
  }

  private async readTxMode(): Promise<string> {
    const vfo = await this.observe('FT;');
    const mode = vfo === 'B' ? await this.readModeB() : String(await this.observe('MD0;'));
    if (await this.observe('FT;') !== vfo) throw new Error('Zmieniono VFO nadawcze podczas odczytu.');
    return mode;
  }

  refresh(): Promise<void> {
    return this.enqueue(async () => {
      const commands = this.pollRound++ % 3 === 0 ? [...READ_COMMANDS, 'RM6;', 'RM5;', 'RM4;', 'RM8;'] : ['TX;', 'VX;', 'FA;', 'FB;', 'MD0;', 'SM0;'];
      for (const command of commands) {
        if (this.unsupported.has(command)) continue;
        try { if (supplementary.has(command)) await this.observeSupplement(command); else await this.observe(command); }
        catch (error) { if (error instanceof RejectedCommand) this.unsupported.add(command); else throw error; }
      }
      if (this.current.txVfo?.value === 'B' && !this.unsupported.has('OI;')) {
        try {
          await this.readModeB();
        } catch (error) {
          this.publish({modeB:undefined});
          if (error instanceof InterruptedQuery || this.current.status !== 'ready') throw error;
          if (error instanceof RejectedCommand) this.unsupported.add('OI;');
        }
      } else if (this.current.modeB) this.publish({modeB:undefined});
      if (['CW-U', 'CW-L'].includes(this.current.mode?.value ?? '') && !this.unsupported.has('KP;')) {
        if (!commands.includes('FT;') && !this.unsupported.has('FT;')) {
          try { await this.observe('FT;'); }
          catch (error) {
            if (!(error instanceof RejectedCommand)) throw error;
            this.unsupported.add('FT;');
            this.publish({ txVfo: undefined });
          }
        }
        try { await this.readCwPitch(); }
        catch (error) {
          this.publish({ cwPitchHz: undefined });
          if (error instanceof RejectedCommand) this.unsupported.add('KP;');
          else if (error instanceof InterruptedQuery || this.current.status !== 'ready') throw error;
        }
      } else if (this.current.cwPitchHz) this.publish({ cwPitchHz: undefined });
      if (this.pollRound % 3 === 1) {
        for(const key of CONTROL_KEYS.filter(key=>!READ_COMMANDS.includes(controlReadCommand(key) as typeof READ_COMMANDS[number])&&!OPTIONAL_READ_COMMANDS.includes(controlReadCommand(key) as typeof OPTIONAL_READ_COMMANDS[number]))) {
          if (key === 'cwPitchHz') continue; // Already sampled by the dedicated CW poll.
          const modeForControl = isTxKeyerControl(key) && this.current.txVfo?.value === 'B' ? this.current.modeB?.value : this.current.mode?.value;
          if (key === 'cwWidth') {
            if (!filterWidthModes.includes(this.current.mode?.value ?? '')) continue;
          } else if (key.startsWith('cw') && !['CW-U','CW-L'].includes(modeForControl ?? '')) continue;
          const domain=`${key}@${modeForControl}@${(this.current.frequencyA?.value??0)<56000001?'HF':'VHF-UHF'}`;
          if(this.unsupported.has(domain))continue;
          try {await this.readControlNow(key);}
          catch(error) {if(error instanceof InterruptedQuery||this.current.status!=='ready')throw error;this.publish({[key]:undefined});if(error instanceof RejectedCommand)this.unsupported.add(domain);}
        }
        const mode = this.current.mode?.value;
        if (mode && ['FM', 'FM-N', 'C4FM'].includes(mode)) for (const command of OPTIONAL_READ_COMMANDS) {
          const key = `${command}@${mode}`;
          if (this.unsupported.has(key)) continue;
          try { await this.observeSupplement(command); }
          catch (error) { if (error instanceof RejectedCommand) this.unsupported.add(key); else throw error; }
        }
      }
      try { await this.readPosition(); }
      catch (error) {
        if (error instanceof InterruptedQuery || this.current.status !== 'ready') throw error;
        this.publish({ position: undefined, clarifierHz: undefined, ritEnabled: undefined, xitEnabled: undefined, vfoMode: undefined, memoryChannel: undefined, operatingFrequency: undefined });
      }
    });
  }
  private schedulePoll(): void {
    clearTimeout(this.pollTimer);
    this.pollTimer = undefined;
    if (this.options.pollIntervalMs === 0 || this.current.status !== 'ready' || this.manualBusy()) return;
    const revision = this.revision;
    this.pollTimer = setTimeout(() => {
      if (revision !== this.revision) return;
      void this.refresh().catch(error => { if (revision === this.revision && this.current.status === 'ready') this.publish({ error: this.message(error) }); }).finally(() => { if (revision === this.revision) this.schedulePoll(); });
    }, this.options.pollIntervalMs ?? 1000);
  }
  private mutate<T>(operation:()=>Promise<T>, allowPms=false, allowNativeVox=false, allowSweep=false):Promise<T>{
    if(this.sweepGrant&&!allowSweep)return Promise.reject(new Error('Sesja CAT jest zarezerwowana dla pomiaru SWR.'));
    if(this.pmsScanActive)return Promise.reject(new Error('Zatrzymaj natywny skan PMS przed zmianą ustawień.'));
    if((this.nativeVoxOwned||this.nativeVoxArmPending)&&!allowNativeVox)return Promise.reject(new Error('Zatrzymaj własną sesję VOX i potwierdź VX OFF oraz RX.'));
    return this.enqueue(async()=>{const epoch=this.current.epoch;this.publish({settingBusy:true});try{if(!allowPms)await this.requirePmsStopped();if((this.nativeVoxOwned||this.nativeVoxArmPending)&&!allowNativeVox)throw new Error('Zatrzymaj własną sesję VOX i potwierdź VX OFF oraz RX.');return await operation();}finally{if(this.current.epoch===epoch)this.publish({settingBusy:false});}});
  }
  private async requirePmsStopped():Promise<void>{
    let position:ReturnType<typeof decodeManualIf>;
    try{position=await this.readPosition();}
    catch(error){
      if(!(error instanceof RejectedCommand))throw error;
      this.pmsScanActive=true;
      this.publish({pmsScan:{value:'unknown',epoch:this.current.epoch,at:Date.now()}});
      throw new Error('Tryb PMS jest nieznany. Użyj STOP PMS i potwierdź SC0 przed zmianą.');
    }
    if(position.memoryMode===5){
      try{
        const scan=await this.query('SC;',frame=>/^SC[012];$/.test(frame));
        if(scan==='SC0;'){
          this.pmsScanActive=false;
          this.publish({pmsScan:{value:'off',epoch:this.current.epoch,at:Date.now()}});
          return;
        }
        this.pmsScanActive=true;
        this.publish({pmsScan:{value:'active',epoch:this.current.epoch,at:Date.now()}});
      }catch(error){
        if(!(error instanceof RejectedCommand))throw error;
        this.pmsScanActive=true;
        this.publish({pmsScan:{value:'unknown',epoch:this.current.epoch,at:Date.now()}});
      }
      throw new Error('Zatrzymaj natywny skan PMS przed zmianą ustawień.');
    }
    if(this.pmsScanActive){
      this.pmsScanActive=false;
      this.publish({pmsScan:{value:'off',epoch:this.current.epoch,at:Date.now()}});
    }
  }
  readEx(number: number): Promise<ExReading> { encodeExRead(number); return this.enqueue(() => this.readExNow(number)); }
  private async readExNow(number: number): Promise<ExReading> {
    const command = encodeExRead(number);
    const frame = await this.query(command, reply => reply.startsWith(command.slice(0, -1)));
    let value;
    try { value = decodeExReply(frame, number); }
    catch (error) {
      const previous=this.current.ex[number];
      this.setEx({number,raw:previous?.raw??'',display:previous?.display??'',at:Date.now(),epoch:this.current.epoch,status:'error',error:`EX${String(number).padStart(3,'0')}: ${this.message(error)}`});
      throw error;
    }
    const reading: ExReading = { number, raw: value.raw, display: formatExValue(number, value.raw), at: Date.now(), epoch: this.current.epoch, status: 'read' };
    this.setEx(reading);
    return reading;
  }
  private setEx(reading: ExReading): void { this.publish({ ex: { ...this.current.ex, [reading.number]: reading } }); }
  writeEx(number: number, raw: string, expectedRaw: string): Promise<ExReading> {
    // Validation is before any serial activity, including read guards.
    if (this.current.manualTx.phase !== 'idle') return Promise.reject(new Error('Zapis EX zablokowany podczas ręcznego PTT lub niepotwierdzonego STOP.'));
    const command = encodeExWrite(number, raw);
    if (typeof expectedRaw !== 'string' || !expectedRaw.length) return Promise.reject(new Error('Najpierw odczytaj bieżącą wartość EX.'));
    return this.mutate(async () => {
      const epoch = this.current.epoch;
      let submitted = false;
      try {
        if (this.current.manualTx.phase !== 'idle') throw new Error('Zapis EX zablokowany podczas ręcznego PTT.');
        if (await this.observe('TX;') !== false || await this.observe('VX;') !== false) throw new Error('Zapis EX wymaga świeżego RX i wyłączonego VOX.');
        const before = await this.readExNow(number);
        if (canonicalExReadValue(number,before.raw) === null || canonicalExReadValue(number,before.raw) !== canonicalExReadValue(number,expectedRaw)) throw new Error('Wartość EX zmieniła się w radiu. Sprawdź nowy odczyt i ponów zmianę świadomie.');
        this.setEx({ ...before, status: 'pending' });
        const receipt = await this.scheduler!.submit({ bytes: encoder.encode(command), mode: 'ascii', epoch,
          canSubmit: () => this.active(epoch) && this.current.status === 'ready' && readingIsFresh(this.current, this.current.tx) && this.current.tx.value === false && readingIsFresh(this.current, this.current.vox) && this.current.vox.value === false });
        if (receipt.stage !== 'submitted') throw new Error('Zapis EX mógł nie dojść do końca. Odczytaj radio przed ponowieniem.');
        submitted = true;
        this.publish({ sent: this.current.sent + 1 });
        // A different-command fence consumes a possible setter echo before the explicit EX read.
        await this.observe('TX;');
        const after = await this.readExNow(number);
        const result: ExReading = { ...after, status: canonicalExReadValue(number,after.raw) === raw ? 'confirmed' : 'mismatch', ...(canonicalExReadValue(number,after.raw) === raw ? {} : { error: 'Radio zwróciło inną wartość niż zlecona.' }) };
        this.setEx(result);
        return result;
      } catch (error) {
        const previous = this.current.ex[number];
        if (previous) this.setEx({ ...previous, status: submitted || !this.active(epoch) ? 'unknown' : 'error', error: this.message(error) });
        throw error;
      }
    });
  }
  readControl(key: ControlKey): Promise<ControlValue> {
    return this.enqueue(() => this.readControlNow(key));
  }

  private async requireSettingsRx(): Promise<void> {
    if (this.current.manualTx.phase !== 'idle' || await this.observe('TX;') !== false ||
        await this.observe('VX;') !== false) throw new Error('Zmiana wymaga odbioru i wyłączonego VOX.');
  }

  private async submitRadioSetting(command: string): Promise<void> {
    const epoch = this.current.epoch;
    const revision = this.workRevision;
    const receipt = await this.scheduler!.submit({ bytes: encoder.encode(command), mode: 'ascii', epoch,
      canSubmit: () => this.active(epoch) && revision === this.workRevision && this.current.manualTx.phase === 'idle' &&
        readingIsFresh(this.current, this.current.tx) && !this.current.tx.value &&
        readingIsFresh(this.current, this.current.vox) && !this.current.vox.value });
    if (receipt.stage !== 'submitted') throw new Error('Nie potwierdzono wysłania nastawy. Sprawdź bieżący odczyt.');
    this.publish({ sent: this.current.sent + 1 });
    // Consume a possible setter echo with a different response prefix.
    if (await this.observe('TX;') !== false) throw new Error('Radio przeszło na nadawanie. Wynik zmiany jest nieustalony.');
  }

  zeroInCw(): Promise<void> {
    return this.mutate(async () => {
      await this.requireSettingsRx();
      if (!['CW-U','CW-L'].includes(String(await this.observe('MD0;'))) ||
          decodeManualIf(await this.query('IF;', f=>f.startsWith('IF'))).memoryMode !== 0)
        throw new Error('ZIN wymaga CW na VFO.');
      await this.submitRadioSetting('ZI;');
      await this.readControlNow('frequencyA');
    });
  }

  cwMemory(slot:number, edit?:{previous:string;text:string}):Promise<string> {
    if (!Number.isInteger(slot) || slot<1 || slot>5) throw new Error('Wybierz CH1 do CH5.');
    const prefix='KM'+slot;
    const read=async()=>{
      const frame=await this.query(prefix+';',f=>f.startsWith(prefix));
      if(!/^KM[1-5][ -~]{0,50};$/.test(frame)) throw new Error('Nieprawidłowa odpowiedź pamięci CW.');
      return frame.slice(3,-1).trimEnd().replace(/}$/, '').trimEnd();
    };
    return this.mutate(async()=>{
      await this.requireSettingsRx();
      if (!['CW-U','CW-L'].includes(await this.readTxMode())) throw new Error('Wybierz CW na VFO nadawczym.');
      const current=await read();
      if(!edit) return current;
      if(current!==edit.previous) throw new Error('Treść w radiu zmieniła się. Odczytaj kanał ponownie.');
      if(!/^[A-Z0-9 /?.=,+-]{1,50}$/.test(edit.text) || !edit.text.trim()) throw new Error('Wpisz do 50 znaków tekstu CW.');
      await this.submitRadioSetting(prefix+edit.text+';');
      const result=await read();
      if(result!==edit.text.trimEnd()) throw new Error('Radio nie potwierdziło treści wiadomości.');
      return result;
    });
  }

  private async clockNow(): Promise<ClockValues> {
    const field = async (index: number) => decodeClockField(index, await this.query('DT' + index + ';', f => f.startsWith('DT' + index)));
    const date = await field(0);
    const time = await field(1);
    const zone = await field(2);
    // At UTC midnight the two reads can straddle the day boundary.
    const value = { date: time.startsWith('00:00:') ? await field(0) : date, time, zone };
    this.publish({ radioClock: { epoch: this.current.epoch, at: Date.now(), value } });
    return value;
  }

  readClock(): Promise<ClockValues> {
    return this.enqueue(() => this.clockNow());
  }

  syncClock(): Promise<void> {
    return this.mutate(async () => {
      const current = await this.clockNow();
      await this.requireSettingsRx();
      const moment = new Date();
      const target = clockTarget(moment);
      this.publish({ radioClock: undefined });
      for (const [index, field] of clockFields.entries()) {
        if (field !== 'time' && current[field] === target[field]) continue;
        await this.requireSettingsRx();
        const raw = field === 'date' ? target.date.replaceAll('-', '') : target[field].replaceAll(':', '');
        await this.submitRadioSetting('DT' + index + raw + ';');
        const read = decodeClockField(index, await this.query('DT' + index + ';', frame => frame.startsWith('DT' + index)));
        if (field !== 'time' && read !== target[field]) throw new Error('Radio nie potwierdziło pola zegara. Odczytaj datę, czas i strefę.');
      }
      const result = await this.clockNow();
      const actual = Date.parse(result.date + 'T' + result.time + 'Z');
      if (result.zone !== target.zone || actual < Math.floor(moment.getTime() / 1000) * 1000 - 1000 ||
          actual > Date.now() + 1000 || Date.now() - actual > 5000) {
        throw new Error('Zegar po zapisie różni się od czasu komputera. Sprawdź odczyt.');
      }
    });
  }

  private async processorNow(kind: 'speechProcessor' | 'microphoneEq'): Promise<boolean> {
    const prefix = kind === 'speechProcessor' ? 'PR0' : 'PR1';
    const frame = await this.query(prefix + ';', answer => answer.startsWith(prefix));
    if (frame !== prefix + '1;' && frame !== prefix + '2;') throw new Error('Nieznana odpowiedź procesora lub korektora.');
    const value = frame === prefix + '2;';
    this.publish({ [kind]: { value, epoch: this.current.epoch, at: Date.now() } });
    return value;
  }

  readProcessor(kind: 'speechProcessor' | 'microphoneEq'): Promise<boolean> {
    return this.enqueue(() => this.processorNow(kind));
  }

  setProcessor(kind: 'speechProcessor' | 'microphoneEq', enabled: boolean, expected: boolean): Promise<void> {
    return this.mutate(async () => {
      if (await this.processorNow(kind) !== expected) throw new Error('Nastawa zmieniła się w radiu. Sprawdź nowy odczyt.');
      await this.requireSettingsRx();
      this.publish({ [kind]: undefined });
      await this.submitRadioSetting((kind === 'speechProcessor' ? 'PR0' : 'PR1') + (enabled ? '2;' : '1;'));
      if (await this.processorNow(kind) !== enabled) throw new Error('Radio nie potwierdziło ustawienia procesora lub korektora.');
    });
  }

  private async readCwPitch(): Promise<number> {
    const frame = await this.query('KP;', reply => reply.startsWith('KP'));
    if (!/^KP[0-9]{2};$/.test(frame) || Number(frame.slice(2, 4)) > 75) {
      this.publish({ cwPitchHz: undefined });
      throw new Error('Nieprawidłowy odczyt CW PITCH.');
    }
    const value = 300 + 10 * Number(frame.slice(2, 4));
    this.publish({ cwPitchHz: { epoch: this.current.epoch, at: Date.now(), value } });
    return value;
  }

  tuneCwTrace(expected: CwTuneReference, toneHz: number): Promise<void> {
    const requestedAt = Date.now();
    if (this.current.settingBusy || this.cwRun) return Promise.reject(new Error('Poczekaj na zakończenie bieżącej operacji CW.'));
    return this.mutate(() => this.applyCwTune(expected,toneHz,requestedAt));
  }

  private async applyCwTune(expected:CwTuneReference, toneHz:number, requestedAt:number) {
    const target = cwTunedVfo(expected,toneHz);
    const command = encodeControl('frequencyA',target);
    if (!this.active(expected.epoch) || this.current.semiRev) throw new Error('Stan sesji uległ zmianie.');
    const position = await this.readPosition();
    if (position.mode !== expected.mode || position.memoryMode !== 0 || position.shift !== 0 || position.rit || position.xit ||
        position.frequencyHz !== expected.vfoHz || await this.observe('FT;') !== 'A' ||
        await this.readCwPitch() !== expected.pitchHz || await this.observe('MD0;') !== expected.mode ||
        await this.observe('FA;') !== expected.vfoHz) {
      throw new Error('Sprawdź tryb CW, VFO A, PITCH, SPLIT i CLAR, a następnie ponownie wybierz ślad.');
    }
    await this.requireSettingsRx();
    if (Date.now() - requestedAt >= 6000) throw new Error('Wybierz aktualny ślad CW.');
    if (target === expected.vfoHz) return;
    this.publish({ frequencyA: undefined });
    await this.submitRadioSetting(command);
    const actual = await this.observe('FA;');
    const after = await this.readPosition();
    if (actual !== target || after.frequencyHz !== target || after.mode !== expected.mode ||
        after.rit || after.xit || after.memoryMode !== 0 || after.shift !== 0) {
      throw new Error('Radio nie potwierdziło dostrojenia VFO.');
    }
  }

  private async semiRevPosition() {
    const position = await this.readPosition();
    if (position.memoryMode !== 0 || !['FM', 'FM-N', 'C4FM'].includes(position.mode) ||
        position.rit || position.xit || await this.observe('FA;') !== position.frequencyHz ||
        await this.observe('FT;') !== 'A') throw new Error('Semi-REV wymaga VFO A, trybu FM, FM-N lub C4FM, wyłączonego splitu i obu clarifierów.');
    return position;
  }

  private rememberSemiRev(state?: SemiRevState): void {
    // Keep an unfinished retune across reload without restoring or keying on reconnect.
    if (typeof window !== 'undefined') {
      const record = state ? JSON.stringify({ originHz:state.originHz, inputHz:state.inputHz, mode:state.mode }) : '';
      saveDevicePreference(semiRevPreference, record);
      if (readDevicePreference(semiRevPreference) !== record) throw new Error('Nie można zapisać stanu odzyskiwania Semi-REV w tej przeglądarce.');
    }
    this.publish({ semiRev: state });
  }

  setSemiRev(enabled: boolean): Promise<void> {
    return this.mutate(async () => {
      const saved = this.current.semiRev;
      if (enabled === !!saved) throw new Error('Stan Semi-REV zmienił się. Sprawdź aktualny odczyt.');
      await this.requireSettingsRx();
      const before = await this.semiRevPosition();
      let target: number;
      if (saved) {
        if (before.frequencyHz === saved.originHz) { this.rememberSemiRev(); return; }
        if (saved.recovery) throw new Error('Po przerwaniu sesji ustaw ręcznie VFO na zapamiętane wyjście i potwierdź wyłączenie.');
        if (before.frequencyHz !== saved.inputHz || before.mode !== saved.mode) {
          throw new Error('VFO zmieniło się od włączenia odsłuchu. Ustaw ręcznie pierwotną częstotliwość i potwierdź wyłączenie Semi-REV.');
        }
        target = saved.originHz;
      } else {
        const menu = repeaterMenu(before.frequencyHz);
        if ((menu !== 82 && menu !== 83) || ![1, 2].includes(before.shift)) throw new Error('Wybierz przemiennik z kierunkiem + lub - na 2 m albo 70 cm.');
        const raw = canonicalExReadValue(menu, (await this.readExNow(menu)).raw);
        const offset = raw === null ? undefined : repeaterOffset(menu, raw);
        if (!offset) throw new Error('Radio nie podało poprawnego przesunięcia przemiennika.');
        target = before.frequencyHz + (before.shift === 1 ? offset : -offset);
        if (repeaterMenu(target) !== menu) throw new Error('Częstotliwość wejścia wypada poza pasmem przemiennika.');
      }
      await this.requireSettingsRx();
      const latest = await this.semiRevPosition();
      if (latest.frequencyHz !== before.frequencyHz || latest.mode !== before.mode || latest.shift !== before.shift) {
        throw new Error('Pozycja VFO zmieniła się przed przestrojeniem.');
      }
      const state = saved ?? { originHz: before.frequencyHz, inputHz: target, mode: before.mode, confirmed: false };
      this.rememberSemiRev({ ...state, confirmed: false });
      await this.submitRadioSetting(encodeControl('frequencyA', target));
      const after = await this.semiRevPosition();
      if (after.frequencyHz !== target || after.mode !== before.mode) throw new Error('Nie potwierdzono przestrojenia. Sprawdź VFO w radiu.');
      this.rememberSemiRev(enabled ? { ...state, confirmed: true } : undefined);
    });
  }

  private async readControlNow(key:ControlKey):Promise<ControlValue> {
    const frame=await this.query(controlReadCommand(key),reply=>controlResponseMatches(key,reply));
    const observation=decodeControlObservation(key,frame);
    this.publish({[key]:{value:observation.value,epoch:this.current.epoch,at:Date.now()},lastResponseAt:Date.now()});
    return observation.value;
  }
  private async readPosition() {
    const state = decodeManualIf(await this.query('IF;', reply => reply.startsWith('IF')));
    const reading = <T>(value: T) => ({ value, epoch: this.current.epoch, at: Date.now() });
    this.publish({ position: reading(state), clarifierHz: reading(state.offsetHz), ritEnabled: reading(state.rit), xitEnabled: reading(state.xit),
      vfoMode: reading(state.memoryMode), operatingFrequency: reading(state.frequencyHz), memoryChannel: state.memoryMode === 1 || state.memoryMode === 2 ? reading(state.memoryChannel) : undefined,
      lastResponseAt: Date.now() });
    return state;
  }

  /** MCnnn and VM are explicit operator actions, adapted from legacy RecallMemory and VMKey. */
  selectOperatingPosition(target?: number | 'mem' | 'next' | 'previous'): Promise<void> {
    if (typeof target === 'number' && (!Number.isInteger(target) || target < 1 || target > 99)) {
      return Promise.reject(new Error('Wybierz kanał od 001 do 099.'));
    }
    return this.mutate(async () => {
      const epoch = this.current.epoch;
      const revision = this.workRevision;
      const requireRx = async () => {
        if (this.current.manualTx.phase !== 'idle' || await this.observe('TX;') !== false ||
            await this.observe('VX;') !== false) throw new Error('Zmiana kanału lub VFO wymaga RX i VOX OFF.');
      };
      await requireRx();
      let before = await this.readPosition();
      if (![0, 1, 2].includes(before.memoryMode)) throw new Error('Najpierw wyjdź z trybu specjalnego na panelu radia.');
      let number = typeof target === 'number' ? target : undefined;
      if (target === 'next' || target === 'previous') {
        if (before.memoryMode === 0 || before.memoryChannel < 1 || before.memoryChannel > 99) {
          throw new Error('Nie potwierdzono bieżącego kanału pamięci.');
        }
        const currentChannel = before.memoryChannel;
        const direction = target === 'next' ? 1 : -1;
        for (let distance = 1; distance < 99; distance++) {
          if (distance % 8 === 1) await requireRx();
          const candidate = (currentChannel - 1 + direction * distance + 99) % 99 + 1;
          try {
            const frame = await this.query(encodeMemoryRead(candidate), reply => reply.startsWith('MT'));
            if (decodeMemoryReply(frame, candidate).status === 'read') { number = candidate; break; }
          } catch (error) { if (!(error instanceof RejectedCommand)) throw error; }
        }
        if (number === undefined) throw new Error('Nie znaleziono innego zapisanego kanału.');
        const position = await this.readPosition();
        if (position.memoryMode !== before.memoryMode || position.memoryChannel !== currentChannel) {
          throw new Error('Bieżący kanał zmienił się podczas odczytu. Ponów krok.');
        }
        before = position;
      }
      if ((target === undefined && before.memoryMode === 0) || (target === 'mem' && before.memoryMode !== 0) ||
          (number !== undefined && before.memoryMode === 1 && before.memoryChannel === number)) return;
      const submit = async (command: string) => {
        await requireRx();
        const receipt = await this.scheduler!.submit({bytes: encoder.encode(command), mode: 'ascii', epoch,
          canSubmit: () => this.active(epoch) && revision === this.workRevision && this.current.manualTx.phase === 'idle' &&
            readingIsFresh(this.current, this.current.tx) && this.current.tx.value === false &&
            readingIsFresh(this.current, this.current.vox) && this.current.vox.value === false});
        if (receipt.stage !== 'submitted') {
          const error = new Error('Nie potwierdzono wysłania zmiany kanału lub VFO.');
          if (receipt.stage === 'unknown') this.fault(error);
          throw error;
        }
        this.publish({sent: this.current.sent + 1, vfoMode: undefined, memoryChannel: undefined});
        if (await this.observe('TX;') !== false) throw new Error('Radio nie potwierdziło RX po zmianie.');
        return this.readPosition();
      };
      let after = await submit(number === undefined ? 'VM;' : `MC${String(number).padStart(3, '0')};`);
      // From Memory Tune, the first V/M press restores the recalled memory.
      if (target === undefined && before.memoryMode === 2 && after.memoryMode === 1 &&
          after.memoryChannel === before.memoryChannel) after = await submit('VM;');
      if (target === undefined ? after.memoryMode !== 0 :
          after.memoryMode !== 1 || (number !== undefined && after.memoryChannel !== number)) {
        throw new Error('Radio nie potwierdziło wybranej pozycji.');
      }
      await this.observe('FA;');
      await this.observe('MD0;');
    });
  }

  private cwSetter?: { epoch: string; name: string; rejected: boolean };
  private cwRun?: {cancel:AbortController; done:Promise<void>};
  async sendCwText(text:string, speed:number, repeats:number, pause:number, signal:AbortSignal, status:(message:string)=>void, onSent?:(frequencyHz:number,at:number)=>void):Promise<void> {
    return this.runCwText(text,speed,repeats,pause,signal,status,undefined,undefined,onSent);
  }

  replyCwTrace(origin:CwTuneReference, toneHz:number, text:string, speed:number, signal:AbortSignal, status:(message:string)=>void, onStarted:(frequencyHz:number,at:number)=>void) {
    return this.runCwText(text,speed,1,3,signal,status,onStarted,{origin,toneHz,requestedAt:Date.now()});
  }

  private async runCwText(text:string, speed:number, repeats:number, pause:number, signal:AbortSignal, status:(message:string)=>void, onStarted?: (frequencyHz:number,at:number)=>void, trace?: {origin:CwTuneReference; toneHz:number; requestedAt:number}, onSent?:(frequencyHz:number,at:number)=>void):Promise<void> {
    this.assertReady();
    const message = text.trim().toUpperCase().replace(/\s+/g,' ');
    if (!/^[A-Z0-9 /?.-]{1,49}$/.test(message) || !Number.isInteger(speed) || speed<4 || speed>60 ||
        !Number.isInteger(repeats) || repeats<1 || repeats>5 || !Number.isInteger(pause) || pause<3 || pause>60)
      throw new Error('Klucz obsługuje do 49 znaków A-Z, cyfr, spacji i / ? . -. Ustaw 4 do 60 WPM.');
    const gesture = this.options.hasUserGesture ?? (()=>navigator.userActivation?.isActive===true);
    if (!gesture() || this.cwRun || this.current.manualTx.phase!=='idle' || this.manualBusy() || this.current.settingBusy || this.current.semiRev) throw new Error('Poczekaj na gotowość radia i naciśnij Nadaj.');
    const epoch=this.current.epoch, revision=this.workRevision;
    const alive=()=>this.active(epoch) && revision===this.workRevision && !this.manualBusy();
    const cancel=new AbortController();
    const current=()=>alive() && !signal.aborted && !cancel.signal.aborted;
    const describeRejection = (error: unknown, command: string): never => {
      if (!(error instanceof RejectedCommand)) throw error;
      const previous = this.cwSetter?.name;
      const step = previous ? ` po zapisie ${previous}` : '';
      throw new Error(`Klucz CW: radio zwróciło ?; przy odczycie ${command}${step}. Sprawdź ustawienia CW.`);
    };
    const checkSetter = () => {
      if (this.cwSetter?.rejected) throw new Error(`Klucz CW: radio odrzuciło zapis ${this.cwSetter.name} (?;).`);
    };
    const query = async (command: string): Promise<string> => {
      checkSetter();
      try {
        const reply = await this.query(command, frame => frame.startsWith(command.slice(0, -1)), 'normal', current);
        checkSetter();
        this.cwSetter = undefined;
        return reply;
      } catch (error) { return describeRejection(error, command); }
    };
    const matchesText = (frame: string): boolean => {
      // CAT1711-D p.10: up to 50 message characters. Preserve all words and
      // internal spaces. The front-panel end marker and trailing blank cells
      // do not change the message; unexpected trailing contents reject it.
      if (!frame.startsWith('KM5') || !frame.endsWith(';') || frame.length > 54) return false;
      const cells = frame.slice(3, -1).trimEnd();
      return cells === message || cells === message + '}';
    };
    const write=async(cmd:string, stopping=false)=>{
      this.cwSetter = {epoch, name: cmd.startsWith('KM5') ? 'KM5' : cmd, rejected: false};
      const result=await this.scheduler!.submit({bytes:encoder.encode(cmd),epoch,mode:'ascii',priority:stopping?'stop':'normal',canSubmit:stopping?()=>this.active(epoch):current});
      if(result.stage!=='submitted')throw new Error('Nie potwierdzono wysłania polecenia klucza.');
      this.publish({sent:this.current.sent+1});
      checkSetter();
    };
    const done=this.mutate(async()=>{
      let keyed=false, armedHere=false, origin='', txFrequency=0;
      const restore: {read:string; original:string}[] = [];
      const check=async()=>{
        if (!current()) throw new Error('Przerwano nadawanie CW.');
        const position=await query('IF;'), state=decodeManualIf(position);
        const ft=await query('FT;');
        if (ft!=='FT0;' && ft!=='FT1;') throw new Error('Nieznane VFO nadawcze.');
        const split=ft==='FT1;';
        const txFrame=split ? await query('OI;') : position;
        const txPosition=split ? decodeManualIf(txFrame,'OI') : state;
        const identity=[ft,position,txFrame].join('|');
        if (!['CW-U','CW-L'].includes(txPosition.mode) || state.memoryMode!==0 || txPosition.memoryMode!==0 ||
            state.xit || txPosition.xit || (origin && origin!==identity) || (trace && split))
          throw new Error('Ustaw CW na VFO nadawczym, wyłącz XIT i sprawdź pozycję VFO.');
        if (trace && (epoch !== trace.origin.epoch || state.mode !== trace.origin.mode || state.rit || state.shift !== 0 ||
            state.frequencyHz !== cwTunedVfo(trace.origin,trace.toneHz)))
          throw new Error('Zmieniono częstotliwość lub tryb wybranego śladu.');
        origin=identity;
        txFrequency=txPosition.frequencyHz;
        if(await query('FT;')!==ft || await query('TX;')!=='TX0;' || await query('VX;')!=='VX0;')
          throw new Error('Klucz wymaga stabilnego VFO nadawczego, odbioru i wyłączonego VOX.');
      };
      const wait=async(ms:number)=>{
        const until=Date.now()+ms;
        while(Date.now()<until){if(!current())throw new Error('Przerwano nadawanie CW.');await new Promise(resolve=>setTimeout(resolve,Math.min(80,until-Date.now())));}
      };
      try {
        if (!current()) throw new Error('Przerwano nadawanie CW.');
        if (trace) await this.applyCwTune(trace.origin,trace.toneHz,trace.requestedAt);
        await check();
        if(await query('ID;')!=='ID0670;' || !/^EX0150+;$/.test(await query('EX015;')))throw new Error('Sprawdź model radia i wyłącz BEACON INTERVAL (menu 015).');
        const memoryType=await query('EX022;');
        if(memoryType==='EX0221;'){
          await write('EX0220;');await query('TX;');
          if(await query('EX022;')!=='EX0220;')throw new Error('Radio nie potwierdziło trybu TEXT pamięci 5.');
        }else if(memoryType!=='EX0220;')throw new Error('Nieznany typ pamięci CW 5.');
        const content='KM5'+message+'}';
        if (!matchesText(await query('KM5;'))) {
          await write(content+';');
          await query('TX;');
        }
        const ks='KS'+String(speed).padStart(3,'0')+';';
        if(await query('KS;')!==ks){await write(ks);await query('TX;');}
        if(await query('KS;')!==ks)throw new Error('Radio nie potwierdziło prędkości klucza.');
        const type = await query('EX056;');
        const delay = await query('SD;');
        const delayMs = Number(delay.slice(2,-1));
        if (!/^EX056[01];$/.test(type) || !/^SD[0-9]{4};$/.test(delay) || delayMs < 30 || delayMs > 3000 || delayMs % 10)
          throw new Error('Nieznane ustawienie BK-IN.');
        // Seven Morse units separate words. Leave one extra unit for keyer timing.
        const holdMs = Math.ceil(8 * 1200 / speed / 10) * 10;
        const settings = [
          {read:'SD;', original:delay, target:'SD'+String(Math.max(delayMs,holdMs)).padStart(4,'0')+';'},
          {read:'EX056;', original:type, target:'EX0560;'}
        ];
        for (const setting of settings) {
          if (setting.original === setting.target) continue;
          restore.push(setting);
          await write(setting.target);
          await query('TX;');
          if (await query(setting.read) !== setting.target) throw new Error('Radio nie potwierdziło ustawienia BK-IN.');
        }
        const initialBreak=await query('BI;');
        if(initialBreak==='BI0;'){
          await check();armedHere=true;await write('BI1;');await query('TX;');
        }else if(initialBreak!=='BI1;')throw new Error('Brak odczytu BK-IN.');
        for(let i=1;i<=repeats;i++){
          await check();
          if (!matchesText(await query('KM5;'))) throw new Error('Radio nie potwierdziło wiadomości w pamięci CW 5 (KM5).');
          if (await query('BI;') !== 'BI1;' || await query('KS;') !== ks)
            throw new Error('Radio nie potwierdziło BK-IN lub prędkości.');
          await check();
          keyed=true;
          // CAT1711-D p.11: A plays message-keyer channel 5. KY5 selects
          // the other keyer bank, which can contain unrelated paddle input.
          await write('KYA;');
          status('Uruchomiono klucz '+i+' z '+repeats+'.');
          // KY is write-only. Wait out the full programmed text and break-in delay,
          // then require actual RX before permitting another dispatch.
          const deadline=Date.now()+cwDurationMs(message,speed)+3100;
          let sawTx=false, lastRxUpdate=0;
          while(Date.now()<deadline){
            checkSetter();
            const observed = await this.observe('TX;').catch(error => describeRejection(error, 'TX;'));
            checkSetter();
            this.cwSetter = undefined;
            if (observed === true && !sawTx) {
              sawTx = true;
              onStarted?.(txFrequency, Date.now());
            }
            // Regular polling waits behind this operation. Refresh the CW receive
            // reference as soon as the radio returns to RX during the keyer tail.
            if (trace && sawTx && observed === false && Date.now()-lastRxUpdate>3000) {
              await this.readPosition();
              await this.observe('MD0;');
              await this.observe('FA;');
              await this.observe('FT;');
              await this.observe('VX;');
              await this.readCwPitch();
              lastRxUpdate=Date.now();
            }
            await wait(Math.min(180,Math.max(0,deadline-Date.now())));
          }
          if(await query('TX;')!=='TX0;')throw new Error('Brak potwierdzenia powrotu do RX.');
          keyed=false;
          if(!sawTx){status('Wysłano polecenie klucza. CAT nie zaobserwował TX. Sprawdź radio.');return;}
          onSent?.(txFrequency, Date.now());
          if(i<repeats){status('Odbiór przez '+pause+' s.');await wait(pause*1000);}
        }
        status('Radio potwierdziło RX po wywołaniu.');
      } finally {
        if((keyed || armedHere) && this.active(epoch)){
          await write('BI0;',true);
          const breakIn=await this.query('BI;',f=>f.startsWith('BI'),'stop',()=>this.active(epoch));
          if(breakIn!=='BI0;' || await this.query('TX;',f=>f.startsWith('TX'),'stop',()=>this.active(epoch))!=='TX0;')
            throw new Error('Sprawdź BK-IN i stan TX na radiu.');
          if(keyed || signal.aborted)status('Przerwano klucz. Radio potwierdziło BK-IN OFF i RX.');
        }
        if (restore.length && this.active(epoch)) {
          const read = (command:string) => this.query(command,f=>f.startsWith(command.slice(0,-1)),'stop',()=>this.active(epoch));
          if (await read('TX;') !== 'TX0;') throw new Error('Sprawdź stan TX i ustawienia BK-IN.');
          for (const setting of restore.reverse()) {
            await write(setting.original,true);
            if (await read(setting.read) !== setting.original) throw new Error('Sprawdź przywrócenie ustawień BK-IN.');
          }
        }
      }
    });
    this.cwRun={cancel,done};
    try{await done;}finally{if(this.cwRun?.done===done){this.cwRun=undefined;this.cwSetter=undefined;}}
  }

  /** All operator setting changes share the serial queue and require actual RX readback. */
  setControl(key:ControlKey,value:ControlValue,baseline?:ControlValue,canSubmit:()=>boolean=()=>true,sweepKey?:symbol,restoreSweep=false):Promise<void> {
    const widthMode = key === 'cwWidth' ? this.current.mode?.value : undefined;
    const widthNarrow = key === 'cwWidth' ? this.current.narrow?.value : undefined;
    const command=encodeControl(key,value);
    const expected=controlExpectedValue(key,value);
    if(this.current.manualTx.phase!=='idle')return Promise.reject(new Error('Zakończ PTT i potwierdź RX przed zmianą nastaw.'));
    if(this.sweepGrant&&(this.sweepGrant.key!==sweepKey||this.sweepGrant.cancelled&&(!restoreSweep||this.sweepGrant.originHz!==value)))return Promise.reject(new Error('Sesja CAT jest zarezerwowana dla pomiaru SWR.'));
    return this.mutate(async()=>{
      const epoch=this.current.epoch;
      const workRevision=this.workRevision;
      if(await this.observe('TX;')!==false || await this.observe('VX;')!==false)throw new Error('Zmiana nastaw wymaga RX i wyłączonego VOX.');
      const allowedModes=key==='cwWidth'?filterWidthModes:key.startsWith('cw')?['CW-U','CW-L']:key==='shiftDirection'?['FM']:['toneMode','ctcssHz','dcsCode'].includes(key)?['FM','FM-N','C4FM']:undefined;
      const keyerControl=isTxKeyerControl(key);
      if(allowedModes&&!allowedModes.includes(keyerControl ? await this.readTxMode() : String(await this.observe('MD0;'))))throw new Error(key==='cwWidth'?'Regulacja WIDTH wymaga SSB, CW, RTTY lub DATA-L/U.':key.startsWith('cw')?'Ta nastawa wymaga CW-U lub CW-L.':key==='shiftDirection'?'Kierunek przemiennika CAT wymaga trybu FM.':'CTCSS/DCS wymaga trybu FM, FM-N lub C4FM.');
      let resolvedDefaultIndex: number | undefined;
      if(key==='cwWidth'){
        const narrow=await this.readControlNow('narrow');
        const mode = this.current.mode?.value;
        if ((widthMode !== undefined && widthMode !== mode) || (widthNarrow !== undefined && widthNarrow !== narrow)) {
          throw new Error('Tryb lub NAR/WIDE zmienił się w radiu. Wybierz szerokość ponownie.');
        }
        const options = filterWidthOptions(mode, narrow === true);
        if (!options.some(option => option.index === value)) {
          throw new Error('Szerokość niedostępna przy bieżącym NAR/WIDE.');
        }
        if (value === 0) {
          const defaultHz = options.find(option => option.index === 0)?.hz;
          resolvedDefaultIndex = options.find(option => option.index !== 0 && option.hz === defaultHz)?.index;
        }
      }
      if (baseline !== undefined && await this.readControlNow(key) !== baseline) throw new Error('Nastawa zmieniła się w radiu. Sprawdź aktualny odczyt.');
      let memoryPosition: {frequencyHz:number; memoryChannel:number} | undefined;
      if(['frequencyA','frequencyB','mode'].includes(key)) {
        const frame=await this.query('IF;',reply=>reply.startsWith('IF'));
        const position=decodeManualIf(frame), at=Date.now();
        this.publish({position:{value:position,at,epoch},vfoMode:{value:position.memoryMode,at,epoch},operatingFrequency:{value:position.frequencyHz,at,epoch},mode:{value:position.mode,at,epoch},xitEnabled:{value:position.xit,at,epoch}});
        if (key === 'mode' && (position.memoryMode === 1 || position.memoryMode === 2)) {
          if (position.mode === expected) return;
          memoryPosition = position;
        } else if (position.memoryMode !== 0) {
          throw new Error(key === 'mode' ? 'Zakończ tryb specjalny radia przed zmianą emisji.' : 'Przejdź na VFO przed zmianą częstotliwości.');
        }
      }
      const modeReading = keyerControl && this.current.txVfo?.value === 'B' ? this.current.modeB : this.current.mode;
      const submit = async (setter: string, setting: ControlKey) => {
        const receipt=await this.scheduler!.submit({bytes:encoder.encode(setter),mode:'ascii',epoch,
          canSubmit:()=>canSubmit()&&this.active(epoch)&&workRevision===this.workRevision&&this.current.manualTx.phase==='idle'&&(!this.sweepGrant||this.sweepGrant.key===sweepKey&&(!this.sweepGrant.cancelled||restoreSweep&&this.sweepGrant.originHz===value))&&readingIsFresh(this.current,this.current.tx)&&this.current.tx.value===false&&readingIsFresh(this.current,this.current.vox)&&this.current.vox.value===false&&(!allowedModes||readingIsFresh(this.current,modeReading)&&allowedModes.includes(modeReading.value))});
        if(receipt.stage!=='submitted'){const error=new Error('Nie potwierdzono wysłania nastawy. Odczytaj radio przed ponowieniem.');if(receipt.stage==='unknown')this.fault(error);throw error;}
        this.publish({sent:this.current.sent+1, [setting]:undefined});
      };
      await submit(command, key);
      // A different command consumes a possible setter echo before the explicit value query.
      if(await this.observe('TX;')!==false)throw new Error('Radio rozpoczęło TX. Wstrzymano zmianę nastaw.');
      const actual=await this.readControlNow(key);
      if(!controlValuesMatch(key,expected,actual) && actual !== resolvedDefaultIndex)throw new Error(`Radio nie potwierdziło nastawy ${key}: odczyt ${String(actual)}, oczekiwano ${String(expected)}.`);
      if (memoryPosition) {
        const { memoryChannel, frequencyHz } = memoryPosition;
        const after = await this.readPosition();
        const sameMemory = (position: typeof after) =>
          position.memoryMode === 2 && position.memoryChannel === memoryChannel && position.mode === actual;
        if (!sameMemory(after)) throw new Error('Radio nie potwierdziło zmiany trybu w MEM TUNE.');
        if (after.frequencyHz !== frequencyHz) {
          if (await this.observe('TX;') !== false || await this.observe('VX;') !== false) {
            throw new Error('Korekta częstotliwości wymaga RX i wyłączonego VOX.');
          }
          const current = await this.readPosition();
          if (!sameMemory(current) || current.frequencyHz !== after.frequencyHz) {
            throw new Error('Stan MEM TUNE zmienił się przed korektą częstotliwości.');
          }
          // FA leaves Memory Tune on this radio. Step the main encoder and
          // measure its increment before attempting a larger correction.
          let tuned = current;
          let stepHz = 0;
          for (let attempt = 0; attempt < 4 && tuned.frequencyHz !== frequencyHz; attempt++) {
            const delta = frequencyHz - tuned.frequencyHz;
            if (stepHz && Math.abs(delta) % stepHz !== 0) break;
            const steps = stepHz ? Math.min(99, Math.abs(delta) / stepHz) : 1;
            const direction = delta > 0 ? 1 : -1;
            await submit(`E${direction > 0 ? 'U' : 'D'}0${String(steps).padStart(2, '0')};`, 'frequencyA');
            if (await this.observe('TX;') !== false || await this.observe('VX;') !== false) {
              throw new Error('Radio nie potwierdziło RX i VOX OFF po korekcie.');
            }
            const next = await this.readPosition();
            if (!sameMemory(next)) throw new Error('Tryb lub kanał zmienił się podczas korekty częstotliwości.');
            const change = (next.frequencyHz - tuned.frequencyHz) * direction;
            if (change <= 0 || stepHz && change !== stepHz * steps) break;
            stepHz ||= change;
            tuned = next;
          }
          if (tuned.frequencyHz !== frequencyHz) {
            throw new Error('Radio nie potwierdziło przywrócenia częstotliwości w MEM TUNE.');
          }
        }
      }
    },false,false,Boolean(sweepKey));
  }
  private async readMemoryWord(number: number, word: 'mode' | 'numbers', current: () => boolean) {
    return this.readCloneWord(memoryToneRequest(number, word), current);
  }
  async readBackupImage(signal: AbortSignal, progress: (bytes: number) => void): Promise<Uint8Array<ArrayBuffer>> {
    const epoch = this.current.epoch;
    const generation = this.memoryGeneration;
    const revision = this.workRevision;
    const valid = () => generation === this.memoryGeneration && revision === this.workRevision && this.active(epoch) && !signal.aborted && this.current.manualTx.phase === 'idle';
    const image = new Uint8Array(32768);
    return this.mutate(async () => {
      for (let address = 0; address < image.length; address += 2) {
        if (!valid()) throw new Error('Przerwano odczyt obrazu.');
        if (address % 64 === 0 || !readingIsFresh(this.current, this.current.tx) || !readingIsFresh(this.current, this.current.vox)) {
          if (await this.observe('TX;') !== false || await this.observe('VX;') !== false) throw new Error('Odczyt obrazu wymaga RX i wyłączonego VOX.');
          progress(address);
        }
        const request = cloneReadRequest(address);
        image.set(await this.cloneTransaction(request, valid, cloneReadReplyBytes, reply => parseCloneReadReply(address, reply)), address);
      }
      if (!valid()) throw new Error('Przerwano odczyt obrazu.');
      progress(image.length);
      return image;
    });
  }
  async restoreDisplayColorWord(epoch: string, before: Uint8Array, after: Uint8Array, signal: AbortSignal): Promise<void> {
    if (before.length !== 2 || after.length !== 2 || before[0] !== 0x12 || before[1] !== 0x32 ||
        after[0] !== 0x02 || after[1] !== 0x32) throw new Error('Zapis binarny obsługuje tylko potwierdzoną zmianę GRAY na BLUE.');
    const revision = this.workRevision;
    const valid = () => !signal.aborted && this.active(epoch) && revision === this.workRevision &&
      this.current.status === 'ready' && this.current.manualTx.phase === 'idle';
    const check = () => { if (!valid()) throw new InterruptedQuery('Przerwano przywracanie EX006.'); };
    const read = cloneReadRequest(0x01e2);
    const write = cloneWriteRequest(0x01e2, after);
    await this.mutate(async () => {
      const verify = async (color: number) => {
        check();
        const word = await this.cloneTransaction(read, valid, cloneReadReplyBytes, reply => parseCloneReadReply(0x01e2, reply));
        check();
        if (word[0] !== (color << 4 | 2) || word[1] !== 0x32) throw new Error('Słowo SPR nie odpowiada oczekiwanemu EX006.');
        const reading = await this.readExNow(6);
        check();
        if (canonicalExReadValue(6, reading.raw) !== String(color)) throw new Error('Odczyt CAT EX006 nie potwierdził koloru.');
      };
      check();
      if (await this.observe('TX;') !== false || await this.observe('VX;') !== false) throw new Error('Przywrócenie wymaga RX i wyłączonego VOX.');
      await verify(1);
      try {
        await this.cloneTransaction(write, valid, 2, reply => {
          parseCloneWriteAck(reply);
        });
        await verify(0);
      } catch (error) {
        const previous = this.current.ex[6];
        if (previous?.epoch === epoch) this.setEx({ ...previous, status: 'unknown', error: this.message(error) });
        throw error;
      }
    });
  }
  private readCloneWord(request: Uint8Array, current: () => boolean) {
    return this.cloneTransaction(request, current, MEMORY_TONE_REPLY_BYTES, reply => decodeMemoryToneWord(request, reply));
  }
  private async cloneTransaction<T>(request: Uint8Array, current: () => boolean, length: number, decode: (bytes: Uint8Array) => T) {
    const scheduler = this.scheduler;
    const epoch = this.current.epoch;
    if (!current() || this.manualBusy() || this.waiting || this.ownTxPossible ||
        !scheduler?.setMode('clone')) throw new InterruptedQuery('Przerwano odczyt tonu pamięci.');
    const operation = (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        this.parser.beginClone(length);
        const response = new Promise<Uint8Array>((resolve, reject) => {
          this.binaryReply = { resolve, reject };
          timer = setTimeout(() => reject(new Error('Brak pełnej odpowiedzi SPR/SPW. Połącz CAT ponownie.')),
            this.options.queryTimeoutMs ?? 1800);
        });
        void response.catch(() => undefined);
        const receipt = await scheduler.submit({ bytes: request, mode: 'clone', epoch,
          canSubmit: () => current() && this.active(epoch) && !this.ownTxPossible &&
            readingIsFresh(this.current, this.current.tx) && this.current.tx.value === false &&
            readingIsFresh(this.current, this.current.vox) && this.current.vox.value === false });
        if (receipt.stage !== 'submitted') throw new Error('Nie potwierdzono wysłania ramki SPR/SPW.');
        this.publish({ sent: this.current.sent + 1 });
        const result = decode(await response);
        if (!scheduler.setMode('ascii')) throw new Error('Nie przywrócono trybu tekstowego CAT.');
        return result;
      } catch (error) {
        if (this.active(epoch)) this.fault(error);
        throw error;
      } finally {
        clearTimeout(timer);
        this.binaryReply = null;
      }
    })();
    this.memoryWord = operation;
    try { return await operation; }
    finally { this.memoryWord = null; }
  }
  private async requireMemoryRx(number: number, operation: 'Odczyt pamięci' | 'Odczyt tonu'): Promise<void> {
    const label = String(number).padStart(3, '0');
    if (await this.observe('TX;') !== false) {
      const origin = this.current.txOrigin?.value === 'cat' ? 'TX1 (CAT)' : 'TX2 (nadawanie z radia)';
      throw new InterruptedQuery(`Kanał ${label}: radio zgłosiło ${origin}. ${operation} wymaga RX.`);
    }
    if (await this.observe('VX;') !== false) {
      throw new InterruptedQuery(`Kanał ${label}: radio zgłosiło VX1 (VOX włączony). ${operation} wymaga wyłączonego VOX.`);
    }
  }
  /** Reads user memories without recalling, writing or retuning any channel. */
  async readMemories(details = true): Promise<void> {
    this.assertReady();
    if (this.current.memories.status === 'reading') throw new Error('Odczyt pamięci już trwa.');
    if (this.manualBusy() || this.current.manualTx.phase === 'unknown') throw new Error('Zakończ PTT przed odczytem pamięci.');
    const generation = ++this.memoryGeneration;
    const epoch = this.current.epoch;
    const current = () => generation === this.memoryGeneration && this.active(epoch) && this.current.status === 'ready';
    const previousChannels = this.current.memories.epoch === epoch ? this.current.memories.channels : [];
    const previousByNumber = new Map(previousChannels.map(channel => [channel.number, channel]));
    const scanned: MemoryChannel[] = [];
    const scanCounts = { read: 0, empty: 0, rejected: 0, unknown: 0 };
    this.publish({ memories: { epoch, status: 'reading', channels: previousChannels, scanCounts: { ...scanCounts }, completed: 0, total: 99, error: '' } });
    try {
      for (let number = 1; number <= 99; number++) {
        if (!current() || this.manualBusy()) throw new InterruptedQuery('Odczyt pamięci przerwany.');
        const channel = await this.enqueue(async (): Promise<MemoryChannel> => {
          if (!current()) throw new InterruptedQuery('Odczyt pamięci anulowany.');
          // Different-family reads fence a previously cancelled MT and refresh RX.
          if (number === 1) await this.observe('ID;');
          if ((number - 1) % 8 === 0) await this.requireMemoryRx(number, 'Odczyt pamięci');
          if (!current()) throw new InterruptedQuery('Odczyt pamięci anulowany.');
          const command = encodeMemoryRead(number);
          let frame: string;
          try { frame = await this.query(command, reply => reply.startsWith('MT'), 'normal', current); }
          catch (error) { if (error instanceof RejectedCommand) return { number, status: 'rejected', error: 'Radio odrzuciło odczyt. Kanał może być pusty lub niedostępny.' }; throw error; }
          try { return decodeMemoryReply(frame, number); }
          catch { return { number, status: 'unknown', error: 'Nieprawidłowy format odpowiedzi pamięci.' }; }
        });
        if (!current()) throw new InterruptedQuery('Odczyt pamięci anulowany.');
        scanned.push(channel);
        scanCounts[channel.status]++;
        const previous = previousByNumber.get(number);
        const display = (channel.status === 'rejected' || channel.status === 'unknown') && previous?.status === 'read'
          ? previous : channel;
        const channels = [...this.current.memories.channels.filter(item => item.number !== number), display].sort((a, b) => a.number - b.number);
        this.publish({ memories: { ...this.current.memories, channels, scanCounts: { ...scanCounts }, completed: number }, lastResponseAt: Date.now() });
      }
      const activeMemory = this.current.memoryChannel;
      const activeUserMemory = readingIsFresh(this.current, activeMemory) && activeMemory.value >= 1 && activeMemory.value <= 99;
      if (!scanCounts.read && (scanCounts.rejected || scanCounts.unknown || activeUserMemory)) {
        this.publish({ memories: { ...this.current.memories, channels: previousChannels } });
        const conflict = scanCounts.empty === scanned.length
          ? ` Odczyt wskazuje pusty bank mimo aktywnego kanału ${activeMemory?.value}.` : '';
        throw new Error(`Radio nie potwierdziło żadnego zapisanego kanału.${conflict}`);
      }
      this.publish({ memories: { ...this.current.memories, channels: scanned } });
      if (!details) {
        if (current()) { saveMemoryCache(this.current.memories.channels); this.publish({memories: {...this.current.memories, status: 'complete'}}); }
        return;
      }
      // Keep the full base scan even if EX or the binary details are unavailable.
      const menuFor = (channel: MemoryChannel) => channel.status === 'read' &&
        channel.frequencyHz !== undefined && (channel.shift === '+' || channel.shift === '-')
        ? repeaterMenu(channel.frequencyHz) : undefined;
      const menus = new Set(this.current.memories.channels.map(menuFor));
      for (const menu of menus) {
        if (menu === undefined) continue;
        const offset = await this.enqueue(async () => {
          if (!current()) throw new InterruptedQuery('Odczyt pamięci anulowany.');
          const command = encodeExRead(menu);
          let reply: string;
          try { reply = await this.query(command, value => value.startsWith(command.slice(0, -1)), 'normal', current); }
          catch (error) { if (error instanceof RejectedCommand) return undefined; throw error; }
          try { return repeaterOffset(menu, decodeExReply(reply, menu).raw); }
          catch { return undefined; }
        });
        if (!current()) throw new InterruptedQuery('Odczyt pamięci anulowany.');
        if (offset !== undefined) {
          const channels = this.current.memories.channels.map(channel => menuFor(channel) === menu ? { ...channel, repeaterOffsetHz: offset } : channel);
          this.publish({ memories: { ...this.current.memories, channels }, lastResponseAt: Date.now() });
        }
      }
      const toned = this.current.memories.channels.filter(channel => channel.status === 'read' && channel.toneMode);
      if (toned.length) this.publish({ memories: { ...this.current.memories, tones: { completed: 0, total: toned.length } } });
      for (const [index, channel] of toned.entries()) {
        const details = await this.enqueue(async () => {
          if (!current()) throw new InterruptedQuery('Odczyt pamięci anulowany.');
          await this.requireMemoryRx(channel.number, 'Odczyt tonu');
          const [, modeByte] = await this.readMemoryWord(channel.number, 'mode', current);
          const numbers = await this.readMemoryWord(channel.number, 'numbers', current);
          return memoryToneDetails(modeByte, numbers);
        });
        if (!current()) throw new InterruptedQuery('Odczyt pamięci anulowany.');
        const channels = this.current.memories.channels.map(item => item.number === channel.number ? { ...item, ...details } : item);
        this.publish({ memories: { ...this.current.memories, channels, tones: { completed: index + 1, total: toned.length } }, lastResponseAt: Date.now() });
      }
      if (current()) { saveMemoryCache(this.current.memories.channels); this.publish({ memories: { ...this.current.memories, status: 'complete' } }); }
    } catch (error) {
      if (generation === this.memoryGeneration) {
        saveMemoryCache(this.current.memories.channels);
        this.publish({ memories: { ...this.current.memories, status: error instanceof InterruptedQuery ? 'cancelled' : 'error', error: this.message(error) } });
      }
      if (!(error instanceof InterruptedQuery)) throw error;
    }
  }
  /** Read the nine PMS lower/upper edge pairs via the documented MT100..MT117 queries. */
  async readPmsEdges(): Promise<MemoryChannel[]> {
    this.assertReady();
    if (this.pmsScanActive) throw new Error('Zatrzymaj skan PMS przed odczytem granic.');
    if (this.current.memories.status === 'reading' || this.manualBusy() || this.current.manualTx.phase === 'unknown') {
      throw new Error('Zakończ bieżącą operację przed odczytem granic PMS.');
    }
    const generation = ++this.pmsGeneration;
    this.pmsReading=true;
    const epoch = this.current.epoch;
    const current = () => generation === this.pmsGeneration && this.active(epoch) && this.current.status === 'ready';
    const edges: MemoryChannel[] = [];
    this.publish({memories:{...this.current.memories,epoch,pmsEdges:[],error:''}});
    try {
      for (let number = 100; number <= 117; number++) {
        if (!current() || this.manualBusy()) throw new InterruptedQuery('Odczyt granic PMS przerwany.');
        const channel = await this.enqueue(async () => {
          if (!current()) throw new InterruptedQuery('Odczyt granic PMS anulowany.');
          if ((number - 100) % 6 === 0 && (await this.observe('TX;') !== false || await this.observe('VX;') !== false)) {
            throw new InterruptedQuery('Odczyt granic PMS wymaga RX i VOX OFF.');
          }
          const command = encodeMemoryRead(number);
          try {
            const frame = await this.query(command, reply => reply.startsWith('MT'), 'normal', current);
            return decodeMemoryReply(frame,number);
          } catch (error) {
            if (error instanceof RejectedCommand) return {number,status:'rejected',error:'Radio odrzuciło odczyt tej granicy PMS.'} as MemoryChannel;
            throw error;
          }
        });
        if (!current()) throw new InterruptedQuery('Odczyt granic PMS anulowany.');
        edges.push(channel);
        this.publish({memories:{...this.current.memories,pmsEdges:[...edges]},lastResponseAt:Date.now()});
      }
      if(generation===this.pmsGeneration)this.pmsReading=false;
      return edges;
    } catch (error) {
      if (current()) this.publish({memories:{...this.current.memories,pmsEdges:[...edges],error:this.message(error)}});
      if(generation===this.pmsGeneration)this.pmsReading=false;
      throw error;
    }
  }
  private async submitScanCommand(command:string,stop=false):Promise<void> {
    const scheduler=this.scheduler,epoch=this.current.epoch;
    if(!scheduler||!this.active(epoch))throw new Error('Sesja CAT nie jest gotowa.');
    const receipt=await scheduler.submit({bytes:encoder.encode(command),mode:'ascii',...(stop?{priority:'stop' as const}:{}),epoch,
      canSubmit:()=>this.active(epoch)&&(stop||this.current.manualTx.phase==='idle'&&readingIsFresh(this.current,this.current.tx)&&this.current.tx.value===false&&readingIsFresh(this.current,this.current.vox)&&this.current.vox.value===false)});
    if(receipt.stage!=='submitted')throw new Error(`Nie potwierdzono wysłania ${command.replace(';','')}.`);
    this.publish({sent:this.current.sent+1});
  }
  async startPmsScan(pair:number,direction:1|2):Promise<void> {
    if(!Number.isInteger(pair)||pair<1||pair>9||![1,2].includes(direction))throw new Error('Wybierz zakres PMS P-1 do P-9 i kierunek skanu.');
    if(this.pmsScanActive)throw new Error('Skan PMS już trwa; użyj STOP.');
    const lowerNumber=100+(pair-1)*2,upperNumber=lowerNumber+1;
    const rows=this.current.memories.pmsEdges??[];
    const lower=rows.find(row=>row.number===lowerNumber),upper=rows.find(row=>row.number===upperNumber);
    if(lower?.status!=='read'||upper?.status!=='read'||!lower.frequencyHz||!upper.frequencyHz||lower.frequencyHz>=upper.frequencyHz) {
      throw new Error(`Odczytaj i sprawdź obie granice P-${pair}L/U; dolna musi być niższa od górnej.`);
    }
    await this.mutate(async()=>{
      if(this.pmsScanActive)throw new Error('Skan PMS już trwa; użyj STOP.');
      if(await this.observe('TX;')!==false||await this.observe('VX;')!==false)throw new Error('Skan PMS wymaga świeżego RX i VOX OFF.');
      if(this.current.manualTx.phase!=='idle')throw new Error('Skan PMS niedostępny podczas PTT.');
      const lowerEdge=String(lowerNumber).padStart(3,'0');
      await this.submitScanCommand(`MC${lowerEdge};`);
      const position=await this.readPosition();
      if(position.memoryMode!==5||position.memoryChannel!==lowerNumber)throw new Error(`Radio nie potwierdziło trybu PMS na P-${pair}L.`);
      this.pmsScanActive=true;
      this.publish({pmsScan:{value:'unknown',epoch:this.current.epoch,at:Date.now()}});
      await this.submitScanCommand(`SC${direction};`);
      const reply=await this.query('SC;',frame=>/^SC[012];$/.test(frame));
      if(reply!==`SC${direction};`)throw new Error(`Niepotwierdzony stan skanu PMS: ${reply}`);
      this.publish({pmsScan:{value:'active',epoch:this.current.epoch,at:Date.now()}});
    },true);
  }
  async stopPmsScan():Promise<void> {
    this.assertReady();
    this.interruptWork();
    await this.enqueue(async()=>{
      await this.submitScanCommand('SC0;',true);
      const reply=await this.query('SC;',frame=>/^SC[012];$/.test(frame),'stop');
      if(reply!=='SC0;')throw new Error(`Radio nie potwierdziło zatrzymania skanu PMS: ${reply}`);
      this.pmsScanActive=false;
      this.publish({pmsScan:{value:'off',epoch:this.current.epoch,at:Date.now()}});
    },true);
  }
  armNativeVox(admit:()=>boolean):Promise<void>{
    const gesture=this.options.hasUserGesture??(()=>typeof navigator!=='undefined'&&navigator.userActivation?.isActive===true);
    if(!gesture())return Promise.reject(new Error('Uzbrój VOX świadomym kliknięciem w tej karcie.'));
    try{if(admit()!==true)return Promise.reject(new Error('Brak zaakceptowanego profilu drogi native VOX.'));}catch{return Promise.reject(new Error('Nie można potwierdzić profilu native VOX.'));}
    this.assertReady();
    if(this.nativeVoxOwned||this.nativeVoxArmPending)return Promise.reject(new Error('Poprzednia sesja VOX nie została jawnie rozbrojona.'));
    this.nativeVoxArmPending=true;
    const intent=++this.nativeVoxIntent,epoch=this.current.epoch,revision=this.revision;
    const current=()=>this.nativeVoxIntent===intent&&this.revision===revision&&this.active(epoch);
    const authorized=()=>{try{return current()&&admit()===true;}catch{return false;}};
    const operation=this.mutate(async()=>{
      if(!current())throw new Error('Arm VOX anulowany przed wysłaniem.');
      if(this.current.manualTx.phase!=='idle'||await this.observe('TX;')!==false||await this.observe('VX;')!==false)throw new Error('Arm VOX wymaga świeżego RX i VX OFF.');
      if(!current())throw new Error('Arm VOX anulowany przed wysłaniem.');
      this.nativeVoxOwned=true;
      this.publish({nativeVoxSession:{value:'arm-requested',epoch,at:Date.now()}});
      const receipt=await this.scheduler!.submit({bytes:encoder.encode('VX1;'),mode:'ascii',epoch,
        canSubmit:()=>authorized()&&this.current.manualTx.phase==='idle'&&readingIsFresh(this.current,this.current.tx)&&this.current.tx.value===false&&readingIsFresh(this.current,this.current.vox)&&this.current.vox.value===false});
      if(receipt.stage!=='submitted'){
        this.publish({nativeVoxSession:{value:'stop-unconfirmed',epoch,at:Date.now()}});
        if(receipt.stage==='unknown')this.fault(new Error('Arm VOX mógł zostać wysłany. Sprawdź radio i użyj STOP VOX.'));
        throw new Error('Nie potwierdzono wysłania VX1. Sesja VOX pozostaje nieznana.');
      }
      this.publish({sent:this.current.sent+1});
      try{
        if(!current())throw new Error('Arm VOX anulowany.');
        if(await this.observe('VX;')!==true)throw new Error('Radio nie potwierdziło VX ON.');
        if(!current())throw new Error('Arm VOX anulowany.');
        const tx=await this.observe('TX;');
        if(!current())throw new Error('Arm VOX anulowany.');
        this.publish({nativeVoxSession:{value:tx?'triggered-tx':'armed-rx',epoch,at:Date.now()}});
      }catch(error){
        this.publish({nativeVoxSession:{value:'stop-unconfirmed',epoch,at:Date.now()}});
        throw error;
      }
    },false,true);
    return operation.finally(()=>{if(this.nativeVoxIntent===intent)this.nativeVoxArmPending=false;});
  }
  stopNativeVox():Promise<void>{
    if(this.nativeVoxStopPromise)return this.nativeVoxStopPromise;
    const operation=this.performStopNativeVox();
    const wrapped=operation.finally(()=>{if(this.nativeVoxStopPromise===wrapped)this.nativeVoxStopPromise=null;});
    this.nativeVoxStopPromise=wrapped;
    return wrapped;
  }
  private async performStopNativeVox():Promise<void>{
    this.assertReady();
    ++this.nativeVoxIntent;
    this.interruptWork();
    const epoch=this.current.epoch;
    this.nativeVoxOwned=true;
    this.publish({nativeVoxSession:{value:'disarming',epoch,at:Date.now()}});
    try{
      await this.enqueue(async()=>{
        const receipt=await this.scheduler!.submit({bytes:encoder.encode('VX0;'),mode:'ascii',priority:'stop',epoch,
          canSubmit:()=>this.active(epoch)&&this.current.manualTx.phase==='idle'});
        if(receipt.stage!=='submitted')throw new Error('Nie potwierdzono wysłania VX0.');
        this.publish({sent:this.current.sent+1});
        await this.observe('ID;','stop');
        const vx=await this.observe('VX;','stop');
        const tx=await this.observe('TX;','stop');
        if(vx!==false||tx!==false)throw new Error('STOP VOX wymaga świeżego VX OFF i RX.');
        this.nativeVoxOwned=false;
        this.nativeVoxArmPending=false;
        this.publish({nativeVoxSession:{value:'disarmed',epoch,at:Date.now()}});
      },true);
    }catch(error){
      this.nativeVoxOwned=true;
      this.publish({nativeVoxSession:{value:'stop-unconfirmed',epoch,at:Date.now()}});
      throw error;
    }
  }
  stopOwnedNativeVox():Promise<void>{return this.nativeVoxOwned||this.nativeVoxArmPending?this.stopNativeVox():Promise.resolve();}
  cancelPmsRead():void {
    if(!this.pmsReading)return;
    ++this.pmsGeneration;
    if(this.waiting?.command.startsWith('MT'))this.waiting.reject(new InterruptedQuery('Odczyt granic PMS anulowany.'));
  }
  cancelMemoryRead(): void {
    if (this.current.memories.status !== 'reading') return;
    ++this.memoryGeneration;
    if (this.waiting?.command.startsWith('MT')) this.waiting.reject(new InterruptedQuery('Odczyt pamięci anulowany.'));
    this.publish({ memories: { ...this.current.memories, status: 'cancelled', error: '' } });
  }
  private updateMemoryChannel(channel:MemoryChannel):void {
    const channels = this.current.memories.channels;
    this.publish({memories:{...this.current.memories,channels:channels.map(old=>old.number===channel.number ? {
        ...channel,
        repeaterOffsetHz: old.frequencyHz === channel.frequencyHz ? old.repeaterOffsetHz : undefined,
        ctcssHz: old.toneMode === channel.toneMode ? old.ctcssHz : undefined,
        dcsCode: old.toneMode === channel.toneMode ? old.dcsCode : undefined
      } : old)}});
  }
  writeMemory(number:number,patch:MemoryPatch,expectedRaw:string):Promise<void> {
    const expected=decodeMemoryReply(expectedRaw,number);
    encodeMemoryPatch(expected,patch);
    if(this.current.memories.status==='reading'||this.current.manualTx.phase!=='idle')return Promise.reject(new Error('Zakończ odczyt pamięci i PTT przed zapisem.'));
    return this.mutate(async()=>{
      const epoch=this.current.epoch,workRevision=this.workRevision;
      let submitted=false;
      const guard=()=>this.active(epoch)&&workRevision===this.workRevision&&this.current.manualTx.phase==='idle'&&readingIsFresh(this.current,this.current.tx)&&this.current.tx.value===false&&readingIsFresh(this.current,this.current.vox)&&this.current.vox.value===false;
      const submit=async(command:string)=>{
        const result=await this.scheduler!.submit({bytes:encoder.encode(command),mode:'ascii',epoch,canSubmit:guard});
        if(result.stage!=='submitted'){const error=new Error('Nie potwierdzono wysłania operacji pamięci. Sprawdź radio i odczytaj kanał.');if(result.stage==='unknown')this.fault(error);throw error;}
        this.publish({sent:this.current.sent+1});
      };
      const readPosition=async()=>{const frame=await this.query('IF;',reply=>reply.startsWith('IF'));return{...decodeManualIf(frame),toneMode:frame[23]};};
      const readChannel=async()=>decodeMemoryReply(await this.query(encodeMemoryRead(number),reply=>reply.startsWith('MT')),number);
      try {
        if(await this.observe('TX;')!==false||await this.observe('VX;')!==false)throw new Error('Zapis pamięci wymaga RX i wyłączonego VOX.');
        const position=await readPosition();
        const fa=await this.observe('FA;');
        if(position.memoryMode!==0||position.frequencyHz!==fa||await this.observe('FT;')!=='A')throw new Error('Zapis pamięci wymaga VFO A bez split.');
        const before=await readChannel();
        if(!memoryRepliesEquivalent(number,before.raw!,expectedRaw)){this.updateMemoryChannel(before);throw new Error('Kanał zmienił się w radiu. Odczytaj go i utwórz nowy szkic.');}
        const command=encodeMemoryPatch(before,patch);
        if(await this.observe('TX;')!==false||await this.observe('VX;')!==false)throw new Error('Zapis przerwany przez TX lub VOX.');
        submitted=true;await submit(command);
        if(await this.observe('TX;')!==false)throw new Error('Radio nadaje. Pozycja po zapisie pamięci nie została przywrócona.');
        let afterPosition=await readPosition();
        if(afterPosition.memoryMode!==0){
          // MT may select the channel register. Restore the proven VFO origin once, never replay.
          if(await this.observe('TX;')!==false||await this.observe('VX;')!==false)throw new Error('Nie można wrócić na VFO podczas TX/VOX.');
          await submit('VM;');
          if(await this.observe('TX;')!==false)throw new Error('Nie potwierdzono RX po powrocie na VFO.');
          afterPosition=await readPosition();
        }
        if(JSON.stringify(afterPosition)!==JSON.stringify(position))throw new Error('Pamięć mogła zostać zapisana, ale radio nie potwierdziło powrotu do poprzednich nastaw VFO. Sprawdź panel radia.');
        const after=await readChannel();this.updateMemoryChannel(after);submitted=false;
        if(!memoryRepliesEquivalent(number,command,after.raw!))throw new Error('Radio zwróciło inną zawartość kanału niż zlecona. Pozostałe zapisy zatrzymane.');
        submitted=false;
      }catch(error){if(submitted)this.updateMemoryChannel({number,status:'unknown',error:'Zapis lub powrót na VFO niepotwierdzony. Sprawdź radio i ponownie odczytaj pamięci.'});throw error;}
    });
  }
  private manualBusy(): boolean { return ['checking', 'starting', 'on', 'stopping'].includes(this.current.manualTx.phase); }
  private manualState(phase: ManualTxState['phase'], error = ''): void { this.publish({ manualTx: { phase, error } }); }
  private clearManualTimers(): void { clearTimeout(this.monitorTimer); clearTimeout(this.proofTimer); }
  private armManualProofDeadline(intent: number, epoch: string, proofStarted: number): void {
    clearTimeout(this.proofTimer);
    const age = Date.now() - proofStarted;
    this.proofTimer = setTimeout(() => {
      if (this.manualCurrent(intent, epoch) && this.ownTxPossible) {
        this.manualState('unknown', 'Pełny odczyt warunków TX wygasł. Przerywanie nadawania.');
        void this.stopManualTx().catch(() => undefined);
      }
    }, age < 0 ? 0 : Math.max(0, MANUAL_TX_PROOF_MAX_AGE_MS - age));
  }
  private interruptWork(): void {
    ++this.workRevision;
    clearTimeout(this.pollTimer);
    this.waiting?.reject(new InterruptedQuery('Operacja przerwana przez zmianę intencji PTT.'));
  }
  private manualCurrent(intent: number, epoch: string): boolean { return intent === this.manualIntent && this.active(epoch) && this.current.status === 'ready'; }
  private async manualReplies(intent: number, epoch: string, source: ManualTxSource = 'mic', ready?: () => boolean): Promise<Record<string, string>> {
    if(this.pmsScanActive)throw new Error('Zatrzymaj natywny skan PMS przed nadawaniem.');
    if(this.nativeVoxOwned)throw new Error('Zatrzymaj własną sesję VOX i potwierdź VX OFF oraz RX przed PTT.');
    const replies: Record<string, string> = {};
    const commands: string[] = [...MANUAL_TX_QUERIES];
    // Append only the menu reads applicable to the freshly observed mode.
    for (const command of commands) {
      if (!this.manualCurrent(intent, epoch)) throw new InterruptedQuery('Ręczny PTT został anulowany.');
      const frame = await this.query(command, reply => responseMatches(command, reply) || reply.startsWith(command.slice(0, -1)), 'manual');
      if (!this.manualCurrent(intent, epoch)) throw new InterruptedQuery('Ręczny PTT został anulowany.');
      if (command === 'IF;') {
        if (replies[command]) {
          if (replies[command] !== frame) throw new Error('Kanał lub nastawy zmieniły się podczas sprawdzania PTT.');
        } else {
          const state = decodeManualIf(frame);
          if(state.memoryMode===5){
            try{
              const scan=await this.query('SC;',reply=>/^SC[012];$/.test(reply),'manual');
              if(scan!=='SC0;'){
                this.pmsScanActive=true;
                this.publish({pmsScan:{value:'active',epoch,at:Date.now()}});
                throw new Error('Zatrzymaj natywny skan PMS przed PTT.');
              }
              this.pmsScanActive=false;
              this.publish({pmsScan:{value:'off',epoch,at:Date.now()}});
            }catch(error){
              if(error instanceof Error&&error.message==='Zatrzymaj natywny skan PMS przed PTT.')throw error;
              this.pmsScanActive=true;
              this.publish({pmsScan:{value:'unknown',epoch,at:Date.now()}});
              throw new Error('Nie można potwierdzić SC0 w trybie PMS. PTT zablokowane.');
            }
          } else if(this.pmsScanActive){
            this.pmsScanActive=false;
            this.publish({pmsScan:{value:'off',epoch,at:Date.now()}});
          }
          const reading = <T>(value: T) => ({ value, at: Date.now(), epoch });
          this.publish({ position: reading(state), mode: reading(state.mode), vfoMode: reading(state.memoryMode), memoryChannel: state.memoryMode !== 0 ? reading(state.memoryChannel) : undefined,
            operatingFrequency: reading(state.frequencyHz), lastResponseAt: Date.now() });
          if(source==='fsk') commands.push('EX047;','EX060;','EX071;','EX076;','EX108;','EX096;','EX098;','EX100;','EX101;');
          if (source === 'ft' || source === 'rtty') commands.push('EX070;', 'EX072;');
          if (source === 'file' || source === 'ft' || source === 'rtty' || source === 'fsk') commands.push('FT;');
          else commands.push('IF;', 'TX;', 'VX;');
      if (source === 'sweep') commands.push('FT;', 'XT;', 'FA;', 'MD0;', 'PC;');
        }
      }
      if ((source === 'file' || source === 'ft' || source === 'rtty' || source === 'fsk') && (command === 'FT;' || command === 'OI;')) {
        if (replies[command]) {
          if (replies[command] !== frame) throw new Error('Ustawienia VFO TX zmieniły się podczas sprawdzania PTT.');
        } else if (command === 'FT;' && decodeObservation(command, frame).value === 'B') {
          commands.push('OI;');
        } else {
          const mode = command === 'OI;' ? decodeManualIf(frame, 'OI').mode : decodeManualIf(replies['IF;']).mode;
          if (source === 'file' && isSsb(mode)) commands.push('EX106;', 'EX109;');
          if (command === 'OI;') commands.push('OI;');
          commands.push('FT;', 'IF;', 'TX;', 'VX;');
        }
      }
      if(command==='OI;' && (source==='fsk'||source==='rtty'||source==='file'||source==='ft')){
        const position=decodeManualIf(frame,'OI');
        this.publish({modeB:{value:position.mode,at:Date.now(),epoch},frequencyB:{value:position.frequencyHz,at:Date.now(),epoch}});
      }
      replies[command] = frame;
      if ((READ_COMMANDS as readonly string[]).includes(command)) {
        const observation = decodeObservation(command, frame);
        if (observation.key === 'identity' && observation.value !== '0670') {
          const error = new Error('Radio nie potwierdziło tożsamości FT-991A.'); this.fault(error); throw error;
        }
        this.publish({ [observation.key]: { value: observation.value, at: Date.now(), epoch }, ...(command === 'TX;' ? { txOrigin: { value: parseTxOrigin(frame), at: Date.now(), epoch } } : {}), lastResponseAt: Date.now() });
      }
      if(command==='XT;')this.publish({xitEnabled:{value:decodeControlObservation('xitEnabled',frame).value as boolean,at:Date.now(),epoch}});
    }
    if (ready && !this.manualReady(ready)) throw new Error('Tor USB TX nie jest już gotowy.');
    return replies;
  }
  private manualReady(ready?: () => boolean): boolean {
    if (!ready) return true;
    try { return ready() === true; } catch { return false; }
  }
  private requireSweepRx(key: symbol, restoring = false): Promise<void> {
    return (async () => {
      const owned = () => this.sweepGrant?.key === key && this.sweepGrant.epoch === this.current.epoch &&
        (restoring || !this.sweepGrant.cancelled) && !this.sweepGrant.active && !this.sweepGrant.stopUnknown;
      if (!owned() || this.current.manualTx.phase !== 'idle' || await this.observe('TX;') !== false ||
          await this.observe('VX;') !== false || !owned()) throw new Error('Zmiana nastaw SWR wymaga rezerwacji, RX i VOX OFF.');
    })();
  }
  private async readSweepTuner(fence = true): Promise<number> {
    // Fence any delayed AC setter echo on the serial stream before requesting AC state.
    if (fence) await this.observe('TX;');
    const frame = await this.query('AC;', value => value.startsWith('AC'));
      const value = /^AC[0-9]{2}([012]);$/.exec(frame)?.[1];
      if (value === undefined) throw new Error('Brak potwierdzenia stanu ATU.');
      return Number(value);
  }
  private async submitSweepSetting(key: symbol, command: string, restoring = false, beforeSubmit = () => true): Promise<void> {
    await this.requireSweepRx(key, restoring);
    const epoch = this.current.epoch;
    const revision = this.workRevision;
    const receipt = await this.scheduler!.submit({ bytes: encoder.encode(command), mode: 'ascii', epoch,
      canSubmit: () => this.active(epoch) && revision === this.workRevision && this.sweepGrant?.key === key &&
        (restoring || !this.sweepGrant.cancelled) && !this.sweepGrant.active && !this.sweepGrant.stopUnknown &&
        this.current.manualTx.phase === 'idle' && this.current.tx?.value === false && this.current.vox?.value === false &&
        beforeSubmit() });
    if (receipt.stage !== 'submitted') throw new Error('Nie potwierdzono wysłania nastawy SWR.');
    this.publish({ sent: this.current.sent + 1 });
  }
  confirmSweepTuner(key: symbol, expected: boolean): Promise<void> {
    return this.enqueue(async () => {
      await this.requireSweepRx(key);
      if (await this.readSweepTuner() !== Number(expected)) throw new Error('Zmieniono stan ATU podczas pomiaru SWR.');
    });
  }
  async prepareAutomaticSwr(key: symbol, mode: 'CW-U' | 'FM', expectedHz: number): Promise<() => Promise<void>> {
    const rollback: (() => Promise<void>)[] = [];
    const restore = async () => {
      try {
        await this.mutate(async () => {
          await this.requireSweepRx(key, true);
          for (const step of rollback.slice().reverse()) await step();
        }, false, false, true);
      } catch (error) {
        if (this.sweepGrant?.key === key) this.sweepGrant.restoreUnknown = true;
        throw error;
      }
    };
    try {
      await this.mutate(async () => {
        await this.requireSweepRx(key);
        const initial = await this.readPosition();
        if (initial.memoryMode !== 0 || initial.frequencyHz !== expectedHz || await this.observe('FA;') !== expectedHz) {
          throw new Error('Nie potwierdzono bieżącej częstotliwości VFO A. Ustaw VFO i ponów pomiar.');
        }
        const tunerType = canonicalExReadValue(141, (await this.readExNow(141)).raw);
        if (tunerType !== '1') throw new Error('Automatyczny pomiar SWR wymaga potwierdzonego wyboru INTERNAL w menu 141 TUNER SELECT.');
        const originalTuner = await this.readSweepTuner();
        if (originalTuner === 2) throw new Error('Radio nadal stroi ATU.');
        const originalTxVfo = await this.observe('FT;');
        if (originalTxVfo !== 'A' && originalTxVfo !== 'B') throw new Error('Nieznane VFO TX.');
        const originalPower = await this.readControlNow('rfPower');
        const restorePowerCommand = encodeControl('rfPower', originalPower);
        const change = async (control: ControlKey, wanted: ControlValue) => {
          const original = await this.readControlNow(control);
          if (original === wanted) return;
          const originalCommand = encodeControl(control, original);
          rollback.push(async () => {
            const actual = await this.readControlNow(control);
            if (actual === original) return;
            if (actual !== wanted) throw new Error('Operator zmienił nastawę podczas SWR. Przywracanie przerwano.');
            const beforeModeRestore = control === 'mode' ? await this.readPosition() : undefined;
            if (beforeModeRestore && (beforeModeRestore.memoryMode !== 0 || beforeModeRestore.frequencyHz !== expectedHz)) {
              throw new Error('Częstotliwość zmieniła się przed przywróceniem trybu SWR.');
            }
            await this.submitSweepSetting(key, originalCommand, true);
            if (await this.readControlNow(control) !== original) throw new Error('Nie potwierdzono przywrócenia nastawy SWR.');
            if (beforeModeRestore) {
              const after = await this.readPosition();
              if (after.memoryMode !== 0 || after.mode !== original) throw new Error('Nie potwierdzono pozycji po zmianie trybu.');
              if (after.frequencyHz !== expectedHz) {
                await this.submitSweepSetting(key, encodeControl('frequencyA', expectedHz), true);
                if (await this.observe('FA;') !== expectedHz) throw new Error('Nie potwierdzono przywrócenia VFO A.');
              }
            }
          });
          await this.submitSweepSetting(key, encodeControl(control, wanted));
          if (await this.readControlNow(control) !== wanted) throw new Error('Radio nie potwierdziło nastawy SWR.');
          if (control === 'mode') {
            const after = await this.readPosition();
            if (after.memoryMode !== 0 || after.mode !== wanted) throw new Error('Nie potwierdzono pozycji przed serią SWR.');
            if (after.frequencyHz !== expectedHz) {
              await this.submitSweepSetting(key, encodeControl('frequencyA', expectedHz));
              if (await this.observe('FA;') !== expectedHz) throw new Error('Nie potwierdzono VFO A przed serią SWR.');
            }
          }
        };
        rollback.push(async () => {
          if (await this.readSweepTuner() === originalTuner) return;
          await this.submitSweepSetting(key, `AC00${originalTuner};`, true);
          if (await this.readSweepTuner() !== originalTuner) throw new Error('Nie potwierdzono przywrócenia ATU.');
        });
        if (originalTxVfo === 'B') {
          rollback.push(async () => {
            if (await this.observe('FT;') === 'B') return;
            await this.submitSweepSetting(key, 'FT1;', true);
            if (await this.observe('FT;') !== 'B') throw new Error('Nie potwierdzono przywrócenia SPLIT.');
          });
          await this.submitSweepSetting(key, 'FT0;');
          if (await this.observe('FT;') !== 'A') throw new Error('Radio nie wyłączyło SPLIT.');
        }
        rollback.push(async () => {
          if (await this.readControlNow('rfPower') === originalPower) return;
          await this.submitSweepSetting(key, restorePowerCommand, true);
          if (await this.readControlNow('rfPower') !== originalPower) throw new Error('Nie potwierdzono przywrócenia mocy RF.');
        });
        await change('ritEnabled', false);
        await change('xitEnabled', false);
        if (initial.mode === 'FM') await change('shiftDirection', 'SIMPLEX');
        await change('mode', mode);
        await change('rfPower', 5);
        if (mode === 'FM') {
          await change('shiftDirection', 'SIMPLEX');
          await change('toneMode', 'OFF');
        }
        if (rollback.length) {
          rollback.unshift(async () => {
            const restored = await this.readPosition();
            if (restored.memoryMode !== 0 || restored.mode !== initial.mode || restored.frequencyHz !== expectedHz ||
                await this.observe('FA;') !== expectedHz) {
              throw new Error('Nie potwierdzono pozycji początkowej po przywróceniu nastaw SWR.');
            }
          });
        }
        const prepared = await this.readPosition();
        const power = await this.observe('PC;');
        if (prepared.memoryMode !== 0) throw new Error(`Przygotowanie SWR: radio zgłosiło tryb pamięci IF ${prepared.memoryMode} zamiast VFO.`);
        if (prepared.mode !== mode) throw new Error(`Przygotowanie SWR: radio zgłosiło ${prepared.mode} zamiast ${mode}.`);
        if (prepared.frequencyHz !== expectedHz) throw new Error(`Przygotowanie SWR: IF zgłosiło ${prepared.frequencyHz} Hz zamiast ${expectedHz} Hz.`);
        if (prepared.rit || prepared.xit) throw new Error('Przygotowanie SWR: radio nadal zgłasza aktywny RIT lub XIT.');
        if (mode === 'FM' && prepared.shift !== 0) throw new Error(`Przygotowanie SWR: radio nadal zgłasza przesunięcie FM (IF ${prepared.shift}).`);
        if (power !== 5) throw new Error(`Przygotowanie SWR: radio zgłosiło ${power} W zamiast 5 W.`);
      }, false, false, true);
    } catch (error) {
      if (rollback.length) await restore();
      throw error;
    }
    return restore;
  }

  setAutomaticSwrPower(key: symbol, power: 5 | 50): Promise<void> {
    return this.mutate(async () => {
      if (power === 50 && await this.readSweepTuner() !== 1) throw new Error('Pomiar 50 W wymaga potwierdzonego ATU ON.');
      await this.submitSweepSetting(key, encodeControl('rfPower', power), power === 5);
      if (await this.observe('PC;') !== power) throw new Error(`Radio nie potwierdziło nastawy ${power} W.`);
    }, false, false, true);
  }

  setAutomaticSwrTuner(key: symbol, on: boolean): Promise<void> {
    return this.mutate(async () => {
      await this.submitSweepSetting(key, on ? 'AC001;' : 'AC000;');
      if (await this.readSweepTuner() !== Number(on)) throw new Error('Radio nie potwierdziło przełączenia ATU.');
    }, false, false, true);
  }

  async tuneAutomaticSwr(key: symbol, signal: AbortSignal, canTune: () => boolean, timeoutMs: number): Promise<void> {
    let tuneMayBeActive = false;
    const grant = this.sweepGrant;
    try {
      await this.mutate(async () => {
        const deadline = performance.now() + timeoutMs;
        await this.submitSweepSetting(key, 'AC002;', false, () => {
          if (signal.aborted || performance.now() >= deadline || !canTune()) return false;
          tuneMayBeActive = true;
          return true;
        });
        let observedTx = false;
        while (!signal.aborted && performance.now() < deadline) {
          const tx = await this.observe('TX;');
          const tuner = await this.readSweepTuner(false);
          if (signal.aborted) break;
          observedTx ||= tx === true;
          if (observedTx && tx === false && tuner === 1 && await this.observe('TX;') === false) {
            tuneMayBeActive = false;
            return;
          }
        }
        throw new Error('Nie potwierdzono zakończenia cyklu TUNE.');
      }, false, false, true);
    } catch (error) {
      if (tuneMayBeActive && grant?.epoch === this.current.epoch) {
        try {
          await this.stopManualTx(true);
        } catch (stopError) {
          grant.stopUnknown = true;
          throw stopError;
        }
      }
      throw error;
    }
  }

  /** SWR sweep reads always use this session's single CAT writer and current epoch. */
  readSweepState(): Promise<{epoch:string;receivedAtMs:number;frequencyHz:number;mode:string;powerW:number;ptt:boolean|null;vox:boolean|null}> {
    const manual=this.manualBusy();
    return this.enqueue(async()=>{
      const epoch=this.current.epoch;
      const context:QueryContext=manual?'manual':'normal';
      const tx=await this.observe('TX;',context), vox=await this.observe('VX;',context), frequencyHz=await this.observe('FA;',context), mode=await this.observe('MD0;',context), power=await this.observe('PC;',context);
      const ft=await this.observe('FT;',context);
      const frame=await this.query('IF;',reply=>reply.startsWith('IF'),context);
      const position=decodeManualIf(frame);
      const at=Date.now();
      this.publish({position:{value:position,at,epoch},vfoMode:{value:position.memoryMode,at,epoch},txVfo:{value:ft=== 'A'?'A':'B',at,epoch},xitEnabled:{value:position.xit,at,epoch},operatingFrequency:{value:position.frequencyHz,at,epoch}});
      if(position.frequencyHz!==frequencyHz)throw new Error('IF nie zgadza się z VFO A. Przemiatanie SWR wymaga VFO A simplex.');
      if(this.current.epoch!==epoch||typeof frequencyHz!=='number'||typeof mode!=='string'||typeof power!=='number'||position.mode!==mode)throw new Error('Niepełny lub sprzeczny odczyt stanu SWR.');
      return {epoch,receivedAtMs:Date.now(),frequencyHz,mode,powerW:power,ptt:typeof tx==='boolean'?tx:null,vox:typeof vox==='boolean'?vox:null};
    },manual);
  }
  reserveTxSweep():symbol {
    this.assertReady();
    if(this.sweepGrant&&this.sweepGrant.epoch!==this.current.epoch)this.sweepGrant=undefined;
    const gesture=this.options.hasUserGesture??(()=>typeof navigator!=='undefined'&&navigator.userActivation?.isActive===true);
    if(!gesture()||this.sweepGrant||this.manualBusy()||this.current.manualTx.phase!=='idle'||this.current.settingBusy||this.nativeVoxOwned||this.pmsScanActive)throw new Error('Przemiatanie SWR wymaga jawnego kliknięcia i wolnej sesji RX.');
    const key=Symbol('SWR sweep');this.sweepGrant={key,epoch:this.current.epoch,expires:performance.now()+10*60_000,active:false,cancelled:false};return key;
  }
  cancelTxSweep(key:symbol):void {
    const grant=this.sweepGrant;
    if(grant?.key===key)grant.cancelled=true;
  }
  isTxSweepCancelled(key:symbol):boolean {return this.sweepGrant?.key!==key||this.sweepGrant.cancelled;}
  bindSweepOrigin(key:symbol,frequencyHz:number):void {
    const grant=this.sweepGrant;
    if(!grant||grant.key!==key||grant.epoch!==this.current.epoch||grant.cancelled||!Number.isSafeInteger(frequencyHz)||!readingIsFresh(this.current,this.current.frequencyA)||this.current.frequencyA.value!==frequencyHz)throw new Error('Nie można przypisać częstotliwości początkowej do tej serii SWR.');
    if(grant.originHz===undefined)grant.originHz=frequencyHz;else if(grant.originHz!==frequencyHz)throw new Error('Częstotliwość początkowa SWR już została ustalona.');
  }
  tuneSweepFrequency(key:symbol,frequencyHz:number,baseline:number,canSubmit:()=>boolean):Promise<void> {
    const grant=this.sweepGrant;
    if(!grant||grant.key!==key||grant.epoch!==this.current.epoch)return Promise.reject(new Error('Dostrojenie SWR należy do innej serii.'));
    if(grant.cancelled&&(grant.originHz!==frequencyHz||this.current.manualTx.phase!=='idle'||!readingIsFresh(this.current,this.current.tx)||this.current.tx.value!==false||!readingIsFresh(this.current,this.current.vox)||this.current.vox.value!==false))return Promise.reject(new Error('Po STOP można przywrócić wyłącznie VFO początkowe przy potwierdzonym RX.'));
    return this.setControl('frequencyA',frequencyHz,baseline,canSubmit,key,grant.cancelled);
  }
  releaseTxSweep(key:symbol):void {
    const grant=this.sweepGrant;
    if(grant?.key===key&&!grant.stopUnknown&&!grant.restoreUnknown&&this.current.manualTx.phase==='idle'&&this.current.epoch===grant.epoch&&readingIsFresh(this.current,this.current.tx)&&this.current.tx.value===false&&this.current.txOrigin?.value==='rx')this.sweepGrant=undefined;
  }
  async keySweep(key:symbol,canSubmit:()=>boolean):Promise<void> {
    const grant=this.sweepGrant;
    if(!grant||grant.key!==key||grant.cancelled||grant.epoch!==this.current.epoch||performance.now()>=grant.expires||grant.active)throw new Error('Zgoda na serię SWR wygasła lub należy do innej sesji.');
    await this.beginPtt('sweep',()=>true,undefined,()=>canSubmit()&&this.sweepGrant?.key===key&&!this.sweepGrant.cancelled&&this.sweepGrant.epoch===this.current.epoch&&performance.now()<this.sweepGrant.expires,key);
    if(this.current.manualTx.phase!=='on'||this.sweepGrant?.key!==key)throw new Error('Radio nie potwierdziło własnego TX dla SWR.');
    grant.active=true;
  }
  async readSweepMeter(epoch:string):Promise<{epoch:string;receivedAtMs:number;frequencyHz:number;swr:number;forwardPowerW:number;forwardPowerRawBefore:number;forwardPowerRawAfter:number;ptt:boolean|null}> {
    return this.enqueue(async()=>{
      if(this.current.epoch!==epoch||this.current.manualTx.phase!=='on')throw new Error('Brak aktywnego TX punktu SWR.');
      const txProofs=[] as NonNullable<typeof this.current.tx>[];
      const confirmCatTx=async()=>{
        if(await this.observe('TX;','manual')!==true)throw new Error('Radio nie potwierdziło TX dla pomiaru SWR.');
        const tx=this.current.tx,origin=this.current.txOrigin;
        if(!readingIsFresh(this.current,tx)||tx.epoch!==epoch||tx.value!==true||!readingIsFresh(this.current,origin)||origin.epoch!==epoch||origin.value!=='cat')
          throw new Error('TX SWR zanikł lub zmienił źródło podczas odczytu mierników.');
        txProofs.push(tx);
      };
      await confirmCatTx();
      await this.observeSupplement('RM5;','manual');
      const powerBefore=this.current.powerOutputRaw;
      await confirmCatTx();
      await this.observeSupplement('RM6;','manual');
      await confirmCatTx();
      await this.observeSupplement('RM5;','manual');
      const powerAfter=this.current.powerOutputRaw;
      await confirmCatTx();
      const frequency=await this.observe('FA;','manual');
      const rawSwr=this.current.swrRaw,rawPower=this.current.powerOutputRaw,fa=this.current.frequencyA,tx=this.current.tx;
      if(typeof frequency!=='number'||!readingIsFresh(this.current,rawSwr)||!readingIsFresh(this.current,rawPower)||!readingIsFresh(this.current,fa)||!readingIsFresh(this.current,tx)||!readingIsFresh(this.current,powerBefore)||!readingIsFresh(this.current,powerAfter)||rawSwr.epoch!==epoch||rawPower.epoch!==epoch||fa.epoch!==epoch||tx.value!==true||txProofs.some(proof=>proof.epoch!==epoch||proof.value!==true))throw new Error('Brak świeżych mierników TX dla punktu SWR.');
      return {epoch,receivedAtMs:Math.min(rawSwr.at,rawPower.at,fa.at,powerBefore.at,powerAfter.at,...txProofs.map(proof=>proof.at)),frequencyHz:frequency,swr:rawSwrToRatio(rawSwr.value),forwardPowerW:rawPowerToWatts(rawPower.value),forwardPowerRawBefore:powerBefore.value,forwardPowerRawAfter:powerAfter.value,ptt:true};
    },true);
  }
  stopSweep(epoch:string,key:symbol):Promise<void> {
    const grant=this.sweepGrant;
    if(!grant||grant.key!==key||grant.epoch!==epoch||this.current.epoch!==epoch)return Promise.reject(new Error('STOP SWR należy do zakończonej lub obcej serii CAT.'));
    if(grant.stopUnknown)return Promise.reject(new Error('STOP SWR pozostaje niepotwierdzony. Nie ponawiam TX0; sprawdź radio i ponownie połącz się.'));
    if(!grant.active)return Promise.resolve();
    return this.stopManualTx(false).then(()=>{if(this.sweepGrant?.key===key)this.sweepGrant.active=false;},error=>{if(this.sweepGrant?.key===key)this.sweepGrant.stopUnknown=true;throw error;});
  }
  checkManualPtt(source: ManualTxSource = 'mic'): Promise<ManualTxConfiguration> {
    return this.enqueue(async () => {
      if (this.current.semiRev) throw new Error('Wyłącz odsłuch Semi-REV przed PTT.');
      if (this.current.manualTx.phase !== 'idle' || this.ownTxPossible || this.current.settingBusy) {
        throw new Error('Zaczekaj na zakończenie bieżącej operacji CAT.');
      }
      const {epoch} = this.current;
      const replies = await this.manualReplies(this.manualIntent, epoch, source);
      return validateManualPreflight(replies, 'rx', source);
    });
  }
  startManualTx(options?: { source: 'usb' | 'file' | 'rtty' | 'fsk'; ready: () => boolean; beforeKey?: (proof: ManualTxConfiguration) => boolean }): Promise<void> {
    const gesture = this.options.hasUserGesture ?? (() => typeof navigator !== 'undefined' && navigator.userActivation?.isActive === true);
    if (!gesture()) return Promise.reject(new Error('Naciśnij PTT świadomie w tej karcie.'));
    return this.beginPtt(options?.source ?? 'mic', options?.ready, undefined, options?.beforeKey);
  }
  armFtTx():symbol {
    if(this.pmsScanActive)throw new Error('Zatrzymaj natywny skan PMS przed przygotowaniem TX.');
    this.assertReady();
    const gesture = this.options.hasUserGesture ?? (() => typeof navigator !== 'undefined' && navigator.userActivation?.isActive === true);
    if (!gesture() || this.manualBusy() || this.current.manualTx.phase !== 'idle') throw new Error('Uzbrój FT kliknięciem w trybie RX.');
    const key = Symbol('FT QSO');
    this.ftGrant = {key, epoch:this.current.epoch, expires:performance.now()+360000};
    return key;
  }
  disarmFtTx():void { this.ftGrant = undefined; }
  startFskTx(key:symbol, ready:()=>boolean, beforeKey:(proof:ManualTxConfiguration)=>boolean):Promise<void>{
    const current=()=>this.ftGrant?.key===key && this.ftGrant.epoch===this.current.epoch &&
      performance.now()<this.ftGrant.expires && ready();
    return this.beginPtt('fsk',current,undefined,beforeKey);
  }
  startFtTx(key:symbol, dialHz: number, ready: () => boolean, beforeKey: () => boolean): Promise<void> {
    const current = () => this.ftGrant?.key === key && this.ftGrant.epoch === this.current.epoch &&
      performance.now() < this.ftGrant.expires && ready();
    return this.beginPtt('ft', current, {dialHz, beforeKey});
  }
  private beginPtt(source: ManualTxSource, ready?: () => boolean, ft?: {dialHz:number; beforeKey:()=>boolean}, beforeKey?: (proof: ManualTxConfiguration) => boolean, sweepKey?:symbol): Promise<void> {
    this.assertReady();
    if (this.current.semiRev) return Promise.reject(new Error('Wyłącz odsłuch Semi-REV przed PTT.'));
    if (this.memoryWord) return Promise.reject(new Error('Poczekaj na zakończenie odczytu binarnego pamięci.'));
    if(this.current.settingBusy)return Promise.reject(new Error('Poczekaj na zakończenie zmiany nastaw i odczytu potwierdzającego.'));
    if(this.sweepGrant && (this.sweepGrant.key!==sweepKey || this.sweepGrant.cancelled || this.sweepGrant.epoch!==this.current.epoch))return Promise.reject(new Error('Sesja TX jest zarezerwowana dla przemiatania SWR.'));
    if(sweepKey && (!this.sweepGrant||this.sweepGrant.key!==sweepKey||this.sweepGrant.cancelled))return Promise.reject(new Error('Rezerwacja przemiatania SWR wygasła.'));
    if (source !== 'mic' && (!ready || !this.manualReady(ready))) return Promise.reject(new Error('Tor USB TX nie jest gotowy.'));
    if (this.manualBusy() || this.stopPromise) return Promise.reject(new Error('Poprzednia intencja PTT nie została zakończona.'));
    const intent = ++this.manualIntent;
    const epoch = this.current.epoch;
    this.interruptWork();
    this.manualState('checking');
    return this.enqueue(async () => {
      const proofStarted = Date.now();
      try {
        const replies = await this.manualReplies(intent, epoch, source, ready);
        const configuration = validateManualPreflight(replies, 'rx', source);
        if (!this.manualCurrent(intent, epoch)) throw new InterruptedQuery('Ręczny PTT został anulowany.');
        // A fresh RX proof can clear a previous unknown state, never an old cache.
        this.ownTxPossible = false;
        this.manualState('starting');
        const scheduler = this.scheduler;
        if (!scheduler) throw new Error('Brak aktywnego writera CAT.');
        const receipt = await scheduler.submit({ bytes: encoder.encode('TX1;'), mode: 'ascii', epoch,
          canSubmit: () => {
            if ((ft && (configuration.frequencyHz !== ft.dialHz || !ft.beforeKey())) || (beforeKey && !this.manualReady(() => beforeKey(configuration))) || !this.manualCurrent(intent, epoch) || this.current.manualTx.phase !== 'starting' || this.stopPromise ||
                Date.now() - proofStarted > MANUAL_TX_PROOF_MAX_AGE_MS || Date.now() < proofStarted || !this.manualReady(ready) ||
                !readingIsFresh(this.current, this.current.identity) || this.current.identity.value !== '0670' ||
                !readingIsFresh(this.current, this.current.txOrigin) || this.current.txOrigin.value !== 'rx' ||
                !readingIsFresh(this.current, this.current.vox) || this.current.vox.value !== false ||
                !readingIsFresh(this.current, this.current.operatingFrequency) || this.current.operatingFrequency.value !== configuration.receiveFrequencyHz ||
                !readingIsFresh(this.current, this.current.vfoMode) || this.current.vfoMode.value !== configuration.memoryMode ||
                configuration.memoryMode !== 0 && (!readingIsFresh(this.current, this.current.memoryChannel) || this.current.memoryChannel.value !== configuration.memoryChannel) ||
                !readingIsFresh(this.current, this.current.mode) || this.current.mode.value !== configuration.receiveMode) return false;
            this.ownTxPossible = true;
            if(sweepKey && this.sweepGrant?.key===sweepKey)this.sweepGrant.active=true;
            this.armManualProofDeadline(intent, epoch, proofStarted);
            return true;
          } });
        if (receipt.stage !== 'submitted') throw new Error('Nie potwierdzono wysłania ręcznego PTT.');
        this.publish({ sent: this.current.sent + 1 });
        if (!this.manualCurrent(intent, epoch)) throw new InterruptedQuery('Ręczny PTT został anulowany.');
        if (source !== 'mic') {
          const postStarted = Date.now();
          const post = validateManualPreflight(await this.manualReplies(intent, epoch, source, ready), 'cat', source);
          if (post.fingerprint !== configuration.fingerprint || Date.now() - postStarted > MANUAL_TX_PROOF_MAX_AGE_MS) {
            throw new Error('Konfiguracja TX zmieniła się przed otwarciem bramy głosowej.');
          }
          this.armManualProofDeadline(intent, epoch, postStarted);
        } else {
          await this.observe('ID;', 'manual');
          await this.observe('TX;', 'manual');
        }
        if (!this.manualCurrent(intent, epoch)) throw new InterruptedQuery('Ręczny PTT został anulowany.');
        if (this.current.txOrigin?.value !== 'cat') throw new Error('Radio nie potwierdziło własnego CAT TX.');
        this.manualState('on');
        if(source!=='sweep')this.scheduleManualMonitor(intent, epoch, configuration, ready);
      } catch (error) {
        if (intent === this.manualIntent) {
          if (this.ownTxPossible) await this.stopManualTx().catch(() => undefined);
          else this.manualState(this.current.txOrigin?.value === 'rx' ? 'idle' : 'unknown', this.message(error));
          this.schedulePoll();
        }
        throw error;
      }
    }, true);
  }
  private scheduleManualMonitor(intent: number, epoch: string, configuration: ManualTxConfiguration, ready?: () => boolean): void {
    this.monitorTimer = setTimeout(() => {
      if (!this.manualCurrent(intent, epoch) || this.current.manualTx.phase !== 'on') return;
      void (async () => {
        try {
          const started = Date.now();
          const next = validateManualPreflight(await this.manualReplies(intent, epoch, configuration.source, ready), 'cat', configuration.source);
          if (!this.manualCurrent(intent, epoch)) return;
          if (next.fingerprint !== configuration.fingerprint || Date.now() - started > MANUAL_TX_PROOF_MAX_AGE_MS) throw new Error('Nastawy istotne dla TX zmieniły się albo odczyt wygasł.');
          for (const command of ['RM6;', 'RM5;', 'RM4;']) {
            await this.observeSupplement(command, 'manual');
            if (!this.manualCurrent(intent, epoch) || this.current.tx?.value !== true) throw new InterruptedQuery('Radio nie potwierdza już TX podczas odczytu mierników.');
          }
          this.armManualProofDeadline(intent, epoch, started);
          this.scheduleManualMonitor(intent, epoch, configuration, ready);
        } catch (error) {
          if (this.manualCurrent(intent, epoch)) {
            this.manualState('unknown', this.message(error));
            await this.stopManualTx().catch(() => undefined);
          }
        }
      })();
    }, 250);
  }
  stopManualTx(emergency = false): Promise<void> {
    if (emergency) this.disarmFtTx();
    if(this.cwRun){
      const run=this.cwRun;
      run.cancel.abort();
      return run.done.catch(()=>undefined).then(()=>this.stopManualTx(emergency));
    }
    if (this.stopPromise) return this.stopPromise;
    if (this.memoryWord && emergency) {
      this.cancelMemoryRead();
      return this.memoryWord.then(() => this.stopManualTx(true));
    }
    const interruptedCommand = this.waiting?.command;
    ++this.manualIntent;
    this.clearManualTimers();
    this.interruptWork();
    if (!emergency && !this.ownTxPossible) {
      if (this.current.manualTx.phase === 'checking' || this.current.manualTx.phase === 'starting') this.manualState('idle');
      this.schedulePoll();
      return Promise.resolve();
    }
    if (this.current.status !== 'ready' || !this.scheduler) {
      this.manualState('unknown', 'Nie można potwierdzić zakończenia TX bez połączenia CAT.');
      return Promise.reject(new Error(this.current.manualTx.error));
    }
    const epoch = this.current.epoch;
    const sequence = ++this.stopSequence;
    this.manualState('stopping');
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const validStop = () => sequence === this.stopSequence && this.active(epoch);
    const operation = (async () => {
      const scheduler = this.scheduler!;
      const receipt = await scheduler.submit({ bytes: encoder.encode('TX0;'), mode: 'ascii', priority: 'stop', epoch, canSubmit: validStop });
      if (receipt.stage !== 'submitted') throw new Error('Nie potwierdzono wysłania STOP do radia.');
      this.publish({ sent: this.current.sent + 1 });
      if (!validStop()) throw new InterruptedQuery('STOP należy do zakończonej sesji.');
      // CAT has no request IDs. Use a different response family from the
      // interrupted query; never let its delayed reply serve as the fence.
      if (interruptedCommand === 'ID;') {
        const marker = await this.query('EX033;', reply => reply.startsWith('EX033'), 'stop');
        decodeExReply(marker, 33);
      } else await this.observe('ID;', 'stop');
      await this.observe('TX;', 'stop');
      if (!validStop()) throw new InterruptedQuery('STOP należy do zakończonej sesji.');
      if (this.current.txOrigin?.value !== 'rx') throw new TxStillActive('Radio nadal nadaje. Sprawdź PTT na radiu; nowy ON jest zablokowany do świeżego RX.');
      this.ownTxPossible = false;
      this.manualState('idle');
      if(emergency&&this.sweepGrant?.stopUnknown&&this.sweepGrant.epoch===epoch)this.sweepGrant=undefined;
    })();
    const stopping = Promise.race([operation, new Promise<never>((_, reject) => { deadline = setTimeout(() => reject(new Error('STOP nie został potwierdzony w czasie. Przerwij TX na radiu.')), 2000); })])
      .catch(error => {
        ++this.stopSequence;
        this.waiting?.reject(new InterruptedQuery('Potwierdzanie STOP zakończone.'));
        this.manualState('unknown', this.message(error));
        if (!(error instanceof TxStillActive) && !this.faulting) void this.close('error', this.message(error));
        throw error;
      }).finally(() => {
        clearTimeout(deadline);
        if (this.stopPromise === stopping) this.stopPromise = null;
        this.schedulePoll();
      });
    this.stopPromise = stopping;
    return stopping;
  }
  private message(error: unknown): string {
    if (error instanceof CatDetectionError) {
      const name = error.cause instanceof Error ? error.cause.name : '';
      return error.message + (['NetworkError', 'NotFoundError', 'NotAllowedError', 'SecurityError', 'InvalidStateError', 'NotSupportedError', 'AbortError'].includes(name) ? ` (${name})` : '');
    }
    if (error instanceof SerialBrokerError) {
      const descriptions: Partial<Record<SerialBrokerError['code'], string>> = {
        'permission-denied': 'Nie wybrano portu CAT lub odmówiono dostępu. W Firefoksie zaakceptuj uprawnienie do portów szeregowych dla tej witryny.',
        'manual-port-cancelled': 'Port CAT pozostał zamknięty. Przeglądarka nie potwierdziła jego roli.',
        'gesture-required': 'Wybór portu wymaga kliknięcia przycisku połączenia.',
        'open-failed': 'Nie można otworzyć portu CAT. Sprawdź wybrany port Enhanced i ustawienia połączenia.',
        'busy': 'Port jest już otwarty lub trwa poprzednia operacja USB.',
        'close-unconfirmed': 'Port nie potwierdził zamknięcia. Zamknij kartę i sprawdź połączenie USB.'
      };
      const cause = error.cause;
      const name = cause && typeof cause === 'object' && 'name' in cause ? String(cause.name) : '';
      const knownNames = ['NetworkError', 'NotFoundError', 'NotAllowedError', 'SecurityError', 'InvalidStateError', 'NotSupportedError', 'AbortError'];
      const detail = knownNames.includes(name) ? ` (${name})` : '';
      return (descriptions[error.code] ?? 'Sesja portu CAT została przerwana. Połącz ponownie ręcznie.') + detail;
    }
    return error instanceof Error ? error.message : 'Błąd połączenia CAT.';
  }
  private fault(error: unknown): void {
    if (this.faulting) return;
    this.faulting = true;
    void (async () => {
      if (this.ownTxPossible) await this.stopManualTx().catch(() => undefined);
      if (this.nativeVoxOwned && this.current.status === 'ready') await this.stopNativeVox().catch(() => undefined);
      await this.close('error', this.message(error));
    })().finally(() => { this.faulting = false; }).catch(() => undefined);
  }
  async disconnect(): Promise<void> {
    this.detectionAbort?.abort();
    await this.stopManualTx().catch(() => undefined);
    if(this.nativeVoxOwned&&this.current.status==='ready')await this.stopNativeVox().catch(()=>undefined);
    return this.close('disconnected', '');
  }
  private close(status: 'disconnected' | 'error', error: string, retainLease = false): Promise<void> {
    ++this.revision;
    ++this.nativeVoxIntent;
    if(!this.nativeVoxOwned)this.nativeVoxArmPending=false;
    this.cancelMemoryRead();
    this.detectionAbort?.abort();
    ++this.manualIntent;
    ++this.workRevision;
    this.clearManualTimers();
    clearTimeout(this.pollTimer);
    this.publish({ status, error, connectionProgress: '', ...(this.nativeVoxOwned?{nativeVoxSession:{value:'stop-unconfirmed',epoch:this.current.epoch,at:Date.now()} as const}:{}), ...(this.pmsScanActive?{pmsScan:{value:'unknown',epoch:this.current.epoch,at:Date.now()} as const}:{}), manualTx: this.ownTxPossible || this.current.manualTx.phase === 'unknown' ? { phase: 'unknown', error: error || 'Zakończenie TX nie zostało potwierdzone.' } : { phase: 'idle', error: '' } });
    this.waiting?.reject(new Error('Połączenie CAT zakończone.'));
    this.binaryReply?.reject(new Error('Połączenie CAT zakończone.'));
    this.closingNow = true;
    this.scheduler?.invalidate();
    this.scheduler = null;
    if (this.closing) { this.closingNow = false; return this.closing; }
    const broker = this.broker;
    const closing = (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        // Detection owns the same captured port outside the broker's streams.
        // Its pending native open/cleanup must finish before the lease is freed.
        const detecting = this.detectionRun;
        const cleanup = (async () => {
          if (detecting) await detecting.catch(error => {
            if (error instanceof CatDetectionError && error.code === 'close-unconfirmed') {
              this.detectionCloseUnconfirmed = true;
              throw error;
            }
          });
          if (this.detectionCloseUnconfirmed) throw new CatDetectionError('close-unconfirmed');
          await broker?.disconnect();
        })();
        await Promise.race([cleanup, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Port nie potwierdził zamknięcia. Zamknij kartę i sprawdź USB.')), 2000); })]);
        if (this.broker === broker) this.broker = null;
        this.closeUnconfirmed = false;
      } catch (failure) { this.closeUnconfirmed = true; this.publish({ status: 'error', error: this.message(failure) }); }
        finally {
          clearTimeout(timer);
          if (!this.closeUnconfirmed && !retainLease) {
            this.releaseLease?.(); this.releaseLease = null;
            await this.leaseCompletion;
          }
          this.closingNow = false;
        }
    })();
    this.closing = closing;
    void closing.finally(() => { if (this.closing === closing) this.closing = null; });
    return closing;
  }
  dispose(): void { void this.disconnect(); }
}

function isTxKeyerControl(key: ControlKey): boolean {
  return key === 'cwSpeed' || key === 'cwKeyer' || key === 'cwBreakIn';
}
