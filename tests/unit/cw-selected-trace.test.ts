import { describe, expect, it } from 'vitest';
import { CwSender, CwTraceFilter } from '../../src/lib/features/cw-decode/selected-trace';

describe('CW sender on the selected trace', () => {
  it('labels the sender after DE across streamed blocks, ignoring addressee and uncertain characters', () => {
    const sender = new CwSender();
    expect(sender.read('SP1ABC DE')).toBeUndefined();
    expect(sender.read('DL2XYZ/P')).toBe('DL2XYZ/P');
    expect(sender.read('DL2XYZ/P K')).toBeUndefined();
    expect(sender.read('DE SP1□MO')).toBeUndefined();
    expect(sender.read('DE 599')).toBeUndefined();
    expect(sender.read('CQ CQ DE G4ABC')).toBe('G4ABC');
    expect(sender.read('CQ SP1ZMO')).toBeUndefined();
    expect(sender.read('SP1ZMO K')).toBe('SP1ZMO');
    expect(sender.read('CQ ZL1ABC DL2XYZ')).toBeUndefined();
    sender.read('DE'); sender.reset();
    expect(sender.read('DL2XYZ')).toBeUndefined();
  });

  it('isolates the selected tone across PCM blocks while rejecting a stronger adjacent trace', () => {
    const rate = 48000, target = 725, other = 845;
    const input = Int16Array.from({ length: rate }, (_, n) =>
      3000 * Math.cos(2 * Math.PI * target * n / rate) + 15000 * Math.cos(2 * Math.PI * other * n / rate));
    const filter = new CwTraceFilter(target,rate), filtered = new Int16Array(rate);
    for (let i=0; i<rate; i+=1024) filtered.set(filter.process(input.subarray(i,i+1024)), i);
    function amplitude(hz:number) {
      let x=0, y=0;
      for(let n=4800;n<rate;n++){
        const phase=2*Math.PI*hz*n/rate;
        x+=filtered[n]*Math.cos(phase); y+=filtered[n]*Math.sin(phase);
      }
      return 2*Math.hypot(x,y)/(rate-4800);
    }
    expect(amplitude(target)).toBeGreaterThan(2900);
    expect(amplitude(other)).toBeLessThan(550);
    filter.reset();
    expect(filter.process(new Int16Array(1024))).toEqual(new Int16Array(1024));
  });
});

it('requires a raw carrier at the selected pitch before labelling decoded words', async () => {
  const { CwCarrierEvidence } = await import('../../src/lib/features/cw-decode/selected-trace');
  const evidence = new CwCarrierEvidence(700,48000);
  const tone = (hz:number) => Int16Array.from({length:48000}, (_,n) => 12000*Math.sin(2*Math.PI*hz*n/48000));
  for (const other of [725, 748, 796, 890]) {
    evidence.push(tone(other)); expect(evidence.consumeWord()).toBe(false); evidence.reset();
  }
  evidence.push(tone(705)); expect(evidence.consumeWord()).toBe(true);
  evidence.push(tone(700)); evidence.push(new Int16Array(144000)); expect(evidence.consumeWord()).toBe(false);
  const sender = new CwSender(); sender.read('DE',10000);
  expect(sender.read('SP1ZMO',30000)).toBeUndefined();
});
