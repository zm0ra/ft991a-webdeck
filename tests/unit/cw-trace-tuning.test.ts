import { describe, expect, it } from 'vitest';
import { clickedPeak, cwPeaks, cwTunedVfo, traceOrigin, type CwTuneOrigin } from '../../src/lib/features/cw-decode/trace-tuning';
import { emptySnapshot } from '../../src/lib/radio/session-types';

const origin: CwTuneOrigin = {epoch:'connected', mode:'CW-U', vfoHz:7100700, pitchHz:700};
describe('CW signal selection', () => {
  it('uses the clicked trace although a louder station is nearby', () => {
    const bins = new Float32Array(512).fill(-100);
    bins.set([-66,-53,-54], 147);
    bins.set([-42,-30,-42], 153);
    const peaks = cwPeaks(bins,5);
    expect(peaks).toHaveLength(2);
    const selected = clickedPeak(peaks,740,12)!;
    expect(selected.hz).toBeCloseTo(742.14, 1);
    expect(cwTunedVfo(origin, selected.hz)).toBe(7100742);
    expect(cwTunedVfo({...origin,mode:'CW-L'}, selected.hz)).toBe(7100658);
    expect(clickedPeak(peaks,690,12)).toBeUndefined();
  });
  it('tunes to a nearby round RF frequency only within measurement tolerance',()=>{
    const base={...origin,mode:'CW-L' as const,vfoHz:7037000};
    expect(cwTunedVfo(base,701)).toBe(7037000);
    expect(cwTunedVfo(base,706)).toBe(7037000);
    expect(cwTunedVfo(base,724)).toBe(7037000);
    expect(cwTunedVfo(base,726)).toBe(7036974);
  });
  it('includes a high audio carrier only in wide view and tunes it on both CW sidebands', () => {
    const bins=new Float32Array(900).fill(-90);
    bins[775]=-40;
    expect(cwPeaks(bins,5)).toEqual([]);
    const [carrier]=cwPeaks(bins,5,4000);
    expect(carrier.hz).toBe(3875);
    expect(cwTunedVfo(origin,carrier.hz)).toBe(7103875);
    expect(cwTunedVfo({...origin,mode:'CW-L'},carrier.hz)).toBe(7097525);
    expect(cwTunedVfo(origin,4000)).toBe(7104000);
    expect(()=>cwTunedVfo(origin,4001)).toThrow();
  });
  it('rejects silence, broad background and invalid audio frequencies', () => {
    expect(cwPeaks(new Float32Array(512).fill(-Infinity),5)).toEqual([]);
    const broadband = new Float32Array(512).fill(-60);
    broadband[148] = -55;
    expect(cwPeaks(broadband,5)).toEqual([]);
    expect(()=>cwTunedVfo(origin,NaN)).toThrow();
    expect(()=>cwTunedVfo({...origin,pitchHz:755},700)).toThrow();
  });
  it('rejects stale pitch, split, clarifier or memory in the displayed origin', () => {
    const read=<T>(value:T)=>({value,epoch:origin.epoch,at:500});
    const position={frequencyHz:origin.vfoHz,mode:origin.mode,offsetHz:0,rit:false,xit:false,memoryMode:0,memoryChannel:0,toneMode:0,shift:0};
    const radio={...emptySnapshot(),epoch:origin.epoch,status:'ready' as const,mode:read(origin.mode),frequencyA:read(origin.vfoHz),
      position:read(position),cwPitchHz:read(origin.pitchHz),txVfo:read('A'),vox:read(false),tx:read(false)};
    expect(traceOrigin(radio,750)).toEqual(origin);
    expect(traceOrigin({...radio,cwPitchHz:undefined},750)).toBe(null);
    expect(traceOrigin({...radio,txVfo:read('B')},750)).toBe(null);
    expect(traceOrigin({...radio,position:read({...position,rit:true})},750)).toBe(null);
    expect(traceOrigin({...radio,position:read({...position,memoryMode:1})},750)).toBe(null);
    expect(traceOrigin(radio,6501)).toBe(null);
  });
});
