import { CatScheduler } from '../../src/lib/cat/scheduler';
import { describe, expect, it } from 'vitest';
import { TxMachine, type RadioReadRequest, type TxCommand, type TxEffects, type Submission } from '../../src/lib/safety/tx-machine';
import { TX_PATHS, type StationBinding, type TxProfile, type TxPath, type RadioObservation } from '../../src/lib/safety/tx-profile';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

const binding: StationBinding = {
  model: 'FT-991A', firmware: 'synthetic-fw', os: 'synthetic-os',
  browser: 'synthetic-browser', usbMapping: 'synthetic-usb', catProfile: 'synthetic-cat'
};

function acceptedProfile(): TxProfile {
  return {
    binding: { ...binding }, status: 'accepted', maxObservationAgeMs: 100,
    paths: Object.fromEntries(TX_PATHS.map((path) => [path, {
      status: 'accepted', noRekey: 'pass', cutoffMs: 1000, evidenceHash: 'synthetic-evidence-only',
      audio: path === 'voice' ? 'voice' : ['aprs', 'sstv'].includes(path) ? 'generator' : 'none',
      swrPolicy: 'not-required', allowedModes: ['USB'], txRangesHz: [[7_000_000, 7_200_000]], maxPowerW: 5
    }]))
  };
}

function fixture() {
  let now = 1000;
  const sent: TxCommand[] = [];
  const gate: { open: boolean; generation: string | null }[] = [];
  let radio = { ptt: false as boolean | null, vox: false as boolean | null, effectiveTxHz: 7_100_000 as number | null, mode: 'USB' as string | null, powerW: 5 as number | null };
  let readHook: ((request: RadioReadRequest) => Promise<RadioObservation | null>) | null = null;
  let submitHook: ((command: TxCommand, canSubmit: () => boolean) => Promise<Submission>) | null = null;
  const observation = (request: RadioReadRequest): RadioObservation => ({ ...radio, ...request, receivedAtMs: now });
  const effects: TxEffects = {
    readRadio: async (request) => readHook ? readHook(request) : observation(request),
    submit: async (command, canSubmit) => {
      if (submitHook) return submitHook(command, canSubmit);
      if (!canSubmit()) return { stage: 'cancelled-before-submit' };
      sent.push(command);
      return { stage: 'submitted' };
    },
    gate: (open, target) => { gate.push({ open, generation: target?.generation ?? null }); }
  };
  const machine = new TxMachine({ effects, now: () => now });
  const connect = () => {
    machine.connect('epoch-a', binding, true);
    machine.setProfile(acceptedProfile(), { origin: 'operator-confirmed', epoch: 'epoch-a' });
    machine.setAudio({ microphone: true, txOutput: true, generator: true });
    machine.observeRadio(observation({ epoch: 'epoch-a', queryId: 'initial' }));
  };
  return {
    machine, sent, gate, observation, connect,
    tick: (ms: number) => { now += ms; },
    radio: (patch: Partial<typeof radio>) => { radio = { ...radio, ...patch }; },
    read: (hook: typeof readHook) => { readHook = hook; },
    submit: (hook: typeof submitHook) => { submitHook = hook; }
  };
}


describe('TX admission contract', () => {

  it('actual scheduler cancels queued ON at its writer after local STOP', async () => {
    const f = fixture(); f.connect(); const hold = deferred<void>(); const queued = deferred<void>(); const trace: string[] = [];
    const scheduler = new CatScheduler({ epoch: 'epoch-a', timeoutMs: 1000, maxQueuedCommands: 8, maxQueuedBytes: 256,
      writer: { write: async (bytes) => { trace.push(new TextDecoder().decode(bytes)); if (trace.length === 1) await hold.promise; } } });
    const occupied = scheduler.submit({ bytes: new TextEncoder().encode('FA;'), mode: 'ascii', epoch: 'epoch-a' });
    f.submit(async (command, current) => {
      const result = scheduler.submit({ bytes: new TextEncoder().encode(command.kind === 'on' ? 'TX1;' : 'TX0;'), mode: 'ascii', epoch: command.epoch, priority: command.kind === 'off' ? 'stop' : 'normal', canSubmit: current });
      queued.resolve(); return result;
    });
    const on = f.machine.requestOn('silent'); await queued.promise;
    await f.machine.stop(); hold.resolve(); await occupied;
    expect((await on).status).toBe('cancelled'); expect(trace).toEqual(['FA;']);
    expect(f.machine.snapshot().gateOpen).toBe(false);
  });

  it('actual scheduler drains admitted ON before STOP and prioritizes STOP over other queued CAT', async () => {
    const f = fixture(); f.connect(); const hold = deferred<void>(); const entered = deferred<void>(); const offQueued = deferred<void>(); const trace: string[] = [];
    const scheduler = new CatScheduler({ epoch: 'epoch-a', timeoutMs: 1000, maxQueuedCommands: 8, maxQueuedBytes: 256,
      writer: { write: async (bytes) => { const text = new TextDecoder().decode(bytes); trace.push(text); if (text === 'TX1;') { entered.resolve(); await hold.promise; } } } });
    f.submit(async (command, current) => {
      const result = scheduler.submit({ bytes: new TextEncoder().encode(command.kind === 'on' ? 'TX1;' : 'TX0;'), mode: 'ascii', epoch: command.epoch, priority: command.kind === 'off' ? 'stop' : 'normal', canSubmit: current });
      if (command.kind === 'off') offQueued.resolve(); return result;
    });
    const on = f.machine.requestOn('silent'); await entered.promise;
    const normal = scheduler.submit({ bytes: new TextEncoder().encode('MD0;'), mode: 'ascii', epoch: 'epoch-a' });
    const stop = f.machine.stop(); await offQueued.promise;
    expect(trace).toEqual(['TX1;']); expect(f.machine.snapshot().intent).toBeNull();
    hold.resolve(); expect((await on).status).toBe('cancelled');
    expect((await stop).status).toBe('rx-reported'); await normal;
    expect(trace).toEqual(['TX1;', 'TX0;', 'MD0;']); expect(f.machine.snapshot().gateOpen).toBe(false);
  });

  it.each(['voice', 'aprs', 'sstv'] as const)('requires the audio roles for %s', async (path) => {
    const f = fixture(); f.connect();
    f.machine.setAudio({ microphone: false, txOutput: false, generator: false });
    expect((await f.machine.requestOn(path)).status).toBe('denied'); expect(f.sent).toEqual([]);
  });

  it.each(['silent', 'mox', 'cw', 'tune'] as const)('does not impose microphone/audio graph on accepted %s', async (path) => {
    const f = fixture(); f.connect();
    f.machine.setAudio({ microphone: false, txOutput: false, generator: false });
    expect((await f.machine.requestOn(path)).status).toBe('submitted');
    expect(f.sent.map((c) => c.kind)).toEqual(['on']);
  });

  it.each(['profile', 'radio', 'stop', 'audio'] as const)('profile_and_fresh_state_are_checked_after_every_await: %s', async (change) => {
    const f = fixture(); f.connect(); const pending = deferred<RadioObservation | null>(); let query!: RadioReadRequest;
    f.read(async (q) => { query = q; return pending.promise; });
    const on = f.machine.requestOn('voice');
    if (change === 'profile') f.machine.setProfile(null);
    if (change === 'radio') { f.radio({ effectiveTxHz: 7_150_000 }); f.machine.observeRadio(f.observation({ epoch: 'epoch-a', queryId: 'changed' })); }
    if (change === 'stop') await f.machine.stop();
    if (change === 'audio') f.machine.setAudio({ microphone: false, txOutput: false, generator: false });
    pending.resolve(f.observation(query)); await on;
    expect(f.sent).toEqual([]); expect(f.machine.snapshot().gateOpen).toBe(false);
  });

  it.each([
    ['stale', { receivedAtMs: 899 }], ['future', { receivedAtMs: 1002 }],
    ['unknown RX', { ptt: null }], ['wrong epoch', { epoch: 'old' }],
    ['missing frequency', { effectiveTxHz: null }], ['outside range', { effectiveTxHz: 145_000_000 }],
    ['unknown power', { powerW: null }], ['excess power', { powerW: 6 }], ['wrong mode', { mode: 'FM' }]
  ] as const)('rejects %s observation', async (_name, patch) => {
    const f = fixture(); f.connect(); f.tick(1);
    f.read(async (query) => ({ ...f.observation(query), ...patch }));
    expect((await f.machine.requestOn('silent')).status).toBe('denied'); expect(f.sent).toEqual([]);
  });

  it('requires current local port ownership and matching profile binding', async () => {
    const f = fixture(); f.machine.connect('epoch-a', binding, false);
    f.machine.setProfile(acceptedProfile(), { origin: 'operator-confirmed', epoch: 'epoch-a' });
    f.machine.observeRadio(f.observation({ epoch: 'epoch-a', queryId: 'initial' }));
    expect((await f.machine.requestOn('silent')).status).toBe('denied');
    const g = fixture(); g.connect(); const p = acceptedProfile(); p.binding.usbMapping = 'different';
    expect(g.machine.setProfile(p, { origin: 'operator-confirmed', epoch: 'epoch-a' })).toBe(false);
    expect((await g.machine.requestOn('silent')).status).toBe('denied'); expect(g.sent).toEqual([]);
  });

  it('does not admit a path whose cutoff, no-rekey or SWR policy is unresolved', async () => {
    for (const patch of [{ cutoffMs: null }, { noRekey: 'not_performed' }, { swrPolicy: 'pending' }, { evidenceHash: '' }]) {
      const f = fixture(); f.connect(); const p = acceptedProfile(); Object.assign(p.paths.silent!, patch);
      f.machine.setProfile(p, { origin: 'operator-confirmed', epoch: 'epoch-a' });
      expect((await f.machine.requestOn('silent')).status).toBe('denied'); expect(f.sent).toEqual([]);
    }
  });
});
