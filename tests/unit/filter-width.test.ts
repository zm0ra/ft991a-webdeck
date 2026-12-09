import { describe, expect, it } from 'vitest';
import { filterWidthOptions } from '../../src/lib/cat/filter-width';

describe('CAT1711D SH receive widths', () => {
  it.each(['LSB','USB'])('uses the SSB tables for %s', mode => {
    expect(filterWidthOptions(mode,true).map(x=>x.hz)).toEqual([1500,200,400,600,850,1100,1350,1500,1650,1800]);
    const wide=filterWidthOptions(mode,false);
    expect(wide.map(x=>x.hz)).toEqual([2400,1800,1950,2100,2200,2300,2400,2500,2600,2700,2800,2900,3000,3200]);
    expect(wide.map(x=>x.index)).toEqual([0,9,10,11,12,13,14,15,16,17,18,19,20,21]);
  });
  it.each(['RTTY-L','RTTY-U','DATA-L','DATA-U','CW-L','CW-U'])('uses the CW and data tables for %s', mode => {
    expect(filterWidthOptions(mode,true).map(x=>x.hz)).toEqual([mode.startsWith('CW')?500:300,50,100,150,200,250,300,350,400,450,500]);
    const wide=filterWidthOptions(mode,false);
    expect(wide.map(x=>x.hz)).toEqual([mode.startsWith('CW')?2400:500,500,800,1200,1400,1700,2000,2400,3000]);
    expect(wide.map(x=>x.index)).toEqual([0,10,11,12,13,14,15,16,17]);
  });
  it.each(['FM','FM-N','DATA-FM','AM','AM-N','C4FM',undefined])('omits unsupported widths for %s', mode => {
    expect(filterWidthOptions(mode,false)).toEqual([]);
    expect(filterWidthOptions(mode,true)).toEqual([]);
  });
});
