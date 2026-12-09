import {expect,test} from '@playwright/test';
import {readFile} from 'node:fs/promises';

for(const mode of ['aprs','sstv'] as const) test(mode+' offline WASM round trip without an operator view',async({page})=>{
  await page.route('**/modem-test.html',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Offline modem test</title>'}));
  await page.goto('/modem-test.html');
  await page.addScriptTag({url:'/wasm/wasm_exec.js'});
  const png = mode==='sstv' ? [...await readFile('core/testdata/red-1x1.png')] : [];
  const text='N0CALL>APRS:!4903.50N/07201.75W-WEBDECK TEST';
  const proof=await page.evaluate(async({mode,png,text})=>{
    const blocked=()=>{throw new Error('Modems must not open devices or play audio');};
    Object.defineProperty(navigator,'serial',{value:{getPorts:blocked,requestPort:blocked}});
    Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:blocked,enumerateDevices:blocked}});
    HTMLMediaElement.prototype.play=blocked;
    const host=window as unknown as {
      Go:new()=>{importObject:WebAssembly.Imports;run(instance:WebAssembly.Instance):Promise<void>};
      __webDeckModemCall:(header:string,data:Uint8Array)=>{header:string;data:Uint8Array};
    };
    const runtime=new host.Go();
    const wasm=await WebAssembly.instantiate(await (await fetch('/wasm/modem.wasm')).arrayBuffer(),runtime.importObject);
    void runtime.run(wasm.instance);
    let serial=0;
    function call(action:string,operationId:string,data:Uint8Array=new Uint8Array(),extra:Record<string,unknown>={}) {
      const header={abiVersion:1,requestId:'q'+(++serial),operationId,epoch:'offline',generation:1,rate:48000,mode,action,...extra};
      const response=host.__webDeckModemCall(JSON.stringify(header),data);
      const result=JSON.parse(response.header);
      if(!result.ok)throw new Error(JSON.stringify(result.error));
      return {...result,data:response.data};
    }
    call('reset','setup');
    const encoded=call('encode','encode',Uint8Array.from(png),mode==='sstv'?{sstvMode:'Martin M1'}:{text});
    call('start','receive');
    const frames:string[]=[];
    for(let offset=0;offset<encoded.data.length;offset+=65536){
      const answer=call('push','receive',encoded.data.subarray(offset,offset+65536),{sampleIndex:offset/2});
      frames.push(...(answer.texts??[]));
    }
    const result=call('finish','receive');
    return {samples:encoded.samples,format:encoded.format,bytes:encoded.data.length,frames:[...frames,...(result.texts??[])],
      width:result.width,height:result.height,signature:Array.from(result.data.slice(0,8))};
  },{mode,png,text});
  expect(proof.format).toBe('pcm-s16le');
  expect(proof.bytes).toBe(proof.samples*2);
  expect(proof.samples).toBeGreaterThan(0);
  expect(proof.samples).toBeLessThanOrEqual(48000*150);
  if(mode==='aprs') expect(proof.frames).toEqual([text]);
  else {
    expect(proof.samples).toBeGreaterThan(48000*60);
    expect([proof.width,proof.height]).toEqual([320,256]);
    expect(proof.signature).toEqual([137,80,78,71,13,10,26,10]);
  }
});
