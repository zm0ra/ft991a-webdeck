import { describe, expect, it } from 'vitest';
import { CwTraceFollower } from '../../src/lib/features/cw-decode/trace-follower';

const rate = 48000;
function tone(start:number,end:number,seconds:number, key=false) {
  let phase=0;
  const length=Math.round(seconds*rate);
  return Int16Array.from({length},(_,i)=>{
    phase+=2*Math.PI*(start+(end-start)*i/length)/rate;
    const mark=!key || i%(rate*.18)<rate*.12;
    return mark ? Math.round(9000*Math.sin(phase)) : 0;
  });
}
function stream(follower:CwTraceFollower, input:Int16Array) {
  const output=new Int16Array(input.length);
  for(let i=0;i<input.length;i+=977) output.set(follower.process(input.subarray(i,i+977)),i);
  return output;
}
function power(samples:Int16Array,hz:number) {
  let i=0,q=0;
  for(let n=0;n<samples.length;n++) {
    i+=samples[n]*Math.cos(2*Math.PI*n*hz/rate);
    q+=samples[n]*Math.sin(2*Math.PI*n*hz/rate);
  }
  return i*i+q*q;
}

describe('selected CW audio follower',()=>{
  it('follows gradual drift with key-up gaps and keeps the modem audio at its original pitch',()=>{
    const follower=new CwTraceFollower(700,rate);
    stream(follower,tone(700,723,8,true));
    const hold=stream(follower,tone(723,723,1));
    expect(follower.measuredHz).toBeCloseTo(723,0);
    expect(follower.consumeWord()).toBe(true);
    const tail=hold.subarray(12000);
    expect(power(tail,700)).toBeGreaterThan(15*power(tail,723));
  });
  it('does not follow a station that keys up nearby after a gap',()=>{
    const follower=new CwTraceFollower(3250,rate);
    stream(follower,tone(3250,3250,.4));
    expect(follower.measuredHz).toBe(3250);
    follower.consumeWord();
    stream(follower,new Int16Array(rate));
    expect(follower.measuredHz).toBeNull();
    stream(follower,tone(3275,3275,2));
    expect(follower.measuredHz).toBeNull();
    expect(follower.toneHz).toBeCloseTo(3250,0);
    expect(follower.consumeWord()).toBe(false);
  });
});
