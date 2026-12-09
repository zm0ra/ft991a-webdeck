import { expect, it } from 'vitest';
import { maidenhead, locatorCenter } from '../../src/lib/ui/maidenhead';

it('maps the origin, Warsaw and opposite corners',()=>{
  expect(maidenhead(0,0,8)).toBe('JJ00AA00');
  expect(maidenhead(21.0122,52.2297,6)).toBe('KO02MF');
  expect(maidenhead(-180,-90,8)).toBe('AA00AA00');
  expect(maidenhead(180,90,8)).toBe('RR99XX99');
});
it('round trips the center at all supported precisions and rejects malformed input',()=>{
  for(const code of ['JO90','jo90aa','KO02MF15','RR99XX99']){
    const point=locatorCenter(code)!;
    expect(maidenhead(point.lon,point.lat,code.length)).toBe(code.toUpperCase());
  }
  expect(locatorCenter('XX00')).toBeNull();
  expect(()=>maidenhead(NaN,0,6)).toThrow();
});
