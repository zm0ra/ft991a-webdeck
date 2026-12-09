import { MediaOutput } from './media-output';
import { isRadioCodec } from './radio-codec';
import { rxHistory, preRollSeconds } from '../features/recording/pre-roll';
import speechModule from '../../worklets/rx-speech.ts?worker&url';
import type { SpeechEnhancementMode } from './speech-enhancer';
export type { SpeechEnhancementMode } from './speech-enhancer';
import { PcmTap, type RxPcmSubscribe } from './rx-pcm';
import { validateRxWorkbench, type RxWorkbenchSettings } from './rx-workbench';

/** Browser-local RX only. No CAT, PTT, transmitter output or implicit device substitution. */
export interface AudioDeviceChoice { deviceId: string; groupId: string; kind: 'audioinput' | 'audiooutput'; label: string }
export interface BrowserAudioSnapshot {
  status: 'idle' | 'starting' | 'running' | 'error'; error: string; devices: AudioDeviceChoice[];
  inputDeviceId: string; outputDeviceId: string; inputLabel: string; outputLabel: string;
  replaying?: boolean; volume: number; sampleRate: number | null; rms: number | null; peak: number | null;
}
export function emptyAudioSnapshot(): BrowserAudioSnapshot {
  return {status:'idle',error:'',devices:[],inputDeviceId:'',outputDeviceId:'',inputLabel:'',outputLabel:'',volume:50,sampleRate:null,rms:null,peak:null};
}
export type SinkAudioContext = AudioContext & { setSinkId?: (deviceId: string) => Promise<void>; sinkId?: string };
export interface AudioPlatform {
  mediaDevices: Pick<MediaDevices,'getUserMedia'|'enumerateDevices'|'addEventListener'|'removeEventListener'>;
  createContext(outputDeviceId: string): SinkAudioContext;
  lifecycleTarget?: EventTarget;
  hasUserGesture(): boolean;
}
interface Options { onState(state: BrowserAudioSnapshot): void; platform?: AudioPlatform; isReservedOutput?: (deviceId: string) => boolean }
interface Resources {
  context: SinkAudioContext; mediaOutput?: MediaOutput; stream: MediaStream | null; source: MediaStreamAudioSourceNode | null;
  gain: GainNode | null; gate: GainNode | null; gateOpen: boolean; analyser: AnalyserNode | null; unlisten: (()=>void)[];
  workbenchNodes?: AudioNode[]; workbenchSettings?: RxWorkbenchSettings;
  speech?: AudioWorkletNode;
  replay?: AudioBufferSourceNode;
  tap?: PcmTap;
  meter?: ReturnType<typeof setInterval>;
}
function browserPlatform(): AudioPlatform {
  if (typeof window === 'undefined' || !window.isSecureContext || !navigator.mediaDevices?.getUserMedia || !window.AudioContext) {
    throw new Error('Audio USB wymaga HTTPS i obsługi Web Audio.');
  }
  return {
    mediaDevices:navigator.mediaDevices,
    lifecycleTarget:window,
    createContext:outputDeviceId=>new AudioContext({
      sampleRate:48000,latencyHint:'interactive',sinkId:outputDeviceId
    } as AudioContextOptions & {sinkId:string}),
    hasUserGesture:()=>navigator.userActivation?.isActive === true
  };
}
function stopTracks(stream: MediaStream | null): void { stream?.getTracks().forEach(track=>track.stop()); }
function explain(error: unknown): string {
  const name = error && typeof error === 'object' && 'name' in error ? String(error.name) : '';
  const messages: Record<string,string> = {
    NotAllowedError:'Nie uzyskano dostępu do wybranego urządzenia audio. Sprawdź uprawnienia tej strony.',
    NotFoundError:'Wybrane urządzenie audio nie jest dostępne. Wybierz je ponownie po odświeżeniu listy.',
    OverconstrainedError:'Przeglądarka nie może otworzyć dokładnie wybranego wejścia USB.',
    NotReadableError:'Wybrane wejście audio jest zajęte albo niedostępne w systemie.',
    AbortError:'Uruchamianie wybranego toru audio zostało przerwane.'
  };
  return messages[name] ?? (error instanceof Error ? error.message : 'Błąd lokalnego toru audio.');
}
export class BrowserAudioController {
  private current=emptyAudioSnapshot();
  private generation=0;
  private disposed=false;
  private discovering=false;
  private resources: Resources | null=null;
  private vsqlConfig: {mode:string;frequencyHz?:number;threshold?:number} | null = null;
  private vsqlRevision = 0;
  private vsqlOpen = false;
  private vsqlNotify?: (open:boolean)=>void;

  setVirtualSquelch(config: {mode:string;frequencyHz?:number;threshold?:number} | null, notify:(open:boolean)=>void): void {
    this.vsqlNotify = notify;
    if (config?.threshold !== this.vsqlConfig?.threshold || config?.mode !== this.vsqlConfig?.mode || config?.frequencyHz !== this.vsqlConfig?.frequencyHz) {
      this.vsqlConfig = config;
      this.vsqlOpen = false;
      this.resources?.speech?.port.postMessage({type:'vsql', config, revision:++this.vsqlRevision});
    }
    notify(this.vsqlOpen);
  }

  private notch = {type:'notch', auto:false, hz:0};
  setRxNotch(auto:boolean, hz:number) {
    this.notch = {type:'notch', auto, hz};
    this.resources?.speech?.port.postMessage(this.notch);
  }

  private speechMode: SpeechEnhancementMode = 'off';
  private workbench: RxWorkbenchSettings={band:{lowHz:300,highHz:2800},gainPercent:100,limiter:true};
  private deviceListener: (()=>void) | null=null;
  private pageHideListener: (()=>void) | null=null;
  private attachedPlatform: AudioPlatform | null=null;
  constructor(private readonly options: Options) { this.publish(); }
  get state(): BrowserAudioSnapshot { return this.current; }
  private publish(change: Partial<BrowserAudioSnapshot>={}): void {
    this.current={...this.current,...change,devices:[...(change.devices??this.current.devices)]};
    if (!this.disposed) this.options.onState(this.current);
  }
  private get platform(): AudioPlatform { return this.options.platform??browserPlatform(); }
  private assertLive(): void { if(this.disposed) throw new Error('Kontroler audio został zamknięty.'); }
  private attachDeviceChanges(platform: AudioPlatform): void {
    if(this.deviceListener)return;
    this.attachedPlatform=platform;
    this.deviceListener=()=>{
      const resources=this.resources;
      if(resources) void this.enumerateDevices().catch(()=>{
        if(resources.mediaOutput && this.resources===resources) void this.fail('Nie można potwierdzić obecności wyjścia odsłuchu.');
      });
    };
    platform.mediaDevices.addEventListener('devicechange',this.deviceListener);
    if(platform.lifecycleTarget){this.pageHideListener=()=>{void this.stopRx().catch(()=>undefined);};platform.lifecycleTarget.addEventListener('pagehide',this.pageHideListener);}
  }
  async enumerateDevices(): Promise<AudioDeviceChoice[]> {
    this.assertLive();
    const platform=this.platform;
    this.attachDeviceChanges(platform);
    const ticket=this.generation;
    const all=await platform.mediaDevices.enumerateDevices();
    if(this.disposed || ticket!==this.generation)return [];
    const devices: AudioDeviceChoice[]=all.filter(device=>(device.kind==='audioinput'||device.kind==='audiooutput')&&device.deviceId&& !['default','communications'].includes(device.deviceId)).map(device=>({deviceId:device.deviceId,groupId:device.groupId,kind:device.kind as AudioDeviceChoice['kind'],label:device.label}));
    this.publish({devices});
    if(this.resources && ![this.current.inputDeviceId,this.current.outputDeviceId].every(id=>devices.some(device=>device.deviceId===id))) {
      await this.fail('Wybrane urządzenie audio zniknęło. Odbiór zatrzymano; nie wybrano urządzenia zastępczego.');
    }
    return devices;
  }
  async discoverDevices(signal: AbortSignal): Promise<void> {
    this.assertLive();
    const platform = this.platform;
    if (this.discovering || this.resources || signal.aborted) throw new Error('Wykrywanie audio jest teraz niedostępne.');
    if (!platform.hasUserGesture()) throw new Error('Kliknij „Zezwól na wykrywanie audio”, aby poprosić o dostęp.');
    this.discovering = true;
    let stream: MediaStream | null = null;
    const stop = () => { stopTracks(stream); stream = null; };
    try {
      stream = await platform.mediaDevices.getUserMedia({ audio: true, video: false });
      if (signal.aborted || this.disposed) return;
      signal.addEventListener('abort', stop, { once: true });
      await this.enumerateDevices();
    } catch (error) {
      throw new Error(explain(error));
    } finally {
      signal.removeEventListener('abort', stop);
      stop();
      this.discovering = false;
    }
  }
  async startRx(selection: {inputDeviceId: string;outputDeviceId: string}): Promise<void> {
    this.assertLive();
    if(this.discovering) throw new Error('Poczekaj na zakończenie wykrywania urządzeń.');
    if(this.resources || this.current.status==='starting' || this.current.status==='running')throw new Error('Najpierw zatrzymaj bieżący odbiór audio.');
    const platform=this.platform;
    if(!platform.hasUserGesture())throw new Error('Uruchom odbiór świadomym kliknięciem w tej karcie.');
    if(!selection.inputDeviceId || !selection.outputDeviceId || ['default','communications'].includes(selection.inputDeviceId) || ['default','communications'].includes(selection.outputDeviceId))throw new Error('Wybierz nazwane wejście USB radia oraz konkretne słuchawki lub głośniki. Urządzenie domyślne nie jest dopuszczone.');
    const knownInput=this.current.devices.find(device=>device.kind==='audioinput'&&device.deviceId===selection.inputDeviceId);
    const knownOutput=this.current.devices.find(device=>device.kind==='audiooutput'&&device.deviceId===selection.outputDeviceId);
    if(knownInput?.label && knownOutput?.label) {
      if (this.options.isReservedOutput?.(knownOutput.deviceId)) throw new Error('To wyjście USB jest zarezerwowane dla głosowego TX. Wybierz inne wyjście odsłuchu.');
      if (isRadioCodec(knownOutput)) throw new Error('Wybierz do odsłuchu słuchawki lub głośniki operatora. USB Audio CODEC jest wyjściem do radia.');
      if(knownInput.deviceId===knownOutput.deviceId || knownInput.groupId && knownInput.groupId===knownOutput.groupId)throw new Error('Odsłuch nie może wracać do tego samego urządzenia USB co wejście radia. Wybierz słuchawki lub głośniki operatora.');
    }
    const ticket=++this.generation;
    this.publish({status:'starting',error:'',inputDeviceId:selection.inputDeviceId,outputDeviceId:selection.outputDeviceId,inputLabel:knownInput?.label??'',outputLabel:knownOutput?.label??'',rms:null,peak:null,sampleRate:null});
    let resources: Resources | null=null;
    try {
      const context=platform.createContext(selection.outputDeviceId);
      resources={context,stream:null,source:null,gain:null,gate:null,gateOpen:false,analyser:null,unlisten:[]};
      this.resources=resources;
      const mediaOutput = typeof context.setSinkId === 'function' ? undefined : new MediaOutput(context, selection.outputDeviceId);
      resources.mediaOutput = mediaOutput;
      const sinkReady = () => mediaOutput ? mediaOutput.ready : context.sinkId === selection.outputDeviceId;
      // All activation-dependent operations begin in the original click, before any await.
      const resume=context.resume();
      void resume.catch(()=>undefined);
      const capture=platform.mediaDevices.getUserMedia({audio:{deviceId:{exact:selection.inputDeviceId},channelCount:{ideal:1},echoCancellation:false,noiseSuppression:false,autoGainControl:false},video:false});
      void capture.catch(()=>undefined);
      void capture.then(stream=>{
        if(this.disposed || ticket!==this.generation || this.resources!==resources)stopTracks(stream);
        else resources!.stream=stream;
      }).catch(()=>undefined);
      if (mediaOutput) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([mediaOutput.start(), new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('Wybrane wyjście odsłuchu nie uruchomiło się w ciągu 8 sekund.')), 8000);
          })]);
        } finally { clearTimeout(timer); }
      } else if (!sinkReady()) await context.setSinkId!(selection.outputDeviceId);
      if(this.disposed || ticket!==this.generation || this.resources!==resources)return;
      if(!sinkReady())throw new Error('Wybrane wyjście nie zostało potwierdzone. Nie uruchomiono odsłuchu.');
      await resume;
      if(this.disposed || ticket!==this.generation || this.resources!==resources)return;
      const stream=await capture;
      if(this.disposed || ticket!==this.generation || this.resources!==resources){ stopTracks(stream); return; }
      resources.stream=stream;
      // Chromium may suspend the initial context while it switches hardware sinks.
      if(context.state!=='running') await context.resume();
      if(this.disposed || ticket!==this.generation || this.resources!==resources)return;
      if(context.state!=='running' || !sinkReady())throw new Error('Przeglądarka nie potwierdziła uruchomienia wybranego wyjścia audio.');
      const tracks=stream.getAudioTracks();
      if(stream.getVideoTracks().length || tracks.length!==1 || tracks[0].getSettings().deviceId!==selection.inputDeviceId || tracks[0].readyState!=='live' || tracks[0].muted)throw new Error('Nie potwierdzono dokładnie wybranego wejścia USB audio. Wszystkie tory zatrzymano.');
      const all=await platform.mediaDevices.enumerateDevices();
      if(this.disposed || ticket!==this.generation || this.resources!==resources)return;
      const devices:AudioDeviceChoice[]=all.filter(device=>(device.kind==='audioinput'||device.kind==='audiooutput')&&device.deviceId&&!['default','communications'].includes(device.deviceId)).map(device=>({deviceId:device.deviceId,groupId:device.groupId,kind:device.kind as AudioDeviceChoice['kind'],label:device.label}));
      const input=devices.find(device=>device.kind==='audioinput'&&device.deviceId===selection.inputDeviceId);
      const output=devices.find(device=>device.kind==='audiooutput'&&device.deviceId===selection.outputDeviceId);
      if(!input?.label || !output?.label)throw new Error('Nie można potwierdzić nazwanych urządzeń zapisanych dla odsłuchu. Otwórz Ustawienia audio i wybierz je ponownie.');
      if (this.options.isReservedOutput?.(output.deviceId)) throw new Error('To wyjście USB jest zarezerwowane dla głosowego TX. Wybierz inne wyjście odsłuchu.');
      if (isRadioCodec(output)) throw new Error('Wybierz do odsłuchu słuchawki lub głośniki operatora. USB Audio CODEC jest wyjściem do radia.');
      if(input.deviceId===output.deviceId || input.groupId && input.groupId===output.groupId)throw new Error('Odsłuch nie może wracać do tego samego urządzenia USB co wejście radia. Wybierz słuchawki lub głośniki operatora.');
      this.publish({devices,inputLabel:input.label,outputLabel:output.label});
      this.attachDeviceChanges(platform);
      const failTrack=()=>{if(ticket===this.generation)void this.fail('Wejście USB audio zakończyło lub utraciło sygnał urządzenia. Uruchom odbiór ponownie ręcznie.');};
      for(const event of ['ended','mute']) { tracks[0].addEventListener(event,failTrack); resources.unlisten.push(()=>tracks[0].removeEventListener(event,failTrack)); }
      const failContext=()=>{if(ticket===this.generation && this.current.status==='running' && context.state!=='running')void this.fail('Tor audio został wstrzymany przez przeglądarkę. Nie jest wznawiany automatycznie.');};
      const sinkChanged=()=>{if(ticket===this.generation && !sinkReady())void this.fail('Wyjście audio zmieniło się lub zniknęło. Nie użyto wyjścia zastępczego.');};
      context.addEventListener('statechange',failContext);context.addEventListener('sinkchange',sinkChanged);
      resources.unlisten.push(()=>context.removeEventListener('statechange',failContext),()=>context.removeEventListener('sinkchange',sinkChanged));
      const source=context.createMediaStreamSource(stream), analyser=context.createAnalyser(), gain=context.createGain(), gate=context.createGain();
      const lowCut=context.createBiquadFilter(), highCut=context.createBiquadFilter(), workbenchGain=context.createGain(), limiter=context.createWaveShaper();
      lowCut.type='highpass'; highCut.type='lowpass';
      limiter.curve=this.limiterCurve(); limiter.oversample='4x';
      resources.source=source;resources.analyser=analyser;resources.gain=gain;resources.gate=gate;
      resources.workbenchNodes=[lowCut,highCut,workbenchGain,limiter];
      resources.workbenchSettings=validateRxWorkbench(this.workbench,context.sampleRate/2);
      analyser.fftSize=2048;analyser.smoothingTimeConstant=0.75;
      gain.gain.value=this.current.volume/100;
      // Start muted. The dashboard opens RX after VSQL's first positive decision,
      // or immediately when the operator has explicitly selected VSQL OFF.
      gate.gain.value=0;
      if (context.audioWorklet && typeof AudioWorkletNode === 'function') {
        await context.audioWorklet.addModule(speechModule);
        if (this.disposed || ticket !== this.generation || this.resources !== resources) return;
        resources.speech = new AudioWorkletNode(context, 'ft991a-rx-speech', {
          numberOfInputs: 2, channelCount: 1, channelCountMode: 'explicit', outputChannelCount: [1]
        });
        this.vsqlOpen = false;
        resources.speech.port.onmessage = ({data}) => {
          if (resources !== this.resources || data.revision !== this.vsqlRevision) return;
          this.vsqlOpen = data.open;
          this.vsqlNotify?.(data.open);
        };
        if (this.vsqlConfig) resources.speech.port.postMessage({type:'vsql', config:this.vsqlConfig, revision:this.vsqlRevision});
        if (this.notch.auto || this.notch.hz) resources.speech.port.postMessage(this.notch);
        resources.speech.port.postMessage(this.speechMode);
        resources.speech.onprocessorerror = () => {
          if (ticket === this.generation) void this.fail('Procesor mowy RX przestał działać. Uruchom odsłuch ponownie.');
        };
      } else if (this.speechMode !== 'off') {
        throw new Error('Odszumianie mowy RX wymaga AudioWorklet.');
      }
      source.connect(analyser);analyser.connect(lowCut);lowCut.connect(highCut);
      if (resources.speech) {
        source.connect(resources.speech, 0, 1);
        highCut.connect(resources.speech);
        resources.speech.connect(workbenchGain);
      } else {
        highCut.connect(workbenchGain);
      }
      workbenchGain.connect(limiter);limiter.connect(gate);gate.connect(gain);gain.connect(mediaOutput?.destination ?? context.destination);
      if (mediaOutput) {
        resources.unlisten.push(mediaOutput.watch(() => void this.fail('Wyjście odsłuchu przestało odtwarzać.')));
        mediaOutput.setMuted(false);
      }
      this.applyWorkbench(resources,resources.workbenchSettings);
      this.publish({status:'running',sampleRate:context.sampleRate,error:''});
      let stopHistory: (() => void) | undefined;
      let subscription = 0;
      let retry: ReturnType<typeof setTimeout> | undefined;
      const releaseHistory = () => {
        this.stopReplay();
        subscription++;
        clearTimeout(retry);
        stopHistory?.();
        stopHistory = undefined;
        rxHistory.reset();
      };
      const unsubscribeSetting = preRollSeconds.subscribe(seconds => {
        releaseHistory();
        if (!seconds) return;
        let delay = 250;
        const attach = () => {
          const attempt = ++subscription;
          const isCurrent = () => attempt === subscription && this.resources === resources && ticket === this.generation;
          const recover = () => {
            if (!isCurrent()) return;
            releaseHistory();
            retry = setTimeout(attach, delay);
            delay = Math.min(delay * 2, 4000);
          };
          void this.subscribePcm(block => {
            if (!isCurrent()) return;
            delay = 250;
            rxHistory.push(block);
          }, recover, true).then(stop => {
            if (isCurrent()) stopHistory = stop;
            else stop();
          }).catch(recover);
        };
        attach();
      });
      resources.unlisten.push(() => { unsubscribeSetting(); releaseHistory(); });
      const timeData=new Float32Array(analyser.fftSize);
      resources.meter=setInterval(()=>{
        if(ticket!==this.generation)return;
        try {analyser.getFloatTimeDomainData(timeData);let squares=0,peak=0;for(const sample of timeData){squares+=sample*sample;peak=Math.max(peak,Math.abs(sample));}this.publish({rms:Math.sqrt(squares/timeData.length),peak});}
        catch {void this.fail('Odczyt poziomu audio nie powiódł się. Odsłuch zatrzymano.');}
      },100);
    } catch(error) {
      if(this.disposed || ticket!==this.generation)return;
      if(ticket===this.generation){const failure=++this.generation;await this.release(resources);if(failure===this.generation&&!this.disposed)this.publish({status:'error',error:explain(error),rms:null,peak:null,sampleRate:null});}
      throw new Error(explain(error));
    }
  }
  private lastAudibleVolume = 50;
  toggleMonitorMute(): void {
    this.setVolume(this.current.volume > 0 ? 0 : this.lastAudibleVolume);
  }
  setVolume(percent: number): void {
    this.assertLive();
    if(!Number.isFinite(percent)||percent<0||percent>100)throw new Error('Głośność musi mieścić się w zakresie 0-100%.');
    if (percent > 0) this.lastAudibleVolume = percent;
    this.publish({volume:percent});
    if(this.resources?.gain)this.resources.gain.gain.setTargetAtTime(percent/100,this.resources.context.currentTime,0.02);
  }
  setSpeechEnhancement(mode: SpeechEnhancementMode): void {
    this.assertLive();
    if (this.current.status === 'running' && !this.resources?.speech && mode !== 'off') {
      throw new Error('Odszumianie mowy RX wymaga AudioWorklet.');
    }
    this.speechMode = mode;
    this.resources?.speech?.port.postMessage(mode);
  }
  setRxWorkbench(settings: RxWorkbenchSettings): void {
    this.assertLive();
    const resources=this.resources;
    const valid=validateRxWorkbench(settings,resources?.context.sampleRate ? resources.context.sampleRate/2 : 4000);
    this.workbench=valid;
    if(resources){resources.workbenchSettings=valid;if(resources.workbenchNodes)this.applyWorkbench(resources,valid);}
  }
  private applyWorkbench(resources: Resources, settings: RxWorkbenchSettings): void {
    const [lowCut,highCut,workbenchGain,limiter]=resources.workbenchNodes as [BiquadFilterNode,BiquadFilterNode,GainNode,WaveShaperNode];
    const now=resources.context.currentTime;
    lowCut.frequency.setTargetAtTime(settings.band.lowHz,now,0.025);
    highCut.frequency.setTargetAtTime(settings.band.highHz,now,0.025);
    workbenchGain.gain.setTargetAtTime(settings.gainPercent/100,now,0.025);
    limiter.curve=settings.limiter?this.limiterCurve():null;
  }
  private limiterCurve(): Float32Array<ArrayBuffer> {
    const curve=new Float32Array(new ArrayBuffer(2049*Float32Array.BYTES_PER_ELEMENT));
    for(let i=0;i<curve.length;i++){const x=(i*2)/(curve.length-1)-1;curve[i]=Math.tanh(x*1.6)/Math.tanh(1.6);}
    return curve;
  }
  setRxGateOpen(open: boolean): void {
    const resources = this.resources;
    if (this.vsqlConfig && !resources?.speech) open = false;
    if (resources?.gate && resources.gateOpen !== open) {
      resources.gateOpen = open;
      const gain = resources.gate.gain;
      const now = resources.context.currentTime;
      gain.cancelAndHoldAtTime(now);
      gain.linearRampToValueAtTime(open ? 1 : 0, now + 0.008);
    }
  }
  subscribePcm = (onBlock: Parameters<RxPcmSubscribe>[0], onEnd: Parameters<RxPcmSubscribe>[1], allowFrameGaps = false) => {
    const resources = this.resources;
    if (this.current.status !== 'running' || !resources?.source) return Promise.reject(new Error('Najpierw uruchom jawnie odbiór USB RX.'));
    if (!resources.tap || resources.tap.stopped) resources.tap = new PcmTap(resources.context, resources.source);
    return resources.tap.subscribe(onBlock, onEnd, allowFrameGaps);
  };
  replayRecent(): void {
    const r = this.resources;
    if (!r?.gain || !r.gate || this.current.status !== 'running' ||
        r.context.state !== 'running' || !(r.mediaOutput ? r.mediaOutput.ready : r.context.sinkId === this.current.outputDeviceId) ||
        this.options.isReservedOutput?.(this.current.outputDeviceId)) {
      throw new Error('Najpierw uruchom odsłuch na wybranym wyjściu RX.');
    }
    if (r.replay) { this.stopReplay(); return; }
    const clip = rxHistory.recent(10);
    if (!clip) throw new Error('Brak próbek. Sprawdź bufor RX w ustawieniach audio.');
    const buffer = r.context.createBuffer(1, clip.pcm.length, clip.rate);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < channel.length; i++) channel[i] = clip.pcm[i] / 32768;
    const player = r.context.createBufferSource();
    player.buffer = buffer;
    player.connect(r.gain);
    r.gate.disconnect(r.gain);
    r.replay = player;
    player.onended = () => { if (this.resources === r && r.replay === player) this.stopReplay(); };
    try { player.start(); this.publish({replaying:true}); }
    catch (error) { this.stopReplay(); throw error; }
  }
  stopReplay(): void {
    const r = this.resources;
    if (!r?.replay) return;
    const player = r.replay;
    r.replay = undefined;
    player.onended = null;
    player.stop();
    player.disconnect();
    if (r.gain) r.gate?.connect(r.gain);
    this.publish({replaying:false});
  }
  getAnalyser(): AnalyserNode | null { return this.current.status==='running'?this.resources?.analyser??null:null; }
  async stopRx(): Promise<void> { const ticket=++this.generation;const resources=this.resources;await this.release(resources);if(ticket===this.generation&&!this.disposed)this.publish({status:'idle',error:'',sampleRate:null,rms:null,peak:null}); }
  private async fail(message: string): Promise<void> { const ticket=++this.generation;const resources=this.resources;await this.release(resources);if(ticket===this.generation&&!this.disposed)this.publish({status:'error',error:message,sampleRate:null,rms:null,peak:null}); }
  private async release(resources: Resources | null): Promise<void> {
    if(!resources)return;
    if(this.resources===resources){this.stopReplay();this.resources=null;}
    if (resources.speech) { resources.speech.onprocessorerror = null; resources.speech.port.close(); }
    resources.tap?.close('Odbiór USB RX zakończony.');
    clearInterval(resources.meter);resources.unlisten.forEach(remove=>remove());resources.unlisten=[];
    resources.mediaOutput?.close();
    stopTracks(resources.stream);resources.stream=null;
    for(const node of [resources.source,resources.analyser,...(resources.workbenchNodes??[]),resources.speech,resources.gain,resources.gate]) {try{node?.disconnect();}catch{/* Already detached. */}}
    try {if(resources.context.state!=='closed')await resources.context.close();}catch{/* Tracks and graph are already detached. */}
  }
  dispose(): void {
    this.disposed=true;this.generation++;
    if(this.deviceListener&&this.attachedPlatform)this.attachedPlatform.mediaDevices.removeEventListener('devicechange',this.deviceListener);
    if(this.pageHideListener&&this.attachedPlatform?.lifecycleTarget)this.attachedPlatform.lifecycleTarget.removeEventListener('pagehide',this.pageHideListener);
    this.pageHideListener=null;this.deviceListener=null;void this.release(this.resources);
  }
}
