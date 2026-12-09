import {expect,it,vi} from 'vitest';
import {receiveAprs} from '../../src/lib/features/aprs/live';
import type {RxPcmBlock} from '../../src/lib/audio/rx-pcm';

it('warms a continuous successor, emits each decoded packet once and unsubscribes on a gap', async()=>{
  const receive=vi.fn(),end=vi.fn(),unsubscribe=vi.fn(),dispose=vi.fn();
  let send:((b:RxPcmBlock)=>void)|undefined;
  const create=vi.fn(()=>({dispose,startAprsRx:async()=>async(pcm:Int16Array)=>pcm[0]===42?['N0CALL>APRS:>packet']:[]}));
  const controller=new AbortController();
  await receiveAprs(async cb=>{send=cb;return unsubscribe;},receive,end,controller.signal,create);
  const pcm=new Int16Array(2048);
  for(let i=0;i<3500;i++){
    pcm[0]=[12,2800,3400,3450].includes(i)?42:0;
    send!({pcm,frame:i*2048,rate:48000});
    for(let n=0;n<6;n++)await Promise.resolve();
  }
  expect(create).toHaveBeenCalledTimes(2);
  expect(receive).toHaveBeenCalledTimes(4);
  send!({pcm,frame:1,rate:48000});
  expect(end).toHaveBeenCalledTimes(1);expect(unsubscribe).toHaveBeenCalledTimes(1);
  controller.abort();expect(dispose).toHaveBeenCalledTimes(2);
});
