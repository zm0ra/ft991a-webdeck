import { describe, it, expect, vi, afterEach } from 'vitest';
import { CatScheduler, type CatSubmission } from '../../src/lib/cat/scheduler';

const bytes = (s: string) => new TextEncoder().encode(s);
const tick = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
const command = (s: string, extra: Partial<CatSubmission> = {}): CatSubmission => ({
  bytes: bytes(s), mode: 'ascii', epoch: '1', ...extra
});
function fixture() {
  const writes: string[] = [];
  let release!: () => void;
  const first = new Promise<void>(resolve => { release = resolve; });
  const invalidations: string[] = [];
  const scheduler = new CatScheduler({
    writer: { write: data => { writes.push(new TextDecoder().decode(data)); return writes.length === 1 ? first : Promise.resolve(); } },
    epoch: '1', timeoutMs: 100, maxQueuedCommands: 3, maxQueuedBytes: 32,
    onEpochInvalidated: epoch => { invalidations.push(epoch); }
  });
  return { scheduler, writes, release, invalidations };
}
afterEach(() => vi.useRealTimers());

describe('CAT scheduler boundary', () => {
  it('refuses a revoked intent before the actual fake writer', async () => {
    const writes: number[] = [];
    const scheduler = new CatScheduler({
      writer: { write: async bytes => { writes.push(bytes[0]); } },
      epoch: '1', timeoutMs: 100, maxQueuedCommands: 4, maxQueuedBytes: 64
    });
    const result = await scheduler.submit({
      bytes: new TextEncoder().encode('TX1;'), mode: 'ascii', epoch: '1', canSubmit: () => false
    });
    expect(writes).toHaveLength(0);
    expect(result.stage).toBe('refused-before-submit');
  });

  it('runs STOP after the in-flight write and before normal backlog', async () => {
    const f = fixture();
    const a = f.scheduler.submit(command('FA;'));
    const b = f.scheduler.submit(command('FB;'));
    const stop = f.scheduler.submit(command('TX0;', { priority: 'stop' }));
    expect(f.writes).toHaveLength(1);
    f.release(); await a; await stop; await b;
    expect(f.writes).toEqual(['FA;', 'TX0;', 'FB;']);
    expect((await a).stage).toBe('submitted');
    expect('confirmed' in await a).toBe(false);
  });

  it('rechecks a queued guard immediately before submission', async () => {
    const f = fixture();
    const a = f.scheduler.submit(command('FA;'));
    let allowed = true;
    const data = bytes('TX1;');
    const b = f.scheduler.submit({ bytes: data, mode: 'ascii', epoch: '1', canSubmit: () => allowed });
    data[0] = 88; allowed = false;
    f.release(); await a;
    expect((await b).stage).toBe('refused-before-submit');
    expect(f.writes).toHaveLength(1);
  });

  it('copies queued bytes instead of submitting later caller mutations', async () => {
    const f = fixture();
    const a = f.scheduler.submit(command('FA;'));
    const data = bytes('FB;');
    const b = f.scheduler.submit({ bytes: data, mode: 'ascii', epoch: '1' });
    data[0] = 84;
    f.release(); await a; await b;
    expect(f.writes).toHaveLength(2);
    expect(f.writes[1]).toBe('FB;');
  });

  it('bounds backlog count and rejects an epoch mismatch without a write', async () => {
    const f = fixture();
    const first = f.scheduler.submit(command('FA;'));
    const pending = [1, 2, 3].map(() => f.scheduler.submit(command('FB;')));
    expect((await f.scheduler.submit(command('MD;'))).reason).toBe('queue-full');
    expect((await f.scheduler.submit(command('TX1;', { epoch: '2' }))).reason).toBe('epoch-mismatch');
    expect(f.scheduler.state.queuedCommands).toBe(3);
    f.release(); await first; await Promise.all(pending);
  });

  it('bounds queued bytes independently of command count', async () => {
    const f = fixture(); const a = f.scheduler.submit(command('FA;'));
    const b = f.scheduler.submit(command('KM' + 'A'.repeat(27) + ';'));
    expect((await f.scheduler.submit(command('FB;'))).reason).toBe('queue-full');
    expect(f.scheduler.state.queuedBytes).toBe(30);
    f.release(); await a; await b;
  });

  it('timeout keeps the physical slot held and never submits a parallel STOP', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const a = f.scheduler.submit(command('TX1;'));
    const b = f.scheduler.submit(command('FB;'));
    await vi.advanceTimersByTimeAsync(101);
    expect((await a).stage).toBe('unknown');
    expect((await a).reason).toBe('write-timeout');
    expect((await b).stage).toBe('cancelled-before-submit');
    expect(f.scheduler.state.inFlight).toBe(true);
    expect((await f.scheduler.submit(command('TX0;', { priority: 'stop' }))).stage).toBe('cancelled-before-submit');
    expect(f.writes).toHaveLength(1);
    expect(f.invalidations).toEqual(['1']);
    f.release(); await tick();
    expect(f.scheduler.state.inFlight).toBe(false);
    expect((await a).stage).toBe('unknown');
  });

  it('writer rejection invalidates pending work and sanitizes raw errors', async () => {
    const scheduler = new CatScheduler({ writer: { write: async () => { throw new Error('private-path-token'); } },
      epoch: '1', timeoutMs: 100, maxQueuedCommands: 3, maxQueuedBytes: 32 });
    const a = scheduler.submit(command('TX1;'));
    const b = scheduler.submit(command('FB;'));
    expect((await a).reason).toBe('write-error');
    expect((await b).stage).toBe('cancelled-before-submit');
    expect(JSON.stringify(await a)).not.toContain('private-path-token');
  });

  it('does not inject ASCII STOP into an explicit clone transaction', async () => {
    const f = fixture();
    expect(f.scheduler.setMode('clone')).toBe(true);
    const clone = f.scheduler.submit({ bytes: Uint8Array.of(59, 0, 255), mode: 'clone', epoch: '1' });
    expect((await f.scheduler.submit(command('TX0;', { priority: 'stop' }))).reason).toBe('mode-mismatch');
    expect(f.scheduler.setMode('ascii')).toBe(false);
    f.release(); await clone; await tick();
    expect(f.scheduler.setMode('ascii')).toBe(true);
    expect(f.writes).toHaveLength(1);
  });

  it('explicit invalidation preserves ambiguity and cancels only unwritten work', async () => {
    const f = fixture();
    const a = f.scheduler.submit(command('TX1;'));
    const b = f.scheduler.submit(command('FB;'));
    f.scheduler.invalidate();
    expect((await a).stage).toBe('unknown');
    expect((await b).stage).toBe('cancelled-before-submit');
    f.release(); await tick();
    expect(f.writes).toHaveLength(1);
    expect((await a).stage).toBe('unknown');
  });
});


describe('CAT physical write pacing', () => {
  function pacedFixture() {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const writes: { command: string; at: number }[] = [];
    const scheduler = new CatScheduler({
      writer: { write: async data => { writes.push({ command: new TextDecoder().decode(data), at: performance.now() }); } },
      epoch: '1', timeoutMs: 100, maxQueuedCommands: 4, maxQueuedBytes: 64, minGapMs: 25
    });
    return { scheduler, writes };
  }

  it('keeps a 25 ms gap after completion before the next physical write', async () => {
    const f = pacedFixture();
    const first = f.scheduler.submit(command('FA;'));
    const second = f.scheduler.submit(command('FB;'));
    await first; await tick();
    await vi.advanceTimersByTimeAsync(24);
    expect(f.writes.map(x => x.command)).toEqual(['FA;']);
    await vi.advanceTimersByTimeAsync(1);
    expect((await second).stage).toBe('submitted');
    expect(f.writes[1].at - f.writes[0].at).toBe(25);
  });

  it('starts the gap when a slow write finishes rather than when it starts', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const writes: { command: string; at: number }[] = [];
    const scheduler = new CatScheduler({
      writer: { write: data => {
        writes.push({ command: new TextDecoder().decode(data), at: performance.now() });
        return writes.length === 1 ? held : Promise.resolve();
      } },
      epoch: '1', timeoutMs: 100, maxQueuedCommands: 4, maxQueuedBytes: 64, minGapMs: 25
    });
    const first = scheduler.submit(command('FA;'));
    const second = scheduler.submit(command('FB;'));
    await vi.advanceTimersByTimeAsync(40);
    expect(writes).toHaveLength(1);
    release(); await first; await tick();
    await vi.advanceTimersByTimeAsync(24);
    expect(writes).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect((await second).stage).toBe('submitted');
    expect(writes[1].at).toBe(65);
  });

  it.each([-1, NaN, Infinity])('refuses invalid minimum gap %s', minGapMs => {
    expect(() => new CatScheduler({
      writer: { write: async () => {} }, epoch: '1', timeoutMs: 100,
      maxQueuedCommands: 4, maxQueuedBytes: 64, minGapMs
    })).toThrow('Invalid CAT scheduler limits');
  });

  it('lets STOP jump normal backlog during the remaining gap without shortening it', async () => {
    const f = pacedFixture();
    await f.scheduler.submit(command('FA;')); await tick();
    const normal = f.scheduler.submit(command('FB;'));
    await vi.advanceTimersByTimeAsync(10);
    const stop = f.scheduler.submit(command('TX0;', { priority: 'stop' }));
    await vi.advanceTimersByTimeAsync(14);
    expect(f.writes.map(x => x.command)).toEqual(['FA;']);
    await vi.advanceTimersByTimeAsync(1);
    expect((await stop).stage).toBe('submitted');
    expect(f.writes.map(x => x.command)).toEqual(['FA;', 'TX0;']);
    expect(f.writes[1].at).toBe(25);
    await vi.advanceTimersByTimeAsync(25);
    expect((await normal).stage).toBe('submitted');
    expect(f.writes.map(x => x.command)).toEqual(['FA;', 'TX0;', 'FB;']);
    expect(f.writes[2].at).toBe(50);
  });

  it('checks an ON intent after the gap so a release prevents its physical write', async () => {
    const f = pacedFixture();
    await f.scheduler.submit(command('FA;')); await tick();
    let held = true;
    const guard = vi.fn(() => held);
    const on = f.scheduler.submit(command('TX1;', { canSubmit: guard }));
    await vi.advanceTimersByTimeAsync(10);
    held = false;
    expect(guard).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(15);
    expect(await on).toMatchObject({ stage: 'refused-before-submit', reason: 'guard-denied' });
    expect(f.writes.map(x => x.command)).toEqual(['FA;']);
    expect(guard).toHaveBeenCalledOnce();
  });

  it('clears a pending gap timer on invalidation and never writes its queued command', async () => {
    const f = pacedFixture();
    await f.scheduler.submit(command('FA;')); await tick();
    const next = f.scheduler.submit(command('FB;'));
    expect(vi.getTimerCount()).toBe(1);
    f.scheduler.invalidate();
    expect(await next).toMatchObject({ stage: 'cancelled-before-submit', reason: 'epoch-invalidated' });
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(f.writes.map(x => x.command)).toEqual(['FA;']);
  });
});
