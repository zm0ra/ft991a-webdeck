import { describe, expect, it } from 'vitest';
import { FtSlots, slotSeconds } from '../../src/lib/features/ftx/rx';

describe.each(['FT8','FT4'] as const)('%s USB slot collection',mode=>{
  it.each([501,-501])('rejects a UTC discontinuity of %i ms between consecutive blocks',jump=>{
    const slots = new FtSlots(mode), rate=48000, pcm=new Int16Array(2048);
    const push=(frame:number,jitter:number)=>slots.push({rate,pcm,frame,utcStartMs:10000+frame*1000/rate+jitter},99999,()=>{});
    push(0,0);
    push(2048,12);
    expect(()=>push(4096,jump)).toThrow('Zegar UTC');
  });

  it('delivers an active exchange early and preserves the next full-slot boundary',()=>{
    let active = true;
    const slots = new FtSlots(mode,()=>active), rate=12000, duration=slotSeconds(mode);
    const received: {samples:number; at:number}[]=[];
    for (let frame=0;frame<2*duration*rate;frame+=600) {
      slots.push({rate,frame,pcm:new Int16Array(600),utcStartMs:frame*1000/rate},0,(pcm,at)=>{
        received.push({samples:pcm.length,at});
        active = false;
      });
    }
    expect(received).toEqual([
      {samples:rate*(mode==='FT8'?13.65:5.85),at:0},
      {samples:rate*duration,at:duration*1000}
    ]);
  });

  it('discards the partial UTC slot and joins arbitrarily sized raw blocks exactly',()=>{
    const slots = new FtSlots(mode), rate=48000, count=slotSeconds(mode)*rate;
    const offset=2048, firstUtc=slotSeconds(mode)*1000-offset/rate*1000;
    const received:{pcm:Int16Array;at:number}[]=[];
    for(let frame=0;frame<offset+count*2;frame+=2048) {
      const pcm=Int16Array.from({length:2048},(_,i)=>(frame+i)%30000);
      slots.push({rate,frame,pcm,utcStartMs:firstUtc+1000*frame/rate},999999,(pcm,at)=>received.push({pcm,at}));
    }
    expect(received.map(r=>r.at)).toEqual([slotSeconds(mode)*1000,slotSeconds(mode)*2000]);
    for(const [i,row] of received.entries()) {
      expect(row.pcm.length).toBe(count);
      expect(row.pcm[0]).toBe((offset+i*count)%30000);
      expect(row.pcm[count-1]).toBe((offset+(i+1)*count-1)%30000);
    }
    expect(()=>slots.push({rate,frame:0,pcm:new Int16Array(2048)},0,()=>{})).toThrow('Przerwa');
  });
});
