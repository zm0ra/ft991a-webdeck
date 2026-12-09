import { describe, expect, it } from 'vitest';
import { clampRxBand, getRxPreset, rxSpectrumBin, rxSpectrumX, validateRxWorkbench } from '../../src/lib/audio/rx-workbench';

describe('RX audio workbench settings',()=>{
  it('provides explicit SSB and FM voice presets',()=>{
    expect(getRxPreset('SSB','VOICE')).toEqual({lowHz:300,highHz:2800});
    expect(getRxPreset('FM','WEAK')).toEqual({lowHz:200,highHz:3200});
  });
  it('clamps a reversed and too narrow band to a usable Nyquist range',()=>{
    expect(clampRxBand({lowHz:9000,highHz:10},4000)).toEqual({lowHz:3920,highHz:4000});
  });
  it('replaces non-finite endpoints with safe speech defaults',()=>{
    expect(clampRxBand({lowHz:Number.NaN,highHz:Number.POSITIVE_INFINITY},4000)).toEqual({lowHz:300,highHz:2800});
  });
  it('rejects invalid gain instead of passing it to WebAudio',()=>{
    expect(()=>validateRxWorkbench({band:{lowHz:300,highHz:2800},gainPercent:201,limiter:true},4000)).toThrow('0-200%');
  });
  it('maps FFT bins to the fixed 0-4 kHz axis without stretching low sample rates',()=>{
    expect(rxSpectrumX(512,6000,2048)).toBeCloseTo(0.375);
    expect(rxSpectrumBin(0.375,6000,2048)).toBe(512);
  });
});
