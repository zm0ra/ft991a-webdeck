// SPDX-License-Identifier: GPL-3.0-only
import { TRACE_MIN_HZ, TRACE_DEFAULT_MAX_HZ, TRACE_MAX_HZ, type CwAudioMaxHz } from './trace-tuning';
import type { RxPcmBlock } from '../../audio/rx-pcm';
import { CwSender, CwTraceFilter } from './selected-trace';
import { CwRxWorkerClient, type CwDecodedWord } from './worker-client';

export interface CwActivityTrack {
  id: string;
  /** Time of last detected mark, UTC milliseconds. */
  at: number;
  pitch: number;
  wpm: number | null;
  snr: number;
  sender: string;
  addressee: string;
  message: string;
  /** Confirmed self-identification in an unanswered general call, after key-up. */
  cq: boolean;
  /** RST copied in a directed exchange. */
  report: string;
}

const rate = 48000;
const frameSize = 2048;
const maxTracks = 3; // The modem ABI supports three independent decoder sessions per worker.
const transmissionGap = 2400;
const persistence = 90000;
const call = /^(?:[A-Z0-9]+\/)?(?=[A-Z0-9]*[A-Z])[A-Z0-9]{1,5}\d[A-Z]{1,5}(?:\/[A-Z0-9]+)?$/;

export function readExchange(words: string) {
  const tokens = words.split(/\s+/);
  const identifier = new CwSender();
  let sender = '', addressee = '', report = '', general = false;
  for (let i=0; i<tokens.length; i++) {
    const token = tokens[i];
    const identified = identifier.read(token, i);
    if (identified) {
      sender = identified;
      if (tokens[i-1] === 'DE') {
        const to = tokens[i-2] ?? '';
        addressee = call.test(to) && to !== sender ? to : '';
        general = !addressee && tokens.slice(Math.max(0,i-5), i-1).includes('CQ');
        report = '';
      } else general = true;
    }
    if (addressee && /^[1-5][1-9N][1-9N]$/.test(token)) report = token.replace(/N/g,'9');
  }
  return {sender, addressee, general, report};
}

// Original-rate Hann-windowed probes avoid aliasing strong high audio tones into the CW passband.
const step = 25;
const frequencies = Array.from({length:(TRACE_MAX_HZ-TRACE_MIN_HZ)/step+3}, (_,i)=>TRACE_MIN_HZ-step+i*step);
const hann = Float64Array.from({length:frameSize}, (_,i)=>0.5-0.5*Math.cos(2*Math.PI*i/(frameSize-1)));
const coefficients = frequencies.map(hz=>2*Math.cos(2*Math.PI*hz/rate));
type Peak = {pitch:number; snr:number};

const median=(series:number[])=>[...series].sort((a,b)=>a-b)[Math.floor(series.length/2)];

function carriers(pcm:Int16Array, maxHz:CwAudioMaxHz): Peak[] {
  const samples = Float64Array.from(pcm,(x,i)=>x*hann[i]);
  const power = coefficients.slice(0,(maxHz-TRACE_MIN_HZ)/step+3).map(c=>{
    let a=0, b=0;
    for (let i=0; i<samples.length; i++) {
      const y=samples[i]+c*a-b;
      b=a; a=y;
    }
    return 10*Math.log10(Math.max(1,a*a+b*b-c*a*b));
  });
  const floor = median(power);
  // Limit sidelobes of strong signals, single noise bins and very quiet AGC noise.
  const gate = Math.max(78, floor+14, Math.max(...power)-30);
  const result:Peak[] = [];
  for (let i=1;i<power.length-1;i++) {
    const p=power[i], l=power[i-1], r=power[i+1];
    if (p<gate || l>=p || r>=p) continue;
    // Use the local receiver passband as the noise reference as well.
    // Wide dark FFT margins around a narrow RX filter do not establish S/N.
    const shoulders=power.slice(Math.max(0,i-8),Math.max(0,i-2)).concat(power.slice(i+3,i+9));
    const localFloor=Math.max(floor,median(shoulders));
    if (p-localFloor<10) continue;
    const pitch=frequencies[i]+step*(l-r)/(2*(l-2*p+r));
    if(pitch>=TRACE_MIN_HZ && pitch<=maxHz) result.push({pitch,snr:p-localFloor});
  }
  return result.sort((a,b)=>b.snr-a.snr);
}

interface Lane {
  row:CwActivityTrack;
  filter:CwTraceFilter;
  pitches:number[];
  marks:number;
  operation:string;
  center:number;
  general:boolean;
  words:string[];
}
interface AudioFrame { pcm:Int16Array; frame:number; at:number }
type Client = Pick<CwRxWorkerClient,'startSession'|'pushBlock'|'cancelSession'|'dispose'>;

// Limit adjacent carriers for the modem's phase-coherence measurement. Keep a
// broadband component so its noise-reference bins continue to follow RX noise.
function channelPcm(lane:Lane, pcm:Int16Array) {
  const isolated=lane.filter.process(pcm);
  for (let i=0;i<pcm.length;i++) isolated[i]=Math.round(0.85*isolated[i]+0.15*pcm[i]);
  return isolated;
}

function emptyRow(at:number, pitch:number, snr:number):CwActivityTrack {
  return {id:'cw-'+crypto.randomUUID(),at,pitch,snr,wpm:null,sender:'',addressee:'',message:'',report:'',cq:false};
}

export class CwActivityReceiver {
  private pcm = new Int16Array(frameSize);
  private filled = 0;
  private expected:number|null = null;
  private generation = 0;
  private client:Client|null = null;
  private lanes:Lane[] = [];
  private history:CwActivityTrack[] = [];
  private queue:AudioFrame[] = [];
  private running = false;
  private sessions = 0;
  private prior:AudioFrame[] = [];
  private probes:{pitch:number; frame:number}[] = [];
  private lastError = '';

  constructor(private readonly createClient:()=>Client = ()=>new CwRxWorkerClient(), private readonly maxHz:CwAudioMaxHz=TRACE_DEFAULT_MAX_HZ) {}

  get error() { return this.lastError; }

  reset() {
    this.generation++;
    this.client?.dispose(); this.client=null; this.sessions=0;
    this.lanes=[]; this.queue=[]; this.history=[]; this.prior=[]; this.probes=[];
    this.filled=0; this.expected=null; this.running=false; this.lastError='';
  }

  push(block:RxPcmBlock, at=Date.now()):CwActivityTrack[] {
    if (block.rate!==rate || !(block.pcm instanceof Int16Array) || !Number.isSafeInteger(block.frame) || block.frame<0) {
      this.reset(); return [];
    }
    if ((this.expected!==null && this.expected!==block.frame) || this.queue.length>32) this.reset();
    this.expected=block.frame+block.pcm.length;
    for (let i=0; i<block.pcm.length;) {
      const count=Math.min(this.pcm.length-this.filled,block.pcm.length-i);
      this.pcm.set(block.pcm.subarray(i,i+count),this.filled);
      this.filled+=count; i+=count;
      if (this.filled===frameSize) {
        this.queue.push({pcm:this.pcm,frame:block.frame+i-frameSize,at:at-(block.pcm.length-i)*1000/rate});
        this.filled=0; this.pcm=new Int16Array(frameSize);
      }
    }
    if (!this.running && this.queue.length) void this.drain();
    return [...this.history,...this.lanes.filter(l=>l.row.message).map(l=>({
      ...l.row,cq:l.general && !!l.row.sender && at-l.row.at>=Math.max(800,10000/(l.row.wpm || 12))
    }))].filter(row=>at-row.at<persistence).map(row=>({...row})).sort((a,b)=>b.at-a.at);
  }

  private async drain() {
    const generation=this.generation;
    this.running=true;
    try {
      while (this.queue.length && generation===this.generation) {
        await this.process(this.queue.shift()!,generation);
      }
    } catch (error) {
      if (generation===this.generation) {
        this.reset();
        this.lastError=error instanceof Error ? error.message : 'Błąd dekodera aktywności CW.';
      }
    } finally { if (generation===this.generation) this.running=false; }
  }

  private archive(lane:Lane) {
    if (lane.row.message) this.history=[...this.history.slice(-23),{...lane.row,cq:lane.general && !!lane.row.sender}];
  }

  private receiveWords(lane:Lane, words:CwDecodedWord[]) {
    if (!words.length) return;
    const center=median(lane.pitches);
    const scatter=median(lane.pitches.map(hz=>Math.abs(hz-center)));
    const supported=lane.marks>=2 && lane.pitches.length>=5 && scatter<2.8;
    lane.marks=0;
    if (!supported) return;
    for (const word of words) {
      lane.words.push(word.text);
      const text=lane.words.join(' ');
      const exchange=readExchange(text);
      if (exchange.sender && lane.row.sender && exchange.sender!==lane.row.sender) {
        lane.general=false;
        this.archive(lane);
        lane.row=emptyRow(lane.row.at,lane.row.pitch,lane.row.snr);
        const de=lane.words.lastIndexOf('DE');
        lane.words=lane.words.slice(de>=0 ? Math.max(0,de-2) : -3);
      }
      lane.words=lane.words.slice(-80);
      const current=readExchange(lane.words.join(' '));
      Object.assign(lane.row,{sender:current.sender,addressee:current.addressee,report:current.report,
        message:lane.words.join(' '),wpm:word.wpm || null});
      lane.general=current.general;
    }
  }

  private async process(frame:AudioFrame,generation:number) {
    for (const lane of [...this.lanes]) {
      if (frame.at-lane.row.at<transmissionGap) continue;
      this.archive(lane);
      this.lanes=this.lanes.filter(other=>other!==lane);
      await this.client?.cancelSession(lane.operation);
      if (generation!==this.generation) return;
    }
    if (!this.lanes.length && this.sessions>=200) {
      this.client?.dispose(); this.client=null; this.sessions=0;
    }
    const seen=new Set<Lane>();
    this.probes=this.probes.filter(p=>frame.frame-p.frame<=3*frameSize);
    for (const peak of carriers(frame.pcm,this.maxHz)) {
      for (const previous of this.history) {
        if (previous.cq && Math.abs(previous.pitch-peak.pitch)<38) previous.cq=false;
      }
      let lane=this.lanes.find(l=>Math.abs(l.center-peak.pitch)<38);
      if (!lane) {
        if (this.lanes.length>=maxTracks) continue;
        // A transient noise peak may cross the local threshold, but actual
        // marks recur near the same interpolated frequency.
        if (!this.probes.some(p=>Math.abs(p.pitch-peak.pitch)<4)) {
          this.probes.push({pitch:peak.pitch,frame:frame.frame});
          continue;
        }
        this.client ??= this.createClient();
        const center=Math.round(peak.pitch);
        const operation=await this.client.startSession(center);
        if (generation!==this.generation) return;
        this.sessions++;
        lane={center,operation,row:emptyRow(frame.at,center,peak.snr),general:false,words:[],
          filter:new CwTraceFilter(center,rate,130),pitches:[],marks:0};
        this.lanes.push(lane);
        for (const prior of this.prior) {
          await this.client.pushBlock(operation,{...prior,rate,pcm:channelPcm(lane,prior.pcm)});
          if (generation!==this.generation) return;
        }
      }
      if (seen.has(lane)) continue;
      seen.add(lane);
      // Once silence was sufficient for a reply, the next key-down begins an
      // unidentified transmission even if the previous operator omitted K.
      const silence=frame.at-lane.row.at;
      if (lane.row.message && silence>=Math.max(800,10000/(lane.row.wpm || 12))) {
        lane.general=false;
        this.archive(lane);
        lane.row=emptyRow(frame.at,peak.pitch,peak.snr);
        lane.words=[]; lane.marks=0;
      }
      lane.marks++;
      lane.pitches.push(peak.pitch);
      if (lane.pitches.length>21) lane.pitches.shift();
      lane.row.pitch=Math.round(median(lane.pitches));
      lane.row.snr=Math.round(peak.snr*10)/10;
      lane.row.at=frame.at;
    }
    for (const lane of this.lanes) {
      const result=await this.client!.pushBlock(lane.operation,{rate,frame:frame.frame,pcm:channelPcm(lane,frame.pcm)});
      if (generation!==this.generation) return;
      this.receiveWords(lane,result.words);
    }
    this.prior.push(frame);
    if(this.prior.length>4) this.prior.shift();
  }
}
