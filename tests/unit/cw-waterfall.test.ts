import { expect,it } from 'vitest';
import { waterfallContrast,snapTrace } from '../../src/lib/features/cw-decode/waterfall';

it('dims a shaped passband while retaining a narrow line',()=>{
  const bins=Float32Array.from({length:512},(_,i)=>-72+12*Math.exp(-((i-150)**2)/1500));
  const contrast=new Float32Array(bins.length);
  waterfallContrast(bins,6,contrast);
  expect(Math.max(...contrast)).toBeLessThan(8);
  bins[150]+=25;
  waterfallContrast(bins,6,contrast);
  expect(contrast[150]).toBeGreaterThan(24);
});
it('snaps across a key-up gap to the repeated carrier and ignores a transient nearer the click',()=>{
  const frames=[[{hz:742,level:-45}],[],[{hz:743,level:-46},{hz:770,level:-35}]];
  expect(snapTrace(frames,770,50)?.hz).toBe(743);
  expect(snapTrace(frames,845,50)).toBeUndefined();
});
it('computes narrow-line contrast through the selected 4 kHz edge',()=>{
  const bins=new Float32Array(900).fill(-90);
  bins[770]=-48;
  const contrast=new Float32Array(bins.length);
  waterfallContrast(bins,5,contrast);
  expect(contrast[770]).toBe(0);
  waterfallContrast(bins,5,contrast,4000);
  expect(contrast[770]).toBe(42);
});
