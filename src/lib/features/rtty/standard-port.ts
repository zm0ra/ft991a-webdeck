import {NativeFskIntent,standardShift,type ShiftRun} from './native-fsk';
export interface StandardPort {
 readable?:ReadableStream<Uint8Array>|null;
 getInfo?():{usbVendorId?:number;usbProductId?:number};
 open(options:{baudRate:number;flowControl:'none'}):Promise<void>;
 close():Promise<void>;
 setSignals(signals:{dataTerminalReady?:boolean;requestToSend?:boolean}):Promise<void>;
}
// Open asserts DTR and RTS on the measured macOS driver. All radio PTT
// assignments must be read back inactive before invoking this transport.
export const standardFskOpenAccepted = true;
export function validateFskPttRouting(raw: readonly string[]):void {
 if(raw.length!==5 || raw.some(value=>value!=='0'))throw Error('Ustaw PTT SELECT na DAKY dla AM, DATA, FM i SSB oraz PC KEYING na OFF przed otwarciem Standard.');
}
export class StandardFskPort {
 private port?:StandardPort;
 private connecting=false;
 private revision=0;
 private intent?:NativeFskIntent;
 async connect(serial:{requestPort(options:{filters:{usbVendorId:number;usbProductId:number}[]}):Promise<StandardPort>},shift:'DTR'|'RTS',ptt:'DTR'|'RTS'|'separate'){
  if(!standardFskOpenAccepted)throw Error('FSK zablokowane: otwarcie portu Standard uruchomiło zewnętrzne PTT podczas próby.');
  if(this.port||this.connecting)throw Error('Port Standard jest już otwarty lub trwa łączenie.');
  this.connecting=true;
  const revision=++this.revision;
  let opened:StandardPort|undefined;
  try {
  const port=await serial.requestPort({filters:[{usbVendorId:0x10c4,usbProductId:0xea70}]});
  if(revision!==this.revision)throw Error('Anulowano wybór Standard.');
  const write=standardShift(port,shift,ptt,true);
  await port.open({baudRate:9600,flowControl:'none'});
  opened=port;
  if(revision!==this.revision)throw Error('Anulowano otwieranie Standard.');
  await port.setSignals({dataTerminalReady:false,requestToSend:false});
  await write(true);
  if(revision!==this.revision)throw Error('Anulowano otwieranie Standard.');
  this.port=port;opened=undefined;
  }finally{try{if(opened)await opened.close();}finally{this.connecting=false;}}
 }
 get ready(){return Boolean(this.port);}
 async send(runs:ShiftRun[],shift:'DTR'|'RTS',ptt:'DTR'|'RTS'|'separate',reverse:boolean,
   verify:()=>Promise<void>,key:()=>Promise<void>,release:()=>Promise<void>){
  if(!this.port||this.intent)throw Error('Port Standard nie jest gotowy.');
  const port=this.port;
  const write=standardShift(port,shift,ptt,!reverse);
  let released=false;
  const releaseLines=async()=>{
    released=true;
    const results=await Promise.allSettled([
      Promise.resolve().then(()=>port.setSignals({dataTerminalReady:false,requestToSend:false})),
      Promise.resolve().then(release)
    ]);
    const failure=results.find(result=>result.status==='rejected');
    if(failure?.status==='rejected')throw failure.reason;
  };
  const intent=this.intent=new NativeFskIntent({
   verifyTxRoute:verify,key,shift:mark=>released?Promise.resolve():write(mark),releaseAndConfirmRx:releaseLines,now:()=>performance.now(),
   waitUntil:(deadline,signal)=>new Promise((resolve,reject)=>{
    const cancel=()=>{clearTimeout(timer);reject(Error('FSK zatrzymane.'));};
    const timer=setTimeout(()=>{signal.removeEventListener('abort',cancel);resolve();},Math.max(0,deadline-performance.now()));
    if(signal.aborted)cancel();else signal.addEventListener('abort',cancel,{once:true});
   })
  });
  try{await intent.send(runs,8);}finally{this.intent=undefined;}
 }
 stop(){return this.intent?.stop()??Promise.resolve();}
 async close(){this.revision++;try{await this.stop();}finally{const port=this.port;this.port=undefined;await port?.close();}}
}
export function fskFrame(text:string):ShiftRun[]{
 const letters="\x00E\nA SIU\rDRJNFCKTZLWHYPQOBG\x00MXV\x00";
 const figures="\x003\n- '87\r$4\x07,!:(5\")2#6019?&\x00./;\x00";
 const normalized=text.toUpperCase().replace(/\r?\n/g,'\r\n');
 if(!normalized.length||normalized.length>160)throw Error('Limit wiadomości FSK wynosi 160 znaków ITA2.');
 let table=letters;
 const codes=[31];
 for(const c of normalized){
  if(c.charCodeAt(0)<32&&c!=='\r'&&c!=='\n')throw Error('Nieobsługiwany znak ITA2.');
  let code=table.indexOf(c);
  if(code<0){table=table===letters?figures:letters;codes.push(table===letters?31:27);code=table.indexOf(c);}
  if(code<0)throw Error('Nieobsługiwany znak ITA2: '+c);
  codes.push(code);
 }
 const runs:ShiftRun[]=[{mark:true,halfBits:16}];
 for(const code of codes){
  runs.push({mark:false,halfBits:2});
  for(let i=0;i<5;i++)runs.push({mark:Boolean(code&(1<<i)),halfBits:2});
  runs.push({mark:true,halfBits:3});
 }
 runs.push({mark:true,halfBits:8});
 const merged:ShiftRun[]=[];
 for(const run of runs){
  const previous=merged.at(-1);
  if(previous?.mark===run.mark)previous.halfBits+=run.halfBits;else merged.push({...run});
 }
 return merged;
}
