import { afterEach, describe, expect, it, vi } from 'vitest';
import { TxGraphController, type TxGraphPlatform, type TxGateNode, type TxSinkContext } from '../../src/lib/audio/tx-graph';

class Track extends EventTarget {
  readyState = 'live'; muted = false; stopped = false;
  getSettings() { return { deviceId: 'operator-mic' }; }
  stop() { this.stopped = true; this.readyState = 'ended'; }
}
class FakeContext extends EventTarget {
  state: AudioContextState = 'running'; sampleRate = 48000; currentTime = 0; destination = {};
  sinkId = '';
  addSink = vi.fn(async (id: string) => { this.sinkId = id; });
  setSinkId = this.addSink;
  getOutputTimestamp = vi.fn(() => ({ contextTime: this.currentTime, performanceTime: performance.now() }));
  close = vi.fn(async () => { this.state = 'closed'; });
  resume = vi.fn(async () => undefined);
  audioWorklet = { addModule: vi.fn(async () => undefined) };
  source = { connect: vi.fn(), disconnect: vi.fn() };
  gain = { gain: { value: 1, setValueAtTime: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() };
  createMediaStreamSource = vi.fn(() => this.source as unknown as MediaStreamAudioSourceNode);
  bufferNode = { buffer:null, loop:false, onended:null as (()=>void)|null, connect:vi.fn(), disconnect:vi.fn(), start:vi.fn(), stop:vi.fn() };
  createBufferSource = vi.fn(()=>this.bufferNode);
  createGain = vi.fn(() => this.gain as unknown as GainNode);
}
class FakeGate extends EventTarget {
  port = { onmessage: null as ((event: MessageEvent) => void) | null, onmessageerror: null as (() => void) | null,
    postMessage: vi.fn((data: { type?: string }) => { if (data.type === 'ping') queueMicrotask(() => { this.port.onmessage?.({ data: { type: 'ready' } } as MessageEvent); this.port.onmessage?.({ data: { type: 'heartbeat', frame: 0 } } as MessageEvent); }); }) } as unknown as MessagePort;
  connect = vi.fn(); disconnect = vi.fn();
}
const devices = [
  { kind: 'audioinput', deviceId: 'operator-mic', groupId: 'mic', label: 'Operator microphone' },
  { kind: 'audioinput', deviceId: 'radio-rx', groupId: 'radio', label: 'USB Audio CODEC' },
  { kind: 'audiooutput', deviceId: 'radio-tx', groupId: 'radio', label: 'USB Audio CODEC' },
  { kind: 'audiooutput', deviceId: 'headphones', groupId: 'headphones', label: 'Operator headphones' },
  { kind: 'audioinput', deviceId: 'default', groupId: '', label: 'Default' }
].map(device => ({ ...device, toJSON: () => ({}) })) as MediaDeviceInfo[];
function fixture() {
  const context = new FakeContext(); const gate = new FakeGate(); const track = new Track();
  const stream = { getTracks: () => [track], getAudioTracks: () => [track], getVideoTracks: () => [] } as unknown as MediaStream;
  const media = Object.assign(new EventTarget(), { enumerateDevices: vi.fn(async () => devices), getUserMedia: vi.fn(async () => stream) });
  const platform = { mediaDevices: media, createContext: vi.fn(() => context as unknown as TxSinkContext), createGateNode: vi.fn(() => gate as unknown as TxGateNode), hasUserGesture: () => true } as unknown as TxGraphPlatform;
  const onFault = vi.fn(); const controller = new TxGraphController({ platform, onState: vi.fn(), onFault });
  return { controller, context, gate, track, media, stream, onFault, platform };
}
const selection = { inputDeviceId: 'operator-mic', outputDeviceId: 'radio-tx', radioRxInputDeviceId: 'radio-rx' };
const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };
function deferred<T>() {
  let resolve!: (value: T) => void; let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const controllers: TxGraphController[] = [];
afterEach(() => { controllers.splice(0).forEach(controller => controller.dispose()); vi.useRealTimers(); });

describe('browser TX voice graph', () => {
  it('reveals hidden radio sink labels only through a temporary default-mic discovery stream', async () => {
    const f = fixture(); controllers.push(f.controller);
    let permissionGranted = false;
    const discoveryTrack = new Track();
    const discoveryStream = { getTracks: () => [discoveryTrack], getAudioTracks: () => [discoveryTrack], getVideoTracks: () => [] } as unknown as MediaStream;
    f.media.enumerateDevices = vi.fn(async () => permissionGranted ? devices : devices.map(device => ({ ...device, label: '' })) as MediaDeviceInfo[]);
    f.media.getUserMedia = vi.fn(async () => {
      permissionGranted = true;
      return f.media.getUserMedia.mock.calls.length === 1 ? discoveryStream : f.stream;
    });

    const hidden = await f.controller.enumerateDevices();
    expect(hidden.some(device => device.kind === 'audiooutput' && /USB Audio CODEC/i.test(device.label))).toBe(false);
    const revealed = await f.controller.discoverDevicesForTransmit();
    expect(revealed.some(device => device.kind === 'audiooutput' && device.deviceId === 'radio-tx' && /USB Audio CODEC/i.test(device.label))).toBe(true);
    expect(discoveryTrack.stopped).toBe(true);
    expect(f.context.createMediaStreamSource).not.toHaveBeenCalled();
    expect(f.context.setSinkId).not.toHaveBeenCalled();
    expect(f.media.getUserMedia).toHaveBeenCalledWith({ audio: { deviceId: { exact: 'default' }, channelCount: { ideal: 1 }, echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false });

    await f.controller.prepare({ inputDeviceId: 'default', outputDeviceId: 'radio-tx', radioRxInputDeviceId: 'radio-rx' });
    expect(f.controller.isReady()).toBe(true);
    expect(f.media.getUserMedia).toHaveBeenCalledTimes(2);
  });

  it('keeps output disconnected until the selected USB sink is acknowledged', async () => {
    const f = fixture(); controllers.push(f.controller);
    let acknowledge!: () => void;
    f.context.setSinkId = vi.fn(() => new Promise<void>(resolve => { acknowledge = () => { f.context.sinkId = 'radio-tx'; resolve(); }; }));
    await f.controller.enumerateDevices();
    const preparing = f.controller.prepare(selection);
    await flush();
    expect(f.context.source.connect).not.toHaveBeenCalled(); expect(f.gate.connect).not.toHaveBeenCalled(); expect(f.context.gain.connect).not.toHaveBeenCalled();
    acknowledge(); await preparing;
    expect(f.context.setSinkId).toHaveBeenCalledWith('radio-tx');
    expect(f.context.source.connect).toHaveBeenCalledWith(f.gate);
    expect(f.gate.connect).toHaveBeenCalledWith(f.context.gain);
    expect(f.context.gain.connect).toHaveBeenCalledWith(f.context.destination);
    expect(f.controller.state.status).toBe('ready'); expect(f.controller.isReady()).toBe(true);
  });
  it('accepts system default and rejects RX-loopback and unnamed outputs without connecting a graph', async () => {
    const f = fixture(); controllers.push(f.controller); await f.controller.enumerateDevices();
    await f.controller.prepare({ ...selection, inputDeviceId: 'default' });
    expect(f.media.getUserMedia).toHaveBeenCalledWith({ audio: { deviceId: { exact: 'default' }, channelCount: { ideal: 1 }, echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false });
    expect(f.controller.isReady()).toBe(true);
    await f.controller.stop();
    f.media.getUserMedia.mockClear();
    f.context.source.connect.mockClear();
    await f.controller.enumerateDevices();
    await expect(f.controller.prepare({ ...selection, inputDeviceId: 'radio-rx' })).rejects.toThrow('wejściem odbiorczym');
    await expect(f.controller.prepare({ ...selection, outputDeviceId: 'missing' })).rejects.toThrow('nazwane wyjście');
    expect(f.media.getUserMedia).not.toHaveBeenCalled(); expect(f.context.source.connect).not.toHaveBeenCalled();
  });
  it('requests only the named microphone and starts at zero until explicit gate grant', async () => {
    const f = fixture(); controllers.push(f.controller); await f.controller.enumerateDevices(); await f.controller.prepare(selection);
    expect(f.media.getUserMedia).toHaveBeenCalledWith({ audio: { deviceId: { exact: 'operator-mic' }, channelCount: { ideal: 1 }, echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false });
    expect(f.context.gain.gain.value).toBe(0);
    expect(f.controller.openGate({ epoch: 2, generation: 1 })).toBe(true);
    expect(f.context.gain.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 0);
    expect(f.controller.state.status).toBe('open');
    f.gate.port.onmessage?.({ data: { type: 'ack', commandType: 'grant', accepted: false, target: { epoch: 2, generation: 0 }, snapshot: { active: { epoch: 2, generation: 1 } } } } as MessageEvent);
    expect(f.context.gain.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 0);
    f.gate.port.onmessage?.({ data: { type: 'ack', commandType: 'grant', accepted: true, target: { epoch: 2, generation: 1 }, snapshot: { active: { epoch: 2, generation: 1 } } } } as MessageEvent);
    expect(f.context.gain.gain.setValueAtTime).toHaveBeenLastCalledWith(1, 0);
    f.controller.closeGate({ epoch: 2, generation: 1 });
    expect(f.context.gain.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 0);
    const post = f.gate.port.postMessage as unknown as ReturnType<typeof vi.fn>;
    expect(vi.mocked(f.context.gain.gain.setValueAtTime).mock.invocationCallOrder.at(-1)).toBeLessThan(post.mock.invocationCallOrder.at(-1)!);
    expect(f.controller.state.status).toBe('ready');
  });
  it('tracks bounded post-gain peak while muted and publishes gain only after worklet acknowledgement', async () => {
    const f = fixture(); controllers.push(f.controller); await f.controller.enumerateDevices(); await f.controller.prepare(selection);
    expect(f.controller.state.gainPercent).toBe(100); expect(f.controller.state.peak).toBeNull();
    f.gate.port.onmessage?.({ data: { type: 'meter', frame: 1, peak: 0.72 } } as MessageEvent);
    expect(f.controller.state.peak).toBe(0.72); expect(f.controller.state.status).toBe('ready');
    expect(f.context.gain.gain.setValueAtTime).not.toHaveBeenCalledWith(1, expect.anything());
    expect(f.controller.setGainPercent(150)).toBe(true);
    expect(f.controller.isReady()).toBe(false);
    expect(f.controller.state.gainPercent).toBe(100);
    const post = f.gate.port.postMessage as unknown as ReturnType<typeof vi.fn>;
    const requestId = post.mock.calls.at(-1)![0].requestId;
    expect(post.mock.calls.at(-1)![0]).toEqual({ type: 'gain', percent: 150, requestId });
    f.gate.port.onmessage?.({ data: { type: 'ack', commandType: 'gain', accepted: true, gainPercent: 150, requestId } } as MessageEvent);
    expect(f.controller.state.gainPercent).toBe(150); expect(f.controller.isReady()).toBe(true);
    expect(() => f.controller.setGainPercent(-0.1)).toThrow('0-400%');
    expect(() => f.controller.setGainPercent(400.1)).toThrow('0-400%');
    expect(f.controller.setGainPercent(0)).toBe(true);
  });
  it('expresses the lease in frames at the context rate', async () => {
    const f = fixture(); controllers.push(f.controller);
    f.context.sampleRate = 44100;
    await f.controller.enumerateDevices();
    await f.controller.prepare(selection);
    expect(f.controller.openGate({ epoch: 1, generation: 1 }, 200)).toBe(true);
    expect(f.gate.port.postMessage).toHaveBeenCalledWith({
      type: 'grant', epoch: 1, generation: 1, leaseFrames: 8820
    });
  });
  it('rejected sink acknowledgement never connects or leaves the exact microphone running', async () => {
    const f = fixture(); controllers.push(f.controller); f.context.setSinkId = vi.fn(async () => { throw new Error('sink rejected'); }); await f.controller.enumerateDevices();
    await expect(f.controller.prepare(selection)).rejects.toThrow('sink rejected');
    expect(f.context.source.connect).not.toHaveBeenCalled(); expect(f.gate.connect).not.toHaveBeenCalled(); expect(f.track.stopped).toBe(true); expect(f.context.close).toHaveBeenCalled();
  });
  it('stopping with sink and capture pending fences late microphone permission without building or rearming', async () => {
    const f = fixture(); controllers.push(f.controller);
    const sink = deferred<void>(); const capture = deferred<MediaStream>();
    f.context.setSinkId = vi.fn(() => sink.promise);
    f.media.getUserMedia = vi.fn(() => capture.promise);
    await f.controller.enumerateDevices();
    const preparing = f.controller.prepare(selection);
    await flush();
    await f.controller.stop();
    const result = await preparing;
    capture.resolve(f.stream);
    await flush();
    expect(result).toBeUndefined(); expect(f.track.stopped).toBe(true);
    expect(f.context.close).toHaveBeenCalled(); expect(f.context.createMediaStreamSource).not.toHaveBeenCalled();
    expect(f.context.source.connect).not.toHaveBeenCalled(); expect(f.gate.connect).not.toHaveBeenCalled();
    expect(f.controller.state.status).toBe('idle'); expect(f.controller.openGate({ epoch: 1, generation: 1 })).toBe(false);
    expect(f.media.getUserMedia).toHaveBeenCalledTimes(1);
  });
  it('stopping after microphone grant but before sink acknowledgement stops tracks and ignores late ACK', async () => {
    const f = fixture(); controllers.push(f.controller);
    const sink = deferred<void>();
    f.context.setSinkId = vi.fn(() => sink.promise);
    await f.controller.enumerateDevices();
    const preparing = f.controller.prepare(selection);
    await flush();
    expect(f.track.stopped).toBe(false);
    await f.controller.stop();
    expect(f.track.stopped).toBe(true);
    f.context.sinkId = 'radio-tx'; sink.resolve();
    const result = await preparing;
    await flush();
    expect(result).toBeUndefined(); expect(f.context.close).toHaveBeenCalled();
    expect(f.context.createMediaStreamSource).not.toHaveBeenCalled();
    expect(f.context.source.connect).not.toHaveBeenCalled(); expect(f.gate.connect).not.toHaveBeenCalled();
    expect(f.controller.state.status).toBe('idle'); expect(f.controller.openGate({ epoch: 1, generation: 1 })).toBe(false);
    expect(f.media.getUserMedia).toHaveBeenCalledTimes(1);
  });
  it('fault calls the owner synchronously and closes the gate before asynchronous teardown', async () => {
    vi.useFakeTimers(); const f = fixture(); controllers.push(f.controller); await f.controller.enumerateDevices(); await f.controller.prepare(selection);
    f.gate.dispatchEvent(new Event('processorerror'));
    expect(f.onFault).toHaveBeenCalledTimes(1);
    expect(f.context.gain.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 0);
    await flush(); expect(f.controller.state.status).toBe('error'); expect(f.track.stopped).toBe(true);
  });
});

describe('file source for one manual PTT', () => {
  const target = {epoch:2,generation:1};
  function grant(f:ReturnType<typeof fixture>, matching=target) {
    f.gate.port.onmessage?.({data:{type:'ack',commandType:'grant',accepted:true,target:matching,snapshot:{active:matching}}} as MessageEvent);
  }
  it.each([false,true])('starts frame zero only on the matching lease and ends once (loop=%s)', async loop => {
    const f=fixture(); controllers.push(f.controller);
    const buffer={length:48000, numberOfChannels:1} as AudioBuffer, onEnded=vi.fn();
    await f.controller.enumerateDevices();
    await f.controller.prepareFile({buffer,onEnded,loop,outputDeviceId:'radio-tx'});
    await f.controller.enumerateDevices();
    expect(f.controller.isReady()).toBe(true);
    expect(f.media.getUserMedia).not.toHaveBeenCalled();
    expect(f.context.createMediaStreamSource).not.toHaveBeenCalled();
    const node=f.context.bufferNode;
    expect(node.buffer).toBe(buffer); expect(node.loop).toBe(loop);
    expect(f.controller.openGate(target)).toBe(true);
    grant(f,{...target,generation:0});
    expect(node.start).not.toHaveBeenCalled(); expect(node.connect).not.toHaveBeenCalled();
    grant(f);grant(f);
    expect(node.connect).toHaveBeenCalledWith(f.gate); expect(node.start).toHaveBeenCalledExactlyOnceWith(0,0);
    expect(f.controller.renewGate(target)).toBe(true);
    const ended=node.onended!;
    if(loop) f.controller.closeGate();
    ended();ended();
    expect(onEnded).toHaveBeenCalledTimes(loop ? 0 : 1);
    expect(node.stop).toHaveBeenCalledTimes(1); expect(node.disconnect).toHaveBeenCalled();
    expect(f.controller.openGate({...target,generation:2})).toBe(false);
  });
  it.each(['scheduled', 'late', 'cancelled'])('starts slot audio only at the authorized UTC timestamp: %s', async state => {
    const f = fixture(); controllers.push(f.controller);
    const clock = vi.spyOn(Date,'now').mockReturnValue(10000);
    try {
      let authorized = true;
      await f.controller.enumerateDevices();
      await f.controller.prepareFile({
        buffer:{length:48000, numberOfChannels:1} as AudioBuffer, onEnded:vi.fn(), loop:false,
        outputDeviceId:'radio-tx', slot:{startUtc:10500, authorized:() => authorized}
      });
      expect(f.controller.openGate(target)).toBe(true);
      if (state === 'late') clock.mockReturnValue(10505);
      if (state === 'cancelled') authorized = false;
      grant(f);
      if (state === 'scheduled') {
        expect(f.context.bufferNode.start).toHaveBeenCalledTimes(1);
        expect(f.context.bufferNode.start.mock.calls[0][0]).toBeCloseTo(0.5, 2);
        expect(f.context.bufferNode.start.mock.calls[0][1]).toBe(0);
      }
      else {
        expect(f.context.bufferNode.start).not.toHaveBeenCalled();
        expect(f.onFault).toHaveBeenCalledOnce();
      }
    } finally { clock.mockRestore(); }
  });
  it.each([
    ['missing', undefined],
    ['zero performance time', { contextTime: 0, performanceTime: 0 }],
    ['non-finite performance time', { contextTime: 0, performanceTime: Number.NaN }],
    ['non-finite context time', { contextTime: Number.POSITIVE_INFINITY, performanceTime: 1 }],
    ['negative context time', { contextTime: -0.001, performanceTime: performance.now() }],
    ['future context time', { contextTime: 0.001, performanceTime: performance.now() }],
    ['future performance time', { contextTime: 0, performanceTime: performance.now() + 1000 }],
    ['stale', { contextTime: 0, performanceTime: performance.now() - 10_000 }]
  ])('does not admit an FT frame before CAT with %s output timestamp', async (_name, stamp) => {
    const f=fixture(); controllers.push(f.controller);
    const clock = vi.spyOn(Date,'now').mockReturnValue(10000);
    try {
      if (stamp === undefined) Object.defineProperty(f.context, 'getOutputTimestamp', { value: undefined });
      else f.context.getOutputTimestamp = vi.fn(() => stamp as { contextTime: number; performanceTime: number });
      await f.controller.enumerateDevices();
      await f.controller.prepareFile({
        buffer:{length:48000, numberOfChannels:1} as AudioBuffer, onEnded:vi.fn(), loop:false,
        outputDeviceId:'radio-tx', slot:{startUtc:10500, authorized:() => true}
      });
      expect(f.controller.isReady()).toBe(false);
      expect(f.controller.openGate(target)).toBe(false);
      expect(f.gate.port.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'grant' }));
      expect(f.context.bufferNode.start).not.toHaveBeenCalled();
    } finally { clock.mockRestore(); }
  });
  it('aborts an admitted FT frame if its output timestamp becomes invalid before the worklet grant', async () => {
    const f=fixture(); controllers.push(f.controller);
    const clock = vi.spyOn(Date,'now').mockReturnValue(10000);
    try {
      await f.controller.enumerateDevices();
      await f.controller.prepareFile({
        buffer:{length:48000, numberOfChannels:1} as AudioBuffer, onEnded:vi.fn(), loop:false,
        outputDeviceId:'radio-tx', slot:{startUtc:10500, authorized:() => true}
      });
      expect(f.controller.openGate(target)).toBe(true);
      f.context.getOutputTimestamp = vi.fn(() => ({ contextTime: 0, performanceTime: performance.now() - 10_000 }));
      grant(f);
      expect(f.context.bufferNode.start).not.toHaveBeenCalled();
      await flush();
      expect(f.onFault).toHaveBeenCalledOnce();
      expect(f.controller.state.status).toBe('error');
    } finally { clock.mockRestore(); }
  });
  it('keeps an admitted frame ready for renewals and EOF after its scheduled start time', async () => {
    const f=fixture(); controllers.push(f.controller);
    const clock = vi.spyOn(Date,'now').mockReturnValue(10000);
    const onEnded = vi.fn();
    try {
      await f.controller.enumerateDevices();
      await f.controller.prepareFile({
        buffer:{length:48000, numberOfChannels:1} as AudioBuffer, onEnded, loop:false,
        outputDeviceId:'radio-tx', slot:{startUtc:10500, authorized:() => true}
      });
      expect(f.controller.openGate(target)).toBe(true);
      grant(f);
      expect(f.context.bufferNode.start).toHaveBeenCalledTimes(1);
      clock.mockReturnValue(10505);
      expect(f.controller.isReady()).toBe(true);
      expect(f.controller.renewGate(target)).toBe(true);
      f.context.bufferNode.onended?.();
      expect(onEnded).toHaveBeenCalledOnce();
      expect(f.controller.state.status).toBe('ready');
    } finally { clock.mockRestore(); }
  });
  it('refuses a timed FT frame on an output without direct Web Audio before preparing PTT', async () => {
    const f=fixture(); controllers.push(f.controller);
    Object.defineProperty(f.context,'setSinkId',{value:undefined});
    await f.controller.enumerateDevices();
    await expect(f.controller.prepareFile({
      buffer:{length:48000, numberOfChannels:1} as AudioBuffer, onEnded:vi.fn(), loop:false,
      outputDeviceId:'radio-tx', slot:{startUtc:10500, authorized:() => true}
    })).rejects.toThrow('FT4/FT8 wymaga znacznika czasu');
    expect(f.controller.openGate(target)).toBe(false);
    expect(f.context.bufferNode.start).not.toHaveBeenCalled();
    expect(f.media.getUserMedia).not.toHaveBeenCalled();
  });
  it('refuses unknown sinks and silences a late grant after STOP without opening capture', async()=>{
    const f=fixture();controllers.push(f.controller);
    await f.controller.enumerateDevices();
    const file={buffer:{length:1,numberOfChannels:1} as AudioBuffer,onEnded:vi.fn(),loop:false};
    await expect(f.controller.prepareFile({...file,outputDeviceId:'missing'})).rejects.toThrow('nazwane wyjście');
    await f.controller.prepareFile({...file,outputDeviceId:'radio-tx'});
    expect(f.controller.openGate(target)).toBe(true);
    f.controller.closeGate(); grant(f);
    expect(f.context.bufferNode.start).not.toHaveBeenCalled();
    await f.controller.stop();
    expect(f.context.close).toHaveBeenCalled(); expect(file.onEnded).not.toHaveBeenCalled();
    expect(f.media.getUserMedia).not.toHaveBeenCalled();
  });
});

describe('file TX output startup before PTT',()=>{
  const file={buffer:{length:48000,numberOfChannels:1} as AudioBuffer, outputDeviceId:'radio-tx',loop:false,onEnded:()=>{}};
  it('creates the graph on the selected USB output without switching an already confirmed sink',async()=>{
    const f=fixture(); controllers.push(f.controller);
    f.context.sinkId='radio-tx';
    await f.controller.enumerateDevices();await f.controller.prepareFile(file);
    expect(f.platform.createContext).toHaveBeenCalledWith('radio-tx');
    expect(f.context.setSinkId).not.toHaveBeenCalled();
    expect(f.controller.isReady()).toBe(true);
    expect(f.context.bufferNode.start).not.toHaveBeenCalled();
  });
  it('resumes after a hardware sink change suspends the first running context',async()=>{
    const f=fixture();controllers.push(f.controller);
    f.context.setSinkId=vi.fn(async id=>{f.context.sinkId=id;f.context.state='suspended';});
    f.context.resume=vi.fn(async()=>{f.context.state='running';});
    await f.controller.enumerateDevices();await f.controller.prepareFile(file);
    expect(f.context.resume).toHaveBeenCalledTimes(2);
    expect(f.controller.isReady()).toBe(true);
    expect(f.media.getUserMedia).not.toHaveBeenCalled();
  });
  it('waits for actual render heartbeat on a cold USB start, then applies the normal watchdog',async()=>{
    vi.useFakeTimers();
    const f=fixture(); controllers.push(f.controller);
    f.gate.port.postMessage=vi.fn(data=>{
      if(data.type==='ping') f.gate.port.onmessage?.({data:{type:'ready'}} as MessageEvent);
    });
    await f.controller.enumerateDevices();
    const prepared=f.controller.prepareFile(file);
    await vi.advanceTimersByTimeAsync(800);
    expect(f.controller.isReady()).toBe(false);
    expect(f.controller.openGate({epoch:1,generation:1})).toBe(false);
    f.gate.port.onmessage?.({data:{type:'heartbeat',frame:4800}} as MessageEvent);
    await prepared;
    expect(f.controller.isReady()).toBe(true);
    await vi.advanceTimersByTimeAsync(700);
    expect(f.controller.isReady()).toBe(false);
    expect(f.onFault).toHaveBeenCalled();
    expect(f.context.bufferNode.start).not.toHaveBeenCalled();
  });
  it('reports an unconfirmed USB output, and times out a stalled output before any file grant',async()=>{
    vi.useFakeTimers();
    for(const hangs of [false,true]) {
      const f=fixture(); controllers.push(f.controller);
      f.context.setSinkId=vi.fn(async()=>{if(hangs)await new Promise<void>(()=>{});});
      await f.controller.enumerateDevices();
      const rejected=expect(f.controller.prepareFile(file)).rejects.toThrow(hangs?'8 sekund':'dokładnego wyjścia');
      if(hangs)await vi.advanceTimersByTimeAsync(8000);
      await rejected;
      expect(f.controller.isReady()).toBe(false);
      expect(f.context.bufferNode.start).not.toHaveBeenCalled();
      expect(f.context.close).toHaveBeenCalled();
    }
  });
});
