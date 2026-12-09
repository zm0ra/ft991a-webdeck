import {createBrowserModem} from '../../modem/client';
import type {RxPcmSubscribe,RxPcmBlock} from '../../audio/rx-pcm';

export async function receiveAprs(subscribe:RxPcmSubscribe,onframes:(frames:string[])=>void,onend:(reason:string)=>void,signal:AbortSignal,create:()=>Pick<ReturnType<typeof createBrowserModem>,'startAprsRx'|'dispose'>=()=>createBrowserModem('aprs')) {
  type Decoder = {client:ReturnType<typeof create>;push:(pcm:Int16Array)=>Promise<string[]>;samples:number};
  const owned=new Set<ReturnType<typeof create>>();
  let primary:Decoder, standby:Decoder|undefined, next:number|undefined, off:(()=>void)|undefined;
  let draining=false,closed=false;
  const queue:Int16Array[]=[];
  function close(){
    if(closed)return;
    closed=true;off?.();queue.length=0;
    for(const client of owned)client.dispose();
    owned.clear();signal.removeEventListener('abort',close);
  }
  function fail(reason:string){if(!closed){close();onend(reason);}}
  async function decoder():Promise<Decoder>{
    const client=create();owned.add(client);
    return {client,push:await client.startAprsRx(),samples:0};
  }
  async function drain(){
    if(draining)return;draining=true;
    try{
      while(queue.length && !closed){
        const pcm=queue.shift()!;
        // The WASM receiver has a 150 s budget. Warm the successor with 30 s
        // of continuous input so a packet crossing the handover stays intact.
        if(!standby && primary.samples>=48000*115)standby=await decoder();
        if(closed)return;
        const frames=await primary.push(pcm);primary.samples+=pcm.length;
        if(!closed && frames.length)onframes(frames);
        if(standby && !closed){
          await standby.push(pcm);standby.samples+=pcm.length;
          if(standby.samples>=48000*30){
            primary.client.dispose();owned.delete(primary.client);primary=standby;standby=undefined;
          }
        }
      }
    }catch(error){fail(error instanceof Error?error.message:'Błąd dekodowania APRS.');}
    finally{draining=false;}
  }
  function block(b:RxPcmBlock){
    if(closed)return;
    if(b.rate!==48000 || !(b.pcm instanceof Int16Array) || b.pcm.length!==2048 || !Number.isSafeInteger(b.frame) || b.frame<0 || (next!==undefined && b.frame!==next)){fail('Przerwa w PCM lub format inny niż mono 48 kHz. Uruchom monitor ponownie.');return;}
    if(queue.length>=64){fail('Dekoder nie nadąża za strumieniem PCM.');return;}
    next=b.frame+b.pcm.length;queue.push(b.pcm);void drain();
  }
  if(signal.aborted)return;
  signal.addEventListener('abort',close,{once:true});
  try {
    primary=await decoder();if(closed)return;
    const unsubscribe=await subscribe(block,fail);
    if(closed)unsubscribe();else off=unsubscribe;
  }catch(error){close();throw error;}
}
