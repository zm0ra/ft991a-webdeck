import { describe, expect, it } from 'vitest';
import { CwRxEnvelope, ENVELOPE_BINS, ENVELOPE_FLOOR_DBFS } from '../../src/lib/features/cw-decode/rx-envelope';

function tone(hz:number, samples:number) {
  return Int16Array.from({length:samples},(_,i)=>Math.round(8192*Math.sin(i*2*Math.PI*hz/48000)));
}
describe('CW receive envelope', ()=>{
  it('measures narrowband PCM in dBFS and preserves real key-up gaps',()=>{
    const rx = new CwRxEnvelope();
    expect(rx.snapshot()).toBeNull();
    rx.push(tone(700,9600),700);
    // Quarter-scale sine with real RMS amplitude ≈ -15.05 dBFS.
    expect(rx.snapshot()!.levels.at(-1)).toBeCloseTo(-15.05,0);
    rx.push(new Int16Array(9600),700);
    expect(rx.snapshot()!.levels.at(-1)).toBe(ENVELOPE_FLOOR_DBFS);
    rx.push(tone(820,12000),700);
    expect(rx.snapshot()!.levels.at(-1)).toBeLessThan(-36);
  });
  it('keeps 2.5 seconds and starts a fresh partial trace at a frame gap or station change',()=>{
    const rx=new CwRxEnvelope();
    rx.push(tone(3100,3*48000),3100);
    expect(rx.snapshot()!.levels).toHaveLength(ENVELOPE_BINS);
    rx.push(tone(3102,960),3102);
    expect(rx.snapshot()!.levels).toHaveLength(ENVELOPE_BINS);
    rx.push(new Int16Array(480),3102,true);
    expect(rx.snapshot()!.levels).toEqual([ENVELOPE_FLOOR_DBFS]);
    rx.push(tone(3500,960),3500);
    expect(rx.snapshot()!.levels).toHaveLength(2);
    rx.reset();
    expect(rx.snapshot()).toBeNull();
  });
});
