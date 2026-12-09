import { expect, it } from 'vitest';
import { RxNotch } from '../../src/lib/audio/rx-notch';

it.each([true,false])('attenuates a continuous carrier with automatic mode %s', auto => {
  const pcm = Float32Array.from({length:48000}, (_,i)=>0.05*Math.sin(2*Math.PI*1380*i/48000));
  const notch = new RxNotch(48000);
  const filtered = pcm.slice();
  notch.configure(auto, auto ? 0 : 1380);
  for (let i=0;i<pcm.length;i+=128) notch.process(filtered.subarray(i,i+128));
  const power = (block:Float32Array) => block.subarray(24000).reduce((sum,x)=>sum+x*x,0);
  expect(power(filtered)/power(pcm)).toBeLessThan(0.01);
  notch.configure(false,0);
  const dry = pcm.slice();
  notch.process(dry);
  expect(dry).toEqual(pcm);
});
