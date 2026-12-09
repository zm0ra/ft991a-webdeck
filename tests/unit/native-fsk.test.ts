import {expect,it} from 'vitest';
import {NativeFskIntent,nativeFskModes} from '../../src/lib/features/rtty/native-fsk';

it.each(['RTTY-L','RTTY-U'])('uses A for RX and the selected VFO for %s TX', mode=>{
  expect(nativeFskModes(mode,'USB','B')).toEqual({rx:true,tx:false});
  expect(nativeFskModes('USB',mode,'B')).toEqual({rx:false,tx:true});
  expect(nativeFskModes(mode,'USB','A')).toEqual({rx:true,tx:true});
  expect(nativeFskModes('USB',mode,undefined).tx).toBe(false);
});
it.each([false,true])('releases CAT and restores MARK, interrupted=%s', async interrupt=>{
  let time=0;
  const events:string[]=[];
  const intent=new NativeFskIntent({
    verifyTxRoute:async()=>{}, key:async()=>{events.push('TX');},
    shift:async mark=>{events.push(mark?'MARK':'SPACE');},
    releaseAndConfirmRx:async()=>{events.push('RX');},now:()=>time,
    waitUntil:async deadline=>{time=deadline;if(interrupt)await intent.stop();}
  });
  const result=intent.send([{mark:false,halfBits:2},{mark:true,halfBits:3}],2);
  if(interrupt)await expect(result).rejects.toThrow();else await result;
  expect(events).toEqual(interrupt?['MARK','TX','SPACE','RX','MARK']:['MARK','TX','SPACE','MARK','RX','MARK']);
  await expect(intent.send([{mark:true,halfBits:2}],2)).rejects.toThrow();
});

it('drives only the selected Standard UART output and rejects a shared PTT line',async()=>{
  const {standardShift}=await import('../../src/lib/features/rtty/native-fsk');
  const writes:unknown[]=[];
  const port={setSignals:async(value:unknown)=>{writes.push(value);}};
  expect(()=>standardShift(port,'DTR','DTR',true)).toThrow();
  await standardShift(port,'DTR','RTS',true)(false);
  await standardShift(port,'RTS','separate',false)(false);
  expect(writes).toEqual([{dataTerminalReady:false},{requestToSend:true}]);
});



it('requires every PTT assignment inactive before opening',async()=>{
 const {validateFskPttRouting,StandardFskPort}=await import('../../src/lib/features/rtty/standard-port');
 expect(()=>validateFskPttRouting(['0','0','0','0','1'])).toThrow();
 expect(()=>validateFskPttRouting(['0','0','0','0','0'])).not.toThrow();
 const writes:unknown[]=[];
 const port=new StandardFskPort();
 await port.connect({requestPort:async()=>({open:async()=>{},close:async()=>{},setSignals:async signals=>{writes.push(signals);}})},'DTR','separate');
 expect(writes).toEqual([{dataTerminalReady:false,requestToSend:false},{dataTerminalReady:true}]);
 await port.close();
});

it('clears both control lines before CAT release and never restores MARK after STOP',async()=>{
 const {StandardFskPort}=await import('../../src/lib/features/rtty/standard-port');
 const writes:unknown[]=[];
 const port=new StandardFskPort();
 await port.connect({requestPort:async()=>({open:async()=>{},close:async()=>{},setSignals:async signals=>{writes.push(signals);}})},'DTR','separate');
 writes.length=0;
 const running=port.send([{mark:false,halfBits:20}],'DTR','separate',false,async()=>{},async()=>{writes.push('TX');},async()=>{writes.push('RX');});
 await new Promise(resolve=>setTimeout(resolve,10));
 await port.stop();
 await expect(running).rejects.toThrow();
 expect(writes.slice(-2)).toEqual([{dataTerminalReady:false,requestToSend:false},'RX']);
 await port.close();
});

it('cancels a pending port picker without opening the late selection',async()=>{
 const {StandardFskPort}=await import('../../src/lib/features/rtty/standard-port');
 const transport=new StandardFskPort();
 let choose!:(value:any)=>void,opened=false;
 const connecting=transport.connect({requestPort:()=>new Promise(resolve=>choose=resolve)},'DTR','separate');
 await transport.close();
 choose({open:async()=>{opened=true;},close:async()=>{},setSignals:async()=>{}});
 await expect(connecting).rejects.toThrow('Anulowano');
 expect(opened).toBe(false);expect(transport.ready).toBe(false);
});
it('starts CAT STOP even when clearing the control lines rejects',async()=>{
 const {StandardFskPort}=await import('../../src/lib/features/rtty/standard-port');
 const transport=new StandardFskPort();
 let fail=false,cat=false;
 await transport.connect({requestPort:async()=>({open:async()=>{},close:async()=>{},setSignals:async()=>{if(fail)throw Error('line fault');}})},'DTR','separate');
 const sending=transport.send([{mark:true,halfBits:20}],'DTR','separate',false,async()=>{},async()=>{},async()=>{cat=true;});
 const outcome=sending.catch(()=>{});
 await new Promise(resolve=>setTimeout(resolve,10));fail=true;
 await expect(transport.stop()).rejects.toThrow('line fault');
 expect(cat).toBe(true);
 await outcome;await transport.close();
});

it('releases CAT while a control-line write is still pending',async()=>{
 const {StandardFskPort}=await import('../../src/lib/features/rtty/standard-port');
 const transport=new StandardFskPort();
 let pending=false,cat=false,finish!:()=>void;
 await transport.connect({requestPort:async()=>({open:async()=>{},close:async()=>{},setSignals:async()=>{if(pending)await new Promise<void>(resolve=>finish=resolve);}})},'DTR','separate');
 const sending=transport.send([{mark:true,halfBits:20}],'DTR','separate',false,async()=>{},async()=>{},async()=>{cat=true;});
 const outcome=sending.catch(()=>{});
 await new Promise(resolve=>setTimeout(resolve,10));pending=true;
 const stopped=transport.stop();
 await new Promise(resolve=>setTimeout(resolve,10));
 expect(cat).toBe(true);
 pending=false;finish();await stopped;await outcome;await transport.close();
});

it('coalesces identical line levels without changing ITA2 duration',async()=>{
 const {fskFrame}=await import('../../src/lib/features/rtty/standard-port');
 const runs=fskFrame('RY');
 expect(runs.reduce((total,run)=>total+run.halfBits,0)).toBe(16+3*15+8);
 expect(runs.every((run,index)=>index===0||run.mark!==runs[index-1]!.mark)).toBe(true);
});
