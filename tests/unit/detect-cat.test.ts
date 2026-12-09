import { afterEach, describe, expect, it, vi } from 'vitest';
import { CatDetectionError, detectCatProfile, type CatCandidate } from '../../src/lib/serial/detect-cat';
import type { SerialPortLike, OpenProfile } from '../../src/lib/serial/window-broker';
const tick = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const deferred = () => { let resolve!: () => void; const promise = new Promise<void>(r => { resolve = r; }); return { promise, resolve }; };
function fakePort() {
  const events: string[] = [];
  const profiles: Omit<OpenProfile, 'id'>[] = [];
  const wires: string[] = [];
  let source!: ReadableStreamDefaultController<Uint8Array>;
  let current!: Omit<OpenProfile, 'id'>;
  let opened = false;
  let onOpen: (profile: Omit<OpenProfile, 'id'>) => Promise<void> = async () => {};
  let onWrite: (profile: Omit<OpenProfile, 'id'>) => Promise<void> = async () => {};
  let onClose = async () => {};
  const port: SerialPortLike = {
    readable: null, writable: null,
    async open(profile) {
      events.push('open'); profiles.push(profile);
      if (opened) throw new Error('Concurrent physical open');
      current = profile;
      await onOpen(profile);
      opened = true;
      port.readable = new ReadableStream({ start(controller) { source = controller; } });
      port.writable = new WritableStream({ async write(bytes) {
        events.push('write'); wires.push(new TextDecoder().decode(bytes)); await onWrite(current);
      } });
    },
    async close() {
      events.push('close');
      if (port.readable?.locked || port.writable?.locked) throw new Error('Close with stream lock');
      await onClose(); opened = false; port.readable = null; port.writable = null;
    }
  };
  const send = (...chunks: string[]) => { for (const chunk of chunks) source.enqueue(new TextEncoder().encode(chunk)); };
  return { port, events, profiles, wires, send, failRead: (error: unknown) => source.error(error),
    openWith: (fn: typeof onOpen) => { onOpen = fn; }, writeWith: (fn: typeof onWrite) => { onWrite = fn; }, closeWith: (fn: typeof onClose) => { onClose = fn; } };
}
afterEach(() => vi.useRealTimers());

describe('single selected Enhanced CAT profile detection', () => {
  it('accepts fragmented exact FT-991A ID at owner-supplied 38400/none and closes before returning', async () => {
    const f = fakePort(); f.writeWith(async () => f.send('I', 'D0', '67', '0;'));
    const seen: CatCandidate[] = [];
    expect(await detectCatProfile(f.port, { onAttempt: profile => seen.push(profile) })).toEqual({ baudRate: 38400, flowControl: 'none' });
    expect(seen).toHaveLength(1);
    expect(f.profiles).toEqual([{ baudRate: 38400, flowControl: 'none', dataBits: 8, stopBits: 2, parity: 'none' }]);
    expect(f.wires).toEqual(['ID;']);
    expect(f.port.readable).toBeNull(); expect(f.port.writable).toBeNull();
    expect(f.events).toEqual(['open', 'write', 'close']);
  });

  it('tries the next baud only after the previous timed-out stream and writer are closed', async () => {
    vi.useFakeTimers();
    const f = fakePort(); f.writeWith(async profile => { if (profile.baudRate === 19200) f.send('ID0670;'); });
    const result = detectCatProfile(f.port, { timeoutMs: 10 });
    await vi.advanceTimersByTimeAsync(11);
    expect(await result).toEqual({ baudRate: 19200, flowControl: 'none' });
    expect(f.events).toEqual(['open', 'write', 'close', 'open', 'write', 'close']);
    expect(f.wires).toEqual(['ID;', 'ID;']);
  });

  it('exhausts no-flow rates before trying hardware flow and never calls signal setters', async () => {
    vi.useFakeTimers();
    const f = fakePort(); f.writeWith(async profile => { if (profile.flowControl === 'hardware') f.send('ID0670;'); });
    const result = detectCatProfile(f.port, { timeoutMs: 10 });
    await vi.runAllTimersAsync();
    expect(await result).toEqual({ baudRate: 38400, flowControl: 'hardware' });
    expect(f.profiles.map(x => [x.baudRate, x.flowControl])).toEqual([[38400, 'none'], [19200, 'none'], [9600, 'none'], [4800, 'none'], [38400, 'hardware']]);
    expect(f.wires.every(x => x === 'ID;')).toBe(true);
  });

  it('stops on a different well-framed radio instead of probing it further', async () => {
    const f = fakePort(); f.writeWith(async () => f.send('ID0570;'));
    await expect(detectCatProfile(f.port)).rejects.toMatchObject({ code: 'wrong-model' });
    expect(f.events).toEqual(['open', 'write', 'close']);
  });

  it('does not accept an embedded ID or query echo and bounds garbage without sending any setter', async () => {
    vi.useFakeTimers();
    const f = fakePort(); f.writeWith(async () => f.send('ID;', 'garbageID0670;'));
    const result = detectCatProfile(f.port, { timeoutMs: 10 }).catch(error => error);
    await vi.runAllTimersAsync();
    expect(await result).toMatchObject({ code: 'not-found' });
    expect(f.profiles).toHaveLength(8);
    expect(f.wires).toEqual(Array(8).fill('ID;'));
    const bounded = fakePort(); bounded.writeWith(async () => bounded.send('x'.repeat(65)));
    await expect(detectCatProfile(bounded.port)).rejects.toMatchObject({ code: 'not-found' });
    expect(bounded.profiles).toHaveLength(8);
  });

  it('keeps ownership during an aborted pending open and closes its late successful result', async () => {
    const f = fakePort(); const hold = deferred(); f.openWith(async () => hold.promise);
    const abort = new AbortController(); let settled = false;
    const result = detectCatProfile(f.port, { signal: abort.signal }).catch(error => { settled = true; return error; });
    await tick(); abort.abort(); await tick();
    expect(settled).toBe(false); expect(f.events).toEqual(['open']);
    await expect(detectCatProfile(f.port)).rejects.toMatchObject({ code: 'busy' });
    hold.resolve(); expect(await result).toMatchObject({ code: 'aborted' });
    expect(f.events).toEqual(['open', 'close']); expect(f.wires).toEqual([]);
  });

  it('stops all candidates after a deadline hits pending open, while awaiting physical cleanup', async () => {
    vi.useFakeTimers();
    const f = fakePort(); const hold = deferred(); f.openWith(async () => hold.promise);
    let settled = false;
    const result = detectCatProfile(f.port, { timeoutMs: 10 }).catch(error => { settled = true; return error; });
    await vi.advanceTimersByTimeAsync(11);
    expect(settled).toBe(false); expect(f.profiles).toHaveLength(1);
    hold.resolve(); expect(await result).toMatchObject({ code: 'timeout', fatal: true });
    expect(f.events).toEqual(['open', 'close']);
  });

  it('does not release a pending writer on abort or start a new attempt under it', async () => {
    const f = fakePort(); const hold = deferred(); f.writeWith(async () => hold.promise);
    const abort = new AbortController(); let settled = false;
    const result = detectCatProfile(f.port, { signal: abort.signal }).catch(error => { settled = true; return error; });
    await tick(); abort.abort(); await tick();
    expect(settled).toBe(false); expect(f.events).toEqual(['open', 'write']);
    await expect(detectCatProfile(f.port)).rejects.toMatchObject({ code: 'busy' });
    hold.resolve(); expect(await result).toMatchObject({ code: 'aborted' });
    expect(f.events).toEqual(['open', 'write', 'close']);
  });

  it('cancels a pending read, closes once, and releases the lease only after cleanup', async () => {
    const f = fakePort(); const abort = new AbortController();
    const result = detectCatProfile(f.port, { signal: abort.signal }).catch(error => error);
    await tick(); await tick(); expect(f.wires).toEqual(['ID;']);
    abort.abort(); expect(await result).toMatchObject({ code: 'aborted' });
    expect(f.events).toEqual(['open', 'write', 'close']);
    f.writeWith(async () => f.send('ID0670;'));
    expect(await detectCatProfile(f.port)).toEqual({ baudRate: 38400, flowControl: 'none' });
  });

  it('never advances to another candidate after failed cleanup of a bad response', async () => {
    const f = fakePort(); const cause = new Error('close after bad baud');
    f.writeWith(async () => f.send('x'.repeat(65))); f.closeWith(async () => { throw cause; });
    await expect(detectCatProfile(f.port)).rejects.toMatchObject({ code: 'close-unconfirmed', cause });
    expect(f.events).toEqual(['open', 'write', 'close']); expect(f.profiles).toHaveLength(1);
  });

  it('retains an unconfirmed-close lock and the original close cause', async () => {
    const f = fakePort(); const cause = new Error('close sentinel');
    f.writeWith(async () => f.send('ID0670;')); f.closeWith(async () => { throw cause; });
    const failure = await detectCatProfile(f.port).catch(error => error);
    expect(failure).toBeInstanceOf(CatDetectionError);
    expect(failure.code).toBe('close-unconfirmed'); expect(failure.cause).toBe(cause);
    await expect(detectCatProfile(f.port)).rejects.toMatchObject({ code: 'busy' });
    expect(f.profiles).toHaveLength(1);
    expect(f.port.readable?.locked).toBe(false); expect(f.port.writable?.locked).toBe(false);
  });

  it('honors abort during pending close and does not return a discovered profile', async () => {
    const f = fakePort(); const hold = deferred(); f.writeWith(async () => f.send('ID0670;')); f.closeWith(async () => hold.promise);
    const abort = new AbortController();
    const result = detectCatProfile(f.port, { signal: abort.signal }).catch(error => error);
    await tick(); await tick(); expect(f.events).toContain('close'); abort.abort();
    await expect(detectCatProfile(f.port)).rejects.toMatchObject({ code: 'busy' });
    hold.resolve(); expect(await result).toMatchObject({ code: 'aborted' });
    expect(f.port.readable).toBeNull(); expect(f.profiles).toHaveLength(1);
  });

  it('can try the next rate after a framing-error stream is unlocked and physical close succeeds', async () => {
    const f = fakePort(); f.writeWith(async profile => {
      if (profile.baudRate === 38400) f.failRead(new DOMException('UART framing error', 'NetworkError'));
      else f.send('ID0670;');
    });
    expect(await detectCatProfile(f.port)).toEqual({ baudRate: 19200, flowControl: 'none' });
    expect(f.events).toEqual(['open', 'write', 'close', 'open', 'write', 'close']);
    expect(f.port.readable).toBeNull();
  });

  it('fails fast for unavailable native ports and preserves the original open error', async () => {
    const f = fakePort(); const cause = new DOMException('private OS message', 'NetworkError');
    f.openWith(async () => { throw cause; });
    const failure = await detectCatProfile(f.port).catch(error => error);
    expect(failure.code).toBe('unavailable'); expect(failure.cause).toBe(cause);
    expect(failure.message).not.toContain('private OS message');
    expect(f.profiles).toHaveLength(1); expect(f.wires).toEqual([]);
  });

  it('retains the first original cause if every rate fails before open', async () => {
    const f = fakePort(); const cause = new Error('first open sentinel');
    f.openWith(async () => { throw f.profiles.length === 1 ? cause : new Error('later failure'); });
    const failure = await detectCatProfile(f.port).catch(error => error);
    expect(failure.code).toBe('open-failed'); expect(failure.cause).toBe(cause);
    expect(f.profiles).toHaveLength(8); expect(f.wires).toEqual([]);
  });

  it('refuses pre-aborted requests, invalid deadlines and already-open streams before any probe', async () => {
    const f = fakePort(); const abort = new AbortController(); abort.abort();
    await expect(detectCatProfile(f.port, { signal: abort.signal })).rejects.toMatchObject({ code: 'aborted' });
    for (const timeoutMs of [0, -1, NaN, Infinity, 1.5, 10001]) await expect(detectCatProfile(f.port, { timeoutMs })).rejects.toMatchObject({ code: 'invalid-options' });
    f.port.readable = new ReadableStream();
    await expect(detectCatProfile(f.port)).rejects.toMatchObject({ code: 'busy' });
    expect(f.events).toEqual([]);
  });
});
