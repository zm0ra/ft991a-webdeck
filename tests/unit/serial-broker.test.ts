import { describe, it, expect } from 'vitest';
import { WindowSerialBroker, type OpenProfile, type SerialPortLike } from '../../src/lib/serial/window-broker';
const profile: OpenProfile = { id: 'synthetic-accepted', baudRate: 38400, dataBits: 8, stopBits: 2, parity: 'none', flowControl: 'none' };
const tick = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
function fakePort() {
  let source!: ReadableStreamDefaultController<Uint8Array>;
  const calls = { open: 0, close: 0, write: 0, uart: null as unknown };
  let open = async () => {};
  let write = async () => {};
  let cancel = async () => {};
  let close = async () => {};
  const port: SerialPortLike = {
    readable: new ReadableStream<Uint8Array>({ start(c) { source = c; }, cancel: () => cancel() }),
    writable: new WritableStream<Uint8Array>({ write: async () => { calls.write++; await write(); } }),
    open: async options => { calls.open++; calls.uart = options; await open(); },
    close: async () => { calls.close++; await close(); }
  };
  return { port, calls, source, holdOpen: (f: () => Promise<void>) => { open = f; }, holdWrite: (f: () => Promise<void>) => { write = f; }, failCancel: () => { cancel = async () => { throw new Error('cancel failed'); }; }, failClose: (cause: unknown = new Error('close failed')) => { close = async () => { throw cause; }; }, holdCancel: (f: () => Promise<void>) => { cancel = f; } };
}
function setup(accepted = true, epochPrefix?: string) {
  const f = fakePort(); let gesture = true; let choices = 0;
  const received: { byte: number; epoch: string }[] = [];
  const broker = new WindowSerialBroker({ serial: { requestPort: async () => { choices++; return f.port; } },
    hasUserGesture: () => gesture, isAcceptedProfile: () => accepted, epochPrefix,
    onBytes: (data, epoch) => received.push({ byte: data[0], epoch }) });
  return { ...f, broker, received, choices: () => choices, noGesture: () => { gesture = false; } };
}

describe('Window serial broker', () => {
  it('constructs and chooses permission without opening or writing', async () => {
    const f = setup(); expect(f.choices()).toBe(0);
    await f.broker.requestPort();
    expect(f.choices()).toBe(1); expect(f.calls.open).toBe(0); expect(f.calls.write).toBe(0);
    await f.broker.disconnect();
  });
  it('refuses before port.open when the safe-open profile is not accepted', async () => {
    const f = setup(false); await f.broker.requestPort();
    await expect(f.broker.connect(profile)).rejects.toMatchObject({ code: 'profile-not-accepted' });
    expect(f.calls.open).toBe(0); expect(f.calls.write).toBe(0);
    await f.broker.disconnect();
  });
  it('does not ask permission without a current user gesture', async () => {
    const f = setup(); f.noGesture();
    await expect(f.broker.requestPort()).rejects.toMatchObject({ code: 'gesture-required' });
    expect(f.choices()).toBe(0);
  });
  it('opens only explicit UART and delivers bytes with its captured epoch', async () => {
    const f = setup(); await f.broker.requestPort(); const epoch = await f.broker.connect(profile);
    expect(f.calls.uart).toEqual({ baudRate: 38400, dataBits: 8, stopBits: 2, parity: 'none', flowControl: 'none' });
    f.source.enqueue(Uint8Array.of(70, 65, 59)); await tick();
    expect(f.received).toHaveLength(1); expect(f.received[0].epoch).toBe(epoch);
    await f.broker.disconnect(); expect(f.calls.close).toBe(1);
  });
  it('invalidates a held open before late completion can publish a session', async () => {
    const f = setup(); let release!: () => void;
    f.holdOpen(() => new Promise(resolve => { release = resolve; }));
    await f.broker.requestPort(); const opening = f.broker.connect(profile);
    const observed = opening.catch(error => error);
    let closed = false;
    const closing = f.broker.disconnect().then(() => { closed = true; });
    await tick();
    expect(closed).toBe(false); expect(f.calls.close).toBe(0);
    await expect(f.broker.requestPort()).rejects.toMatchObject({ code: 'busy' });
    release();
    expect((await observed).code).toBe('stale-context');
    await closing;
    expect(closed).toBe(true);
    expect(f.broker.state.connected).toBe(false); expect(f.calls.close).toBe(1);
  });
  it('waits for the actual old write before releasing its handles', async () => {
    const f = setup(); let release!: () => void;
    f.holdWrite(() => new Promise(resolve => { release = resolve; }));
    await f.broker.requestPort(); const epoch = await f.broker.connect(profile);
    const writing = f.broker.write(Uint8Array.of(70, 65, 59), epoch).catch(error => error);
    await tick(); const closing = f.broker.disconnect(); await tick();
    expect(f.calls.close).toBe(0);
    await expect(f.broker.requestPort()).rejects.toMatchObject({ code: 'busy' });
    release(); expect((await writing).code).toBe('stale-context'); await closing;
    expect(f.calls.close).toBe(1); expect(f.broker.state.connected).toBe(false);
  });
  it('rejects a second writer and an old epoch without duplicate bytes', async () => {
    const f = setup(); let release!: () => void;
    f.holdWrite(() => new Promise(resolve => { release = resolve; }));
    await f.broker.requestPort(); const epoch = await f.broker.connect(profile);
    const writing = f.broker.write(Uint8Array.of(70, 65, 59), epoch);
    await expect(f.broker.write(Uint8Array.of(84), epoch)).rejects.toMatchObject({ code: 'busy' });
    await expect(f.broker.write(Uint8Array.of(84), 'old')).rejects.toMatchObject({ code: 'stale-context' });
    await tick(); expect(f.calls.write).toBe(1);
    release(); await writing; await f.broker.disconnect();
  });
  it('sanitizes permission failure and never auto retries', async () => {
    let calls = 0;
    const b = new WindowSerialBroker({ serial: { requestPort: async () => { calls++; throw new Error('secret-device-path'); } },
      hasUserGesture: () => true, isAcceptedProfile: () => true });
    await expect(b.requestPort()).rejects.toThrow('Serial: permission-denied');
    expect(calls).toBe(1); expect(b.state.connected).toBe(false);
  });
  it('opens an accepted hardware-flow profile with the same explicit 8N2 framing', async () => {
    const f = setup();
    const hardware = { ...profile, flowControl: 'hardware' } as OpenProfile;
    await f.broker.requestPort();
    await f.broker.connect(hardware);
    expect(f.calls.uart).toEqual({ baudRate: 38400, dataBits: 8, stopBits: 2, parity: 'none', flowControl: 'hardware' });
    expect(f.calls.open).toBe(1);
    expect(f.calls.write).toBe(0);
    await f.broker.disconnect();
  });
  it('does not let hardware flow bypass the accepted-profile decision', async () => {
    const f = setup(false);
    await f.broker.requestPort();
    await expect(f.broker.connect({ ...profile, flowControl: 'hardware' } as OpenProfile)).rejects.toMatchObject({ code: 'profile-not-accepted' });
    expect(f.calls.open).toBe(0);
    await f.broker.disconnect();
  });
  it('refuses unknown or missing flow-control modes before opening', async () => {
    for (const flowControl of ['software', 'auto', '', null, undefined]) {
      const f = setup();
      await f.broker.requestPort();
      await expect(f.broker.connect({ ...profile, flowControl } as unknown as OpenProfile)).rejects.toMatchObject({ code: 'profile-not-accepted' });
      expect(f.calls.open).toBe(0);
      expect(f.calls.write).toBe(0);
      await f.broker.disconnect();
    }
  });
  it('cleans up an ended read stream without selecting or opening another port', async () => {
    const f = setup();
    await f.broker.requestPort();
    await f.broker.connect(profile);
    f.source.close();
    await tick();
    await f.broker.disconnect();
    expect(f.broker.state.connected).toBe(false);
    expect(f.port.readable?.locked).toBe(false);
    expect(f.port.writable?.locked).toBe(false);
    expect(f.calls.close).toBe(1);
    expect(f.calls.open).toBe(1);
    expect(f.choices()).toBe(1);
  });
  it('releases both stream locks and attempts close even when reader cancellation fails', async () => {
    const f = setup();
    f.failCancel();
    await f.broker.requestPort();
    await f.broker.connect(profile);
    await expect(f.broker.disconnect()).rejects.toMatchObject({ code: 'close-unconfirmed' });
    expect(f.broker.state.connected).toBe(false);
    expect(f.port.readable?.locked).toBe(false);
    expect(f.port.writable?.locked).toBe(false);
    expect(f.calls.close).toBe(1);
  });

  it('keeps default epochs compatible and isolates explicitly named connection instances', async () => {
    const plain = setup(); const a = setup(true, 'session-a'); const b = setup(true, 'session-b');
    expect(plain.broker.epoch).toBe('0');
    await plain.broker.requestPort(); expect(await plain.broker.connect(profile)).toBe('1');
    await a.broker.requestPort(); await b.broker.requestPort();
    expect(await a.broker.connect(profile)).toBe('session-a:1');
    expect(await b.broker.connect(profile)).toBe('session-b:1');
    expect(a.broker.epoch).not.toBe(b.broker.epoch);
    await plain.broker.disconnect(); await a.broker.disconnect(); await b.broker.disconnect();
  });
  it('rejects disconnect when a late-open port cannot confirm cleanup', async () => {
    const f = setup(); let release!: () => void;
    f.holdOpen(() => new Promise(resolve => { release = resolve; }));
    f.failClose();
    await f.broker.requestPort();
    const opening = f.broker.connect(profile).catch(error => error);
    const closing = f.broker.disconnect().catch(error => error);
    await tick();
    expect(f.calls.close).toBe(0);
    release();
    expect((await opening).code).toBe('close-unconfirmed');
    expect((await closing).code).toBe('close-unconfirmed');
    expect(f.calls.close).toBe(1);
    expect(f.broker.state.connected).toBe(false);
  });

  it('pins physical cleanup before an invalidation callback re-enters disconnect', async () => {
    const f = fakePort(); let release!: () => void;
    f.holdCancel(() => new Promise(resolve => { release = resolve; }));
    let nested: Promise<void> | undefined; let nestedClosed = false;
    const broker = new WindowSerialBroker({ serial: { requestPort: async () => f.port },
      hasUserGesture: () => true, isAcceptedProfile: () => true,
      onInvalidated: () => { nested ??= broker.disconnect().then(() => { nestedClosed = true; }); } });
    await broker.requestPort(); await broker.connect(profile);
    const closing = broker.disconnect();
    await tick();
    expect(nestedClosed).toBe(false); expect(f.calls.close).toBe(0);
    release(); await closing; await nested;
    expect(nestedClosed).toBe(true); expect(f.calls.close).toBe(1);
  });

  it('keeps a chooser DOMException as cause without replacing the broker message', async () => {
    const cause = new DOMException('No serial port was selected.', 'NotFoundError');
    let calls = 0;
    const broker = new WindowSerialBroker({ serial: { requestPort: async () => { calls++; throw cause; } },
      hasUserGesture: () => true, isAcceptedProfile: () => true });
    const failure = await broker.requestPort().catch(error => error);
    expect(failure.code).toBe('permission-denied');
    expect(failure.message).toBe('Serial: permission-denied');
    expect(failure.cause).toBe(cause);
    expect(failure.cause.name).toBe('NotFoundError');
    expect(calls).toBe(1);
  });
  it('preserves the actual port.open DOMException rather than guessing that it is busy', async () => {
    const f = setup();
    const cause = new DOMException('Failed to open serial port.', 'NetworkError');
    f.holdOpen(async () => { throw cause; });
    await f.broker.requestPort();
    const failure = await f.broker.connect(profile).catch(error => error);
    expect(failure.code).toBe('open-failed');
    expect(failure.cause).toBe(cause);
    expect(failure.cause.name).toBe('NetworkError');
    expect(f.calls.open).toBe(1); expect(f.calls.write).toBe(0);
  });
  it('preserves the underlying close DOMException on disconnect', async () => {
    const f = setup();
    const cause = new DOMException('Serial port disconnected during close.', 'NetworkError');
    f.failClose(cause);
    await f.broker.requestPort(); await f.broker.connect(profile);
    const failure = await f.broker.disconnect().catch(error => error);
    expect(failure.code).toBe('close-unconfirmed');
    expect(failure.cause).toBe(cause);
    expect(f.calls.close).toBe(1);
  });
  it('preserves a late-close cause for both pending connect and disconnect callers', async () => {
    const f = setup(); let release!: () => void;
    const cause = new DOMException('Serial port could not be closed.', 'InvalidStateError');
    f.holdOpen(() => new Promise(resolve => { release = resolve; }));
    f.failClose(cause);
    await f.broker.requestPort();
    const opening = f.broker.connect(profile).catch(error => error);
    const closing = f.broker.disconnect().catch(error => error);
    release();
    expect((await opening).cause).toBe(cause);
    expect((await closing).cause).toBe(cause);
    expect(f.calls.close).toBe(1);
  });

});
