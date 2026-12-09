// SPDX-License-Identifier: GPL-3.0-only
import { readFile } from 'node:fs/promises';
import { runInThisContext } from 'node:vm';
import { expect, it } from 'vitest';
import { CwActivityReceiver, readExchange } from '../../src/lib/features/cw-decode/activity';
import { CwRxWorkerClient, type CwWorkerLike } from '../../src/lib/features/cw-decode/worker-client';
import { prepareCwWav } from '../../src/lib/features/cw-decode/prepare-wav';
import { parseCwWav } from '../../src/lib/features/cw-decode/wav';
import { createModemProcessor, wrapGoCall, type ModemRequest } from '../../src/workers/modem.worker';

it('attributes a directed report only to its addressed exchange',()=>{
  expect(readExchange('SP4ABC DE SP3XYZ RST 5NN K')).toEqual({sender:'SP3XYZ',addressee:'SP4ABC',general:false,report:'599'});
  expect(readExchange('5NN TU')).toEqual({sender:'',addressee:'',general:false,report:''});
  expect(readExchange('CQ CQ DE SP3XYZ K')).toEqual({sender:'SP3XYZ',addressee:'',general:true,report:''});
});

async function goClient(){
  runInThisContext(await readFile('static/wasm/wasm_exec.js','utf8'));
  const Go=Reflect.get(globalThis,'Go');
  const go=new Go();
  const {instance}=await WebAssembly.instantiate(await readFile('static/wasm/modem.wasm'),go.importObject);
  void go.run(instance);
  const processor=createModemProcessor(async()=>wrapGoCall(Reflect.get(globalThis,'__webDeckModemCall')));
  return ()=>{
    let listener:((event:{data:unknown})=>void)|undefined;
    const worker:CwWorkerLike={
      postMessage(q) { void processor.process(q as ModemRequest).then(data=>listener?.({data})); },
      addEventListener(_type,fn){listener=fn;},removeEventListener(){listener=undefined;},terminate(){}
    };
    return new CwRxWorkerClient(worker);
  };
}

async function signal(text:string,wpm:number,pitch:number) {
  return parseCwWav(prepareCwWav(text,wpm,pitch).wav.buffer);
}

it('decodes simultaneous calls at separate pitches and does not inherit identity on the next transmission',async()=>{
  const receiver=new CwActivityReceiver(await goClient());
  const a=await signal('CQ CQ DE SP1ABC K',16,650);
  const b=await signal('SP4ABC DE SP3XYZ 5NN K',22,925);
  const next=await signal('5NN TU',16,650);
  // The next station starts before the 2.4 s lane retirement timeout.
  const nextOffset=Math.max(a.length,b.length)+48000/2;
  const mixed=new Int16Array(nextOffset+next.length+3*48000);
  for(let i=0;i<Math.max(a.length,b.length);i++) mixed[i]=(a[i]||0)+(b[i]||0);
  mixed.set(next,nextOffset);
  let confirmedCq=false;
  let snapshot:ReturnType<typeof receiver.push>=[];
  for(let frame=0;frame<mixed.length;frame+=2048){
    const pcm=mixed.subarray(frame,frame+2048);
    snapshot=receiver.push({pcm,frame,rate:48000},1700000000000+(frame+pcm.length)/48);
    confirmedCq ||= snapshot.some(t=>t.sender==='SP1ABC' && t.cq);
    await new Promise<void>(resolve=>setImmediate(resolve));
  }
  expect(receiver.error).toBe('');
  const calling=snapshot.find(t=>t.sender==='SP1ABC');
  const directed=snapshot.find(t=>t.sender==='SP3XYZ');
  expect(confirmedCq).toBe(true);
  expect(calling,JSON.stringify(snapshot)).toMatchObject({cq:false});
  expect(Math.abs(calling!.pitch-650)).toBeLessThan(3);
  expect(directed,JSON.stringify(snapshot)).toMatchObject({cq:false,addressee:'SP4ABC',report:'599'});
  expect(Math.abs(calling!.wpm!-16)).toBeLessThan(3);
  expect(Math.abs(directed!.wpm!-22)).toBeLessThan(3);
  expect(snapshot.some(t=>t.sender==='' && t.message.includes('5NN'))).toBe(true);
  receiver.reset();
},30000);

function noise(seconds:number, bandwidth:number, center=950) {
  const pcm=new Int16Array(seconds*48000);
  let seed=157823, a=0, b=0;
  const radius=Math.exp(-Math.PI*bandwidth/48000);
  const c=2*radius*Math.cos(2*Math.PI*center/48000);
  for(let i=0;i<pcm.length;i++) {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    const white=2*seed/0x100000000-1;
    const y=white+c*a-radius*radius*b;
    pcm[i]=Math.max(-32768,Math.min(32767,Math.round(bandwidth ? (y-a)*6000*Math.sqrt(1-radius*radius) : white*4000)));
    b=a; a=y;
  }
  return pcm;
}

async function replayActivity(pcm:Int16Array, receiver:CwActivityReceiver){
  const found=new Map<string,number[]>();
  let snapshot:ReturnType<typeof receiver.push>=[];
  for(let frame=0;frame<pcm.length;frame+=2048){
    const block=pcm.subarray(frame,frame+2048);
    snapshot=receiver.push({pcm:block,frame,rate:48000},1700000000000+(frame+block.length)/48);
    for(const row of snapshot){
      const samples=found.get(row.id) ?? [];
      samples.push(row.pitch); found.set(row.id,samples);
    }
    await new Promise<void>(resolve=>setImmediate(resolve));
  }
  expect(receiver.error).toBe('');
  receiver.reset();
  return {found,snapshot};
}

it('does not publish transmitters in white noise or receiver-filtered noise alone',async()=>{
  for(const bandwidth of [0,250,70,30]){
    const receiver=new CwActivityReceiver(await goClient());
    const {snapshot,found}=await replayActivity(noise(15,bandwidth,873),receiver);
    expect(found.size,JSON.stringify({bandwidth,snapshot})).toBe(0);
  }
},30000);

it('tracks an off-bin keyed station mixed with receiver-filtered noise',async()=>{
  const carrier=await signal('CQ CQ DE SP4ABC K',20,743);
  const pcm=noise(Math.ceil(carrier.length/48000)+3,180,850);
  for(let i=0;i<carrier.length;i++) pcm[i]+=Math.round(.7*carrier[i]);
  const {found,snapshot}=await replayActivity(pcm,new CwActivityReceiver(await goClient()));
  const row=snapshot.find(x=>x.sender==='SP4ABC');
  expect(row,JSON.stringify(snapshot)).toBeDefined();
  const pitch=found.get(row!.id)!;
  expect(Math.max(...pitch.map(x=>Math.abs(x-743)))).toBeLessThanOrEqual(4);
  expect(found.size).toBe(1);
},30000);

it('receives CW above 2.5 kHz when the operator opens the wide audio span',async()=>{
  const rate=48000;
  const source=await signal('CQ CQ DE SP4ABC K',17,1000);
  // A 12-sample offset is a quarter-cycle of the original 1 kHz keyer.
  // Recover its amplitude and preserve the original timing on the upper carrier.
  const pcm=new Int16Array(source.length+rate*2);
  for (let i=0;i<source.length;i++) {
    pcm[i]=Math.round(Math.hypot(source[i],source[i-12] || 0)*Math.sin(2*Math.PI*3723*i/rate));
  }
  const narrow=await replayActivity(pcm,new CwActivityReceiver(await goClient()));
  expect(narrow.found.size).toBe(0);
  const wide=await replayActivity(pcm,new CwActivityReceiver(await goClient(),4000));
  const caller=wide.snapshot.find(r=>r.sender==='SP4ABC');
  expect(caller,JSON.stringify(wide.snapshot)).toBeDefined();
  expect(Math.abs(caller!.pitch-3723)).toBeLessThan(3);
},30000);
