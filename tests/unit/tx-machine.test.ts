import { describe, expect, it } from 'vitest';
import { TxMachine, type RadioReadRequest, type TxCommand, type TxEffects, type Submission } from '../../src/lib/safety/tx-machine';
import { TX_PATHS, type StationBinding, type TxProfile, type TxPath, type RadioObservation } from '../../src/lib/safety/tx-profile';

export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

export const binding: StationBinding = {
  model: 'FT-991A', firmware: 'synthetic-fw', os: 'synthetic-os',
  browser: 'synthetic-browser', usbMapping: 'synthetic-usb', catProfile: 'synthetic-cat'
};

export function acceptedProfile(): TxProfile {
  return {
    binding: { ...binding }, status: 'accepted', maxObservationAgeMs: 100,
    paths: Object.fromEntries(TX_PATHS.map((path) => [path, {
      status: 'accepted', noRekey: 'pass', cutoffMs: 1000, evidenceHash: 'synthetic-evidence-only',
      audio: path === 'voice' ? 'voice' : ['aprs', 'sstv'].includes(path) ? 'generator' : 'none',
      swrPolicy: 'not-required', allowedModes: ['USB'], txRangesHz: [[7_000_000, 7_200_000]], maxPowerW: 5
    }]))
  };
}

export function fixture() {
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

// The initial tests drive actual domain behavior through the effects boundary.
describe('TX intent and STOP', () => {
  it('starts disconnected and cannot inherit authority from a profile JSON', async () => {
    const f = fixture();
    expect(f.machine.snapshot().phase).toBe('disconnected');
    f.machine.connect('epoch-a', binding, true);
    expect(f.machine.setProfile(acceptedProfile())).toBe(false);
    f.machine.observeRadio(f.observation({ epoch: 'epoch-a', queryId: 'initial' }));
    expect((await f.machine.requestOn('silent')).status).toBe('denied');
    expect(f.sent).toEqual([]);
  });

  it('submission does not become observed TX until a matching radio observation', async () => {
    const f = fixture(); f.connect();
    expect((await f.machine.requestOn('silent')).status).toBe('submitted');
    expect(f.machine.snapshot().phase).toBe('tx-requested');
    expect(f.machine.snapshot().observed?.ptt).toBe(false);
    f.radio({ ptt: true }); f.tick(1);
    f.machine.observeRadio(f.observation({ epoch: 'epoch-a', queryId: 'poll' }));
    expect(f.machine.snapshot().phase).toBe('tx-observed');
  });

  it('stop invalidates pending intent and closes the gate before a held RX query finishes', async () => {
    const f = fixture(); f.connect();
    const read = deferred<RadioObservation | null>();
    let request!: RadioReadRequest;
    f.read(async (q) => { request = q; return read.promise; });
    const on = f.machine.requestOn('voice');
    expect(f.machine.snapshot().phase).toBe('arming');
    const stop = f.machine.stop();
    expect(f.machine.snapshot().intent).toBeNull();
    expect(f.machine.snapshot().gateOpen).toBe(false);
    expect(f.gate.at(-1)?.open).toBe(false);
    read.resolve(f.observation(request));
    expect((await on).status).toBe('cancelled');
    await stop;
    expect(f.sent).toEqual([]);
  });

  it('off_write_success_cannot_clear_unconfirmed_stop', async () => {
    const f = fixture(); f.connect(); await f.machine.requestOn('silent');
    f.read(async () => null);
    expect((await f.machine.stop()).status).toBe('stop-unconfirmed');
    expect(f.sent.map((c) => c.kind)).toEqual(['on', 'off']);
    expect(f.machine.snapshot().stopUnconfirmed).toBe(true);
    f.read(null); f.machine.observeRadio(f.observation({ epoch: 'epoch-a', queryId: 'later-poll' }));
    expect((await f.machine.requestOn('silent')).status).toBe('denied');
    expect((await f.machine.stop()).status).toBe('rx-reported');
    expect(f.machine.snapshot().stopUnconfirmed).toBe(false);
    expect(f.machine.snapshot().intent).toBeNull();
    expect(f.sent.filter((c) => c.kind === 'on')).toHaveLength(1);
  });

  it.each([true, null])('requires post-OFF VX OFF as well as RX, VX=%s', async (vox) => {
    const f = fixture(); f.connect(); await f.machine.requestOn('silent');
    f.radio({ vox });
    expect((await f.machine.stop()).status).toBe('stop-unconfirmed');
    expect(f.machine.canRetune().allowed).toBe(false);
  });

  it('a queued ON rechecks cancellation at the actual writer boundary', async () => {
    const f = fixture(); f.connect();
    const held = deferred<void>(); const reached = deferred<void>();
    f.submit(async (command, canSubmit) => {
      reached.resolve(); await held.promise;
      if (!canSubmit()) return { stage: 'cancelled-before-submit' };
      f.sent.push(command); return { stage: 'submitted' };
    });
    const on = f.machine.requestOn('voice'); await reached.promise;
    await f.machine.stop();
    held.resolve(); await on;
    expect(f.sent).toEqual([]);
    expect(f.machine.snapshot().gateOpen).toBe(false);
  });

  it('does not release STOP while an admitted ON write is still unresolved', async () => {
    const f = fixture(); f.connect();
    const onReply = deferred<Submission>(); const entered = deferred<void>();
    f.submit(async (command, canSubmit) => {
      if (!canSubmit()) return { stage: 'cancelled-before-submit' };
      f.sent.push(command);
      if (command.kind === 'on') { entered.resolve(); return onReply.promise; }
      return { stage: 'submitted' };
    });
    const on = f.machine.requestOn('silent'); await entered.promise;
    const stop = f.machine.stop();
    await Promise.resolve(); await Promise.resolve();
    expect((await f.machine.requestOn('silent')).status).toBe('denied');
    expect(f.machine.snapshot().intent).toBeNull();
    onReply.resolve({ stage: 'submitted' }); await on;
    expect((await stop).status).toBe('rx-reported');
  });

  it('late_old_completion_cannot_mutate_or_stop_new_generation', async () => {
    const f = fixture(); f.connect(); await f.machine.requestOn('voice');
    const old = f.machine.snapshot().ownedTarget!;
    await f.machine.stop(); await f.machine.requestOn('voice');
    const next = f.machine.snapshot().ownedTarget!; const count = f.sent.length;
    expect(next.generation).not.toBe(old.generation);
    expect((await f.machine.stop(old)).status).toBe('cancelled');
    expect(f.machine.snapshot().ownedTarget).toEqual(next);
    expect(f.machine.snapshot().gateOpen).toBe(true);
    expect(f.sent).toHaveLength(count);
  });

  it('unknown ON compensates once but stays sticky until an explicit STOP', async () => {
    const f = fixture(); f.connect();
    f.submit(async (command, canSubmit) => {
      if (!canSubmit()) return { stage: 'cancelled-before-submit' };
      f.sent.push(command);
      return { stage: command.kind === 'on' ? 'unknown' : 'submitted' };
    });
    expect((await f.machine.requestOn('silent')).status).toBe('stop-unconfirmed');
    expect(f.sent.map((c) => c.kind)).toEqual(['on', 'off']);
    expect(f.machine.snapshot().gateOpen).toBe(false);
    expect((await f.machine.requestOn('silent')).status).toBe('denied');
    expect((await f.machine.stop()).status).toBe('rx-reported');
    expect(f.sent.map((c) => c.kind)).toEqual(['on', 'off', 'off']);
  });

  it.each(['cancelled-before-submit', 'refused-before-submit'] as const)('proven %s does not create unknown ON or compensating writes', async (stage) => {
    const f = fixture(); f.connect(); f.submit(async () => ({ stage }));
    expect((await f.machine.requestOn('silent')).status).toBe(stage === 'cancelled-before-submit' ? 'cancelled' : 'denied');
    expect(f.sent).toEqual([]); expect(f.machine.snapshot().stopUnconfirmed).toBe(false);
  });

  it.each(TX_PATHS)('inhibit covers own %s and clear does not replay it', async (path) => {
    const f = fixture(); f.connect(); await f.machine.requestOn(path);
    await f.machine.setInhibit(true);
    expect(f.machine.snapshot().intent).toBeNull(); expect(f.machine.snapshot().gateOpen).toBe(false);
    expect((await f.machine.requestOn(path)).status).toBe('denied');
    const count = f.sent.length; await f.machine.setInhibit(false);
    expect(f.sent).toHaveLength(count); expect(f.machine.snapshot().intent).toBeNull();
  });

  it('armed native VOX in RX blocks retune until explicit disarm readback', async () => {
    const f = fixture(); f.connect(); await f.machine.requestOn('vox');
    f.radio({ vox: true, ptt: false }); f.tick(1);
    f.machine.observeRadio(f.observation({ epoch: 'epoch-a', queryId: 'vox-poll' }));
    expect(f.machine.snapshot().voxPhase).toBe('armed-rx');
    expect(f.machine.canRetune().allowed).toBe(false);
    expect((await f.machine.stop()).status).toBe('stop-unconfirmed');
    f.radio({ vox: false }); f.tick(1); await f.machine.stop();
    expect(f.machine.canRetune().allowed).toBe(true);
  });

  it('retune is blocked while an ON is pending, even before the radio reports TX', async () => {
    const f = fixture(); f.connect(); const held = deferred<RadioObservation | null>(); let query!: RadioReadRequest;
    f.read(async (q) => { query = q; return held.promise; });
    const on = f.machine.requestOn('silent');
    expect(f.machine.canRetune().allowed).toBe(false);
    held.resolve(f.observation(query)); await on;
    expect(f.machine.canRetune().allowed).toBe(false);
  });

  it('disconnect blocks new ON synchronously before awaiting any completion', async () => {
    const f = fixture(); f.connect(); const disconnect = f.machine.disconnect();
    expect((await f.machine.requestOn('silent')).status).toBe('denied');
    await disconnect; expect(f.sent).toEqual([]);
  });

  it('late disconnect completion cannot detach a replacement connection', async () => {
    const f = fixture(); f.connect(); await f.machine.requestOn('voice');
    const held = deferred<Submission>(); const entered = deferred<void>();
    f.submit(async (command, current) => {
      if (!current()) return { stage: 'cancelled-before-submit' };
      f.sent.push(command); entered.resolve(); return held.promise;
    });
    const disconnect = f.machine.disconnect(); await entered.promise;
    f.machine.connect('epoch-b', binding, true);
    held.resolve({ stage: 'submitted' }); await disconnect;
    expect(f.machine.snapshot().epoch).toBe('epoch-b');
    expect(f.machine.snapshot().stopUnconfirmed).toBe(true);
  });

  it('late captured fault cleanup cannot close a newer generation gate', async () => {
    const f = fixture(); f.connect(); await f.machine.requestOn('voice');
    const old = f.machine.snapshot().ownedTarget!;
    await f.machine.stop(); await f.machine.requestOn('voice');
    const current = f.machine.snapshot().ownedTarget!; const count = f.sent.length;
    expect((await f.machine.fault('audio-ended', old)).status).toBe('cancelled');
    expect(f.machine.snapshot().ownedTarget).toEqual(current); expect(f.machine.snapshot().gateOpen).toBe(true);
    expect(f.sent).toHaveLength(count);
  });

  it('a replacement epoch cancels a purely local intent without retaining fake ownership', async () => {
    const f = fixture(); f.connect(); const held = deferred<RadioObservation | null>(); let query!: RadioReadRequest;
    f.read(async (q) => { query = q; return held.promise; }); const oldOn = f.machine.requestOn('voice');
    f.machine.connect('epoch-b', binding, true);
    expect(f.machine.snapshot().ownedTarget).toBeNull(); expect(f.machine.snapshot().stopUnconfirmed).toBe(false);
    held.resolve(f.observation(query)); await oldOn;
    expect(f.machine.snapshot().epoch).toBe('epoch-b'); expect(f.sent).toEqual([]);
  });

  it('matching query ID cannot relabel a pre-OFF cached observation as post-OFF RX', async () => {
    const f = fixture(); f.connect(); await f.machine.requestOn('silent'); f.tick(1);
    f.read(async (query) => ({ ...f.observation(query), receivedAtMs: 1000 }));
    expect((await f.machine.stop()).status).toBe('stop-unconfirmed');
    expect(f.machine.snapshot().stopUnconfirmed).toBe(true);
  });

  it('an explicitly empty captured fault never acts on a later owner', async () => {
    const f = fixture(); f.connect(); await f.machine.requestOn('voice');
    const current = f.machine.snapshot().ownedTarget!; const count = f.sent.length;
    expect((await f.machine.fault('old-no-intent', null)).status).toBe('no-own-target');
    expect(f.machine.snapshot().ownedTarget).toEqual(current);
    expect(f.machine.snapshot().gateOpen).toBe(true); expect(f.sent).toHaveLength(count);
  });

  it('a failing synchronous audio gate cannot prevent OFF writer admission', async () => {
    const sent: TxCommand[] = []; let failClose = false;
    const machine = new TxMachine({ now: () => 1000, effects: {
      gate: (open) => { if (!open && failClose) throw new Error('synthetic local gate failure'); },
      readRadio: async (query) => ({ ...query, receivedAtMs: 1000, ptt: false, vox: false, effectiveTxHz: 7_100_000, mode: 'USB', powerW: 5 }),
      submit: async (command, current) => { if (!current()) return { stage: 'cancelled-before-submit' }; sent.push(command); return { stage: 'submitted' }; }
    } });
    machine.connect('epoch-a', binding, true); machine.setProfile(acceptedProfile(), { origin: 'operator-confirmed', epoch: 'epoch-a' });
    machine.setAudio({ microphone: true, txOutput: true, generator: false });
    machine.observeRadio({ epoch: 'epoch-a', queryId: 'initial', receivedAtMs: 1000, ptt: false, vox: false, effectiveTxHz: 7_100_000, mode: 'USB', powerW: 5 });
    await machine.requestOn('voice'); failClose = true;
    const stop = machine.stop();
    expect((await stop).status).toBe('stop-unconfirmed');
    expect(sent.map((c) => c.kind)).toEqual(['on', 'off']);
    failClose = false; expect((await machine.stop()).status).toBe('rx-reported');
  });

  it('failure opening the sample gate after ON triggers one own STOP instead of an uncaught rejection', async () => {
    const sent: TxCommand[] = [];
    const machine = new TxMachine({ now: () => 1000, effects: {
      gate: (open) => { if (open) throw new Error('synthetic gate open failure'); },
      readRadio: async (query) => ({ ...query, receivedAtMs: 1000, ptt: false, vox: false, effectiveTxHz: 7_100_000, mode: 'USB', powerW: 5 }),
      submit: async (command, current) => { if (!current()) return { stage: 'cancelled-before-submit' }; sent.push(command); return { stage: 'submitted' }; }
    } });
    machine.connect('epoch-a', binding, true); machine.setProfile(acceptedProfile(), { origin: 'operator-confirmed', epoch: 'epoch-a' });
    machine.setAudio({ microphone: true, txOutput: true, generator: false });
    machine.observeRadio({ epoch: 'epoch-a', queryId: 'initial', receivedAtMs: 1000, ptt: false, vox: false, effectiveTxHz: 7_100_000, mode: 'USB', powerW: 5 });
    expect((await machine.requestOn('voice')).status).toBe('stop-unconfirmed');
    expect(sent.map((c) => c.kind)).toEqual(['on', 'off']);
  });

  it('cold reconnect neither imports profile nor writes OFF to foreign TX', async () => {
    const f = fixture(); f.connect(); await f.machine.disconnect();
    f.machine.connect('epoch-b', binding, true);
    f.radio({ ptt: true, vox: true });
    f.machine.observeRadio(f.observation({ epoch: 'epoch-b', queryId: 'foreign' }));
    await f.machine.stop(); await f.machine.setInhibit(true);
    expect(f.sent).toEqual([]); expect(f.machine.snapshot().profileAccepted).toBe(false);
    expect((await f.machine.requestOn('silent')).status).toBe('denied');
  });
});
