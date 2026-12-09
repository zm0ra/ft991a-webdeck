export interface OpenProfile {
  id: string;
  baudRate: number;
  dataBits: 8;
  stopBits: 2;
  parity: 'none';
  flowControl: 'none' | 'hardware';
}

export interface SerialPortLike {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  open(options: Omit<OpenProfile, 'id'>): Promise<void>;
  close(): Promise<void>;
}

export interface BrokerOptions {
  epochPrefix?: string;
  serial: { requestPort(): Promise<SerialPortLike> };
  hasUserGesture(): boolean;
  isAcceptedProfile(profile: OpenProfile): boolean;
  onBytes?: (bytes: Uint8Array, epoch: string) => void;
  onInvalidated?: (epoch: string, reason: string) => void;
}

interface Session {
  port: SerialPortLike;
  epoch: string;
  reader: ReadableStreamDefaultReader<Uint8Array>;
  writer: WritableStreamDefaultWriter<Uint8Array>;
  writing: Promise<void> | null;
}

export class SerialBrokerError extends Error {
  constructor(readonly code: 'gesture-required' | 'busy' | 'permission-denied' | 'no-port' |
    'manual-port-cancelled' | 'profile-not-accepted' | 'open-failed' | 'stale-context' | 'write-failed' | 'close-unconfirmed', options?: ErrorOptions) {
    super(`Serial: ${code}`, options);
  }
}

/** Owns Window streams only. Construction and permission selection never open a port. */
export class WindowSerialBroker {
  private selected: SerialPortLike | null = null;
  private session: Session | null = null;
  private revision = 0;
  private generation = 0n;
  private choosing = false;
  private opening = false;
  private openingFinished: Promise<void> | null = null;
  private readonly epochPrefix: string | undefined;
  private closing: Promise<void> | null = null;

  constructor(private readonly options: BrokerOptions) { this.epochPrefix = options.epochPrefix; }

  get epoch(): string {
    const generation = this.generation.toString();
    return this.epochPrefix === undefined ? generation : `${this.epochPrefix}:${generation}`;
  }
  get state() { return { epoch: this.epoch, selected: this.selected !== null, connected: this.session !== null,
    pending: this.choosing || this.opening || this.closing !== null }; }

  async requestPort(): Promise<void> {
    if (!this.options.hasUserGesture()) throw new SerialBrokerError('gesture-required');
    if (this.choosing || this.opening || this.closing || this.session) throw new SerialBrokerError('busy');
    const revision = ++this.revision;
    this.choosing = true;
    try {
      const port = await this.options.serial.requestPort();
      if (revision !== this.revision) throw new SerialBrokerError('stale-context');
      this.selected = port;
    } catch (error) {
      if (error instanceof SerialBrokerError) throw error;
      throw new SerialBrokerError('permission-denied', { cause: error });
    } finally { this.choosing = false; }
  }

  async connect(profile: OpenProfile): Promise<string> {
    if (this.session || this.opening || this.choosing || this.closing) throw new SerialBrokerError('busy');
    let accepted = false;
    try { accepted = this.options.isAcceptedProfile(profile) === true; } catch { /* Unresolved profile stays locked. */ }
    if (!accepted || !profile.id || !Number.isSafeInteger(profile.baudRate) || profile.baudRate <= 0 ||
      profile.dataBits !== 8 || profile.stopBits !== 2 || profile.parity !== 'none' ||
      (profile.flowControl !== 'none' && profile.flowControl !== 'hardware')) {
      throw new SerialBrokerError('profile-not-accepted');
    }
    const port = this.selected;
    if (!port) throw new SerialBrokerError('no-port');
    const revision = ++this.revision;
    ++this.generation;
    const epoch = this.epoch;
    this.opening = true;
    let finishOpening!: () => void;
    let failOpening!: (error: Error) => void;
    const openingFinished = new Promise<void>((resolve, reject) => { finishOpening = resolve; failOpening = reject; });
    this.openingFinished = openingFinished;
    // Cleanup can fail even when no disconnect caller is waiting for it yet.
    void openingFinished.catch(() => undefined);
    let cleanupFailure: SerialBrokerError | null = null;
    let opened = false;
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    let writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
    try {
      const { id: _id, ...uart } = profile;
      await port.open(uart);
      opened = true;
      if (revision !== this.revision) throw new SerialBrokerError('stale-context');
      if (!port.readable || !port.writable) throw new SerialBrokerError('open-failed');
      reader = port.readable.getReader();
      writer = port.writable.getWriter();
      const session: Session = { port, epoch, reader, writer, writing: null };
      this.session = session;
      void this.read(session);
      return epoch;
    } catch (error) {
      let failed = false;
      let cause: unknown;
      try { reader?.releaseLock(); } catch (error) { failed = true; cause = error; }
      try { writer?.releaseLock(); } catch (error) { failed = true; cause = error; }
      if (opened) { try { await port.close(); } catch (error) { failed = true; cause = error; } }
      if (failed) {
        cleanupFailure = new SerialBrokerError('close-unconfirmed', { cause });
        throw cleanupFailure;
      }
      if (error instanceof SerialBrokerError) throw error;
      throw new SerialBrokerError('open-failed', { cause: error });
    } finally {
      this.opening = false;
      if (this.openingFinished === openingFinished) this.openingFinished = null;
      if (cleanupFailure) failOpening(cleanupFailure); else finishOpening();
    }
  }

  write(bytes: Uint8Array, epoch: string): Promise<void> {
    const session = this.session;
    if (!session || session.epoch !== epoch) return Promise.reject(new SerialBrokerError('stale-context'));
    if (session.writing) return Promise.reject(new SerialBrokerError('busy'));
    let writing: Promise<void>;
    try { writing = session.writer.write(bytes.slice()); }
    catch (error) { return Promise.reject(new SerialBrokerError('write-failed', { cause: error })); }
    const result = writing.then(() => {
      if (this.session !== session) throw new SerialBrokerError('stale-context');
    }, error => { throw new SerialBrokerError('write-failed', { cause: error }); });
    session.writing = result;
    void result.finally(() => { if (session.writing === result) session.writing = null; }).catch(() => undefined);
    return result;
  }

  disconnect(reason = 'explicit-disconnect'): Promise<void> {
    ++this.revision;
    const oldEpoch = this.epoch;
    ++this.generation;
    const session = this.session;
    this.session = null;
    this.selected = null;
    if (this.closing) return this.closing;
    // A cancelled open can still own a port that has not returned yet. Its
    // completion includes the captured-port cleanup in connect's catch block.
    const closing = session ? (async () => {
      let failed = false;
      let cause: unknown;
      // A detached/errored stream can reject cancellation. Still release captured
      // handles and attempt port.close, while preserving an unconfirmed result.
      try { await session.reader.cancel(); } catch (error) { failed = true; cause = error; }
      if (session.writing) await session.writing.catch(() => undefined);
      for (const cleanup of [
        () => session.reader.releaseLock(),
        () => session.writer.releaseLock(),
        () => session.port.close()
      ]) {
        try { await cleanup(); } catch (error) { failed = true; cause = error; }
      }
      if (failed) throw new SerialBrokerError('close-unconfirmed', { cause });
    })() : this.openingFinished;
    if (closing) {
      // Publish invalidation only after pinning ownership. A reporting callback
      // can re-enter disconnect and must await the same physical cleanup.
      this.closing = closing;
      void closing.finally(() => { if (this.closing === closing) this.closing = null; }).catch(() => undefined);
    }
    try { this.options.onInvalidated?.(oldEpoch, reason); } catch { /* Cleanup never waits for reporting. */ }
    return closing ?? Promise.resolve();
  }

  private async read(session: Session): Promise<void> {
    try {
      while (this.session === session) {
        const result = await session.reader.read();
        if (this.session !== session) return;
        if (result.done) { void this.disconnect('stream-ended').catch(() => undefined); return; }
        this.options.onBytes?.(result.value.slice(), session.epoch);
      }
    } catch {
      if (this.session === session) void this.disconnect('read-failed').catch(() => undefined);
    }
  }
}
