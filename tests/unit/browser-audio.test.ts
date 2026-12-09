import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rxHistory } from '../../src/lib/features/recording/pre-roll';
import { BrowserAudioController, emptyAudioSnapshot, type AudioPlatform, type SinkAudioContext } from '../../src/lib/audio/browser-audio';
class FakeTrack extends EventTarget {
  readyState='live'; muted=false;
  constructor(public id='radio-rx'){super();}
  getSettings(){return {deviceId:this.id};}
  stop=vi.fn(()=>{this.readyState='ended';});
}
class FakeNode { connect=vi.fn();disconnect=vi.fn(); }
class FakeGain extends FakeNode { gain={value:0,setTargetAtTime:vi.fn(),cancelAndHoldAtTime:vi.fn(),linearRampToValueAtTime:vi.fn()}; }
class FakeFilter extends FakeNode { type='lowpass';frequency={value:0,setTargetAtTime:vi.fn()}; }
class FakeShaper extends FakeNode { curve:Float32Array|null=null;oversample='none'; }
class FakeAnalyser extends FakeNode { fftSize=2048;smoothingTimeConstant=0.75;sample=0.25;get frequencyBinCount(){return this.fftSize/2;}getFloatTimeDomainData(data:Float32Array){data.fill(this.sample);}getFloatFrequencyData(data:Float32Array){data.fill(-100);} }
class FakeContext extends EventTarget {
  state='suspended';sampleRate=48000;currentTime=0;sinkId='';destination=new FakeNode();source=new FakeNode();gains=[new FakeGain(),new FakeGain(),new FakeGain()];gainIndex=0;gain=this.gains[0];gate=this.gains[1];workbenchGain=this.gains[2];filters=[new FakeFilter(),new FakeFilter()];filterIndex=0;shaper=new FakeShaper();analyser=new FakeAnalyser();
  resume=vi.fn(async()=>{this.state='running';});
  close=vi.fn(async()=>{this.state='closed';});
  setSinkId: ((id:string)=>Promise<void>)|undefined=vi.fn(async(id:string)=>{this.sinkId=id;});
  createMediaStreamSource=vi.fn(()=>this.source);createGain=vi.fn(()=>this.gains[this.gainIndex++]);createAnalyser=vi.fn(()=>this.analyser);createBiquadFilter=vi.fn(()=>this.filters[this.filterIndex++]);createWaveShaper=vi.fn(()=>this.shaper);
}
const device=(kind:MediaDeviceKind,deviceId:string,label:string,groupId:string)=>({kind,deviceId,label,groupId,toJSON:()=>({})}) as MediaDeviceInfo;
const devices=[device('audioinput','radio-rx','USB Audio CODEC','radio'),device('audiooutput','headphones','Operator headphones','headphones'),device('audiooutput','radio-tx','USB Audio CODEC','radio'),device('audioinput','default','Default','radio'),device('videoinput','camera','Camera','camera')];
const instances:BrowserAudioController[]=[];
function fixture(isReservedOutput?: (id:string)=>boolean){
  const context=new FakeContext(); const track=new FakeTrack();
  const stream={getTracks:()=>[track],getAudioTracks:()=>[track],getVideoTracks:()=>[]} as unknown as MediaStream;
  const media=Object.assign(new EventTarget(),{enumerateDevices:vi.fn(async()=>devices),getUserMedia:vi.fn(async()=>stream)});
  const lifecycle=new EventTarget();
  const platform={mediaDevices:media,lifecycleTarget:lifecycle,createContext:vi.fn(()=>context as unknown as SinkAudioContext),hasUserGesture:vi.fn(()=>true)} as unknown as AudioPlatform;
  const controller=new BrowserAudioController({platform,onState:vi.fn(),isReservedOutput});instances.push(controller);
  return {controller,platform,context,track,stream,media,lifecycle};
}
async function flush(){await Promise.resolve();await Promise.resolve();await Promise.resolve();}
beforeEach(()=>vi.useFakeTimers());
afterEach(()=>{instances.splice(0).forEach(controller=>controller.dispose());vi.unstubAllGlobals();vi.useRealTimers();});

describe('explicit browser RX routing with synthetic devices only',()=>{
  it('replays PCM only through the confirmed speaker gain and restores live monitoring', async()=>{
    const f=fixture();
    await f.controller.enumerateDevices();
    await f.controller.startRx({inputDeviceId:'radio-rx',outputDeviceId:'headphones'});
    const player=Object.assign(new FakeNode(),{start:vi.fn(),stop:vi.fn()});
    const samples=new Float32Array(2);
    Object.assign(f.context,{createBufferSource:()=>player,createBuffer:()=>({getChannelData:()=>samples})});
    rxHistory.push({frame:0,rate:48000,pcm:Int16Array.of(16384,-16384)});
    f.controller.replayRecent();
    expect([...samples]).toEqual([0.5,-0.5]);
    expect(player.connect).toHaveBeenCalledExactlyOnceWith(f.context.gain);
    expect(f.context.gate.disconnect).toHaveBeenCalledWith(f.context.gain);
    expect(f.controller.state.replaying).toBe(true);
    f.controller.stopReplay();
    expect(f.context.gate.connect).toHaveBeenLastCalledWith(f.context.gain);
    f.context.sinkId='radio-tx';
    expect(()=>f.controller.replayRecent()).toThrow('odsłuch');
  });
  it('mounting/constructing does not enumerate, capture, choose a default or create an audio context',()=>{
    const f=fixture();expect(f.media.enumerateDevices).not.toHaveBeenCalled();expect(f.media.getUserMedia).not.toHaveBeenCalled();expect(f.platform.createContext).not.toHaveBeenCalled();expect(f.controller.state).toEqual(emptyAudioSnapshot());
  });
  it('device listing excludes cameras and moving default aliases without opening inputs',async()=>{
    const f=fixture();expect((await f.controller.enumerateDevices()).map(d=>d.deviceId)).toEqual(['radio-rx','headphones','radio-tx']);expect(f.media.getUserMedia).not.toHaveBeenCalled();
  });
  it('explicit discovery lists names before stopping temporary capture without a graph', async () => {
    const f = fixture();
    f.media.enumerateDevices.mockImplementation(async () => {
      expect(f.track.readyState).toBe('live');
      return devices;
    });
    await f.controller.discoverDevices(new AbortController().signal);
    expect(f.media.getUserMedia).toHaveBeenCalledWith({ audio: true, video: false });
    expect(f.track.stop).toHaveBeenCalledTimes(1);
    expect(f.platform.createContext).not.toHaveBeenCalled();
    expect(f.controller.state.devices.map(device => device.deviceId)).toContain('radio-rx');
  });
  it('stops a discovery stream granted after leaving the audio view', async () => {
    const f = fixture();
    const abort = new AbortController();
    let grant!: (stream: MediaStream) => void;
    f.media.getUserMedia.mockImplementation(() => new Promise(resolve => { grant = resolve; }));
    const detection = f.controller.discoverDevices(abort.signal);
    abort.abort();
    grant(f.stream);
    await detection;
    expect(f.track.stop).toHaveBeenCalledTimes(1);
    expect(f.media.enumerateDevices).not.toHaveBeenCalled();
    expect(f.platform.createContext).not.toHaveBeenCalled();
  });
  it('requires named exact device choices and rejects feeding RX into the radio USB output',async()=>{
    const f=fixture();await f.controller.enumerateDevices();
    await expect(f.controller.startRx({inputDeviceId:'default',outputDeviceId:'headphones'})).rejects.toThrow('domyślne');
    await expect(f.controller.startRx({inputDeviceId:'radio-rx',outputDeviceId:'radio-tx'})).rejects.toThrow('USB Audio CODEC');
    expect(f.media.getUserMedia).not.toHaveBeenCalled();
  });
  it('cannot start RX on the device reserved by the prepared voice graph',async()=>{
    const f=fixture(id=>id==='headphones');await f.controller.enumerateDevices();
    await expect(f.controller.startRx({inputDeviceId:'radio-rx',outputDeviceId:'headphones'})).rejects.toThrow('zarezerwowane');
    expect(f.media.getUserMedia).not.toHaveBeenCalled();expect(f.platform.createContext).not.toHaveBeenCalled();
  });
  it('uses exact capture with video=false and connects only after exact sink acknowledgement',async()=>{
    const f=fixture();f.context.gate.gain.value=1;await f.controller.enumerateDevices();await f.controller.startRx({inputDeviceId:'radio-rx',outputDeviceId:'headphones'});
    expect(f.media.getUserMedia).toHaveBeenCalledWith({audio:{deviceId:{exact:'radio-rx'},channelCount:{ideal:1},echoCancellation:false,noiseSuppression:false,autoGainControl:false},video:false});
    expect(f.context.setSinkId).toHaveBeenCalledWith('headphones');expect(f.context.source.connect).toHaveBeenCalledWith(f.context.analyser);expect(f.context.analyser.connect).toHaveBeenCalledWith(f.context.filters[0]);expect(f.context.filters[0].connect).toHaveBeenCalledWith(f.context.filters[1]);expect(f.context.filters[1].connect).toHaveBeenCalledWith(f.context.workbenchGain);expect(f.context.workbenchGain.connect).toHaveBeenCalledWith(f.context.shaper);expect(f.context.shaper.connect).toHaveBeenCalledWith(f.context.gate);expect(f.context.gate.connect).toHaveBeenCalledWith(f.context.gain);expect(f.context.gain.connect).toHaveBeenCalledWith(f.context.destination);expect(f.controller.state.status).toBe('running');expect(f.controller.getAnalyser()).toBe(f.context.analyser);
    expect(vi.mocked(f.context.setSinkId!).mock.invocationCallOrder[0]).toBeLessThan(f.context.gain.connect.mock.invocationCallOrder[0]);
    expect(f.context.gate.gain.value).toBe(0);
  });
  it('starts a previously selected exact route from a connection click without a preliminary await',async()=>{
    const f=fixture();
    const start=f.controller.startRx({inputDeviceId:'radio-rx',outputDeviceId:'headphones'});
    expect(f.platform.createContext).toHaveBeenCalledTimes(1);
    expect(f.media.getUserMedia).toHaveBeenCalledTimes(1);
    await start;
    expect(f.controller.state.status).toBe('running');
    expect(f.controller.state.inputLabel).toBe('USB Audio CODEC');
    expect(f.controller.state.outputLabel).toBe('Operator headphones');
  });
  it('rejects missing sink selection support before opening any input',async()=>{
    const f=fixture();f.context.setSinkId=undefined;await f.controller.enumerateDevices();await expect(f.controller.startRx({inputDeviceId:'radio-rx',outputDeviceId:'headphones'})).rejects.toThrow('konkretnego wyjścia audio');expect(f.media.getUserMedia).not.toHaveBeenCalled();expect(f.context.close).toHaveBeenCalled();
  });
  it('plays RX through only the exact media sink and stops on removal',async()=>{
    const f=fixture();
    const track=new FakeTrack('output-track');
    const destination={stream:{getTracks:()=>[track]}};
    const element=Object.assign(new EventTarget(),{
      muted:false, paused:true, error:null, sinkId:'', srcObject:null as unknown,
      async setSinkId(id:string) {
        expect(this.srcObject).toBeNull();
        this.sinkId=id;
      },
      async play() {
        expect(this.sinkId).toBe('headphones');
        expect(this.muted).toBe(true);
        expect(this.srcObject).toBe(destination.stream);
        this.paused=false;
      },
      pause() { this.paused=true; }
    });
    f.context.setSinkId=undefined;
    Object.assign(f.context,{createMediaStreamDestination:()=>destination});
    vi.stubGlobal('document',{createElement:()=>element});
    await f.controller.startRx({inputDeviceId:'radio-rx',outputDeviceId:'headphones'});
    expect(f.context.gain.connect).toHaveBeenCalledExactlyOnceWith(destination);
    expect(element.muted).toBe(false);
    f.media.enumerateDevices.mockResolvedValue(devices.filter(d=>d.deviceId!=='headphones'));
    await f.controller.enumerateDevices();
    expect(f.controller.state.status).toBe('error');
    expect(element.muted).toBe(true);
    expect(element.srcObject).toBeNull();
    expect(track.stop).toHaveBeenCalled();
  });
  it('sink selection rejection never falls back and releases a concurrently granted stream',async()=>{
    const f=fixture();f.context.setSinkId=vi.fn(async()=>{throw new Error('sink failed');});await f.controller.enumerateDevices();await expect(f.controller.startRx({inputDeviceId:'radio-rx',outputDeviceId:'headphones'})).rejects.toThrow('sink failed');await flush();expect(f.context.gain.connect).not.toHaveBeenCalled();expect(f.track.stop).toHaveBeenCalled();expect(f.context.close).toHaveBeenCalled();expect(f.controller.state.status).toBe('error');
  });
  it('a substituted capture device is stopped and never monitored',async()=>{
    const f=fixture();f.track.id='different-mic';await f.controller.enumerateDevices();await expect(f.controller.startRx({inputDeviceId:'radio-rx',outputDeviceId:'headphones'})).rejects.toThrow('dokładnie');expect(f.track.stop).toHaveBeenCalled();expect(f.context.source.connect).not.toHaveBeenCalled();
  });
  it('stop during permission wait fences and stops a late grant without resuming',async()=>{
    const f=fixture();let grant!:(stream:MediaStream)=>void;f.media.getUserMedia.mockImplementation(()=>new Promise(resolve=>{grant=resolve;}));await f.controller.enumerateDevices();const start=f.controller.startRx({inputDeviceId:'radio-rx',outputDeviceId:'headphones'});await flush();await f.controller.stopRx();grant(f.stream);await start;expect(f.track.stop).toHaveBeenCalled();expect(f.context.source.connect).not.toHaveBeenCalled();expect(f.controller.state.status).toBe('idle');
  });
  it('stop while sink selection is pending ignores a late acknowledgement',async()=>{
    const f=fixture();let acknowledge!:()=>void;f.context.setSinkId=vi.fn(()=>new Promise<void>(resolve=>{acknowledge=()=>{f.context.sinkId='headphones';resolve();};}));await f.controller.enumerateDevices();const start=f.controller.startRx({inputDeviceId:'radio-rx',outputDeviceId:'headphones'});await flush();await f.controller.stopRx();acknowledge();await start;expect(f.controller.state.status).toBe('idle');expect(f.track.stop).toHaveBeenCalled();expect(f.context.gain.connect).not.toHaveBeenCalled();
  });
  it('capture cannot begin without a current operator gesture',async()=>{
    const f=fixture();vi.mocked(f.platform.hasUserGesture).mockReturnValue(false);await f.controller.enumerateDevices();await expect(f.controller.startRx({inputDeviceId:'radio-rx',outputDeviceId:'headphones'})).rejects.toThrow('kliknięciem');expect(f.media.getUserMedia).not.toHaveBeenCalled();expect(f.platform.createContext).not.toHaveBeenCalled();
  });
  it('zero PCM is valid silence, volume is local and explicit stop releases all resources',async()=>{
    const f=fixture();f.context.analyser.sample=0;await f.controller.enumerateDevices();await f.controller.startRx({inputDeviceId:'radio-rx',outputDeviceId:'headphones'});await vi.advanceTimersByTimeAsync(100);expect(f.controller.state.rms).toBe(0);expect(f.controller.state.status).toBe('running');f.controller.setVolume(25);expect(f.context.gain.gain.setTargetAtTime).toHaveBeenCalledWith(0.25,0,0.02);await f.controller.stopRx();expect(f.track.stop).toHaveBeenCalled();expect(f.context.source.disconnect).toHaveBeenCalled();expect(f.context.close).toHaveBeenCalled();expect(f.controller.getAnalyser()).toBeNull();expect(f.controller.state.rms).toBeNull();
  });
  it('VSQL gates only local speaker playback after the analyser',async()=>{
    const f=fixture();await f.controller.enumerateDevices();await f.controller.startRx({inputDeviceId:'radio-rx',outputDeviceId:'headphones'});
    expect(f.context.gate.gain.value).toBe(0);
    f.controller.setRxGateOpen(true);expect(f.context.gate.gain.linearRampToValueAtTime).toHaveBeenCalledWith(1,0.008);
    f.controller.setRxGateOpen(false);expect(f.context.gate.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0,0.008);
    f.controller.setVolume(35);expect(f.context.gain.gain.setTargetAtTime).toHaveBeenCalledWith(0.35,0,0.02);
    f.controller.toggleMonitorMute();
    expect(f.controller.state.volume).toBe(0);
    expect(f.context.gain.gain.setTargetAtTime).toHaveBeenLastCalledWith(0,0,0.02);
    f.controller.toggleMonitorMute();
    expect(f.controller.state.volume).toBe(35);
    expect(f.context.gain.gain.setTargetAtTime).toHaveBeenLastCalledWith(0.35,0,0.02);
    expect(f.context.source.connect).toHaveBeenCalledWith(f.context.analyser);expect(f.context.analyser.connect).toHaveBeenCalledWith(f.context.filters[0]);expect(f.context.gain.connect).toHaveBeenCalledWith(f.context.destination);
    await f.controller.stopRx();
  });
  it('applies speech strength selected before RX and changes only the monitor branch', async () => {
    const f = fixture();
    const speech = Object.assign(new FakeNode(), {port:{postMessage:vi.fn(),close:vi.fn()}});
    Object.assign(f.context, {audioWorklet:{addModule:vi.fn().mockResolvedValue(undefined)}});
    const tap = Object.assign(new FakeNode(), {addEventListener:vi.fn(), removeEventListener:vi.fn(), port:{postMessage:vi.fn(),close:vi.fn()}});
    vi.stubGlobal('AudioWorkletNode', class { constructor(_context: unknown, name: string) { return name === 'ft991a-pcm-tap' ? tap : speech; } });
    try {
      f.controller.setSpeechEnhancement('strong');
      await f.controller.startRx({inputDeviceId:'radio-rx',outputDeviceId:'headphones'});
      expect(f.context.source.connect).toHaveBeenCalledWith(f.context.analyser);
      expect(f.context.filters[1].connect).toHaveBeenCalledWith(speech);
      expect(speech.connect).toHaveBeenCalledWith(f.context.workbenchGain);
      expect(speech.port.postMessage).toHaveBeenLastCalledWith('strong');
      f.controller.setSpeechEnhancement('normal');
      expect(speech.port.postMessage).toHaveBeenLastCalledWith('normal');
      f.controller.setSpeechEnhancement('off');
      expect(speech.port.postMessage).toHaveBeenLastCalledWith('off');
      await f.controller.stopRx();
      expect(speech.port.close).toHaveBeenCalledOnce();
      expect(speech.disconnect).toHaveBeenCalledOnce();
    } finally { vi.unstubAllGlobals(); }
  });
  it('updates only the local RX monitor band, gain and limiter',async()=>{
    const f=fixture();await f.controller.startRx({inputDeviceId:'radio-rx',outputDeviceId:'headphones'});
    f.controller.setRxWorkbench({band:{lowHz:500,highHz:2500},gainPercent:150,limiter:false});
    expect(f.context.filters[0].frequency.setTargetAtTime).toHaveBeenCalledWith(500,0,0.025);
    expect(f.context.filters[1].frequency.setTargetAtTime).toHaveBeenCalledWith(2500,0,0.025);
    expect(f.context.workbenchGain.gain.setTargetAtTime).toHaveBeenCalledWith(1.5,0,0.025);
    expect(f.context.shaper.curve).toBeNull();
    expect(f.context.source.connect).toHaveBeenCalledTimes(1);
    await f.controller.stopRx();expect(f.context.filters[0].disconnect).toHaveBeenCalled();expect(f.context.shaper.disconnect).toHaveBeenCalled();
  });
  it('remembers explicit workbench controls configured before RX starts',async()=>{
    const f=fixture();f.controller.setRxWorkbench({band:{lowHz:420,highHz:2300},gainPercent:125,limiter:true});
    await f.controller.startRx({inputDeviceId:'radio-rx',outputDeviceId:'headphones'});
    expect(f.context.filters[0].frequency.setTargetAtTime).toHaveBeenCalledWith(420,0,0.025);
    expect(f.context.filters[1].frequency.setTargetAtTime).toHaveBeenCalledWith(2300,0,0.025);
    expect(f.context.workbenchGain.gain.setTargetAtTime).toHaveBeenCalledWith(1.25,0,0.025);
    expect(f.context.shaper.curve).not.toBeNull();
  });
  it.each(['ended','mute'])('%s stops RX without opening another input',async(event)=>{
    const f=fixture();await f.controller.enumerateDevices();await f.controller.startRx({inputDeviceId:'radio-rx',outputDeviceId:'headphones'});f.track.dispatchEvent(new Event(event));await flush();expect(f.controller.state.status).toBe('error');expect(f.track.stop).toHaveBeenCalled();expect(f.media.getUserMedia).toHaveBeenCalledTimes(1);
  });
  it('disappearing output or unexpected sink change cannot silently select another output',async()=>{
    const f=fixture();await f.controller.enumerateDevices();await f.controller.startRx({inputDeviceId:'radio-rx',outputDeviceId:'headphones'});f.context.sinkId='default';f.context.dispatchEvent(new Event('sinkchange'));await flush();expect(f.controller.state.status).toBe('error');expect(f.track.stop).toHaveBeenCalled();expect(f.media.getUserMedia).toHaveBeenCalledTimes(1);
  });
  it('leaving the document stops capture and does not resume on a later event',async()=>{
    const f=fixture();await f.controller.enumerateDevices();await f.controller.startRx({inputDeviceId:'radio-rx',outputDeviceId:'headphones'});f.lifecycle.dispatchEvent(new Event('pagehide'));await flush();expect(f.controller.state.status).toBe('idle');expect(f.track.stop).toHaveBeenCalled();f.lifecycle.dispatchEvent(new Event('pageshow'));await flush();expect(f.media.getUserMedia).toHaveBeenCalledTimes(1);
  });
  it('missing selected device on a device change stops capture without replacement',async()=>{
    const f=fixture();await f.controller.enumerateDevices();await f.controller.startRx({inputDeviceId:'radio-rx',outputDeviceId:'headphones'});f.media.enumerateDevices.mockResolvedValue([devices[0]]);f.media.dispatchEvent(new Event('devicechange'));await flush();await flush();expect(f.controller.state.status).toBe('error');expect(f.track.stop).toHaveBeenCalled();
  });
});
